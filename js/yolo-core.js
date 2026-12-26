// Browser YOLOX-Tiny inference utilities. Reference architecture and preprocessing:
// https://github.com/Megvii-BaseDetection/YOLOX/tree/main/demo/ONNXRuntime (Apache-2.0).
export const INPUT_SIZE = 416;
export const MODEL_URL = 'https://huggingface.co/hr16/yolox-onnx/resolve/a124b32c3b7c5cebda1c7cd96178f0f9d2050125/yolox_tiny.onnx';
export const MODEL_SHA256 = '427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7';
export const MODEL_BYTES = 20219662;
export const ORT_BASE = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
export const ORT_FALLBACK_BASE = 'https://unpkg.com/onnxruntime-web@1.20.1/dist/';
export const COCO_CLASSES = Object.freeze(['person','bicycle','car','motorcycle','airplane','bus','train','truck','boat','traffic light','fire hydrant','stop sign','parking meter','bench','bird','cat','dog','horse','sheep','cow','elephant','bear','zebra','giraffe','backpack','umbrella','handbag','tie','suitcase','frisbee','skis','snowboard','sports ball','kite','baseball bat','baseball glove','skateboard','surfboard','tennis racket','bottle','wine glass','cup','fork','knife','spoon','bowl','banana','apple','sandwich','orange','broccoli','carrot','hot dog','pizza','donut','cake','chair','couch','potted plant','bed','dining table','toilet','tv','laptop','mouse','remote','keyboard','cell phone','microwave','oven','toaster','sink','refrigerator','book','clock','vase','scissors','teddy bear','hair drier','toothbrush']);
export const EXPECTED_ROWS = [8, 16, 32].reduce((sum, stride) => sum + (INPUT_SIZE / stride) ** 2, 0);
const COLUMNS = 5 + COCO_CLASSES.length;

export function letterboxSize(width, height, size = INPUT_SIZE) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) throw new Error('Dimensi gambar tidak valid.');
  if (!Number.isInteger(size) || size <= 0) throw new Error('Ukuran input model tidak valid.');
  const ratio = Math.min(size / width, size / height);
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

export async function verifyModel(bytes, cryptoImpl = globalThis.crypto, spec = { bytes: MODEL_BYTES, sha256: MODEL_SHA256 }) {
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength !== spec.bytes) throw new Error('Ukuran bobot model tidak sesuai.');
  if (!cryptoImpl?.subtle) throw new Error('Validasi model membutuhkan HTTPS atau localhost.');
  const digest = new Uint8Array(await cryptoImpl.subtle.digest('SHA-256', bytes));
  const hex = [...digest].map(n => n.toString(16).padStart(2, '0')).join('');
  if (hex !== spec.sha256) throw new Error('Checksum bobot model tidak sesuai; inferensi dihentikan.');
  return bytes;
}


// A COCO detection is an object candidate, not proof it is discarded waste.
const GENERAL_CANDIDATE_LABELS = new Set(['bottle', 'cup', 'wine glass', 'bowl']);
export function isGeneralCandidate(detection) { return GENERAL_CANDIDATE_LABELS.has(detection?.label); }

export const GENERAL_MODEL = Object.freeze({
  id: 'general', label: 'YOLOX-Tiny · COCO 80', description: 'Objek umum (80 kelas COCO)',
  inputSize: INPUT_SIZE, pad: 'top-left', normalize: 'bgr255', threshold: 0.3,
  bytes: MODEL_BYTES, sha256: MODEL_SHA256, urls: [MODEL_URL],
  preprocess: rgba => rgbaToBgrChw(rgba, INPUT_SIZE), decode: decodeYolox,
  isCandidate: isGeneralCandidate,
  source: 'https://github.com/Megvii-BaseDetection/YOLOX/tree/main/demo/ONNXRuntime',
  license: 'Apache-2.0'
});

// Exact union of axis-aligned boxes clipped to an explicitly drawn ROI. This
// measures projected image-box coverage only, never a physical blockage ratio.
export function normalizeRoi(a, b, width, height) {
  if (![...a, ...b, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
  const clamp = (n, limit) => Math.min(limit, Math.max(0, n));
  const x1 = clamp(Math.min(a[0], b[0]),width), x2 = clamp(Math.max(a[0],b[0]),width);
  const y1 = clamp(Math.min(a[1], b[1]),height), y2 = clamp(Math.max(a[1],b[1]),height);
  return x2-x1 >= 2 && y2-y1 >= 2 ? [x1,y1,x2,y2] : null;
}
export function inspectRoi(detections, roi, candidate = d => Boolean(d?.candidate)) {
  if (!Array.isArray(roi) || roi.length !== 4 || !roi.every(Number.isFinite) || roi[2] <= roi[0] || roi[3] <= roi[1]) return null;
  const boxes = [];
  for (const d of detections || []) {
    if (!candidate(d) || !Array.isArray(d.box) || d.box.length !== 4 || !d.box.every(Number.isFinite)) continue;
    const b = [Math.max(roi[0],d.box[0]), Math.max(roi[1],d.box[1]), Math.min(roi[2],d.box[2]), Math.min(roi[3],d.box[3])];
    if (b[2] > b[0] && b[3] > b[1]) boxes.push(b);
  }
  const xs = [...new Set(boxes.flatMap(b => [b[0],b[2]]))].sort((a,b)=>a-b);
  let area = 0;
  for (let i=1;i<xs.length;i++) {
    const left = xs[i-1], right = xs[i];
    const intervals = boxes.filter(b=>b[0]<right && b[2]>left).map(b=>[b[1],b[3]]).sort((a,b)=>a[0]-b[0]);
    let covered=0, start=null, end=null;
    for (const [y1,y2] of intervals) {
      if (start===null) {start=y1;end=y2;}
      else if (y1<=end) end=Math.max(end,y2);
      else {covered+=end-start;start=y1;end=y2;}
    }
    if (start!==null) covered+=end-start;
    area+=(right-left)*covered;
  }
  const roiArea=(roi[2]-roi[0])*(roi[3]-roi[1]);
  const cluster = boxes.length ? [Math.min(...boxes.map(b=>b[0])),Math.min(...boxes.map(b=>b[1])),Math.max(...boxes.map(b=>b[2])),Math.max(...boxes.map(b=>b[3]))] : null;
  return {candidateCount:boxes.length, unionArea:area, roiArea, coveragePercent:Math.max(0,Math.min(100,100*area/roiArea)),cluster};
}

// Full-frame plus four crops with ~20% pairwise tile overlap.
export function detailTiles(width,height,enabled=true) {
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<=0||height<=0) throw new Error('Dimensi foto tidak valid.');
  const full={x:0,y:0,width,height};
  if(!enabled || width<128 || height<128)return [full];
  const w=Math.ceil(width/1.8),h=Math.ceil(height/1.8);
  return [full,{x:0,y:0,width:w,height:h},{x:width-w,y:0,width:w,height:h},{x:0,y:height-h,width:w,height:h},{x:width-w,y:height-h,width:w,height:h}];
}
export function mergeTileDetections(detections,maxResults=80) {
  const sorted=[...detections].filter(d=>d?.box?.length===4&&d.box.every(Number.isFinite)&&Number.isFinite(d.score)).sort((a,b)=>b.score-a.score);
  const kept=[];
  for(const d of sorted){
    if(!kept.some(k=>iou(k.box,d.box)>(k.classId===d.classId ? .45 : .90)))kept.push(d);
    if(kept.length>=maxResults)break;
  }
  return kept;
}
