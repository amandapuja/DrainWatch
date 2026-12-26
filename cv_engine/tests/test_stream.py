"""Optional real JPEG/WebSocket integration; does not load YOLO or a camera."""
import asyncio
import base64
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
import websockets

from cv_engine.stream_worker import StreamWorker, encode_bounded, synthetic_demo, MAX_FRAME_BASE64_CHARS


class SourceSafetyTests(unittest.TestCase):
    def test_no_implicit_demo(self):
        with self.assertRaises(ValueError):
            StreamWorker(source_kind="demo")

    def test_local_recording_cannot_claim_live(self):
        with tempfile.TemporaryDirectory() as d:
            source = Path(d, "recording.mp4")
            source.touch()
            with self.assertRaises(ValueError):
                StreamWorker(str(source), source_kind="live_camera")


@unittest.skipUnless(importlib.util.find_spec("cv2"), "OpenCV required for JPEG/stream test")
class DemoIntegrationTests(unittest.IsolatedAsyncioTestCase):
    def test_real_jpeg_demo_payload(self):
        import cv2
        frame, meta = synthetic_demo(42)
        encoded, quality, wh = encode_bounded(frame, 65)
        decoded = cv2.imdecode(np.frombuffer(base64.b64decode(encoded), dtype=np.uint8), cv2.IMREAD_COLOR)
        self.assertEqual(wh, (640,360))
        self.assertEqual(decoded.shape, frame.shape)
        self.assertLessEqual(len(encoded), MAX_FRAME_BASE64_CHARS)
        self.assertEqual(quality, 65)
        self.assertEqual(meta["source"], "demo")
        self.assertEqual(meta["estimate"], "synthetic_demo")
        self.assertEqual(meta["model"], "none")
        self.assertFalse(meta["alert"])
        self.assertEqual(meta["detections"], [])

    async def test_real_websocket_demo_with_auth_header(self):
        worker = None
        messages = []
        headers = []
        async def handle(ws, *unused):
            request = getattr(ws, "request", None)
            header = request.headers if request else ws.request_headers
            headers.append(header.get("X-DrainWatch-Token"))
            messages.append(json.loads(await ws.recv()))
            worker.running = False

        async with websockets.serve(handle, "127.0.0.1", 0) as server:
            port = server.sockets[0].getsockname()[1]
            worker = StreamWorker(demo=True, backend_ws_url=f"ws://127.0.0.1:{port}", camera_id="CAM-TEST", target_fps=30, token="local-test-token")
            await asyncio.wait_for(worker.run(), timeout=5)
        self.assertEqual(headers, ["local-test-token"])
        self.assertTrue(messages)
        payload = messages[0]
        self.assertEqual(payload["camera_id"], "CAM-TEST")
        self.assertEqual(payload["source"], "demo")
        self.assertEqual(payload["model_mode"], "demo")
        self.assertFalse(payload["alert"])
        self.assertFalse(payload["metrics_validated"])
        self.assertIsNone(payload["inference_ms"])
        self.assertEqual(payload["frame_size"], [640, 360])
        self.assertTrue(payload["frame_base64"])
        self.assertLessEqual(len(payload["frame_base64"]), MAX_FRAME_BASE64_CHARS)


if __name__ == "__main__":
    unittest.main()
