import { GENERAL_MODEL, letterboxSize, normalizeRoi, inspectRoi, detailTiles } from './yolo-core.js';
import { TRASH_MODEL } from './trash-model.js';
const MODELS = { trash: TRASH_MODEL, general: GENERAL_MODEL };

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
        <h3>Deteksi sampah dengan YOLO</h3>
        <p>Gunakan model khusus sampah untuk mengenali plastik, kertas, logam, kaca, dan sampah lain. Tandai area saluran bila ingin meninjau indikasi sumbatan visual.</p></div>
      <div class="yolo-model-tag"><strong data-yolo="model-tag">Model sampah</strong><span data-yolo="model-detail">ONNX Runtime Web · WASM</span></div>
    </div>
    <div class="yolo-grid">
      <div class="yolo-panel yolo-input-panel">
        <div class="yolo-control-row"><label class="yolo-upload">Pilih gambar lokal<input type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/bmp,image/avif" data-yolo="file"></label>
          <button type="button" data-yolo="camera" class="yolo-secondary">Buka kamera</button>
          <button type="button" data-yolo="sample" class="yolo-secondary">Coba foto contoh &amp; deteksi</button>
          <button type="button" data-yolo="capture" class="yolo-secondary" hidden>Ambil frame</button>
          <button type="button" data-yolo="stop" class="yolo-secondary" hidden>Tutup kamera</button></div>
        <div class="yolo-stage">
          <p data-yolo="placeholder">Pilih gambar, gunakan gambar dari analisis banjir, atau ambil frame kamera.</p>
          <canvas data-yolo="canvas" aria-label="Pratinjau gambar dan kotak hasil deteksi" hidden></canvas>
          <video data-yolo="video" autoplay muted playsinline hidden></video>
        </div>
        <p class="yolo-caption" data-yolo="filename">Belum ada gambar.</p>
        <p class="yolo-caption" data-yolo="sample-credit" hidden>Foto contoh: <a href="https://commons.wikimedia.org/wiki/File:Plastic_Trash_Pile.jpg" target="_blank" rel="noopener noreferrer">Plastic Trash Pile</a>, Paul The Writer · CC0. <a href="assets/demo-waste-attribution.txt" target="_blank" rel="noopener noreferrer">Atribusi lengkap</a>. Bukan foto drainase pengguna.</p>
        <div class="yolo-settings">
          <label>Model deteksi<select data-yolo="model-select"><option value="trash">Model khusus sampah · 5 kelas</option><option value="general">YOLOX · objek umum COCO 80</option></select></label>
          <label>Ambang confidence <output data-yolo="threshold-value">25%</output><input type="range" min="5" max="85" step="5" value="25" data-yolo="threshold"></label>
        </div>
        <div class="yolo-actions">
          <button type="button" data-yolo="analyze" class="yolo-primary" disabled>Deteksi sampah sekarang</button>
          <button type="button" data-yolo="save" class="yolo-secondary" disabled>Unduh anotasi</button>
          <button type="button" data-yolo="cancel" class="yolo-secondary" hidden>Batalkan</button>
          <button type="button" data-yolo="fallback" class="yolo-secondary" hidden>Coba YOLOX objek umum</button>
        </div>
        <label class="yolo-auto" data-yolo="detail-row"><input type="checkbox" data-yolo="detail" checked> Mode detail: foto penuh + empat crop tumpang tindih (lebih lambat; membantu sampah kecil).</label>
        <label class="yolo-auto"><input type="checkbox" data-yolo="auto"> Jalankan otomatis untuk gambar berikutnya (izinkan unduhan bobot/runtime dan inferensi lokal).</label>
        <div class="yolo-roi-controls"><button type="button" data-yolo="roi-draw" class="yolo-secondary" disabled aria-pressed="false">Tandai area saluran</button><button type="button" data-yolo="roi-clear" class="yolo-secondary" disabled>Hapus area</button><p class="yolo-caption" data-yolo="roi-hint">Opsional: pilih area saluran dengan menarik kotak pada foto. Tanpa area terpilih, sistem tidak menampilkan indikasi sumbatan.</p></div>
        <p class="yolo-caption" data-yolo="model-notice">Bobot model dan runtime diunduh saat analisis pertama. Foto tetap berada di perangkat.</p>
        <div class="yolo-stage-status"><progress data-yolo="progress" max="100" hidden aria-label="Kemajuan inferensi"></progress><p class="yolo-status" data-yolo="status" role="status" aria-live="polite">Siap memilih gambar. Model belum diunduh.</p></div>
      </div>
      <div class="yolo-panel yolo-result-panel">
        <div class="yolo-metrics"><div><span>Objek terdeteksi</span><strong data-yolo="count">—</strong></div><div><span>Kandidat sampah</span><strong data-yolo="candidate-count">—</strong></div><div><span>Waktu inferensi</span><strong data-yolo="duration">—</strong></div></div>
        <h4>Hasil deteksi</h4>
        <p class="yolo-caption" data-yolo="result-model">Belum ada inferensi. Confidence adalah skor model, bukan akurasi atau probabilitas banjir.</p>
        <div class="yolo-result-scroll"><table><thead><tr><th scope="col">Kelas</th><th scope="col">Jumlah</th><th scope="col">Skor tertinggi</th></tr></thead><tbody data-yolo="results"><tr><td colspan="3">Belum dianalisis.</td></tr></tbody></table></div>
        <div class="yolo-inspection"><h4>Indikasi sumbatan visual</h4><div class="yolo-inspection-metric"><strong data-yolo="roi-coverage">—</strong><span>Cakupan kotak kandidat dalam area pilihan</span></div><p data-yolo="roi-result">Tandai area saluran dan jalankan deteksi untuk menilai cakupan kotak kandidat.</p></div>
        <p class="yolo-disclaimer"><strong>Batasan:</strong> model sampah belum divalidasi khusus kondisi drainase Indonesia. Kotak deteksi dan cakupan kotak pada foto bukan bukti sumbatan fisik, luas sampah sebenarnya, kedalaman air, maupun risiko banjir. Inspeksi lapangan tetap diperlukan.</p>
        <p class="yolo-caption" data-yolo="attribution"></p>
      </div>
    </div>`;

  const el = name => root.querySelector(`[data-yolo="${name}"]`);
  const canvas = el('canvas');
  const video = el('video');
  const preview = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  let worker = null, stream = null, job = 0, busy = false, hasSource = false, hasResult = false, timer = null, revision = 0, cameraRevision = 0, sharedSource = false;
  let modelId = 'trash', lastDetections = [], roi = null, roiMode = false, dragStart = null, pendingLoad=Promise.resolve();
  const selected = () => MODELS[modelId];
  function setStatus(message, kind = '') { el('status').textContent = message; el('status').dataset.kind = kind; }
  function syncControls() {
    el('analyze').disabled = !hasSource || busy || !!stream;
    el('threshold').disabled = busy; el('model-select').disabled = busy;el('detail').disabled=busy;el('detail-row').hidden=modelId!=='trash';
    el('save').disabled = !hasResult || busy || !!stream;
    el('cancel').hidden = !busy;
    el('roi-draw').disabled = !hasSource || !!stream; el('roi-clear').disabled = !roi;
    el('analyze').textContent = busy ? 'Menganalisis…' : modelId==='trash' ? 'Deteksi sampah sekarang' : 'Deteksi objek umum';
    if (!busy) el('progress').hidden=true;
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
    hasResult = false; lastDetections=[]; el('fallback').hidden=true; el('count').textContent = '—'; el('candidate-count').textContent='—'; el('duration').textContent = '—';
    el('result-model').textContent='Belum ada inferensi. Confidence adalah skor model, bukan akurasi atau probabilitas banjir.';
    showResultRows(message); renderOverlay(); updateRoiResult(); syncControls();
  }
  function resetRoi(){ roi=null; roiMode=false; dragStart=null; el('roi-draw').setAttribute('aria-pressed','false'); canvas.classList.remove('roi-drawing'); }
  function setModel(next, force = false) {
    if (!MODELS[next] || (!force && modelId===next)) return;
    if (busy) cancelAnalysis(); modelId=next; el('model-select').value=next;
    const spec=selected(); const pct=Math.round(spec.threshold*100); el('threshold').value=String(pct); el('threshold-value').textContent=`${pct}%`;
    el('model-tag').textContent=spec.label; el('model-detail').textContent=`ONNX Runtime Web 1.20.1 · ${spec.inputSize} × ${spec.inputSize} · WASM`;
    el('model-notice').textContent=`${(spec.bytes/1e6).toFixed(1)} MB bobot model + runtime pada analisis pertama. Foto tidak dikirim ke server.`;
    const info=el('attribution'); info.replaceChildren(document.createTextNode(`Model: ${spec.label}. ${spec.license || ''}. Sumber: `));
    const a=document.createElement('a'); a.href=spec.source; a.target='_blank'; a.rel='noopener noreferrer'; a.textContent='sumber model'; info.append(a);
    if(spec.licenseUrl){const lic=document.createElement('a');lic.href=spec.licenseUrl;lic.target='_blank';lic.rel='noopener noreferrer';lic.textContent='ketentuan lisensi';info.append(document.createTextNode(' · '),lic);}
    info.append(document.createTextNode('. Bobot dipin dan checksum diverifikasi.'));
    resetResult(); if (hasSource) setStatus('Model dipilih. Tekan tombol deteksi untuk mulai.'); syncControls();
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
    resetRoi(); resetResult(); setStatus('Gambar siap. Tekan tombol deteksi untuk memulai inferensi lokal.');
  }
  async function loadFile(file, prefix = '', isShared=false, isSample=false) {
    if (!file) return;
    sharedSource = isShared;el('sample-credit').hidden=!isSample;
    const rev = ++revision; cancelAnalysis(); stopCamera(); hasSource = false; canvas.hidden = true; el('placeholder').hidden = false;
    resetRoi(); resetResult(); el('filename').textContent = 'Memuat gambar…';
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
      if (el('auto').checked) startAnalysis();
    } catch {
      if (rev === revision) { el('filename').textContent = 'Gambar tidak tersedia.'; setStatus('Gambar tidak dapat didekode. Pilih berkas gambar lain.', 'error'); }
    } finally { URL.revokeObjectURL(url); }
  }
  function queueFile(file,prefix='',isShared=false,isSample=false){pendingLoad=loadFile(file,prefix,isShared,isSample);return pendingLoad;}
  function onImage(event) { if (event.detail?.file) queueFile(event.detail.file, 'Dari analisis citra: ',true); }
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
    resetRoi(); resetResult(); setStatus('Gambar bersama telah dihapus. Pilih gambar baru.');
  });
  el('file').addEventListener('change', event => queueFile(event.target.files?.[0]));
  document.addEventListener('drainwatch:analyze-waste', async () => {
    await pendingLoad;
    if (!hasSource || !sharedSource) { setStatus('Pilih atau unggah foto di Analisis Foto terlebih dahulu, atau pilih gambar lokal di sini.', 'error'); return; }
    if (modelId!=='trash') setModel('trash');
    if (!busy) startAnalysis();
  });
  el('model-select').addEventListener('change',()=>setModel(el('model-select').value));
  el('sample').addEventListener('click',async()=>{
    const rev=++revision;cancelAnalysis();stopCamera();el('sample').disabled=true;setStatus('Memuat foto contoh publik…');
    try{
      const response=await fetch(new URL('../assets/demo-waste.jpg',import.meta.url));if(!response.ok)throw new Error('Foto tidak tersedia');const image=await response.blob();
      if(rev!==revision)return;
      if(modelId!=='trash')setModel('trash');el('detail').checked=true;
      await queueFile(new File([image],'demo-waste.jpg',{type:'image/jpeg'}),'Foto contoh publik: ',false,true);
      if(hasSource&&!busy)startAnalysis();
    }catch{if(rev===revision)setStatus('Foto contoh tidak tersedia. Pilih foto lokal untuk deteksi.','error');}finally{el('sample').disabled=false;}
  });
  el('fallback').addEventListener('click',()=>{setModel('general');startAnalysis();});
  el('cancel').addEventListener('click',()=>{cancelAnalysis();resetResult();setStatus('Inferensi dibatalkan. Gambar tetap berada di perangkat.');});
  el('detail').addEventListener('change',()=>{resetResult('Mode detail diubah; jalankan deteksi kembali.');});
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
    ++revision; sharedSource = false; el('sample-credit').hidden=true; loadSource(video, video.videoWidth, video.videoHeight, 'Frame kamera lokal'); stopCamera(); if(el('auto').checked)startAnalysis();
  });
  const displayLabel=d=>modelId==='trash'?({glass:'Kaca',metal:'Logam',paper:'Kertas',plastic:'Plastik',trash:'Sampah lain'}[d.label]||d.label):d.label;
  function renderOverlay(draft=null) {
    drawSource(); if(!hasSource)return;
    const scale=Math.max(1,canvas.width/700); ctx.lineWidth=2.5*scale; ctx.font=`600 ${13*scale}px system-ui, sans-serif`; ctx.textBaseline='top';
    function labelBox(box,label,color,dashed=false){
      const [x1,y1,x2,y2]=box; ctx.strokeStyle=color; ctx.setLineDash(dashed?[7*scale,4*scale]:[]); ctx.strokeRect(x1,y1,x2-x1,y2-y1);ctx.setLineDash([]);
      const w=Math.min(canvas.width,ctx.measureText(label).width+8*scale),h=19*scale;
      const tx=Math.max(0,Math.min(x1,canvas.width-w)),ty=y1>h?y1-h:Math.min(y1,canvas.height-h);
      ctx.fillStyle=color;ctx.fillRect(tx,ty,w,h);ctx.fillStyle='#fff';ctx.fillText(label,tx+4*scale,ty+2*scale,Math.max(1,w-6*scale));
    }
    const colors=['#136f5a','#d76d31','#2556c6','#8c477a','#9d522e'];
    for(const d of lastDetections) labelBox(d.box,`${displayLabel(d)} ${Math.round(d.score*100)}%`,colors[(d.classId||0)%colors.length]);
    const area=draft||roi;
    if(area) labelBox(area,'Area saluran pilihan','#27688a',true);
    if(roi && !draft && hasResult){const inspection=inspectRoi(lastDetections,roi); if(inspection?.cluster) labelBox(inspection.cluster,'Indikasi visual · inspeksi','#b45e14',true);}
  }
  function updateRoiResult(){
    el('roi-coverage').textContent='—';
    if(!roi){el('roi-result').textContent='Tandai area saluran terlebih dahulu. Tanpa area yang dipilih tidak ada indikasi sumbatan.';return;}
    if(!hasResult){el('roi-result').textContent='Area saluran dipilih. Jalankan deteksi untuk menghitung cakupan kotak kandidat.';return;}
    const result=inspectRoi(lastDetections,roi);
    if(!result)return;
    el('roi-coverage').textContent=`${result.coveragePercent.toFixed(1)}%`;
    el('roi-result').textContent=result.candidateCount?`${result.candidateCount} kotak kandidat beririsan dengan area saluran. Kotak oranye menunjukkan indikasi visual yang perlu diperiksa, bukan ukuran sumbatan fisik.`:'Tidak ada kotak kandidat beririsan dengan area pilihan. Ini bukan bukti saluran aman.';
  }
  function canvasPoint(event){const b=canvas.getBoundingClientRect();return [(event.clientX-b.left)*canvas.width/(b.width||1),(event.clientY-b.top)*canvas.height/(b.height||1)];}
  el('roi-draw').addEventListener('click',()=>{
    if(!hasSource)return; roiMode=!roiMode; dragStart=null; el('roi-draw').setAttribute('aria-pressed',String(roiMode)); canvas.classList.toggle('roi-drawing',roiMode);
    el('roi-hint').textContent=roiMode?'Tarik kotak pada foto untuk memilih area saluran.':'Opsional: pilih area saluran untuk indikasi visual.';
  });
  el('roi-clear').addEventListener('click',()=>{resetRoi();el('roi-hint').textContent='Area saluran dihapus. Pilih area baru bila diperlukan.';renderOverlay();updateRoiResult();syncControls();});
  canvas.addEventListener('pointerdown',event=>{if(!roiMode||!hasSource||stream)return;event.preventDefault();dragStart=canvasPoint(event);try{canvas.setPointerCapture(event.pointerId);}catch{}});
  canvas.addEventListener('pointermove',event=>{if(!dragStart)return;event.preventDefault();const draft=normalizeRoi(dragStart,canvasPoint(event),canvas.width,canvas.height);renderOverlay(draft);});
  canvas.addEventListener('pointerup',event=>{if(!dragStart)return;event.preventDefault();const picked=normalizeRoi(dragStart,canvasPoint(event),canvas.width,canvas.height);dragStart=null;if(picked){roi=picked;roiMode=false;el('roi-draw').setAttribute('aria-pressed','false');canvas.classList.remove('roi-drawing');el('roi-hint').textContent='Area saluran dipilih. Kotak kandidat akan diukur hanya di dalam area ini.';}renderOverlay();updateRoiResult();syncControls();});
  canvas.addEventListener('pointercancel',()=>{dragStart=null;renderOverlay();});
  function renderResults(detections,inferenceMs,modelLabel,passes=1){
    lastDetections=detections;hasResult=true;renderOverlay();updateRoiResult();
    const candidates=detections.filter(d=>d.candidate).length;
    el('count').textContent=String(detections.length);el('candidate-count').textContent=String(candidates);el('duration').textContent=`${Math.round(inferenceMs)} ms`;
    el('result-model').textContent=`${modelLabel||selected().label} · inferensi nyata ${passes} kali, ambang ${el('threshold').value}%. Confidence bukan akurasi model.`;
    const classes=new Map();for(const d of detections){const key=displayLabel(d);const item=classes.get(key)||{count:0,score:0};item.count++;item.score=Math.max(item.score,d.score);classes.set(key,item);}
    if(!classes.size)showResultRows('Inferensi berhasil; tidak ada objek melewati ambang. Coba ambang lebih rendah atau foto yang lebih dekat/jelas. Ini bukan bukti saluran aman.');
    else{const rows=[...classes.entries()].map(([label,item])=>{const tr=document.createElement('tr');for(const value of [label,String(item.count),`${Math.round(item.score*100)}%`]){const td=document.createElement('td');td.textContent=value;tr.appendChild(td);}return tr;});el('results').replaceChildren(...rows);}
    setStatus(detections.length?`Inferensi selesai: ${detections.length} objek, ${candidates} kandidat sampah. Kotak berasal dari model yang benar-benar dijalankan.`:'Inferensi berhasil: 0 objek memenuhi ambang confidence. Model sudah berjalan; coba turunkan ambang atau gunakan foto lebih jelas.','success');
  }
  function failAnalysis(message){clearTimeout(timer);busy=false;resetResult('Analisis gagal; belum ada hasil deteksi.');el('fallback').hidden=!(modelId==='trash'&&hasSource);setStatus(`${message}${modelId==='trash'&&hasSource?' Alternatif: YOLOX objek umum (bukan model sampah).':''}`,'error');}
  function createWorker(){
    const w=new Worker(new URL('./yolo-worker.js',import.meta.url),{type:'module'});
    w.onmessage=({data})=>{
      if(w!==worker||data.id!==job)return;
      if(data.type==='progress'){const p=el('progress');p.hidden=false;if(Number.isFinite(data.percent))p.value=data.percent;else p.removeAttribute('value');setStatus(data.message);return;}
      clearTimeout(timer);busy=false;
      if(data.type==='result'){renderResults(data.detections,data.inferenceMs,data.model,data.passes);syncControls();}
      else if(data.type==='error')failAnalysis(`Inferensi belum berhasil (${data.phase||'worker'}): ${data.message}. Tidak ada hasil simulasi; coba ulang atau ganti model.`);
    };
    w.onerror=()=>{if(w===worker){w.terminate();worker=null;failAnalysis('Worker YOLO tidak dapat berjalan di browser ini. Coba browser terbaru dengan WebAssembly.');}};return w;
  }
  function startAnalysis(){
    if(!hasSource||busy||stream)return;
    if(!window.Worker||!window.WebAssembly){failAnalysis('Browser tidak mendukung Worker atau WebAssembly.');return;}
    resetResult('Inferensi sedang berjalan…');busy=true;syncControls();el('progress').hidden=false;el('progress').removeAttribute('value');setStatus('Menyiapkan gambar untuk inferensi YOLO…');
    const id=++job,spec=selected();
    try{
      if(!worker)worker=createWorker();
      const input=document.createElement('canvas');input.width=spec.inputSize;input.height=spec.inputSize;
      const ictx=input.getContext('2d',{willReadFrequently:true});
      const tiles=detailTiles(preview.width,preview.height,modelId==='trash'&&el('detail').checked).map(tile=>{
        ictx.fillStyle='rgb(114,114,114)';ictx.fillRect(0,0,spec.inputSize,spec.inputSize);
        const box=spec.letterbox?spec.letterbox(tile.width,tile.height):letterboxSize(tile.width,tile.height,spec.inputSize);
        ictx.drawImage(preview,tile.x,tile.y,tile.width,tile.height,box.left||0,box.top||0,box.width,box.height);
        const rgba=ictx.getImageData(0,0,spec.inputSize,spec.inputSize).data.buffer;
        return {...tile,rgba};
      });
      worker.postMessage({type:'analyze',id,modelId,tiles,width:preview.width,height:preview.height,threshold:Number(el('threshold').value)/100},tiles.map(t=>t.rgba));
      timer=setTimeout(()=>{if(busy&&job===id){worker?.terminate();worker=null;failAnalysis('Inferensi belum selesai dalam 180 detik. Periksa koneksi unduhan atau coba ulang.');}},180_000);
    }catch{failAnalysis('Worker atau tensor gambar tidak dapat disiapkan.');}
  }
  el('analyze').addEventListener('click',startAnalysis);
  el('save').addEventListener('click', () => {
    if (!hasResult) return;
    canvas.toBlob(blob => { if (!blob) return; const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'drainwatch-yolo-anotasi.png'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); });
  });
  window.addEventListener('pagehide', () => { stopCamera(); ++job; worker?.terminate(); worker = null; busy = false; clearTimeout(timer); syncControls(); });
  setModel('trash',true); syncControls();
}

if (typeof document !== 'undefined') {
  const init = () => mountYolo(document.getElementById('yolo-workspace'));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
}
