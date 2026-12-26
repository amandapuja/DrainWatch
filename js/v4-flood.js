import {
  fitDimensions, fullROI, normalizeROI, addPolygon, combineSemanticMasks, measureMask,
  relativeWaterline, analysisCSV, SEGFORMER_MODEL, SEGFORMER_REVISION, SEGFORMER_MODEL_URL,
  SEGFORMER_LICENSE_URL,
} from './flood-core.js';

const LIBRARY_URL = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg','image/png','image/webp','image/bmp']);
const MODE_LABELS = {
  add: 'Klik minimal tiga titik mengelilingi area air, lalu tekan Tutup poligon.',
  erase: 'Klik minimal tiga titik mengelilingi area yang ingin dihapus, lalu tekan Tutup poligon.',
  roi: 'Klik dua sudut berlawanan untuk menentukan area analisis (ROI).',
  calibration: 'Klik titik nol referensi, titik atas (tinggi diketahui), kemudian titik garis air di dekat garis yang sama.',
};

let segmenterPromise = null;
async function getSegmenter(progress) {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      const { pipeline, RawImage, env } = await import(LIBRARY_URL);
      env.allowLocalModels = false;
      env.useBrowserCache = true;
      // Single-thread WASM is compatible with non-cross-origin-isolated hosting.
      if (env.backends?.onnx?.wasm) env.backends.onnx.wasm.numThreads = 1;
      const segmenter = await pipeline('image-segmentation', SEGFORMER_MODEL, {
        revision: SEGFORMER_REVISION, dtype: 'q8', device: 'wasm', progress_callback: progress,
      });
      return { segmenter, RawImage };
    })().catch(error => { segmenterPromise = null; throw error; });
  }
  return segmenterPromise;
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

async function decodePhoto(file) {
  if (!(file instanceof Blob) || !ALLOWED_TYPES.has(file.type)) throw new Error('Gunakan foto JPEG, PNG, WebP atau BMP.');
  if (file.size <= 0 || file.size > MAX_FILE_BYTES) throw new Error('Berkas harus berukuran maksimal 15 MB.');
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { image: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    } catch { /* try same local file with HTMLImageElement */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image(); image.src = url; await image.decode();
    return { image, width: image.naturalWidth, height: image.naturalHeight, release: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url); throw new Error('Foto tidak dapat dibaca. Pastikan berkas gambar valid.');
  }
}

const num = (n, digits=1) => Number(n).toLocaleString('id-ID', { maximumFractionDigits: digits, minimumFractionDigits: digits });
const count = n => Number(n).toLocaleString('id-ID');
const between = (v, min, max) => Math.max(min, Math.min(max, v));

export function mountFloodLab(container) {
  if (!container || container.dataset.floodMounted === 'true') return;
  container.dataset.floodMounted = 'true';
  container.innerHTML = `
    <article class="dwf-lab" aria-labelledby="dwf-title">
      <div class="dwf-lab-head">
        <div><span class="dwf-kicker">LABORATORIUM CITRA / 01</span><h2 id="dwf-title">Analisis foto genangan</h2><p>Ukur luas kandidat air yang terlihat dalam piksel gambar. Foto diproses secara lokal di perangkat.</p></div>
        <span class="dwf-tag">BUKAN PERINGATAN RESMI</span>
      </div>
      <div class="dwf-upload"><label for="dwf-file"><strong>Pilih foto lapangan</strong><small>JPEG, PNG, WebP, BMP • hingga 15 MB • maksimal 25 MP</small></label><input id="dwf-file" type="file" accept="image/jpeg,image/png,image/webp,image/bmp"><button type="button" id="dwf-reset" class="dwf-secondary">Reset foto</button></div>
      <p id="dwf-photo-info" class="dwf-note">Belum ada foto. Unggah foto genangan dari sudut yang jelas.</p>
      <div id="dwf-status" class="dwf-status" role="status" aria-live="polite">Siap menerima foto.</div>
      <div class="dwf-grid">
        <div class="dwf-image-column">
          <div id="dwf-stage" class="dwf-stage">
            <div id="dwf-placeholder" class="dwf-placeholder"><span>01</span><strong>Ruang analisis foto</strong><p>Unggah foto untuk menampilkan mask area, ROI, dan titik pengukuran.</p></div>
            <canvas id="dwf-canvas" width="1" height="1" hidden tabindex="0" aria-label="Foto dengan anotasi. Gunakan tombol panah untuk menggeser titik pilihan, Enter untuk menetapkan titik.">Pratinjau foto memerlukan dukungan Canvas.</canvas>
          </div>
          <p class="dwf-note" id="dwf-instructions">Anotasi: gunakan klik/tap pada foto. Keyboard: fokuskan foto, gerakkan kursor dengan panah, tekan Enter untuk menetapkan titik.</p>
          <div class="dwf-controls" role="group" aria-label="Alat anotasi foto">
            <button type="button" data-dwf-mode="add" class="dwf-secondary">Tandai area air</button><button type="button" data-dwf-mode="erase" class="dwf-secondary">Hapus area</button>
            <button type="button" data-dwf-mode="roi" class="dwf-secondary">Pilih ROI</button><button type="button" data-dwf-mode="calibration" class="dwf-secondary">Kalibrasi tinggi</button>
            <button type="button" id="dwf-close-poly" class="dwf-primary">Tutup poligon</button><button type="button" id="dwf-undo" class="dwf-secondary">Batalkan titik</button><button type="button" id="dwf-reset-roi" class="dwf-secondary">ROI seluruh foto</button><button type="button" id="dwf-clear-manual" class="dwf-secondary">Hapus anotasi manual</button>
          </div>
          <p id="dwf-mode-info" class="dwf-mode" role="status" aria-live="polite">Pilih alat analisis setelah memuat foto.</p>
        </div>
        <div class="dwf-result-column">
          <section class="dwf-panel" aria-labelledby="dwf-model-title">
            <h3 id="dwf-model-title">Segmentasi AI <span class="dwf-small-tag">RISET</span></h3><p>SegFormer ADE20K, model segmentasi umum. Mask kelas 128 × 128 diperbesar ke resolusi analisis (nearest-neighbor). Mendeteksi kandidat <em>water, river, sea, lake</em>; bukan model banjir terkalibrasi.</p>
            <label class="dwf-check"><input id="dwf-research" type="checkbox"> Saya menggunakan model untuk riset/evaluasi nonkomersial. Unduhan model dan runtime memerlukan internet pada penggunaan awal; foto tidak dikirim.</label>
            <p class="dwf-note"><a href="${SEGFORMER_MODEL_URL}" target="_blank" rel="noopener noreferrer">Model &amp; revisi</a> · <a href="${SEGFORMER_LICENSE_URL}" target="_blank" rel="noopener noreferrer">Lisensi NVIDIA</a></p>
            <button type="button" id="dwf-ai" class="dwf-primary">Jalankan segmentasi AI</button>
            <p id="dwf-model-status" class="dwf-note" role="status" aria-live="polite">Model belum dimuat. Anotasi manual selalu tersedia.</p>
          </section>
          <section class="dwf-panel" aria-labelledby="dwf-pixel-title">
            <div class="dwf-label-row"><h3 id="dwf-pixel-title">Luas kandidat terlihat</h3><label for="dwf-method" class="dwf-sr">Metode hasil</label><select id="dwf-method"><option value="manual">Anotasi manual</option><option value="semantic" disabled>AI SegFormer</option></select></div>
            <div class="dwf-stat-grid"><div class="dwf-stat"><small>Dalam ROI</small><strong id="dwf-roi-percent">—</strong><span id="dwf-roi-count">Belum diukur</span></div><div class="dwf-stat"><small>Seluruh foto</small><strong id="dwf-img-percent">—</strong><span id="dwf-img-count">Belum diukur</span></div></div>
            <p id="dwf-provenance" class="dwf-note">Belum ada hasil. Angka dihitung dari mask piksel pada resolusi analisis, bukan luas fisik (m²).</p>
          </section>
          <section class="dwf-panel" aria-labelledby="dwf-calibration-title"><h3 id="dwf-calibration-title">Garis air relatif <span class="dwf-small-tag">OPSIONAL</span></h3><p>Gunakan referensi vertikal dengan tinggi diketahui dan titik garis air pada referensi tersebut; hasil bukan kedalaman banjir.</p>
            <label for="dwf-known" class="dwf-input-label">Tinggi referensi (cm)</label><input id="dwf-known" type="number" min="0.01" max="10000" step="any" placeholder="Contoh: 100"><label class="dwf-check"><input id="dwf-plane" type="checkbox"> Referensi dan garis air berada pada bidang yang sama, tanpa distorsi perspektif kuat.</label>
            <button type="button" id="dwf-measure" class="dwf-primary">Hitung tinggi relatif</button><button type="button" id="dwf-reset-cal" class="dwf-secondary">Reset titik</button><strong id="dwf-height" class="dwf-height">—</strong><p id="dwf-calibration-info" class="dwf-note" role="status" aria-live="polite">Belum dikalibrasi.</p></section>
        </div>
      </div>
      <div class="dwf-lab-footer"><div><strong>Catatan pengukuran</strong><p>Piksel air dapat berupa sungai, danau, laut, genangan atau salah klasifikasi. Bayangan, refleksi, lumpur dan sudut kamera memengaruhi hasil. Validasi lapangan diperlukan sebelum keputusan keselamatan.</p></div><div class="dwf-export"><button id="dwf-save-compare" type="button" class="dwf-secondary">Simpan pembanding A</button><button id="dwf-clear-compare" type="button" class="dwf-secondary">Hapus pembanding</button><button id="dwf-csv" type="button" class="dwf-secondary">Unduh CSV</button><button id="dwf-png" type="button" class="dwf-primary">Unduh overlay PNG</button></div><p id="dwf-compare" class="dwf-note" aria-live="polite">Belum ada pembanding A. Gunakan foto dari sudut kamera dan ROI yang sama.</p></div>
    </article>`;
  const $ = id => container.querySelector(`#${id}`);
  const canvas = $('dwf-canvas'), fileInput = $('dwf-file');
  const base = document.createElement('canvas'), overlay = document.createElement('canvas');
  const buttons = [...container.querySelectorAll('[data-dwf-mode]')];
  let state = { generation: 0, file: null, width: 0, height: 0, originalWidth: 0, originalHeight: 0,
    roi: null, manual: null, semantic: null, labels: [], method: 'manual', mode: 'add', vertices: [], roiPoints: [], calibration: [], waterline: null,
    cursor: null, compare: null, busy: false, inferenceMs: null };

  function setStatus(message, error = false) { $('dwf-status').textContent = message; $('dwf-status').classList.toggle('dwf-error', error); }
  function setModelStatus(message) { $('dwf-model-status').textContent = message; }
  function selectedMask() { return state.method === 'semantic' ? state.semantic : state.manual; }
  function currentMeasurement() { const mask = selectedMask(); return mask && state.file ? measureMask(mask,state.width,state.height,state.roi) : null; }
  function setMethod(method) {
    state.method = method === 'semantic' && state.semantic ? 'semantic' : 'manual';
    $('dwf-method').value = state.method;
  }
  function updateControls() {
    const photo = !!state.file; const measured = !!currentMeasurement();
    for (const btn of buttons) { btn.disabled = !photo; btn.setAttribute('aria-pressed', String(photo && btn.dataset.dwfMode === state.mode)); }
    $('dwf-reset').disabled = !photo && !state.busy; $('dwf-close-poly').disabled = !photo || !['add','erase'].includes(state.mode) || state.vertices.length < 3;
    $('dwf-undo').disabled = !photo || !((['add','erase'].includes(state.mode) && state.vertices.length) || (state.mode==='roi' && state.roiPoints.length) || (state.mode==='calibration' && state.calibration.length));
    $('dwf-reset-roi').disabled = !photo; $('dwf-clear-manual').disabled = !state.manual; $('dwf-method').disabled = !photo;
    $('dwf-method').querySelector('option[value="semantic"]').disabled = !state.semantic;
    $('dwf-ai').disabled = !photo || state.busy || !$('dwf-research').checked;
    $('dwf-known').disabled = !photo; $('dwf-plane').disabled = !photo;
    $('dwf-measure').disabled = !photo || state.calibration.length !== 3 || !$('dwf-plane').checked || !$('dwf-known').value;
    $('dwf-reset-cal').disabled = !state.calibration.length;
    $('dwf-csv').disabled = !photo || (!measured && !state.waterline);
    $('dwf-png').disabled = !photo || (!measured && !state.waterline);
    $('dwf-save-compare').disabled = !measured; $('dwf-clear-compare').disabled = !state.compare;
  }
  function updateResults() {
    const m = currentMeasurement();
    $('dwf-roi-percent').textContent = m ? `${num(m.percent,2)}%` : '—';
    $('dwf-img-percent').textContent = m ? `${num(m.imagePercent,2)}%` : '—';
    $('dwf-roi-count').textContent = m ? `${count(m.candidatePixels)} / ${count(m.roiPixels)} px` : 'Belum diukur';
    $('dwf-img-count').textContent = m ? `${count(m.imageCandidatePixels)} / ${count(m.imagePixels)} px` : 'Belum diukur';
    const origin = state.method === 'semantic' ? `AI SegFormer (q8); kelas: ${state.labels.join(', ') || 'tidak ada kandidat air'}; waktu inferensi ${num(state.inferenceMs,0)} ms.` : 'Anotasi manual berbasis poligon pengguna; bukan hasil AI.';
    $('dwf-provenance').textContent = m ? `${origin} Resolusi ${state.width} × ${state.height} px. Mask sian menunjukkan kandidat. Hasil tidak terkalibrasi untuk banjir.` : 'Belum ada hasil. Angka dihitung dari mask piksel pada resolusi analisis, bukan luas fisik (m²).';
    $('dwf-height').textContent = state.waterline ? `≈ ${num(state.waterline.relativeCm,1)} cm` : '—';
    if (state.compare) {
      const previous = state.compare;
      const baseText = `Pembanding A: ${previous.fileName} • ${num(previous.percent,2)}% ROI • ${previous.method === 'semantic' ? 'AI' : 'manual'}.`;
      if (!m) $('dwf-compare').textContent = `${baseText} Unggah/ukur foto B untuk membandingkan.`;
      else if (previous.method !== state.method || previous.roi.x1/previous.width !== m.roi.x1/m.width || previous.roi.x2/previous.width !== m.roi.x2/m.width || previous.roi.y1/previous.height !== m.roi.y1/m.height || previous.roi.y2/previous.height !== m.roi.y2/m.height) $('dwf-compare').textContent = `${baseText} Metode atau ROI berbeda; selisih tidak dibandingkan.`;
      else $('dwf-compare').textContent = `${baseText} B − A: ${m.percent-previous.percent >=0 ? '+' : ''}${num(m.percent-previous.percent,2)} poin persentase piksel. Hanya bermakna jika sudut dan kondisi citra sebanding; bukan perubahan luas fisik.`;
    } else $('dwf-compare').textContent = 'Belum ada pembanding A. Gunakan foto dari sudut kamera dan ROI yang sama.';
  }
  function draw() {
    if (!state.file) return;
    const ctx = canvas.getContext('2d'); if(!ctx) return;
    ctx.clearRect(0,0,state.width,state.height); ctx.drawImage(base,0,0);
    const mask = selectedMask();
    if (mask) {
      const oc = overlay.getContext('2d'); const image = oc.createImageData(state.width,state.height);
      for (let i=0; i<mask.length; i++) if(mask[i]) { const p=i*4; image.data[p]=0; image.data[p+1]=190; image.data[p+2]=210; image.data[p+3]=112; }
      oc.putImageData(image,0,0); ctx.drawImage(overlay,0,0);
    }
    const unit = Math.max(1, Math.max(state.width,state.height)/650);
    const r=state.roi; ctx.save(); ctx.lineWidth=2*unit;
    ctx.strokeStyle='#ffffff'; ctx.setLineDash([8*unit,5*unit]); ctx.strokeRect(r.x1+.5,r.y1+.5,Math.max(0,r.x2-r.x1-1),Math.max(0,r.y2-r.y1-1)); ctx.setLineDash([]);
    function lines(points,stroke='#f8cb70') {
      if (!points.length) return; ctx.strokeStyle=stroke; ctx.fillStyle=stroke;
      ctx.beginPath(); ctx.moveTo(points[0].x,points[0].y); for(const p of points.slice(1)) ctx.lineTo(p.x,p.y); ctx.stroke();
      points.forEach((p,i)=>{ctx.beginPath();ctx.arc(p.x,p.y,4*unit,0,Math.PI*2);ctx.fill();ctx.font=`bold ${12*unit}px sans-serif`;ctx.fillText(String(i+1),Math.min(state.width-12*unit,p.x+7*unit),Math.max(13*unit,p.y-6*unit));});
    }
    lines(state.vertices); lines(state.roiPoints,'#ffffff'); lines(state.calibration,'#f8cb70');
    if (state.cursor && document.activeElement===canvas) { const {x,y}=state.cursor; ctx.strokeStyle='#fff';ctx.lineWidth=1.5*unit;ctx.beginPath();ctx.moveTo(x-8*unit,y);ctx.lineTo(x+8*unit,y);ctx.moveTo(x,y-8*unit);ctx.lineTo(x,y+8*unit);ctx.stroke(); }
    ctx.restore();
  }
  function refresh() { draw(); updateResults(); updateControls(); }
  function setMode(mode) {
    if (!state.file || !(mode in MODE_LABELS)) return;
    state.mode=mode; state.vertices=[];state.roiPoints=[];
    if (mode==='add'||mode==='erase') setMethod('manual');
    if (mode==='calibration') {state.calibration=[];state.waterline=null;$('dwf-calibration-info').textContent='Pilih 3 titik pada foto.';}
    $('dwf-mode-info').textContent=MODE_LABELS[mode]; refresh();
  }
  function pushPoint(p) {
    if(!state.file)return; state.cursor=p;
    if (state.mode==='add'||state.mode==='erase') {
      if(state.vertices.length>=500){setStatus('Maksimal 500 titik per poligon.',true);return;}
      state.vertices.push(p); $('dwf-mode-info').textContent=`${state.vertices.length} titik dipilih. ${MODE_LABELS[state.mode]}`;
    } else if(state.mode==='roi') {
      state.roiPoints.push(p);
      if(state.roiPoints.length===2) {try {state.roi=normalizeROI(...state.roiPoints,state.width,state.height); setStatus('ROI diperbarui. Persentase dihitung kembali.');} catch(error){setStatus(error.message,true);} state.roiPoints=[];}
      $('dwf-mode-info').textContent=state.roiPoints.length ? 'Pilih sudut kedua ROI.' : MODE_LABELS.roi;
    } else if(state.mode==='calibration') {
      if(state.calibration.length===3) {setStatus('Reset titik kalibrasi untuk pengukuran baru.');return;}
      state.waterline=null;state.calibration.push(p); const prompts=['Pilih titik nol referensi.','Pilih titik atas referensi dengan tinggi diketahui.','Pilih titik garis air di dekat garis referensi.','Tiga titik siap. Konfirmasi dan hitung tinggi relatif.'];
      $('dwf-calibration-info').textContent=prompts[state.calibration.length];$('dwf-mode-info').textContent=prompts[state.calibration.length];
    } refresh();
  }
  function resetPhoto() {
    state.generation++; state.file=null;state.width=0;state.height=0;state.roi=null;state.manual=null;state.semantic=null;state.labels=[];state.vertices=[];state.roiPoints=[];state.calibration=[];state.waterline=null;state.cursor=null;state.inferenceMs=null;state.mode='add';setMethod('manual');
    canvas.hidden=true; $('dwf-placeholder').hidden=false; canvas.width=1;canvas.height=1;base.width=1;base.height=1;overlay.width=1;overlay.height=1;
    fileInput.value=''; $('dwf-photo-info').textContent='Belum ada foto. Unggah foto genangan dari sudut yang jelas.';
    $('dwf-mode-info').textContent='Pilih alat analisis setelah memuat foto.';$('dwf-known').value='';$('dwf-plane').checked=false;$('dwf-calibration-info').textContent='Belum dikalibrasi.';setModelStatus('Belum ada hasil AI untuk foto ini. Anotasi manual tersedia.');setStatus('Siap menerima foto.');refresh();
    document.dispatchEvent(new CustomEvent('drainwatch:image-reset'));
  }
  async function loadFile(file) {
    resetPhoto(); const generation=state.generation;
    setStatus('Membaca foto secara lokal…'); let decoded;
    try {
      decoded = await decodePhoto(file); if (state.generation!==generation) return;
      const fit=fitDimensions(decoded.width,decoded.height);
      const ctx=base.getContext('2d'); if(!ctx)throw new Error('Browser tidak mendukung pemrosesan Canvas.');
      base.width=fit.width;base.height=fit.height; canvas.width=fit.width;canvas.height=fit.height;overlay.width=fit.width;overlay.height=fit.height;
      ctx.drawImage(decoded.image,0,0,fit.width,fit.height);
      state.file=file;state.width=fit.width;state.height=fit.height;state.originalWidth=decoded.width;state.originalHeight=decoded.height;state.roi=fullROI(fit.width,fit.height);
      state.cursor={x:fit.width/2,y:fit.height/2};canvas.hidden=false;$('dwf-placeholder').hidden=true;
      $('dwf-photo-info').textContent=`${file.name || 'Foto lokal'} • asli ${decoded.width} × ${decoded.height} px • analisis ${fit.width} × ${fit.height} px.`;
      setStatus('Foto siap. Tandai area air secara manual atau jalankan segmentasi AI.');setMode('add');
      document.dispatchEvent(new CustomEvent('drainwatch:image',{detail:{file}}));
    } catch (error) { if(state.generation===generation){setStatus(error.message || 'Foto gagal dibuka.',true);refresh();} }
    finally {decoded?.release();}
  }
  async function runAI() {
    if(!state.file || state.busy || !$('dwf-research').checked)return;
    const generation=state.generation;state.busy=true;state.semantic=null;state.labels=[];state.inferenceMs=null;setMethod('manual');refresh();
    setModelStatus('Memuat runtime dan model q8 dari sumber publik…');
    try {
      const {segmenter, RawImage}=await getSegmenter(progress=>{
        if (state.generation!==generation) return;
        if(progress?.status==='progress' && Number.isFinite(progress.progress))setModelStatus(`Mengunduh model/runtime: ${num(progress.progress,0)}%`);
      });
      if(state.generation!==generation)return;
      if(!$('dwf-research').checked)throw new Error('Konfirmasi penggunaan riset dibatalkan.');
      setModelStatus('Model siap. Menjalankan segmentasi per piksel di perangkat…');
      await new Promise(resolve=>setTimeout(resolve,0)); if(state.generation!==generation)return;
      const raw = await RawImage.read(base); if(state.generation!==generation)return;
      const start=performance.now();const output=await segmenter(raw,{target_sizes:[[128,128]]});const elapsed=performance.now()-start;
      if(state.generation!==generation || !$('dwf-research').checked) return;
      const combined=combineSemanticMasks(output,state.width,state.height);
      state.semantic=combined.mask;state.labels=combined.labels;state.inferenceMs=elapsed;setMethod('semantic');state.vertices=[];state.mode='roi';state.roiPoints=[];$('dwf-mode-info').textContent=MODE_LABELS.roi;
      setModelStatus(`Segmentasi selesai; ${combined.returnedSegmentCount} kelas dikembalikan model. ${combined.labels.length ? `Kandidat air: ${combined.labels.join(', ')}.` : 'Model tidak menemukan kelas kandidat air; ini bukan bukti foto bebas genangan.'}`);
      setStatus('Hasil AI tersedia. Periksa overlay; kelas air bukan diagnosis banjir.');
    } catch(error){
      if(state.generation===generation){setModelStatus(`AI tidak tersedia: ${navigator.onLine===false?'perangkat sedang offline.':'model, jaringan atau runtime tidak dapat memproses foto.'} Gunakan anotasi manual; tidak ada hasil AI yang dibuat-buat.`);setStatus('Segmentasi AI gagal. Anotasi manual tetap dapat digunakan.',true);console.warn('DrainWatch segmentation unavailable',error);}
    } finally{state.busy=false;refresh();}
  }

  fileInput.addEventListener('change',()=>{const file=fileInput.files?.[0];if(file)void loadFile(file);});
  $('dwf-reset').addEventListener('click',resetPhoto); buttons.forEach(btn=>btn.addEventListener('click',()=>setMode(btn.dataset.dwfMode)));
  $('dwf-close-poly').addEventListener('click',()=>{
    if(!state.file||state.vertices.length<3||!['add','erase'].includes(state.mode))return;
    try{ const previous=state.manual||new Uint8Array(state.width*state.height);const merged=addPolygon(previous,state.vertices,state.width,state.height,state.mode==='erase');
      const changed=merged.some((p,i)=>p!==previous[i]); if(!changed && !state.manual)throw new Error('Poligon belum mencakup piksel. Pilih wilayah yang lebih lebar.');
      state.manual=merged;state.vertices=[];setMethod('manual');setStatus(state.mode==='erase'?'Area manual diperbarui.':'Area manual ditambahkan.');$('dwf-mode-info').textContent=MODE_LABELS[state.mode];refresh();
    }catch(error){setStatus(error.message,true);}
  });
  $('dwf-undo').addEventListener('click',()=>{if(state.mode==='roi')state.roiPoints.pop();else if(state.mode==='calibration'){state.calibration.pop();state.waterline=null;$('dwf-calibration-info').textContent='Titik terakhir dibatalkan.';}else state.vertices.pop();$('dwf-mode-info').textContent=MODE_LABELS[state.mode];refresh();});
  $('dwf-clear-manual').addEventListener('click',()=>{state.manual=null;state.vertices=[];setStatus('Anotasi manual dihapus.');refresh();});
  $('dwf-reset-roi').addEventListener('click',()=>{if(state.file)state.roi=fullROI(state.width,state.height);state.roiPoints=[];setStatus('ROI seluruh foto.');refresh();});
  $('dwf-method').addEventListener('change',()=>{setMethod($('dwf-method').value);state.vertices=[];refresh();});
  $('dwf-research').addEventListener('change',()=>{if(state.busy&&!$('dwf-research').checked)setModelStatus('Konfirmasi riset dibatalkan. Hasil AI tidak akan ditampilkan.');updateControls();});$('dwf-ai').addEventListener('click',()=>void runAI());
  $('dwf-reset-cal').addEventListener('click',()=>{state.calibration=[];state.waterline=null;$('dwf-calibration-info').textContent='Titik kalibrasi dihapus.';refresh();});
  for(const id of ['dwf-known','dwf-plane']) $(id).addEventListener('input',()=>{state.waterline=null;$('dwf-calibration-info').textContent='Hitung kembali setelah pengaturan diubah.';refresh();});
  $('dwf-measure').addEventListener('click',()=>{try{state.waterline=relativeWaterline({zero:state.calibration[0],reference:state.calibration[1],waterline:state.calibration[2],knownCm:$('dwf-known').valueAsNumber,samePlane:$('dwf-plane').checked});$('dwf-calibration-info').textContent=`Interpolasi ${num(state.waterline.measuredPixels,1)} / ${num(state.waterline.referencePixels,1)} px pada referensi ${num(state.waterline.knownCm,1)} cm. Hanya tinggi relatif terhadap datum.`;}catch(error){state.waterline=null;$('dwf-calibration-info').textContent=error.message;}refresh();});
  canvas.addEventListener('pointerup',e=>{if(!state.file)return;const box=canvas.getBoundingClientRect();if(!box.width||!box.height)return;pushPoint({x:between((e.clientX-box.left)*state.width/box.width,0,state.width),y:between((e.clientY-box.top)*state.height/box.height,0,state.height)});});
  canvas.addEventListener('keydown',e=>{if(!state.file)return;const step=e.shiftKey?20:5;const cursor=state.cursor||{x:state.width/2,y:state.height/2};let dx=0,dy=0;
    if(e.key==='ArrowLeft')dx=-step;else if(e.key==='ArrowRight')dx=step;else if(e.key==='ArrowUp')dy=-step;else if(e.key==='ArrowDown')dy=step;else if(e.key==='Enter'||e.key===' '){e.preventDefault();pushPoint(cursor);return;}else return;
    e.preventDefault();state.cursor={x:between(cursor.x+dx,0,state.width),y:between(cursor.y+dy,0,state.height)};draw();});
  canvas.addEventListener('focus',draw);canvas.addEventListener('blur',draw);
  $('dwf-save-compare').addEventListener('click',()=>{const m=currentMeasurement();if(!m)return;state.compare={...m,method:state.method,fileName:state.file.name};refresh();});
  $('dwf-clear-compare').addEventListener('click',()=>{state.compare=null;refresh();});
  $('dwf-csv').addEventListener('click',()=>{if(!state.file)return;const method=state.method==='semantic'?'semantic_ai_candidate':'manual_polygon';const csv=analysisCSV({fileName:state.file.name,originalWidth:state.originalWidth,originalHeight:state.originalHeight,method:currentMeasurement()?method:'calibration_only',model:state.method==='semantic'?SEGFORMER_MODEL:null,revision:state.method==='semantic'?SEGFORMER_REVISION:null,labels:state.method==='semantic'?state.labels:[],measurement:currentMeasurement(),waterline:state.waterline,generatedAt:new Date().toISOString()});downloadBlob(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}),'drainwatch-analisis-piksel.csv');});
  $('dwf-png').addEventListener('click',()=>{if(!state.file)return;const exportCanvas=document.createElement('canvas'), m=currentMeasurement();exportCanvas.width=canvas.width;exportCanvas.height=canvas.height+48;const ctx=exportCanvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,exportCanvas.width,exportCanvas.height);ctx.drawImage(canvas,0,0);
    ctx.fillStyle='#17272b';ctx.font='12px sans-serif';ctx.fillText(`DrainWatch | ${m ? (state.method==='semantic'?'Kandidat AI': 'Anotasi manual') : 'Kalibrasi relatif'}${m?` • ${num(m.percent,2)}% ROI`:''}`,6,canvas.height+17,Math.max(1,canvas.width-12));ctx.fillText('Piksel terlihat; bukan luas fisik atau pengukuran banjir terkalibrasi.',6,canvas.height+35,Math.max(1,canvas.width-12));exportCanvas.toBlob(blob=>{if(blob)downloadBlob(blob,'drainwatch-overlay-kandidat.png');},'image/png');});
  updateControls();
  return { resetPhoto, loadFile };
}

if (typeof document !== 'undefined') {
  const mount=()=>mountFloodLab(document.getElementById('flood-workspace'));
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else mount();
}
