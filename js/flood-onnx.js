import { SEGFORMER_MODEL, SEGFORMER_REVISION, combineSemanticMasks } from './flood-core.js';

const root = 'https://huggingface.co/' + SEGFORMER_MODEL + '/resolve/';
const file = '/onnx/model_quantized.onnx';
export const modelURL = root + SEGFORMER_REVISION + file;
const digest = '9a98d6daf3d926869ab8cc4c2ed7374a2bc23b889bb7ca3b0915d15e3c4756bb';
const side = 512;
const water = new Map([[21,'water'], [26,'sea'], [60,'river'], [128,'lake']]);

// SegFormer ADE20K preprocessor_config.json: RGB, ImageNet normalization, NCHW.
export function normalizeRGB(rgba) {
  const pixels = side * side;
  const result = new Float32Array(3 * pixels);
  for (let i = 0; i < pixels; i++) {
    result[i] = (rgba[4*i] / 255 - 0.485) / 0.229;
    result[pixels+i] = (rgba[4*i+1] / 255 - 0.456) / 0.224;
    result[2*pixels+i] = (rgba[4*i+2] / 255 - 0.406) / 0.225;
  }
  return result;
}

export function decodeLogits({data, dims}, width, height) {
  const [batch, classes, h, w] = dims;
  const n = h*w;
  if (dims.length !== 4 || batch !== 1 || classes !== 150 || !n || n*classes !== data.length)
    throw Error('Output SegFormer tidak sesuai.');
  const winners = new Uint8Array(n);
  for (let i = 0; i < data.length; i++) {
    if (!Number.isFinite(data[i])) throw Error('Skor model tidak valid.');
    const p = i % n;
    if (data[i] > data[winners[p]*n+p]) winners[p] = Math.floor(i/n);
  }
  const seen = new Set(winners);
  const segments = [];
  for (const [id, label] of water) {
    if (seen.has(id)) segments.push({label, mask: {
      width:w, height:h, channels:1, data:winners.map(v => Number(v === id))
    }});
  }
  const result = segments.length ? combineSemanticMasks(segments, width, height)
    : {mask:new Uint8Array(width*height), labels:[]};
  return {...result, returnedSegmentCount:seen.size};
}

async function verified(buffer) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  if (Array.from(bytes, x => x.toString(16).padStart(2,'0')).join('') !== digest)
    throw Error('Berkas model tidak cocok dengan versi q8.');
  return new Uint8Array(buffer);
}

async function weights(local) {
  if (local) {
    if (local.size > 5000000) throw Error('Pilih model q8 berukuran 4,42 MB.');
    return verified(await local.arrayBuffer());
  }
  // Some networks cache expired redirects. Accept only the pinned bytes.
  for (const url of [modelURL, root + 'main' + file + '?download=true']) {
    try {
      const response = await fetch(url, {signal:AbortSignal.timeout(30000)});
      if (response.ok) return await verified(await response.arrayBuffer());
    } catch (error) { console.warn('SegFormer download', error); }
  }
  throw Error('Unduhan model gagal. Periksa internet atau impor model q8 dari tautan di bawah.');
}

let pending;
export function loadSegmenter(local) {
  if (!pending) pending = (async () => {
    const bytes = await weights(local);
    const vendor = new URL('./vendor/ort/', import.meta.url).href;
    const cdn = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
    let path = vendor;
    const ort = await import(vendor + 'ort.min.mjs').catch(() => {
      path = cdn;
      return import(cdn + 'ort.min.mjs');
    });
    ort.env.wasm.wasmPaths = path;
    ort.env.wasm.numThreads = 1;
    const session = await ort.InferenceSession.create(bytes, {executionProviders:['wasm']});
    return async source => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = side;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(source, 0, 0, side, side);
      const rgb = normalizeRGB(ctx.getImageData(0,0,side,side).data);
      const input = new ort.Tensor('float32', rgb, [1,3,side,side]);
      const {width, height} = source;
      const outputs = await session.run({[session.inputNames[0]]:input});
      return decodeLogits(outputs[session.outputNames[0]], width, height);
    };
  })().catch(error => { pending = null; throw error; });
  return pending;
}
