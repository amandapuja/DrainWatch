import { INPUT_SIZE, letterboxSize } from './yolo-core.js';

const MAX_FILE_BYTES = 15 * 1024 * 1024;
const MAX_PREVIEW = 1600;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/avif']);

export function mountYolo(root) {
  if (!root || root.dataset.yoloMounted) return;
  root.dataset.yoloMounted = 'true';
  root.classList.add('yolo-lab');
  root.innerHTML = `
    <div class="yolo-header">
      <div><p class="yolo-eyebrow">Computer vision • inferensi lokal</p>
        <h3>YOLOX Object Detector</h3>
        <p>Model YOLOX-Tiny dengan 80 kelas COCO. Identifikasi hingga 80 kandidat objek umum per gambar atau satu frame kamera, langsung di perangkat.</p></div>
      <div class="yolo-model-tag"><strong>YOLOX-Tiny</strong><span>ONNX Runtime Web 1.20.1<br>416 × 416 · WASM</span></div>
    </div>
    <div class="yolo-grid">
      <div class="yolo-panel yolo-input-panel">
        <div class="yolo-control-row"><label class="yolo-upload">Pilih gambar lokal<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/bmp,image/avif" data-yolo="file"></label>
          <button type="button" data-yolo="camera" class="yolo-secondary">Buka kamera</button>
          <button type="button" data-yolo="capture" class="yolo-secondary" hidden>Ambil frame</button>
          <button type="button" data-yolo="stop" class="yolo-secondary" hidden>Tutup kamera</button></div>
        <div class="yolo-stage">
          <p data-yolo="placeholder">Pilih gambar, gunakan gambar dari analisis banjir, atau ambil frame kamera.</p>
          <canvas data-yolo="canvas" aria-label="Pratinjau gambar dan kotak hasil deteksi" hidden></canvas>
          <video data-yolo="video" autoplay muted playsinline hidden></video>
        </div>
        <p class="yolo-caption" data-yolo="filename">Belum ada gambar.</p>
        <div class="yolo-actions">
          <label>Ambang confidence <output data-yolo="threshold-value">30%</output><input type="range" min="10" max="85" step="5" value="30" data-yolo="threshold"></label>
          <button type="button" data-yolo="analyze" class="yolo-primary" disabled>Jalankan YOLOX</button>
          <button type="button" data-yolo="save" class="yolo-secondary" disabled>Unduh anotasi</button>
        </div>
        <p class="yolo-caption">Inferensi dilakukan hanya saat tombol dijalankan. Unduhan awal model ≈20,2 MB plus runtime WebAssembly; gambar tidak dikirim ke server.</p>
        <p class="yolo-status" data-yolo="status" role="status" aria-live="polite">Siap memilih gambar. Model belum diunduh.</p>
      </div>
      <div class="yolo-panel yolo-result-panel">
        <div class="yolo-metrics"><div><span>Objek terdeteksi</span><strong data-yolo="count">—</strong></div><div><span>Waktu inferensi</span><strong data-yolo="duration">—</strong></div></div>
        <h4>Hasil objek</h4>
        <p class="yolo-caption">Confidence adalah skor gabungan objectness × kelas model, bukan akurasi atau probabilitas banjir.</p>
        <div class="yolo-result-scroll"><table><thead><tr><th scope="col">Kelas COCO</th><th scope="col">Jumlah</th><th scope="col">Skor tertinggi</th></tr></thead><tbody data-yolo="results"><tr><td colspan="3">Belum dianalisis.</td></tr></tbody></table></div>
        <p class="yolo-disclaimer"><strong>Batasan:</strong> model umum ini belum dilatih khusus drainase. Botol, cangkir, dan objek lain bukan bukti adanya sampah, sumbatan, kedalaman air, atau risiko banjir. Tidak ada inferensi sedimentasi maupun keputusan darurat.</p>
        <p class="yolo-caption">Bobot: <a href="https://github.com/Megvii-BaseDetection/YOLOX/tree/main/demo/ONNXRuntime" target="_blank" rel="noopener noreferrer">YOLOX resmi</a> (mirror dipin dan checksum diverifikasi); <a href="https://huggingface.co/hr16/yolox-onnx/tree/a124b32c3b7c5cebda1c7cd96178f0f9d2050125" target="_blank" rel="noopener noreferrer">mirror Apache-2.0</a>. Runtime: <a href="https://onnxruntime.ai/docs/get-started/with-javascript/web.html" target="_blank" rel="noopener noreferrer">ONNX Runtime Web</a>.</p>
      </div>
    </div>`;

  const el = name => root.querySelector(`[data-yolo="${name}"]`);
  const canvas = el('canvas');
  const video = el('video');
  const preview = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  let worker = null, stream = null, job = 0, busy = false, hasSource = false, hasResult = false, timer = null, revision = 0, cameraRevision = 0, sharedSource = false;
  function setStatus(message, kind = '') { el('status').textContent = message; el('status').dataset.kind = kind; }
  function syncControls() {
    el('analyze').disabled = !hasSource || busy || !!stream;
    el('threshold').disabled = busy;
    el('save').disabled = !hasResult || busy || !!stream;
    el('analyze').textContent = busy ? 'Menganalisis…' : 'Jalankan YOLOX';
  }
  function showResultRows(message) {
    const tr = document.createElement('tr'), td = document.createElement('td');
    td.colSpan = 3; td.textContent = message; tr.appendChild(td); el('results').replaceChildren(tr);
  }
  function drawSource() {
    if (!hasSource) return;
    canvas.width = preview.width; canvas.height = preview.height;
    ctx.drawImage(preview, 0, 0);
  }
  function resetResult(message = 'Belum dianalisis.') {
    hasResult = false; el('count').textContent = '—'; el('duration').textContent = '—'; showResultRows(message); drawSource(); syncControls();
  }
  function stopCamera() {
    cameraRevision++;
    if (stream) stream.getTracks().forEach(track => track.stop());
    stream = null; video.srcObject = null; video.hidden = true; el('camera').hidden = false;
    el('capture').hidden = true; el('stop').hidden = true; canvas.hidden = !hasSource;
    el('placeholder').hidden = hasSource;
    syncControls();
  }
  function cancelAnalysis() {
    ++job; clearTimeout(timer);
    if (busy && worker) { worker.terminate(); worker = null; }
    busy = false; syncControls();
  }
  function loadSource(image, width, height, title) {
    const factor = Math.min(1, MAX_PREVIEW / Math.max(width, height));
    preview.width = Math.max(1, Math.round(width * factor)); preview.height = Math.max(1, Math.round(height * factor));
    const pctx = preview.getContext('2d'); pctx.fillStyle = '#ffffff'; pctx.fillRect(0, 0, preview.width, preview.height);
    pctx.drawImage(image, 0, 0, preview.width, preview.height);
    hasSource = true; canvas.hidden = false; el('placeholder').hidden = true; video.hidden = true;
    el('filename').textContent = `${title} · ${width} × ${height} px`;
    resetResult(); setStatus('Gambar siap. Tekan Jalankan YOLOX untuk memulai inferensi.');
  }
  async function loadFile(file, prefix = '') {
    if (!file) return;
    sharedSource = Boolean(prefix);
    const rev = ++revision; cancelAnalysis(); stopCamera(); hasSource = false; canvas.hidden = true; el('placeholder').hidden = false;
    resetResult(); el('filename').textContent = 'Memuat gambar…';
    if (!(file instanceof Blob) || file.size > MAX_FILE_BYTES || (file.type && !ALLOWED_TYPES.has(file.type))) {
      el('filename').textContent = 'Gambar ditolak.'; setStatus('Gunakan JPG, PNG, WebP, GIF, BMP, atau AVIF maksimum 15 MB.', 'error'); return;
    }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image(); img.src = url;
      await img.decode();
      if (rev !== revision) return;
      if (!img.naturalWidth || !img.naturalHeight) throw new Error('Dimensi gambar tidak dapat dibaca.');
      loadSource(img, img.naturalWidth, img.naturalHeight, `${prefix}${file.name || 'Gambar lokal'}`);
    } catch {
      if (rev === revision) { el('filename').textContent = 'Gambar tidak tersedia.'; setStatus('Gambar tidak dapat didekode. Pilih berkas gambar lain.', 'error'); }
    } finally { URL.revokeObjectURL(url); }
  }
  function onImage(event) { if (event.detail?.file) loadFile(event.detail.file, 'Dari analisis citra: '); }
  document.addEventListener('drainwatch:image', onImage);
  document.addEventListener('drainwatch:view', event => {
    if (event.detail?.view !== 'yolo' && (stream || el('camera').disabled)) {
      stopCamera(); setStatus(hasSource ? 'Kamera ditutup karena pindah halaman. Gambar sebelumnya tersedia.' : 'Kamera ditutup karena pindah halaman.');
    }
  });
  document.addEventListener('drainwatch:image-reset', () => {
    if (!sharedSource) return;
    ++revision; sharedSource = false; cancelAnalysis(); stopCamera(); hasSource = false;
    canvas.hidden = true; el('placeholder').hidden = false; el('filename').textContent = 'Belum ada gambar.';
    resetResult(); setStatus('Gambar bersama telah dihapus. Pilih gambar baru.');
  });
  el('file').addEventListener('change', event => loadFile(event.target.files?.[0]));
  el('threshold').addEventListener('input', () => { el('threshold-value').textContent = `${el('threshold').value}%`; resetResult('Ambang diubah; jalankan kembali inferensi.'); });
  el('camera').addEventListener('click', async () => {
    if (!navigator.mediaDevices?.getUserMedia) { setStatus('Kamera membutuhkan HTTPS atau localhost dan izin browser. Gambar lokal tetap tersedia.', 'error'); return; }
    cancelAnalysis(); ++revision; const rev = ++cameraRevision;
    el('camera').disabled = true;
    try {
      const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      if (rev !== cameraRevision) { media.getTracks().forEach(t => t.stop()); return; }
      stream = media; video.srcObject = media; video.hidden = false; canvas.hidden = true; el('placeholder').hidden = true;
      el('camera').hidden = true; el('capture').hidden = false; el('stop').hidden = false;
      await video.play(); if (rev === cameraRevision) setStatus('Kamera lokal aktif. Ambil satu frame untuk dianalisis.');
    } catch { if (rev === cameraRevision) { stopCamera(); setStatus('Kamera tidak tersedia atau izin ditolak. Gunakan gambar lokal.', 'error'); } }
    finally { el('camera').disabled = false; syncControls(); }
  });
  el('stop').addEventListener('click', () => { stopCamera(); setStatus(hasSource ? 'Kamera ditutup. Gambar sebelumnya tersedia.' : 'Kamera ditutup.'); });
  el('capture').addEventListener('click', () => {
    if (!video.videoWidth || !video.videoHeight) { setStatus('Tunggu sampai frame kamera siap.', 'error'); return; }
    ++revision; sharedSource = false; loadSource(video, video.videoWidth, video.videoHeight, 'Frame kamera lokal'); stopCamera();
  });
  function drawDetections(detections) {
    drawSource(); const scale = Math.max(1, canvas.width / 700); ctx.lineWidth = 2.5 * scale;
    ctx.font = `600 ${13 * scale}px system-ui, sans-serif`; ctx.textBaseline = 'top';
    const colors = ['#136f5a','#d76d31','#2556c6','#8c477a'];
    for (const d of detections) {
      const [x1, y1, x2, y2] = d.box; const color = colors[d.classId % colors.length];
      ctx.strokeStyle = color; ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
      const label = `${d.label} ${Math.round(d.score * 100)}%`; const w = ctx.measureText(label).width + 8 * scale; const h = 19 * scale;
      const tx = Math.max(0, Math.min(x1, canvas.width - w)); const ty = y1 > h ? y1 - h : Math.min(y1, canvas.height - h);
      ctx.fillStyle = color; ctx.fillRect(tx, ty, w, h); ctx.fillStyle = '#ffffff'; ctx.fillText(label, tx + 4 * scale, ty + 2 * scale);
    }
  }
  function renderResults(detections, inferenceMs) {
    drawDetections(detections); el('count').textContent = String(detections.length); el('duration').textContent = `${Math.round(inferenceMs)} ms`;
    const classes = new Map(); for (const d of detections) { const item = classes.get(d.label) || { count: 0, score: 0 }; item.count++; item.score = Math.max(item.score, d.score); classes.set(d.label, item); }
    if (!classes.size) showResultRows('Tidak ada objek COCO melewati ambang. Ini bukan bukti drainase aman.');
    else {
      const rows = [...classes.entries()].map(([label, item]) => { const tr = document.createElement('tr'); for (const value of [label, String(item.count), `${Math.round(item.score * 100)}%`]) { const td = document.createElement('td'); td.textContent = value; tr.appendChild(td); } return tr; });
      el('results').replaceChildren(...rows);
    }
    hasResult = true;
    setStatus(`Inferensi YOLOX selesai: ${detections.length} kandidat objek COCO. Waktu proses model dihitung tanpa unduhan.`, 'success');
  }
  function failAnalysis(message) {
    clearTimeout(timer); busy = false; resetResult('Model tidak tersedia; tidak ada hasil deteksi.'); setStatus(message, 'error');
  }
  function createWorker() {
    const w = new Worker(new URL('./yolo-worker.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data }) => {
      if (w !== worker || data.id !== job) return;
      if (data.type === 'progress') { setStatus(data.message); return; }
      clearTimeout(timer); busy = false;
      if (data.type === 'result') { renderResults(data.detections, data.inferenceMs); syncControls(); }
      else if (data.type === 'error') failAnalysis(`YOLOX tidak tersedia: ${data.message}. Tidak ada hasil simulasi.`);
    };
    w.onerror = () => { if (w === worker) { w.terminate(); worker = null; failAnalysis('Worker YOLOX tidak dapat berjalan di browser ini. Coba browser terbaru dengan WebAssembly.'); } };
    return w;
  }
  el('analyze').addEventListener('click', () => {
    if (!hasSource || busy || stream) return;
    if (!window.Worker || !window.WebAssembly) { failAnalysis('Browser tidak mendukung Worker atau WebAssembly.'); return; }
    resetResult('Inferensi sedang berjalan…'); busy = true; syncControls(); setStatus('Menyiapkan gambar untuk YOLOX…');
    const id = ++job;
    try {
      if (!worker) worker = createWorker();
      const input = document.createElement('canvas'); input.width = INPUT_SIZE; input.height = INPUT_SIZE;
      const ictx = input.getContext('2d', { willReadFrequently: true }); ictx.fillStyle = 'rgb(114,114,114)'; ictx.fillRect(0, 0, INPUT_SIZE, INPUT_SIZE);
      const box = letterboxSize(preview.width, preview.height); ictx.drawImage(preview, 0, 0, box.width, box.height);
      const rgba = ictx.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data.buffer;
      worker.postMessage({ type: 'analyze', id, rgba, width: preview.width, height: preview.height, threshold: Number(el('threshold').value) / 100 }, [rgba]);
      timer = setTimeout(() => { if (busy && job === id) { worker?.terminate(); worker = null; failAnalysis('YOLOX tidak selesai dalam 120 detik. Periksa koneksi unduhan model atau coba kembali.'); } }, 120_000);
    } catch { failAnalysis('Worker atau tensor gambar tidak dapat disiapkan.'); }
  });
  el('save').addEventListener('click', () => {
    if (!hasResult) return;
    canvas.toBlob(blob => { if (!blob) return; const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'drainwatch-yolox-anotasi.png'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); });
  });
  window.addEventListener('pagehide', () => { stopCamera(); ++job; worker?.terminate(); worker = null; busy = false; clearTimeout(timer); syncControls(); });
  syncControls();
}

if (typeof document !== 'undefined') {
  const init = () => mountYolo(document.getElementById('yolo-workspace'));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
}
