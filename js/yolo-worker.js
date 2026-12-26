import { INPUT_SIZE, MODEL_URL, ORT_BASE, decodeYolox, rgbaToBgrChw, verifyModel } from './yolo-core.js';

let ort;
let sessionPromise;
function progress(id, message) { self.postMessage({ type: 'progress', id, message }); }

async function getSession(id) {
  if (sessionPromise) return sessionPromise;
  sessionPromise = (async () => {
    progress(id, 'Mengunduh runtime ONNX (versi 1.20.1)…');
    // The image stays in the worker. Only model/runtime assets cross the network.
    ort = await import(ORT_BASE + 'ort.min.mjs');
    ort.env.wasm.wasmPaths = ORT_BASE;
    ort.env.wasm.numThreads = 1;  // No cross-origin isolation or SharedArrayBuffer needed.
    ort.env.wasm.proxy = false;
    progress(id, 'Mengunduh bobot YOLOX-Tiny (20,2 MB)…');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 90_000);
    let bytes;
    try {
      const response = await fetch(MODEL_URL, { signal: controller.signal, credentials: 'omit' });
      if (!response.ok) throw new Error(`Unduhan model gagal (HTTP ${response.status}).`);
      bytes = await response.arrayBuffer();
    } finally { clearTimeout(timer); }
    await verifyModel(bytes);
    progress(id, 'Memuat bobot terverifikasi di WebAssembly…');
    const loaded = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    if (loaded.inputNames.length !== 1 || loaded.outputNames.length !== 1) throw new Error('Antarmuka model tidak sesuai.');
    return loaded;
  })().catch(error => { sessionPromise = undefined; throw error; });
  return sessionPromise;
}

let busy = false;
self.onmessage = async ({ data }) => {
  if (!data || data.type !== 'analyze') return;
  const { id, rgba, width, height, threshold } = data;
  if (busy) { self.postMessage({ type: 'error', id, message: 'Inferensi lain sedang berjalan.' }); return; }
  busy = true;
  let input, result;
  try {
    const session = await getSession(id);
    progress(id, 'YOLOX-Tiny sedang mendeteksi objek secara lokal…');
    const pixels = rgbaToBgrChw(new Uint8ClampedArray(rgba));
    input = new ort.Tensor('float32', pixels, [1, 3, INPUT_SIZE, INPUT_SIZE]);
    const start = performance.now();
    result = await session.run({ [session.inputNames[0]]: input });
    const output = result[session.outputNames[0]];
    const inferenceMs = performance.now() - start;
    const detections = decodeYolox(output.data, output.dims, width, height, threshold);
    self.postMessage({ type: 'result', id, detections, inferenceMs, threshold, model: 'YOLOX-Tiny / COCO 80' });
  } catch (error) {
    self.postMessage({ type: 'error', id, message: error?.message || 'Runtime atau model YOLO tidak tersedia.' });
  } finally {
    input?.dispose?.();
    if (result) Object.values(result).forEach(tensor => tensor?.dispose?.());
    busy = false;
  }
};
