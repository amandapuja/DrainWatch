"""YOLO inference and an explicitly unvalidated visual coverage proxy.

Bounding-box coverage is not a physical measurement of a drain or flood risk.
The legacy ``blockage_percentage`` field is maintained for API compatibility;
``coverage_percentage`` and provenance fields describe its actual meaning.
"""
from __future__ import annotations

import base64
import math
from pathlib import Path
from typing import Any, Iterable, Sequence

import numpy as np


DEFAULT_ROI = (0.0, 0.0, 1.0, 1.0)
CLASSES = ("plastic", "debris", "sediment", "blockage", "litter_candidate")
CUSTOM_ALIASES = {
    "plastic": {"plastic", "plastic waste", "plastic trash", "plastic bottle", "sampah plastik"},
    "debris": {"debris", "organic debris", "wood debris", "branch", "leaves", "ranting", "sampah organik"},
    "sediment": {"sediment", "sedimentation", "sediment buildup", "mud", "silt", "lumpur", "sedimentasi"},
    "blockage": {"blockage", "blocked drain", "drain blockage", "obstruction", "sumbatan", "penyumbatan"},
}
GENERIC_LABELS = {"bottle", "cup", "can"}
COLORS = {
    "plastic": (255, 0, 180),
    "debris": (0, 220, 100),
    "sediment": (0, 165, 255),
    "blockage": (0, 0, 255),
    "litter_candidate": (0, 225, 255),
}


def normalize_label(value: str) -> str:
    return " ".join(str(value).lower().replace("_", " ").replace("-", " ").split())


def classify_label(raw: str, mode: str) -> str | None:
    """Map only explicitly understood labels, never unrelated objects."""
    label = normalize_label(raw)
    if mode == "generic":
        # A COCO bottle/cup is only a container candidate, not proof of plastic,
        # litter or blockage. Person, vehicle, furniture etc. are ignored.
        return "litter_candidate" if label in GENERIC_LABELS else None
    if mode == "drainage_custom":
        return next((category for category, aliases in CUSTOM_ALIASES.items() if label in aliases), None)
    return None


def validate_roi(roi: Sequence[float]) -> tuple[float, float, float, float]:
    if len(roi) != 4:
        raise ValueError("ROI must contain x1,y1,x2,y2 (normalized to 0..1)")
    x1, y1, x2, y2 = map(float, roi)
    if not all(math.isfinite(v) and 0 <= v <= 1 for v in (x1, y1, x2, y2)) or not (x1 < x2 and y1 < y2):
        raise ValueError("ROI must satisfy 0 <= x1 < x2 <= 1 and 0 <= y1 < y2 <= 1")
    return x1, y1, x2, y2


def clip_box(box: Sequence[float], roi: Sequence[float]) -> tuple[float, float, float, float] | None:
    if len(box) != 4 or not all(math.isfinite(float(v)) for v in box):
        return None
    x1, y1, x2, y2 = map(float, box)
    rx1, ry1, rx2, ry2 = roi
    clipped = max(x1, rx1), max(y1, ry1), min(x2, rx2), min(y2, ry2)
    return clipped if clipped[0] < clipped[2] and clipped[1] < clipped[3] else None


def union_area(boxes: Iterable[Sequence[float]]) -> float:
    """Exact continuous rectangular union using an x-axis sweep.

    Overlapping detections are counted only once. Operates in pixel-space or
    normalized coordinates and does not allocate a frame-size bitmap.
    """
    valid = [tuple(map(float, b)) for b in boxes if len(b) == 4 and all(math.isfinite(float(v)) for v in b) and b[0] < b[2] and b[1] < b[3]]
    xs = sorted({x for b in valid for x in (b[0], b[2])})
    area = 0.0
    for left, right in zip(xs, xs[1:]):
        spans = sorted((b[1], b[3]) for b in valid if b[0] < right and b[2] > left)
        length = 0.0
        start = end = None
        for low, high in spans:
            if start is None:
                start, end = low, high
            elif low > end:
                length += end - start
                start, end = low, high
            else:
                end = max(end, high)
        if start is not None:
            length += end - start
        area += (right - left) * length
    return area


def coverage_percentage(boxes: Iterable[Sequence[float]], roi: Sequence[float]) -> float:
    rx1, ry1, rx2, ry2 = roi
    area = (rx2 - rx1) * (ry2 - ry1)
    if area <= 0:
        raise ValueError("ROI must have positive area")
    clipped = [c for b in boxes if (c := clip_box(b, roi)) is not None]
    return round(min(100.0, max(0.0, 100 * union_area(clipped) / area)), 1)


class DrainageDetector:
    def __init__(
        self,
        model_path: str = "yolov8n.pt",
        conf_thresh: float = 0.5,
        *,
        model_mode: str = "generic",
        roi: Sequence[float] | None = None,
        review_threshold: float = 60.0,
        model: Any = None,
    ):
        if model_mode not in {"generic", "drainage_custom"}:
            raise ValueError("model_mode must be generic or drainage_custom")
        if not math.isfinite(conf_thresh) or not 0 < conf_thresh <= 1:
            raise ValueError("confidence threshold must be in (0,1]")
        if not math.isfinite(review_threshold) or not 0 < review_threshold <= 100:
            raise ValueError("review threshold must be in (0,100]")
        if model is None:
            if model_mode == "drainage_custom" and (Path(model_path).name == "yolov8n.pt" or not Path(model_path).is_file()):
                raise ValueError("drainage_custom requires an existing, operator-supplied custom weight file")
            from ultralytics import YOLO
            model = YOLO(model_path)
        self.model = model
        self.model_name = Path(model_path).name
        self.model_mode = model_mode
        self.conf_thresh = conf_thresh
        self.explicit_roi = roi is not None
        self.roi = validate_roi(roi or DEFAULT_ROI)
        self.review_threshold = review_threshold

    def _name(self, cls_id: int) -> str:
        names = self.model.names
        if isinstance(names, dict):
            return str(names.get(cls_id, "unknown"))
        return str(names[cls_id]) if 0 <= cls_id < len(names) else "unknown"

    def process_frame(self, frame: np.ndarray, *, source: str = "live_camera") -> tuple[np.ndarray, dict[str, Any]]:
        if source not in {"live_camera", "recorded_video"}:
            raise ValueError("Use the explicit demo renderer for simulated frames")
        if frame.ndim != 3 or frame.shape[2] != 3 or not all(frame.shape[:2]):
            raise ValueError("Expected a non-empty three-channel image")
        h, w = frame.shape[:2]
        roi_px = (self.roi[0] * w, self.roi[1] * h, self.roi[2] * w, self.roi[3] * h)
        frame_bounds = (0, 0, w, h)
        result = self.model(frame, conf=self.conf_thresh, verbose=False)[0]
        counts = dict.fromkeys(CLASSES, 0)
        detections: list[dict[str, Any]] = []
        clipped_boxes = []
        for detection in result.boxes:
            box = detection.xyxy[0].tolist()
            confidence = float(detection.conf[0])
            if not math.isfinite(confidence) or confidence < self.conf_thresh or confidence > 1:
                continue
            raw_label = self._name(int(detection.cls[0]))
            category = classify_label(raw_label, self.model_mode)
            if category is None:
                continue
            frame_box = clip_box(box, frame_bounds)
            if frame_box is None or (roi_box := clip_box(frame_box, roi_px)) is None:
                continue
            counts[category] += 1
            clipped_boxes.append(roi_box)
            detections.append({
                "class_name": category,
                "raw_label": raw_label,
                "confidence": round(confidence, 4),
                "bbox": [round(v, 2) for v in frame_box],
            })
        coverage = coverage_percentage(clipped_boxes, roi_px)
        review_recommended = self.model_mode == "drainage_custom" and self.explicit_roi and coverage >= self.review_threshold
        metadata = {
            "blockage_percentage": coverage,  # deprecated compatibility alias, NOT actual blockage
            "coverage_percentage": coverage,
            "estimate": "bbox_union_roi_proxy",
            "metrics_validated": False,
            "source": source,
            "model": self.model_name,
            "model_mode": self.model_mode,
            "roi": list(self.roi),
            "roi_configured": self.explicit_roi,
            "detections_count": counts,
            "detections": detections,
            "review_recommended": review_recommended,
            "alert": bool(review_recommended and source == "live_camera"),
        }
        return self._annotate(frame, metadata), metadata

    def _annotate(self, frame: np.ndarray, metadata: dict[str, Any]) -> np.ndarray:
        import cv2

        annotated = frame.copy()
        h, w = annotated.shape[:2]
        rx1, ry1, rx2, ry2 = self.roi
        cv2.rectangle(annotated, (round(rx1*w), round(ry1*h)), (min(w-1, round(rx2*w)), min(h-1, round(ry2*h))), (180, 180, 180), 1)
        for item in metadata["detections"]:
            x1, y1, x2, y2 = (round(n) for n in item["bbox"])
            color = COLORS[item["class_name"]]
            cv2.rectangle(annotated, (x1, y1), (min(w-1,x2), min(h-1,y2)), color, 2)
            label = f"{item['raw_label']} candidate {item['confidence']:.2f}" if self.model_mode == "generic" else f"{item['class_name']} {item['confidence']:.2f}"
            cv2.putText(annotated, label, (x1, max(14,y1-5)), cv2.FONT_HERSHEY_SIMPLEX, .45, color, 1, cv2.LINE_AA)
        cv2.rectangle(annotated, (0, 0), (w, min(h, 50)), (20, 25, 35), -1)
        provenance = "GENERIC YOLO" if self.model_mode == "generic" else "CUSTOM YOLO"
        source = "LIVE" if metadata["source"] == "live_camera" else "RECORDED"
        text = f"DRAINWATCH | {source} | {provenance} | UNVALIDATED"
        cv2.putText(annotated, text, (8, 18), cv2.FONT_HERSHEY_SIMPLEX, .46, (240, 240, 240), 1, cv2.LINE_AA)
        message = f"Candidate ROI coverage {metadata['coverage_percentage']:.1f}% | {len(metadata['detections'])} objects"
        if metadata["review_recommended"]:
            message += " | REVIEW"
        cv2.putText(annotated, message, (8, 40), cv2.FONT_HERSHEY_SIMPLEX, .44, (0, 220, 255), 1, cv2.LINE_AA)
        return annotated

    @staticmethod
    def encode_frame_to_base64(frame: np.ndarray, quality: int = 65) -> str:
        import cv2

        ok, buffer = cv2.imencode(".jpg", frame, [int(cv2.IMWRITE_JPEG_QUALITY), int(quality)])
        if not ok:
            raise RuntimeError("JPEG encoding failed")
        return base64.b64encode(buffer).decode("ascii")
