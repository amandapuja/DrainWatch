/** DrainWatch flood-image analysis: pixel geometry, semantic-mask aggregation,
 * and same-plane relative waterline measurement. No remote calls or DOM here. */
export const MAX_ANALYSIS_SIDE = 960;
export const MAX_IMAGE_PIXELS = 25_000_000;
export const WATER_LABELS = new Set(['water', 'river', 'sea', 'lake']);
export const SEGFORMER_MODEL = 'Xenova/segformer-b0-finetuned-ade-512-512';
export const SEGFORMER_REVISION = 'd3e5499fa8701ff0453ca940a8dfeae39b2f1504';
export const SEGFORMER_LICENSE_URL = 'https://github.com/NVlabs/SegFormer/blob/master/LICENSE';
export const SEGFORMER_MODEL_URL = `https://huggingface.co/${SEGFORMER_MODEL}/tree/${SEGFORMER_REVISION}`;

function dimensions(width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0 || width * height > MAX_IMAGE_PIXELS) {
    throw new Error('Ukuran gambar tidak valid atau melebihi 25 megapiksel.');
  }
}
export function fitDimensions(width, height, maxSide = MAX_ANALYSIS_SIDE) {
  dimensions(width, height);
  if (!Number.isInteger(maxSide) || maxSide < 1 || maxSide > MAX_ANALYSIS_SIDE) throw new Error('Ukuran analisis tidak valid.');
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), scale };
}
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function point(p) { return !!p && Number.isFinite(p.x) && Number.isFinite(p.y); }

/** Integer, half-open ROI in working-image pixel coordinates. */
export function normalizeROI(a, b, width, height) {
  dimensions(width, height);
  if (!point(a) || !point(b)) throw new Error('Pilih dua sudut area analisis.');
  const x1 = clamp(Math.floor(Math.min(a.x, b.x)), 0, width);
  const x2 = clamp(Math.ceil(Math.max(a.x, b.x)), 0, width);
  const y1 = clamp(Math.floor(Math.min(a.y, b.y)), 0, height);
  const y2 = clamp(Math.ceil(Math.max(a.y, b.y)), 0, height);
  if (x2 <= x1 || y2 <= y1) throw new Error('Area analisis harus memiliki luas positif.');
  return { x1, y1, x2, y2 };
}
export function fullROI(width, height) {
  dimensions(width, height);
  return { x1: 0, y1: 0, x2: width, y2: height };
}

function validROI(roi, width, height) {
  roi ??= fullROI(width, height);
  const { x1, y1, x2, y2 } = roi;
  if (![x1,y1,x2,y2].every(Number.isInteger) || x1 < 0 || y1 < 0 || x2 > width || y2 > height || x1 >= x2 || y1 >= y2) {
    throw new Error('Area analisis berada di luar gambar.');
  }
  return roi;
}

function validMask(mask, width, height) {
  dimensions(width, height);
  if (!(mask instanceof Uint8Array || mask instanceof Uint8ClampedArray) || mask.length !== width * height) {
    throw new Error('Ukuran mask piksel tidak sesuai gambar.');
  }
}

/** Rasterize polygon using even-odd scanlines. Count pixels by their centers;
 * repeated overlaps are unioned by addPolygon(), never double counted. */
export function polygonMask(vertices, width, height) {
  dimensions(width, height);
  if (!Array.isArray(vertices) || vertices.length < 3 || !vertices.every(point)) throw new Error('Poligon memerlukan setidaknya tiga titik.');
  if (vertices.length > 500) throw new Error('Maksimal 500 titik untuk satu poligon.');
  const mask = new Uint8Array(width * height);
  const minY = clamp(Math.floor(Math.min(...vertices.map(v => v.y))), 0, height);
  const maxY = clamp(Math.ceil(Math.max(...vertices.map(v => v.y))), 0, height);
  for (let y = minY; y < maxY; y++) {
    const scanY = y + 0.5, xs = [];
    for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
      const a = vertices[j], b = vertices[i];
      if ((a.y > scanY) === (b.y > scanY)) continue;
      xs.push(a.x + (scanY - a.y) * (b.x - a.x) / (b.y - a.y));
    }
    xs.sort((a,b) => a-b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      // Half-open interval x >= left and x < right for pixel centers.
      const left = clamp(Math.ceil(xs[i] - 0.5), 0, width);
      const right = clamp(Math.ceil(xs[i + 1] - 0.5), 0, width);
      mask.fill(1, y*width + left, y*width + right);
    }
  }
  return mask;
}
export function addPolygon(mask, vertices, width, height, erase = false) {
  validMask(mask, width, height);
  const polygon = polygonMask(vertices, width, height);
  const merged = new Uint8Array(mask);
  for (let i = 0; i < merged.length; i++) if (polygon[i]) merged[i] = erase ? 0 : 1;
  return merged;
}

/** Combine recognized semantic-class masks. RawImage.data is single-channel,
 * with either 0/1 or 0/255 foreground values. Nearest-neighbor center sampling
 * preserves binary geometry when a model output has a different resolution. */
export function combineSemanticMasks(segments, width, height) {
  dimensions(width, height);
  if (!Array.isArray(segments) || segments.length === 0) throw new Error('Model tidak mengembalikan segmentasi yang valid.');
  const mask = new Uint8Array(width * height), classCounts = new Map();
  for (const item of segments) {
    const label = String(item?.label ?? '').trim().toLowerCase();
    if (!label || !item?.mask) throw new Error('Output kelas segmentasi tidak lengkap.');
    const raw = item.mask;
    const sourceWidth = Number(raw.width), sourceHeight = Number(raw.height);
    const channels = Number(raw.channels ?? 1);
    if (!Number.isInteger(sourceWidth) || !Number.isInteger(sourceHeight) || sourceWidth < 1 || sourceHeight < 1 ||
      !(raw.data instanceof Uint8Array || raw.data instanceof Uint8ClampedArray) || channels !== 1 || raw.data.length !== sourceWidth * sourceHeight) {
      throw new Error('Mask segmentasi tidak berbentuk citra satu kanal yang valid.');
    }
    if (!WATER_LABELS.has(label)) continue;
    let count = 0;
    for (let y = 0; y < height; y++) {
      const sy = Math.min(sourceHeight - 1, Math.floor((y+0.5) * sourceHeight / height));
      for (let x = 0; x < width; x++) {
        const sx = Math.min(sourceWidth - 1, Math.floor((x+0.5) * sourceWidth / width));
        if (raw.data[sy*sourceWidth+sx] > 0) { mask[y*width+x] = 1; count++; }
      }
    }
    classCounts.set(label, (classCounts.get(label) ?? 0) + count);
  }
  return { mask, labels: [...classCounts.keys()].sort(), returnedSegmentCount: segments.length };
}

export function measureMask(mask, width, height, roi = null) {
  validMask(mask, width, height);
  const area = validROI(roi, width, height);
  let candidatePixels = 0, imageCandidatePixels = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) imageCandidatePixels++;
  for (let y = area.y1; y < area.y2; y++) for (let x = area.x1; x < area.x2; x++) if (mask[y*width+x]) candidatePixels++;
  const roiPixels = (area.x2-area.x1)*(area.y2-area.y1), imagePixels = width * height;
  return { candidatePixels, roiPixels, percent: 100*candidatePixels/roiPixels, imageCandidatePixels, imagePixels,
    imagePercent: 100*imageCandidatePixels/imagePixels, roi: { ...area }, width, height };
}

/** Two reference points and a waterline point on the same physical plane.
 * Only interpolation within the calibration span is supported. No arbitrary
 * monoscopic depth, elevation, flow or physical flooded area is inferred. */
export function relativeWaterline({ zero, reference, waterline, knownCm, samePlane }) {
  if (samePlane !== true) throw new Error('Konfirmasi referensi dan garis air berada pada bidang yang sama tanpa distorsi perspektif kuat.');
  if (![zero, reference, waterline].every(point)) throw new Error('Pilih titik nol, titik atas referensi, dan titik garis air.');
  if (!Number.isFinite(knownCm) || knownCm <= 0 || knownCm > 10_000) throw new Error('Tinggi referensi harus berupa angka positif hingga 10.000 cm.');
  const dx = reference.x - zero.x, dy = reference.y - zero.y;
  const refPx = Math.hypot(dx,dy);
  if (refPx < 10) throw new Error('Panjang referensi minimal 10 piksel agar pembacaan tidak terlalu peka.');
  const wx = waterline.x - zero.x, wy = waterline.y - zero.y;
  const fraction = (wx*dx + wy*dy)/(refPx*refPx);
  const offsetPx = Math.abs(wx*dy - wy*dx)/refPx;
  if (offsetPx > Math.max(3,refPx*.10)) throw new Error('Titik garis air harus dekat dengan garis referensi vertikal yang sama.');
  if (fraction < 0 || fraction > 1) throw new Error('Garis air harus berada di antara dua titik kalibrasi. Tidak dilakukan ekstrapolasi.');
  return { relativeCm: knownCm*fraction, knownCm, referencePixels: refPx, measuredPixels: refPx*fraction,
    perpendicularOffsetPixels: offsetPx, method: 'same_plane_linear_interpolation', metricsValidated: false };
}

/** Protect CSV consumers against formula injection from filenames/labels. */
function csvCell(value) {
  if (value === null || value === undefined) return '""';
  let str = String(value);
  if (typeof value === 'string' && /^[\u0000-\u0020]*[=+\-@]/.test(str)) str = `'${str}`;
  return `"${str.replaceAll('"','""')}"`;
}
export function analysisCSV({ fileName, originalWidth, originalHeight, method, model, revision, labels = [], measurement, waterline, generatedAt }) {
  const rows = [['field','value'], ['file',fileName], ['exported_at',generatedAt], ['method',method], ['model',model], ['model_revision',revision],
    ['water_labels',labels.join('|')], ['metrics_validated',false], ['original_width_px',originalWidth], ['original_height_px',originalHeight],
    ['working_width_px',measurement?.width], ['working_height_px',measurement?.height],
    ['roi_x1',measurement?.roi.x1], ['roi_y1',measurement?.roi.y1], ['roi_x2',measurement?.roi.x2], ['roi_y2',measurement?.roi.y2],
    ['candidate_pixels_roi',measurement?.candidatePixels], ['roi_pixels',measurement?.roiPixels], ['candidate_percent_roi',measurement?.percent],
    ['candidate_pixels_image',measurement?.imageCandidatePixels], ['image_pixels',measurement?.imagePixels], ['candidate_percent_image',measurement?.imagePercent],
    ['relative_waterline_cm',waterline?.relativeCm], ['calibration_reference_cm',waterline?.knownCm], ['calibration_reference_px',waterline?.referencePixels],
    ['waterline_method',waterline?.method], ['limitation','Visible working-image pixels only; not physical flood area, depth, flow, safety or validated flood detection.']];
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}
