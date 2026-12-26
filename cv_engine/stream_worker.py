"""DrainWatch CV worker: actual video inference or an explicit synthetic demo.

Run ``python stream_worker.py --help`` for camera, model and ROI options.
This module does not claim that a prerecorded or synthetic feed is live.
"""
from __future__ import annotations

import argparse
import asyncio
import inspect
import json
import logging
import math
import os
import re
import time
from pathlib import Path
from typing import Any

import numpy as np
import websockets
from websockets.exceptions import WebSocketException

try:  # support both script execution and import by the tests
    from .detector import CLASSES, DEFAULT_ROI, DrainageDetector, coverage_percentage, validate_roi
except ImportError:
    from detector import CLASSES, DEFAULT_ROI, DrainageDetector, coverage_percentage, validate_roi


logger = logging.getLogger("DrainWatch.CVWorker")
MAX_FRAME_BASE64_CHARS = 1_000_000


def parse_roi(value: str) -> tuple[float, float, float, float]:
    try:
        return validate_roi([float(part.strip()) for part in value.split(",")])
    except ValueError as exc:
        raise argparse.ArgumentTypeError(str(exc)) from exc


def parse_video_source(value: str | int) -> str | int:
    return int(value) if isinstance(value, str) and value.isdigit() else value


def websocket_options(token: str | None) -> dict[str, Any]:
    opts: dict[str, Any] = {"max_size": 2 * 1024 * 1024, "open_timeout": 10, "ping_interval": 20, "ping_timeout": 20}
    if token:
        params = inspect.signature(websockets.connect).parameters
        # websockets 12/13 legacy client and 14+ asyncio client use different
        # parameter names; authentication is always a header, never a URL.
        key = "additional_headers" if "additional_headers" in params else "extra_headers"
        opts[key] = {"X-DrainWatch-Token": token}
    return opts


def synthetic_demo(tick: int, roi: tuple[float, float, float, float] = DEFAULT_ROI) -> tuple[np.ndarray, dict[str, Any]]:
    """Deterministic geometry for UI integration; no ML inference or confidence."""
    import cv2

    width, height = 640, 360
    frame = np.zeros((height, width, 3), dtype=np.uint8)
    frame[:140] = (35, 39, 45)
    frame[140:] = (45, 60, 50)
    cv2.line(frame, (0, 140), (width, 140), (90, 100, 110), 2)
    bx = int(tick * 4 % 560) + 10
    by = int(215 + 20 * math.sin(tick * 0.1))
    dx = int((tick * 2 + 100) % 540) + 20
    dy = int(272 + 12 * math.cos(tick * 0.08))
    boxes = [(bx, by, bx+42, by+22), (dx, dy, dx+70, dy+20)]
    cv2.rectangle(frame, (bx, by), (bx+42, by+22), (200, 200, 255), -1)
    cv2.rectangle(frame, (dx, dy), (dx+70, dy+20), (30, 80, 140), -1)
    roi_px = (roi[0]*width, roi[1]*height, roi[2]*width, roi[3]*height)
    cv2.rectangle(frame, (int(roi_px[0]), int(roi_px[1])), (min(width-1,int(roi_px[2])), min(height-1,int(roi_px[3]))), (200, 200, 200), 1)
    coverage = coverage_percentage(boxes, roi_px)
    cv2.rectangle(frame, (0, 0), (width, 56), (20, 25, 35), -1)
    cv2.putText(frame, "DRAINWATCH | SYNTHETIC DEMO - NOT LIVE", (10, 23), cv2.FONT_HERSHEY_SIMPLEX, .62, (0, 220, 255), 2, cv2.LINE_AA)
    cv2.putText(frame, f"Generated shapes only | ROI coverage {coverage:.1f}% | NO INFERENCE", (10, 45), cv2.FONT_HERSHEY_SIMPLEX, .51, (255, 255, 255), 1, cv2.LINE_AA)
    return frame, {
        "source": "demo", "model": "none", "model_mode": "demo",
        "coverage_percentage": coverage, "blockage_percentage": coverage,
        "estimate": "synthetic_demo", "metrics_validated": False,
        "roi": list(roi), "roi_configured": roi != DEFAULT_ROI,
        "synthetic_objects_count": len(boxes),
        "detections_count": dict.fromkeys(CLASSES, 0), "detections": [],
        "review_recommended": False, "alert": False,
    }


def encode_bounded(frame: np.ndarray, quality: int) -> tuple[str, int, tuple[int, int]]:
    """Bound payload to the backend ingest size; return actual JPEG quality/size."""
    import cv2

    candidate = frame
    for _ in range(4):
        for q in sorted({quality, max(35, quality-15), max(25, quality-30)}, reverse=True):
            encoded = DrainageDetector.encode_frame_to_base64(candidate, quality=q)
            if len(encoded) <= MAX_FRAME_BASE64_CHARS:
                h, w = candidate.shape[:2]
                return encoded, q, (w, h)
        h, w = candidate.shape[:2]
        candidate = cv2.resize(candidate, (max(1, int(w * .65)), max(1, int(h * .65))), interpolation=cv2.INTER_AREA)
    raise ValueError("Frame exceeds maximum ingest size even after JPEG compression")


class StreamWorker:
    def __init__(
        self,
        video_source: str | int = 0,
        backend_ws_url: str = "ws://localhost:8000/ws/cv_ingest",
        camera_id: str = "CAM-01",
        target_fps: float = 10,
        *,
        source_kind: str | None = None,
        demo: bool = False,
        loop_video: bool = False,
        model_path: str = "yolov8n.pt",
        model_mode: str = "generic",
        confidence: float = 0.5,
        roi: tuple[float, float, float, float] | None = None,
        review_threshold: float = 60,
        quality: int = 65,
        token: str | None = None,
    ):
        if not math.isfinite(target_fps) or not 0.5 <= target_fps <= 60:
            raise ValueError("FPS must be between 0.5 and 60")
        if not 25 <= quality <= 95:
            raise ValueError("JPEG quality must be between 25 and 95")
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", camera_id):
            raise ValueError("Camera ID must contain only letters, numbers, underscore, hyphen")
        if not backend_ws_url.startswith(("ws://", "wss://")):
            raise ValueError("Backend ingest URL must use ws:// or wss://")
        self.video_source = parse_video_source(video_source)
        self.backend_ws_url = backend_ws_url
        self.camera_id = camera_id
        self.target_fps = target_fps
        self.source_kind = "demo" if demo else source_kind or ("live_camera" if isinstance(self.video_source, int) else "recorded_video")
        if self.source_kind not in {"demo", "live_camera", "recorded_video"}:
            raise ValueError("Invalid video source type")
        if self.source_kind == "demo" and not demo:
            raise ValueError("Synthetic demo must be explicitly enabled")
        if self.source_kind == "live_camera" and isinstance(self.video_source, str) and Path(self.video_source).is_file():
            raise ValueError("A recorded local video file cannot be labeled as live camera footage")
        self.demo = demo
        self.loop_video = loop_video
        self.roi = validate_roi(roi or DEFAULT_ROI)
        self.quality = quality
        self.token = token
        self.running = False
        self.detector = None if demo else DrainageDetector(model_path, confidence, model_mode=model_mode, roi=roi, review_threshold=review_threshold)

    def open_capture(self):
        import cv2

        cap = cv2.VideoCapture(self.video_source)
        if self.source_kind == "live_camera":
            cap.set(cv2.CAP_PROP_FRAME_WIDTH, 640)
            cap.set(cv2.CAP_PROP_FRAME_HEIGHT, 480)
        return cap

    async def run(self):
        self.running = True
        cap = None
        retry = 1.0
        tick = 0
        previous = None
        frame_interval = 1.0 / self.target_fps
        logger.info("Starting %s source, camera ID %s, model %s", self.source_kind, self.camera_id, self.detector.model_name if self.detector else "none")
        try:
            while self.running:
                # Missing hardware is not substituted by fake data. A local or
                # network camera can reconnect; a missing file fails visibly.
                if not self.demo and (cap is None or not cap.isOpened()):
                    if cap is not None:
                        await asyncio.to_thread(cap.release)
                    cap = await asyncio.to_thread(self.open_capture)
                    if not cap.isOpened():
                        logger.warning("Video source unavailable; no frame produced")
                        await asyncio.to_thread(cap.release)
                        cap = None
                        if self.source_kind == "recorded_video":
                            raise RuntimeError("Recorded video source cannot be opened")
                        await asyncio.sleep(min(retry, 15))
                        retry = min(retry * 2, 15)
                        continue
                try:
                    async with websockets.connect(self.backend_ws_url, **websocket_options(self.token)) as ws:
                        logger.info("Connected to CV ingest")
                        previous = None
                        while self.running:
                            start = time.monotonic()
                            tick += 1
                            if self.demo:
                                annotated, metadata = await asyncio.to_thread(synthetic_demo, tick, self.roi)
                                inference_ms = None
                            else:
                                ok, frame = await asyncio.to_thread(cap.read)
                                if not ok:
                                    if self.source_kind == "recorded_video" and not self.loop_video:
                                        logger.info("Recorded video finished")
                                        self.running = False
                                        break
                                    if self.source_kind == "recorded_video" and self.loop_video:
                                        logger.info("Restarting recorded video")
                                    else:
                                        logger.warning("Live source interrupted; reconnecting without synthetic fallback")
                                    await asyncio.to_thread(cap.release)
                                    cap = None
                                    await asyncio.sleep(min(retry, 15))
                                    retry = min(retry * 2, 15)
                                    break
                                inference_start = time.monotonic()
                                annotated, metadata = await asyncio.to_thread(self.detector.process_frame, frame, source=self.source_kind)
                                inference_ms = round((time.monotonic() - inference_start) * 1000, 2)
                            # FPS is observed pipeline throughput, not an assumed value.
                            frame64, quality, (width, height) = await asyncio.to_thread(encode_bounded, annotated, self.quality)
                            # If JPEG size forced a resize, bbox coordinates are in
                            # the original inference image; advertise both sizes.
                            ih, iw = annotated.shape[:2]
                            finished = time.monotonic()
                            fps = round(1.0 / (finished - previous), 2) if previous is not None and finished > previous else 0.0
                            previous = finished
                            payload = {
                                **metadata,
                                "camera_id": self.camera_id,
                                "timestamp": time.time(),
                                "fps": fps,
                                "inference_ms": inference_ms,
                                "jpeg_quality": quality,
                                "frame_size": [width, height],
                                "inference_size": [iw, ih],
                                "frame_base64": frame64,
                            }
                            await ws.send(json.dumps(payload, allow_nan=False, separators=(",", ":")))
                            retry = 1.0
                            await asyncio.sleep(max(0, frame_interval - (time.monotonic() - start)))
                except (OSError, TimeoutError, WebSocketException) as exc:
                    # Avoid logging URLs, RTSP credentials, or ingest token.
                    logger.warning("CV ingest interrupted (%s); retrying in %.1f s", type(exc).__name__, retry)
                    await asyncio.sleep(min(retry, 15))
                    retry = min(retry * 2, 15)
        finally:
            self.running = False
            if cap is not None:
                await asyncio.to_thread(cap.release)
            logger.info("CV worker stopped")


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="DrainWatch YOLO camera stream (or explicit synthetic demo)")
    # Retain compatibility with start_cv_worker.bat's positional camera index and ID.
    p.add_argument("source", nargs="?", default=os.getenv("CV_VIDEO_SOURCE", "0"), help="camera index or video/RTSP source")
    p.add_argument("camera_id", nargs="?", default=os.getenv("CV_CAMERA_ID", "CAM-01"))
    p.add_argument("--backend", default=os.getenv("CV_BACKEND_WS_URL", "ws://localhost:8000/ws/cv_ingest"))
    p.add_argument("--source-kind", choices=["live_camera", "recorded_video"], default=None, help="explicitly label e.g. RTSP as live; local camera index is live by default")
    p.add_argument("--demo", action="store_true", help="generate and label a synthetic frame; does not run YOLO")
    p.add_argument("--loop-video", action="store_true", help="repeat a recorded file while preserving recorded provenance")
    p.add_argument("--model", default=os.getenv("CV_MODEL_PATH", "yolov8n.pt"))
    p.add_argument("--model-mode", choices=["generic", "drainage_custom"], default=os.getenv("CV_MODEL_MODE", "generic"))
    p.add_argument("--confidence", type=float, default=.5)
    p.add_argument("--roi", type=parse_roi, default=os.getenv("CV_ROI") or None, help="normalized x1,y1,x2,y2 of drain area")
    p.add_argument("--review-threshold", type=float, default=60.0, help="candidate ROI-coverage threshold for manual review with custom model")
    p.add_argument("--fps", type=float, default=10.0)
    p.add_argument("--quality", type=int, default=65)
    return p


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [CV_WORKER] %(message)s")
    parser = build_parser()
    args = parser.parse_args()
    if not args.demo and args.model_mode == "drainage_custom":
        if args.model == "yolov8n.pt" or not Path(args.model).is_file():
            parser.error("drainage_custom requires an existing custom weight file (--model /path/model.pt)")
    if args.loop_video and (args.demo or args.source_kind == "live_camera" or str(args.source).isdigit()):
        parser.error("--loop-video is available only for recorded video")
    try:
        worker = StreamWorker(
            video_source=args.source, backend_ws_url=args.backend, camera_id=args.camera_id, target_fps=args.fps,
            source_kind=args.source_kind, demo=args.demo, loop_video=args.loop_video, model_path=args.model,
            model_mode=args.model_mode, confidence=args.confidence, roi=args.roi, review_threshold=args.review_threshold,
            quality=args.quality, token=os.getenv("CV_INGEST_TOKEN") or None,
        )
        asyncio.run(worker.run())
    except KeyboardInterrupt:
        logger.info("Stopped by operator")
    except (ValueError, RuntimeError, ImportError) as exc:
        logger.error("CV worker could not run: %s", exc)
        raise SystemExit(1) from exc


if __name__ == "__main__":
    main()
