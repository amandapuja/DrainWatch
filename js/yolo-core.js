// Browser YOLOX-Tiny inference utilities. Reference architecture and preprocessing:
// https://github.com/Megvii-BaseDetection/YOLOX/tree/main/demo/ONNXRuntime (Apache-2.0).
export const INPUT_SIZE = 416;
export const MODEL_URL = 'https://huggingface.co/hr16/yolox-onnx/resolve/a124b32c3b7c5cebda1c7cd96178f0f9d2050125/yolox_tiny.onnx';
export const MODEL_SHA256 = '427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7';
export const MODEL_BYTES = 20219662;
export const ORT_BASE = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
export const COCO_CLASSES = Object.freeze(['person','bicycle','car','motorcycle','airplane','bus','train','truck','boat','traffic light','fire hydrant','stop sign','parking meter','bench','bird','cat','dog','horse','sheep','cow','elephant','bear','zebra','giraffe','backpack','umbrella','handbag','tie','suitcase','frisbee','skis','snowboard','sports ball','kite','baseball bat','baseball glove','skateboard','surfboard','tennis racket','bottle','wine glass','cup','fork','knife','spoon','bowl','banana','apple','sandwich','orange','broccoli','carrot','hot dog','pizza','donut','cake','chair','couch','potted plant','bed','dining table','toilet','tv','laptop','mouse','remote','keyboard','cell phone','microwave','oven','toaster','sink','refrigerator','book','clock','vase','scissors','teddy bear','hair drier','toothbrush']);
export const EXPECTED_ROWS = [8, 16, 32].reduce((sum, stride) => sum + (INPUT_SIZE / stride) ** 2, 0);
const COLUMNS = 5 + COCO_CLASSES.length;

export function letterboxSize(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new Error('Dimensi gambar tidak valid.');
  const ratio = Math.min(INPUT_SIZE / width, INPUT_SIZE / height);
  return { ratio, width: Math.max(1, Math.floor(width * ratio)), height: Math.max(1, Math.floor(height * ratio)) };
}

// YOLOX official non-legacy export takes BGR CHW Float32 values in [0,255] (not /255).
export function rgbaToBgrChw(rgba, size = INPUT_SIZE) {
  const pixels = size * size;
  if (!(rgba instanceof Uint8Array || rgba instanceof Uint8ClampedArray) || rgba.length !== pixels * 4) throw new Error('Tensor gambar tidak valid.');
  const tensor = new Float32Array(pixels * 3);
  for (let i = 0; i < pixels; i++) {
    tensor[i] = rgba[i * 4 + 2];
    tensor[i + pixels] = rgba[i * 4 + 1];
    tensor[i + pixels * 2] = rgba[i * 4];
  }
  return tensor;
}

function iou(a, b) {
  const overlap = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const areaA = (a[2] - a[0]) * (a[3] - a[1]);
  const areaB = (b[2] - b[0]) * (b[3] - b[1]);
  return overlap / (areaA + areaB - overlap || 1);
}

// Official YOLOX demo uses class-agnostic suppression to avoid counting the same object twice.
export function suppressOverlaps(detections, nmsThreshold = 0.45, maxResults = 80) {
  const sorted = [...detections].sort((a, b) => b.score - a.score).slice(0, 500);
  const kept = [];
  for (const d of sorted) {
    if (!kept.some(k => iou(k.box, d.box) > nmsThreshold)) kept.push(d);
    if (kept.length >= maxResults) break;
  }
  return kept;
}

// This pinned model produces raw grid predictions [1,3549,85]. Decode each stride,
// multiply objectness × best class score, undo top-left padding, clip, then NMS.
export function decodeYolox(output, dims, imageWidth, imageHeight, threshold = 0.3) {
  if (!Array.isArray(dims) || dims.length !== 3 || dims[0] !== 1 || dims[1] !== EXPECTED_ROWS || dims[2] !== COLUMNS || output.length !== EXPECTED_ROWS * COLUMNS) {
    throw new Error('Bentuk keluaran YOLOX tidak sesuai model yang dipin.');
  }
  if (!Number.isFinite(threshold) || threshold < 0.05 || threshold > 0.95) throw new Error('Ambang confidence tidak valid.');
  const { ratio } = letterboxSize(imageWidth, imageHeight);
  let row = 0;
  const detections = [];
  for (const stride of [8, 16, 32]) {
    const size = INPUT_SIZE / stride;
    for (let gy = 0; gy < size; gy++) for (let gx = 0; gx < size; gx++, row++) {
      const o = row * COLUMNS;
      const objectness = output[o + 4];
      if (!Number.isFinite(objectness) || objectness < threshold || objectness > 1) continue;
      let classId = -1, classScore = 0;
      for (let c = 0; c < COCO_CLASSES.length; c++) {
        const p = output[o + 5 + c];
        if (Number.isFinite(p) && p <= 1 && p > classScore) { classScore = p; classId = c; }
      }
      const score = objectness * classScore;
      if (classId < 0 || score < threshold) continue;
      const cx = (output[o] + gx) * stride;
      const cy = (output[o + 1] + gy) * stride;
      const w = Math.exp(output[o + 2]) * stride;
      const h = Math.exp(output[o + 3]) * stride;
      if (![cx, cy, w, h].every(Number.isFinite) || w <= 0 || h <= 0) continue;
      const x1 = Math.max(0, Math.min(imageWidth, (cx - w / 2) / ratio));
      const y1 = Math.max(0, Math.min(imageHeight, (cy - h / 2) / ratio));
      const x2 = Math.max(0, Math.min(imageWidth, (cx + w / 2) / ratio));
      const y2 = Math.max(0, Math.min(imageHeight, (cy + h / 2) / ratio));
      if (x2 - x1 < 1 || y2 - y1 < 1) continue;
      detections.push({ classId, label: COCO_CLASSES[classId], score, box: [x1, y1, x2, y2] });
    }
  }
  return suppressOverlaps(detections);
}

export async function verifyModel(bytes, cryptoImpl = globalThis.crypto) {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== MODEL_BYTES) throw new Error('Ukuran bobot model tidak sesuai.');
  if (!cryptoImpl?.subtle) throw new Error('Validasi model membutuhkan HTTPS atau localhost.');
  const digest = new Uint8Array(await cryptoImpl.subtle.digest('SHA-256', bytes));
  const hex = [...digest].map(n => n.toString(16).padStart(2, '0')).join('');
  if (hex !== MODEL_SHA256) throw new Error('Checksum bobot model tidak sesuai; inferensi dihentikan.');
  return bytes;
}
