"""No camera, external weights, or network required for these geometry/inference tests."""
import math
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np

from cv_engine.detector import DrainageDetector, classify_label, clip_box, coverage_percentage, union_area, validate_roi
from cv_engine.stream_worker import parse_roi, parse_video_source, websocket_options, build_parser


class FakeModel:
    def __init__(self, names, boxes):
        self.names = names
        self.boxes = [SimpleNamespace(xyxy=np.array([coords]), conf=[conf], cls=[class_id]) for coords, conf, class_id in boxes]
        self.calls = []

    def __call__(self, frame, conf, verbose):
        self.calls.append((frame.shape, conf, verbose))
        return [SimpleNamespace(boxes=self.boxes)]


class GeometryTests(unittest.TestCase):
    def test_overlap_counted_once(self):
        self.assertEqual(union_area([(0, 0, 4, 4), (2, 0, 6, 4)]), 24)
        self.assertEqual(union_area([(0, 0, 4, 4), (0, 0, 4, 4)]), 16)
        self.assertEqual(union_area([(0, 0, 4, 4), (2, 0, 4, 4), (1, 1, 2, 2)]), 16)
        self.assertEqual(union_area([(0, 0, 2, 2), (3, 3, 4, 4)]), 5)
        self.assertEqual(union_area([]), 0)

    def test_roi_clipping(self):
        roi = (2, 2, 8, 8)
        self.assertEqual(clip_box((0, 0, 4, 4), roi), (2, 2, 4, 4))
        self.assertIsNone(clip_box((0, 0, 2, 2), roi))
        self.assertEqual(coverage_percentage([(0, 0, 4, 4), (6, 6, 12, 12)], roi), 22.2)
        self.assertEqual(coverage_percentage([(-500, -500, 500, 500)], roi), 100.0)
        self.assertEqual(coverage_percentage([], roi), 0)
        self.assertIsNone(clip_box((math.nan, 0, 2, 2), roi))

    def test_invalid_roi(self):
        for roi in [(0, 0, 0, 1), (-1, 0, 1, 1), (0, 0, 1, 2), (0, 0, math.nan, 1), (0, 1, 1, 0), (0, 1, 1)]:
            with self.subTest(roi=roi), self.assertRaises(ValueError):
                validate_roi(roi)


class ClassificationTests(unittest.TestCase):
    def test_generic_does_not_invent_labels(self):
        self.assertEqual(classify_label("bottle", "generic"), "litter_candidate")
        self.assertEqual(classify_label("CUP", "generic"), "litter_candidate")
        for name in ("person", "car", "potted plant", "handbag", "sediment", "unknown"):
            self.assertIsNone(classify_label(name, "generic"))
        self.assertEqual(classify_label("SEDIMENT_BUILDUP", "drainage_custom"), "sediment")
        self.assertEqual(classify_label("sampah_plastik", "drainage_custom"), "plastic")
        self.assertIsNone(classify_label("unblocked", "drainage_custom"))

    @patch.object(DrainageDetector, "_annotate", side_effect=lambda frame, metadata: frame.copy())
    def test_real_model_path_is_called(self, _):
        model = FakeModel({0: "bottle", 1: "person", 2: "cup"}, [
            ((0, 0, 70, 100), .8, 0),
            ((20, 0, 100, 100), .9, 2),
            ((0, 0, 100, 100), .99, 1), # ignored unrelated object
            ((0, 0, 90, 90), .2, 0), # ignored confidence below threshold
        ])
        d = DrainageDetector("fake-model.pt", model=model)
        _, meta = d.process_frame(np.zeros((100, 100, 3), dtype=np.uint8))
        self.assertEqual(model.calls, [((100, 100, 3), .5, False)])
        self.assertEqual(meta["coverage_percentage"], 100)
        self.assertEqual(meta["blockage_percentage"], 100)
        self.assertEqual(meta["detections_count"]["litter_candidate"], 2)
        self.assertEqual(meta["detections_count"]["plastic"], 0)
        self.assertFalse(meta["alert"])
        self.assertFalse(meta["metrics_validated"])
        self.assertEqual(meta["model_mode"], "generic")
        self.assertEqual(meta["source"], "live_camera")
        self.assertEqual(len(meta["detections"]), 2)

    @patch.object(DrainageDetector, "_annotate", side_effect=lambda frame, metadata: frame.copy())
    def test_custom_boxes_clipped_to_roi_and_alert_provenance(self, _):
        model = FakeModel(["plastic", "blockage", "person"], [
            ((20, 20, 70, 80), .8, 0),
            ((30, 20, 80, 80), .95, 1),
            ((0, 0, 10, 10), .9, 1), # not in ROI
            ((20, 20, 80, 80), .99, 2), # not domain class
        ])
        frame = np.zeros((100, 100, 3), dtype=np.uint8)
        d = DrainageDetector("custom.pt", model_mode="drainage_custom", model=model, roi=(.2,.2,.8,.8))
        _, live = d.process_frame(frame, source="live_camera")
        _, recorded = d.process_frame(frame, source="recorded_video")
        self.assertEqual(live["coverage_percentage"], 100)
        self.assertEqual(live["detections_count"]["blockage"], 1)
        self.assertEqual(live["detections_count"]["plastic"], 1)
        self.assertTrue(live["review_recommended"])
        self.assertTrue(live["alert"])
        self.assertTrue(recorded["review_recommended"])
        self.assertFalse(recorded["alert"])
        self.assertEqual(recorded["source"], "recorded_video")
        self.assertFalse(live["metrics_validated"])

    @patch.object(DrainageDetector, "_annotate", side_effect=lambda frame, metadata: frame.copy())
    def test_full_frame_custom_model_does_not_alert(self, _):
        model = FakeModel(["blockage"], [((0,0,100,100), .9, 0)])
        d = DrainageDetector("custom.pt", model_mode="drainage_custom", model=model)
        _, meta = d.process_frame(np.zeros((100,100,3), dtype=np.uint8))
        self.assertEqual(meta["coverage_percentage"], 100)
        self.assertFalse(meta["review_recommended"])
        self.assertFalse(meta["alert"])
        self.assertFalse(meta["roi_configured"])

    def test_demo_not_silently_inferred(self):
        d = DrainageDetector(model=FakeModel([], []))
        with self.assertRaises(ValueError):
            d.process_frame(np.zeros((2,2,3), dtype=np.uint8), source="demo")


class CliTests(unittest.TestCase):
    def test_legacy_args_and_explicit_demo(self):
        args = build_parser().parse_args(["0", "CAM-01"])
        self.assertEqual(parse_video_source(args.source), 0)
        self.assertEqual(args.camera_id, "CAM-01")
        self.assertFalse(args.demo)
        self.assertTrue(build_parser().parse_args(["--demo"]).demo)
        self.assertEqual(parse_roi("0.2,0.1,0.8,0.9"), (.2,.1,.8,.9))

    def test_ingest_auth_uses_header(self):
        self.assertNotIn("additional_headers", websocket_options(None))
        opts = websocket_options("test-secret")
        header = opts.get("additional_headers", opts.get("extra_headers"))
        self.assertEqual(header, {"X-DrainWatch-Token": "test-secret"})


if __name__ == "__main__":
    unittest.main()
