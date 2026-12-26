# DrainWatch Computer Vision Worker

The worker performs actual Ultralytics YOLO inference on an operator's camera or video file, forwards annotated JPEG frames over the backend's `/ws/cv_ingest`, and reports **visual candidate bounding-box coverage** in a configured drainage region (ROI). It is not a calibrated blockage, water-level, or flood-risk measurement. It is not an emergency-warning system.

## Installation

From the repository root:

```bash
python -m pip install -r cv_engine/requirements.txt
```

Start the FastAPI backend first. For remote/Docker ingress, configure the same `CV_INGEST_TOKEN` in the backend and worker, via your environment/secret manager; it is sent in the `X-DrainWatch-Token` header, not a URL. Use `wss://` when transmitting outside the local machine. Never commit tokens or credentials. Only install model weights from a source you trust; no weights or training dataset are distributed here.

## Modes

### 1. Camera with pretrained YOLO (general object candidates)

```bash
python -m cv_engine.stream_worker 0 CAM-01 --model yolov8n.pt
```

The model may download the default pretrained weights on first launch. A local camera index is a live source; a file is recorded. For a verified live RTSP/network camera you can explicitly set `--source-kind live_camera`, and use an authenticated `wss://` backend as appropriate. Only the generic labels **bottle**, **cup**, and **can** are counted as `litter_candidate`; this does not establish the object's material, whether it is litter, or if water flow is obstructed. Unrelated detections (person, vehicle, furniture, etc.) are ignored. Generic mode does not emit the review alert.

### 2. Custom drainage model and region calibration

```bash
python -m cv_engine.stream_worker 0 CAM-01 \
    --model /path/to/trusted-drainage-model.pt --model-mode drainage_custom \
    --roi 0.15,0.25,0.90,0.95 --confidence 0.5 --review-threshold 60
```

On Windows PowerShell, run the command on one line (or use PowerShell backticks for line continuation). Supply a locally available model actually trained for the drainage labels; the mode declaration does not independently validate its training. The ROI values are `x1,y1,x2,y2`, normalized to `[0,1]`, and should be configured for the drain's visible surface. The rectangle is drawn on the feed. Custom classes recognized include `plastic`, `debris`, `sediment`, `blockage`, and exact supported synonyms such as `sampah_plastik`, `organic_debris`, `sediment_buildup`, and `sumbatan`. All other labels are ignored. Review thresholds are operator-configurable and unvalidated: the worker only sets a live manual-review flag when the declared custom model, explicitly configured ROI, and threshold all apply; do not automate a pump or evacuation from this flag. Recorded video can indicate review but never a live alert.

### 3. Recorded evaluation

```bash
python -m cv_engine.stream_worker ./sample-drain.mp4 CAM-TEST --source-kind recorded_video
```

Use `--loop-video` to intentionally repeat recorded footage; its provenance stays recorded. By default the worker finishes at end of file. A regular local recording cannot be labeled as live footage. An unavailable camera is retried; no synthetic replacement is sent automatically.

### 4. Explicit synthetic demonstration (no model/physical camera)

```bash
python -m cv_engine.stream_worker --demo --fps 10
```

This produces deterministic synthetic animation labeled `SYNTHETIC DEMO - NOT LIVE`, shows generated-shape coverage, and sends no YOLO detections, no confidence scores and no alerts. This mode is appropriate to test the dashboard and WebSocket connection only.

Options: `--backend`, `--fps`, `--quality`, `--source-kind`, `--model`, `--model-mode`, `--confidence`, `--roi`, `--review-threshold`. `--help` shows all options. The worker retries the WebSocket and live camera on connectivity loss, releases the capture at shutdown, bounds the encoded JPEG to 1,000,000 base64 characters, and reports actual frame throughput, measured inference time and actual JPEG quality.

## Wire format and interpretation

Existing fields `camera_id`, `timestamp` (Unix seconds), `fps`, `frame_base64`, `blockage_percentage`, `detections_count`, `detections`, and `alert` are preserved. New fields:

| Field | Meaning |
|---|---|
| `source` | `live_camera`, `recorded_video`, or `demo` |
| `model`, `model_mode` | Weight basename and `generic`, `drainage_custom`, or `demo` |
| `estimate` | `bbox_union_roi_proxy` or `synthetic_demo` |
| `coverage_percentage` | Union of detected candidate bounding boxes clipped to ROI, divided by ROI area; overlap is not double-counted |
| `blockage_percentage` | Deprecated compatibility alias for visual coverage only, **not physical blockage** |
| `metrics_validated` | `false` until real validation is supplied (not a hardcoded accuracy number) |
| `roi`, `roi_configured` | Normalized ROI coordinates and whether explicitly set |
| `detections` | Recognized boxes intersecting the ROI, `class_name`, original `raw_label`, and actual model confidence. For demo, always empty. |
| `review_recommended`, `alert` | Unvalidated manual-inspection heuristic; only `alert` requires live provenance |
| `inference_ms`, `jpeg_quality` | Measured inference duration (null for demo), actual JPEG quality |
| `frame_size`, `inference_size` | `[width,height]` of transmitted frame and original inference frame; bounding boxes refer to inference size |

The default ROI is full-frame so generic coverage can be demonstrated but does not qualify for live-review alerts. A box can cover background, perspective distortion can be substantial, and overlapping boxes may not correspond to actual blocked cross-sectional area. Field calibration, domain-labeled ground truth, a held-out test set, calibrated geometry and water/flow sensors are necessary before presenting quantitative physical blockage performance. A confidence score is not an accuracy or flood probability.

## Tests

```bash
python -m unittest discover -s cv_engine/tests -v
```

Core tests use injectable fake model output and exact analytical geometry (no hardware or external weights). When OpenCV is installed, integration tests additionally encode/decode a real synthetic JPEG, run a local WebSocket receiver, and verify the worker's provenance and authorization header. These are software tests, not drainage-detection accuracy or physical field trials. Real YOLO inference, camera permissions, network/RTSP reliability, and field accuracy require operator testing with actual equipment and model weights.
