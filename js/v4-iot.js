import {PUBLIC_MQTT_TEST_BROKERS,DEFAULT_MQTT_TEST_BROKER,createMQTTTestSession,runMQTTTest,publicTestBrokerHostname} from './mqtt-public-test.js';
import {TelemetryStore, LineFramer, MAX_LINE, validateMQTTConfig, validateBackendConfig, validateUSGSArchive, toCSV} from './iot-core.js';

const SOURCE_LABEL = {live: 'Perangkat (deklarasi live)', simulated: 'Data latihan sintetis', dataset:'Dataset terukur · arsip USGS', test: 'Uji transport (bukan lapangan)', imported: 'Impor / arsip', unknown: 'Asal belum terverifikasi'};
const STATUS_LABEL = {normal: 'Normal contoh', warning: 'Waspada contoh', critical: 'Kritis contoh'};
const ARCHIVE_URL = new URL('../assets/datasets/usgs-whiteoak-gage-20240502.json',import.meta.url).href;
const MQTT_SCRIPT = new URL('./vendor/mqtt-5.10.4.min.js', import.meta.url).href;
let mqttLoading;
function loadMQTT() {
  if (mqttLoading) return mqttLoading;
  mqttLoading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = MQTT_SCRIPT;
    script.async = true;
    script.onload = () => globalThis.mqtt?.connect ? resolve(globalThis.mqtt) : reject(new Error('MQTT.js tidak tersedia'));
    script.onerror = () => { script.remove(); reject(new Error('Gagal memuat pustaka MQTT.js')); };
    document.head.append(script);
  }).catch(error => { mqttLoading = null; throw error; });
  return mqttLoading;
}

function finiteText(value, decimals = 1) { return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(decimals) : '—'; }
function text(el, value) { el.textContent = value; }
function fmtTime(seconds) {
  if (!Number.isFinite(seconds)) return '—';
  return new Intl.DateTimeFormat('id-ID', {dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Jakarta'}).format(new Date(seconds * 1000)) + ' WIB';
}

export function mountIoT(root, {storage, mqttLoader = loadMQTT, serialAPI = globalThis.navigator?.serial, now = () => Date.now()/1000, fetchImpl = globalThis.fetch?.bind(globalThis), browserLocation = globalThis.location, backendPollMs = 5000, backendTimeoutMs = 8000, archiveLoader = null, replayIntervalMs=500, mqttTestCrypto=globalThis.crypto, mqttTestTimeoutMs=12000} = {}) {
  if (!root) return null;
  if (root.dataset.iotMounted === 'true') return null;
  root.dataset.iotMounted = 'true';
  if (storage === undefined) {
    try { storage = globalThis.localStorage; } catch { storage = null; }
  }
  const store = new TelemetryStore({storage});
  root.innerHTML = `
  <div class="iot-lab">
    <div class="iot-topline"><div><span class="iot-kicker">AKUISISI DATA · WEB NATIVE</span><h3>IoT Observation Lab</h3><p>Hubungkan ESP32 via USB, broker MQTT WSS privat, atau backend FastAPI HTTPS yang Anda kelola. Tidak ada sensor tersambung otomatis.</p></div><span class="iot-tag">READ ONLY</span></div>
    <div class="iot-notice"><strong>Data tidak otomatis tersedia.</strong> Hanya koneksi aktif dengan data segar yang dihitung sebagai live. Label live adalah deklarasi perangkat, bukan verifikasi lapangan. Mode uji, latihan sintetis, dan arsip terukur dipisahkan; ambang 50/80 cm dan proyeksi tren hanya contoh penelitian.</div>
    <div class="iot-controls-grid">
      <article class="iot-control-card"><h4>01 / Web Serial USB</h4><p>Chrome/Edge desktop dengan HTTPS dan kabel data USB. Firmware: 115200 baud, satu JSON per baris.</p><div class="iot-controls"><button type="button" data-iot="serial-connect" class="iot-primary">Hubungkan perangkat</button><button type="button" data-iot="serial-disconnect" disabled>Putuskan</button></div><div class="iot-state" data-iot="serial-status" role="status">Belum tersambung.</div><details><summary>USB tidak muncul / gagal?</summary><p>Gunakan Chrome/Edge desktop, kabel USB data (bukan hanya pengisian), dan board ESP32 yang menyala; tutup Arduino Serial Monitor atau aplikasi lain yang memakai port. Di Windows cek Device Manager → Ports (COM &amp; LPT), pasang driver USB board dari produsennya bila perlu, lalu coba lagi. Port terbuka tanpa data berarti firmware 115200 baud belum mengirim JSON valid/kalibrasi belum dikonfirmasi. Jika tanpa board, gunakan uji MQTT di sebelah.</p></details></article>
      <article class="iot-control-card"><h4>02 / MQTT over WSS</h4><p><strong>Uji transport langsung tanpa perangkat.</strong> Pilih broker publik uji; aplikasi mengirim tepat satu paket sintetis tanpa data sensor atau kredensial pribadi, menunggu paket itu kembali, lalu putus. Bukan live, bukan alert, bukan pengukuran lapangan.</p>
       <div class="iot-notice"><strong>Uji publik saja.</strong> Broker berbagi akses; jangan kirim data sensitif. Hasil bergantung ketersediaan broker dan jaringan saat uji.</div>
       <label>Broker uji <select data-iot="mqtt-test-broker"><option value="emqx">EMQX — WSS publik</option><option value="mosquitto">Eclipse Mosquitto — WSS publik (cadangan)</option></select></label>
       <label>URL WSS uji<input data-iot="mqtt-test-url" type="text" readonly></label><label>Topik uji eksklusif (acak)<input data-iot="mqtt-test-topic" type="text" readonly placeholder="Dibuat saat uji"></label>
       <div class="iot-form-pair"><label>Username publik<input data-iot="mqtt-test-user" type="text" readonly></label><label>Password publik<input data-iot="mqtt-test-password" type="text" readonly></label></div><div class="iot-controls"><button type="button" data-iot="mqtt-test-fill">Isi pengaturan uji</button><button type="button" data-iot="mqtt-test-run" class="iot-primary">Uji koneksi MQTT</button><button type="button" data-iot="mqtt-test-cancel" disabled>Batalkan uji</button></div><div class="iot-state" data-iot="mqtt-test-status" role="status">Belum diuji. Tekan Uji koneksi MQTT untuk menerima paket nyata dari broker.</div><p><a data-iot="mqtt-test-docs" href="https://www.emqx.com/en/mqtt/public-mqtt5-broker" target="_blank" rel="noopener noreferrer">Dokumentasi broker publik ↗</a></p>
       <details><summary>Opsional: hubungkan broker privat milik Anda</summary><p>Untuk telemetri lapangan gunakan TLS, autentikasi dan ACL read-only broker milik Anda. Jangan masukkan kredensial pribadi ke broker uji.</p>
        <form data-iot="mqtt-form" autocomplete="off"><label>URL WSS<input name="url" type="url" placeholder="wss://broker-anda:443/mqtt" required autocomplete="off" spellcheck="false"></label><label>Topik telemetri<input name="topic" type="text" value="drainwatch/sensor/+/telemetry" required autocomplete="off" spellcheck="false"></label><div class="iot-form-pair"><label>Username<input name="username" type="text" required autocomplete="off" spellcheck="false"></label><label>Password<input name="password" type="password" required autocomplete="new-password"></label></div><div class="iot-controls"><button class="iot-primary" type="submit" data-iot="mqtt-connect">Hubungkan MQTT</button><button type="button" data-iot="mqtt-disconnect" disabled>Putuskan</button></div></form><div class="iot-state" data-iot="mqtt-status" role="status">Belum tersambung. Kredensial tidak disimpan.</div></details></article>
      <article class="iot-control-card"><h4>03 / Server terhubung</h4><p>Gunakan server bawaan untuk sumber data publik tanpa mengisi URL atau token pribadi.</p><div class="iot-controls"><button type="button" class="iot-primary" data-view="backend">Buka server bawaan</button></div><details><summary>Opsional: backend FastAPI HTTPS privat</summary><p>Untuk penyimpanan historis di server milik Anda. Polling langsung setiap 5 detik ke endpoint baca /api/v1/sensors, bukan relay Vercel dan bukan broker bawaan.</p><form data-iot="backend-form" autocomplete="off"><label>Origin backend<input name="url" type="url" placeholder="https://backend-anda.example" required autocomplete="off" spellcheck="false"></label><label>Token baca (bukan token ingest)<input name="token" type="password" autocomplete="new-password" spellcheck="false"></label><div class="iot-controls"><button type="submit" data-iot="backend-connect" class="iot-primary">Hubungkan backend</button><button type="button" data-iot="backend-disconnect" disabled>Putuskan</button></div></form><div class="iot-state" data-iot="backend-status" role="status">Belum tersambung. Server privat belum dikonfigurasi.</div></details></article>
      <article class="iot-control-card"><h4>04 / Rekaman pengukuran USGS</h4><p>73 sampel terukur dan Approved pada stasiun USGS-08074500 · Whiteoak Bayou, Houston, Texas, AS · 02 Mei 12:00 sampai 03 Mei 06:00 UTC 2024, interval 15 menit. Gage height (ft terhadap datum stasiun), bukan kedalaman drainase Bandung.</p><div class="iot-controls"><button type="button" class="iot-primary" data-iot="replay">Putar arsip 73 sampel</button><button type="button" data-iot="archive-load">Muat seluruh arsip</button></div><p><a href="https://waterdata.usgs.gov/monitoring-location/USGS-08074500/" target="_blank" rel="noopener noreferrer">Sumber stasiun USGS ↗</a> · <a href="${ARCHIVE_URL}" download>Unduh dataset JSON</a></p><div class="iot-state" data-iot="archive-status" role="status">Arsip asli. Belum diputar; 1 sampel/0,5 detik saat replay dipercepat. Tidak dianggap live.</div></article>
    </div>
    <div class="iot-toolbar"><button type="button" data-iot="demo">Mulai latihan (data sintetis)</button><label class="iot-file-button">Impor NDJSON <input data-iot="import" type="file" accept=".ndjson,.jsonl,text/plain,application/x-ndjson"></label><button type="button" data-iot="csv" disabled>Ekspor CSV</button><button type="button" data-iot="clear" disabled>Hapus riwayat lokal</button><span data-iot="feedback" role="status"></span></div>
    <div class="iot-stats-grid" data-iot="stats"></div>
    <div class="iot-table-wrap"><table class="iot-table"><thead><tr><th>Node / lokasi</th><th>Sumber & waktu</th><th>Tinggi air</th><th>Status</th><th>Tren 30 menit</th><th>Parameter tambahan</th></tr></thead><tbody data-iot="rows"></tbody></table></div>
    <div class="iot-history-panel"><div><h4>Riwayat pengukuran</h4><label>Pilih stream <select data-iot="history-select" disabled><option value="">Belum ada riwayat</option></select></label><p data-iot="history-info">Data per sumber dan node dipisah untuk mencegah data latihan/arsip dianggap live.</p></div><div data-iot="chart" class="iot-chart" aria-label="Grafik tinggi air"></div></div>
    <div class="iot-footnote" data-iot="storage">Riwayat tersimpan di browser ini, maks. 24 stream × 80 rekaman. Tidak dikirim ke server DrainWatch.</div>
  </div>`;
  const el = name => root.querySelector(`[data-iot="${name}"]`);
  let port = null, reader = null, readerDone = null, serialGeneration = 0, serialActive = false;
  let mqttClient = null, mqttGeneration = 0, mqttActive = false;
  let mqttTestSession=null,mqttTestPrepared=false,mqttTestAbort=null,mqttTestGeneration=0;
  let backendGeneration=0, backendSession=null, backendTimer=null, backendPolling=false;
  const connectedTransports=new Set();
  for(const transport of ['serial','mqtt','backend','demo'])store.setTransportOnline(transport,false);
  let demoTimer = null, renderTimer = null, demoTick = 0, selectedKey = '';
  let invalidCount = 0,archiveRecords=null,replayTimer=null,replayGeneration=0,archiveBusy=false;
  const feedback = msg => text(el('feedback'), msg);
  function serialStatus(value, color = '') { text(el('serial-status'), value); el('serial-status').dataset.state = color; }
  function mqttStatus(value, color = '') { text(el('mqtt-status'), value); el('mqtt-status').dataset.state = color; }
  function mqttTestStatus(value,color=''){text(el('mqtt-test-status'),value);el('mqtt-test-status').dataset.state=color;}
  function backendStatus(value,color=''){text(el('backend-status'),value);el('backend-status').dataset.state=color;}
  function connection(transport,online,{quiet=false}={}){
    store.setTransportOnline(transport,online);
    if(transport!=='demo'){if(online)connectedTransports.add(transport);else connectedTransports.delete(transport);}
    if(!quiet)render();
  }
  function updateButtons() {
    const hasSerial = Boolean(serialAPI?.requestPort) && globalThis.isSecureContext !== false;
    el('serial-connect').disabled = !hasSerial || serialActive;
    el('serial-disconnect').disabled = !serialActive;
    el('mqtt-connect').disabled = mqttActive;
    el('mqtt-disconnect').disabled = !mqttActive;
    for(const name of ['mqtt-test-broker','mqtt-test-fill','mqtt-test-run'])el(name).disabled=Boolean(mqttTestAbort);
    el('mqtt-test-cancel').disabled=!mqttTestAbort;
    el('backend-connect').disabled = Boolean(backendSession) || !fetchImpl;
    el('backend-disconnect').disabled = !backendSession;
  }
  function render() {
    const moment = now();
    const rows = store.latest(moment);
    const summary = store.summary(moment);
    const stats = el('stats');
    stats.replaceChildren();
    for (const [label, value] of [['Stream tersimpan', summary.count], ['Perangkat live (deklarasi)', summary.live], ['Latihan sintetis aktif', summary.simulated],['Dataset arsip',summary.dataset], ['Uji aktif',summary.test], ['Offline',summary.offline], ['Arsip / kedaluwarsa', summary.stale], ['Kritis contoh (live)', summary.critical]]) {
      const block = document.createElement('div');
      const big = document.createElement('strong'); text(big, String(value));
      const small = document.createElement('span'); text(small, label);
      block.append(big, small); stats.append(block);
    }
    const body = el('rows'); body.replaceChildren();
    if (!rows.length) {
      const row = document.createElement('tr'); const cell = document.createElement('td'); cell.colSpan = 6; cell.className = 'iot-empty'; text(cell, 'Belum ada pengukuran. Hubungkan perangkat / MQTT, impor arsip, putar arsip pengukuran USGS, atau pilih latihan sintetis.'); row.append(cell); body.append(row);
    }
    for (const entry of rows) {
      const r = entry.last;
      const archive=r.source==='dataset';
      const row = document.createElement('tr');
      const add = (main, detail = '', tagClass = '') => {
        const cell = document.createElement('td'); const top = document.createElement('strong'); text(top, main); if (tagClass) top.className = tagClass;
        cell.append(top); if (detail) { const bottom = document.createElement('small'); text(bottom, detail); cell.append(bottom); } row.append(cell);
      };
      add(r.sensor_id, r.location || 'Lokasi tidak dilaporkan');
      add(SOURCE_LABEL[r.source], archive?`${new Date(r.timestamp*1000).toISOString().replace('T',' ').slice(0,16)} UTC · ${r.approval_status}`:`${r.transport.toUpperCase()}${r.backend_transport ? '/'+r.backend_transport.toUpperCase() : ''} · ${fmtTime(r.timestamp)}${['browser_receipt','backend_receipt'].includes(r.timestamp_source) ? ' (waktu terima)' : ''}`);
      if(archive){add(`${r.original_value_ft} ft`,'Gage height · datum stasiun, bukan kedalaman');add('Arsip terukur USGS','Approved; bukan situasi terkini','iot-badge iot-stale');add('Tidak diterapkan','Tidak ada ambang/proyeksi banjir Bandung dari datum USGS');add('Tidak dilaporkan','Tidak ada jarak/debit/kimia buatan');body.append(row);continue;}
      add(`${finiteText(r.water_level_cm)} cm`, `Jarak ${finiteText(r.distance_cm)} cm | kapasitas ${finiteText(r.max_capacity_cm)}${r.max_capacity_cm !== null ? ' cm' : ''}`);
      add(entry.offline&&!entry.stale ? 'Offline · rekaman terakhir' : entry.stale ? 'Arsip / stale' : STATUS_LABEL[entry.status], entry.offline ? 'Transport terputus / menunggu paket baru' : entry.stale ? 'Tidak dipakai sebagai kondisi terkini' : 'Bukan peringatan resmi', `iot-badge ${entry.stale||entry.offline ? 'iot-stale' : `iot-${entry.status}`}`);
      add(entry.trend.projection_cm === null ? (entry.offline?'Offline; proyeksi dihentikan':'Belum cukup data') : `${finiteText(entry.trend.projection_cm)} cm (ekstrapolasi)`, entry.trend.trend_cm_per_min === null ? `${entry.trend.sample_count} sampel; perlu ≥3 sepanjang ≥10 detik` : `${finiteText(entry.trend.trend_cm_per_min, 2)} cm/menit · ${entry.trend.sample_count} sampel`);
      add(`pH ${finiteText(r.ph)} | Suhu ${finiteText(r.temperature_c)}${r.temperature_c !== null ? ' °C' : ''}`, `Debit ${finiteText(r.flow_rate_m3h)} | Turb. ${finiteText(r.turbidity_ntu)}`);
      body.append(row);
    }
    el('csv').disabled = !rows.length;
    el('clear').disabled = !rows.length;
    if (!store.persistenceAvailable) text(el('storage'), 'Penyimpanan browser tidak tersedia. Riwayat hanya berada di sesi ini; ekspor CSV sebelum menutup halaman.');
    const select = el('history-select');
    if (!rows.some(r => r.key === selectedKey)) selectedKey = rows[0]?.key || '';
    if (select.options.length !== rows.length || [...select.options].some((opt,i) => opt.value !== rows[i]?.key)) {
      select.replaceChildren();
      if (!rows.length) { const option = document.createElement('option'); option.value=''; text(option,'Belum ada riwayat'); select.append(option); }
      for (const entry of rows) { const option = document.createElement('option'); option.value=entry.key; text(option, `${entry.last.sensor_id} · ${SOURCE_LABEL[entry.last.source]}`); select.append(option); }
    }
    select.value = selectedKey; select.disabled = !rows.length;
    renderChart(rows.find(r => r.key === selectedKey));
    root.dispatchEvent(new CustomEvent('drainwatch:iot', {detail: summary, bubbles: true}));
    const alertDetail={channel:'browser-iot',connected:connectedTransports.size>0,connectedTransports:[...connectedTransports],streamRecords:rows.map(entry=>({id:entry.last.sensor_id,location:entry.last.location,source:entry.last.source,level:entry.last.water_level_cm,time:entry.last.timestamp,timestampSource:entry.last.timestamp_source,stale:entry.stale||entry.offline,streamKey:entry.key,status:entry.status,transport:entry.last.transport,connected:connectedTransports.has(entry.last.transport)&&!entry.offline}))};
    globalThis.__dwAlertSensors={...(globalThis.__dwAlertSensors||{}),'browser-iot':alertDetail};
    root.dispatchEvent(new CustomEvent('drainwatch:sensor-alerts',{bubbles:true,detail:alertDetail}));
  }
  function renderChart(entry) {
    const chart = el('chart'); chart.replaceChildren();
    if (!entry) { text(chart, 'Grafik muncul setelah ada rekaman.');text(el('history-info'),'Data per sumber dan node dipisah untuk mencegah data latihan/arsip dianggap live.'); return; }
    const history = entry.history, archive=entry.last.source==='dataset',unit=archive?'ft':'cm',valueOf=row=>archive?row.gage_height_ft:row.water_level_cm;
    text(el('history-info'), `${history.length} rekaman · ${SOURCE_LABEL[entry.last.source]} · terakhir ${archive?new Date(entry.last.timestamp*1000).toISOString():fmtTime(entry.last.timestamp)}`);
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg'); svg.setAttribute('viewBox','0 0 520 150'); svg.setAttribute('role','img'); svg.setAttribute('aria-label','Tren riwayat tinggi air per stream');
    const highest = Math.max(1, ...history.map(valueOf), entry.last.max_capacity_cm || 0);
    const start = history[0].timestamp, span = Math.max(1, history.at(-1).timestamp - start);
    const points=history.map((v,i)=>`${history.length===1?260:35+(v.timestamp-start)/span*450},${130-valueOf(v)/highest*110}`);
    const grid = document.createElementNS(svg.namespaceURI,'path'); grid.setAttribute('d','M35 20H485 M35 75H485 M35 130H485'); grid.setAttribute('class','iot-chart-grid'); svg.append(grid);
    const line = document.createElementNS(svg.namespaceURI,'polyline'); line.setAttribute('points',points.join(' ')); line.setAttribute('class','iot-chart-line'); svg.append(line);
    if(history.length===1){const dot=document.createElementNS(svg.namespaceURI,'circle');dot.setAttribute('cx','260');dot.setAttribute('cy',String(130-valueOf(history[0])/highest*110));dot.setAttribute('r','4');dot.setAttribute('class','iot-chart-dot');svg.append(dot);}
    const top=document.createElementNS(svg.namespaceURI,'text');top.setAttribute('x','2');top.setAttribute('y','15');text(top,`${highest.toFixed(0)} ${unit}`);svg.append(top);
    const bottom=document.createElementNS(svg.namespaceURI,'text');bottom.setAttribute('x','12');bottom.setAttribute('y','145');text(bottom,`0 ${unit}`);svg.append(bottom);
    chart.append(svg);
  }
  function ingest(payload, options, {quiet = false} = {}) {
    try {
      const {row, inserted} = store.ingest(payload, {...options, now: now()});
      if (inserted && !quiet) { feedback(`${row.sensor_id}: rekaman ${SOURCE_LABEL[row.source]} diterima.`); render(); }
      return inserted;
    } catch {
      invalidCount++;
      if (!quiet) feedback(`${invalidCount} paket ditolak (skema/topik tidak valid); data tidak dibuat-buat.`);
      return false;
    }
  }
  function ingestLine(line, options, flags = {}) {
    if (line.length > MAX_LINE) return false;
    try { return ingest(JSON.parse(line), options, flags); }
    catch { invalidCount++;if(!flags.quiet)feedback(`${invalidCount} paket JSON rusak ditolak.`);return false; }
  }
  async function stopSerial(message='Serial terputus.') {
    serialGeneration++; serialActive=false; updateButtons();connection('serial',false);
    const oldReader=reader, oldPort=port, oldDone=readerDone;
    reader=null;port=null;readerDone=null;
    try { if(oldReader) await oldReader.cancel(); } catch {/* already gone */}
    try { if(oldDone) await oldDone; } catch {}
    try { if(oldPort) await oldPort.close(); } catch {/* already closed or disconnected */}
    serialStatus(message);
  }
  async function startSerial() {
    if (serialActive || !serialAPI?.requestPort || globalThis.isSecureContext === false) return;
    serialActive=true;updateButtons();serialStatus('Menunggu izin perangkat USB…','pending');
    const generation=++serialGeneration;
    let selected;
    try {
      selected=await serialAPI.requestPort(); // Permission prompt begins strictly in a click handler.
      if(generation!==serialGeneration)return;
      await selected.open({baudRate:115200});
      if(generation!==serialGeneration){await selected.close();return;}
      port=selected;
      reader=selected.readable.getReader();
      const localReader=reader, decoder=new TextDecoder(),framer=new LineFramer();
      let releaseReading; readerDone=new Promise(resolve=>{releaseReading=resolve;});
      serialStatus('Port terbuka; menunggu JSON telemetri dari perangkat.','ready');connection('serial',true);
      try {
        while(generation===serialGeneration){const {value,done}=await localReader.read();if(done)break;
          for(const line of framer.push(decoder.decode(value,{stream:true}))){
            if(!line.startsWith('{'))continue; // boot/debug text bukan telemetri
            if(ingestLine(line,{transport:'serial'}))serialStatus('Serial aktif · pengukuran diterima.','ready');
          }
        }
      } finally { try{localReader.releaseLock();}finally{releaseReading();if(reader===localReader){reader=null;readerDone=null;}} }
      if(generation===serialGeneration)await stopSerial('Serial ditutup / perangkat terlepas.');
    } catch(error) {
      if(generation===serialGeneration){const message=error?.name==='NotFoundError'?'Tidak ada port dipilih/terdeteksi. Pastikan board ESP32 menyala, kabel USB data, dan COM port muncul di Device Manager (Windows).':error?.name==='SecurityError'||error?.name==='NotAllowedError'?'Akses serial ditolak. Buka Chrome/Edge desktop melalui HTTPS lalu izinkan pemilihan port.':error?.name==='NetworkError'||error?.name==='InvalidStateError'?'Port tidak dapat dibuka (mungkin sedang dipakai). Tutup Serial Monitor/IDE, periksa driver USB, cabut-pasang board lalu coba lagi.':'Serial gagal / perangkat terputus. Periksa kabel data, driver board dan firmware.';await stopSerial(message);serialStatus(message,'error');}

      else {try{await selected?.close();}catch{}}
    }
  }
  function stopMQTT(message='MQTT terputus.') {
    mqttGeneration++; mqttActive=false; const old=mqttClient;mqttClient=null;connection('mqtt',false);
    if(old){try{old.end(true,()=>{});}catch{}}
    updateButtons();mqttStatus(message);
    const form=el('mqtt-form');form.elements.password.value='';form.elements.username.value='';
  }
  async function startMQTT(event) {
    event.preventDefault();if(mqttActive)return;
    const form=el('mqtt-form');let config;
    try{config=validateMQTTConfig({url:form.elements.url.value.trim(),topic:form.elements.topic.value.trim(),username:form.elements.username.value,password:form.elements.password.value});if(publicTestBrokerHostname(config.url))throw new Error('Broker publik ini hanya untuk Uji koneksi MQTT di atas; jangan gunakan topik atau kredensial privat.');}
    catch(error){mqttStatus(error.message,'error');return;}
    mqttActive=true;updateButtons();mqttStatus('Memulai koneksi broker WSS…','pending');
    const generation=++mqttGeneration;
    form.elements.password.value='';form.elements.username.value='';
    try{
      const mqtt=await mqttLoader();if(generation!==mqttGeneration)return;
      const requestedTopic=config.topic;
      const client=mqtt.connect(config.url,{username:config.username,password:config.password,protocolVersion:4,connectTimeout:10000,reconnectPeriod:5000,clean:true,resubscribe:false});
      let hadSubscription=false,reconnectAttempts=0;
      config.password='';config.username=''; config=null; mqttClient=client;
      client.on('connect',()=>{if(generation!==mqttGeneration)return;
        hadSubscription=false;connection('mqtt',false);mqttStatus('TLS/MQTT tersambung; meminta akses topik…','pending');
        client.subscribe(requestedTopic,{qos:1},(err,granted)=>{
          if(generation!==mqttGeneration)return;
          if(err || !granted?.some(g=>g.topic===requestedTopic && g.qos<128)){stopMQTT('Broker menolak akses topik telemetri. Periksa ACL dan sambungkan kembali.');mqttStatus('Broker menolak akses topik telemetri.','error');return;}
          hadSubscription=true;reconnectAttempts=0;connection('mqtt',true);mqttStatus('MQTT tersambung · menunggu pesan telemetri.','ready');
        });
      });
      client.on('message',(topic,message,packet)=>{if(generation!==mqttGeneration || !hadSubscription || message.length>MAX_LINE || (!requestedTopic.includes('+') && topic!==requestedTopic))return;
        const data=new TextDecoder().decode(message);
        if(ingestLine(data,{transport:'mqtt',topic,retained:packet?.retain===true}))mqttStatus(packet?.retain?'MQTT tersambung · arsip retained diterima.':'MQTT tersambung · paket diterima.','ready');
      });
      client.on('reconnect',()=>{if(generation!==mqttGeneration)return;hadSubscription=false;connection('mqtt',false);if(++reconnectAttempts>6){stopMQTT('Broker belum tersedia setelah enam percobaan. Sambungkan kembali secara manual.');return;}mqttStatus('Broker belum terhubung; mencoba ulang…','pending');});
      client.on('offline',()=>{if(generation===mqttGeneration){hadSubscription=false;connection('mqtt',false);mqttStatus('Broker offline; rekaman terakhir tidak dihitung live.','error');}});
      client.on('close',()=>{if(generation===mqttGeneration){hadSubscription=false;connection('mqtt',false);mqttStatus('Koneksi broker terputus; rekaman terakhir offline.','error');}});
      client.on('error',error=>{if(generation!==mqttGeneration)return;hadSubscription=false;connection('mqtt',false);if([4,5,134,135].includes(error?.code)){stopMQTT('Broker menolak autentikasi. Periksa kredensial.');mqttStatus('Autentikasi broker gagal.','error');return;}mqttStatus('Koneksi WSS gagal (broker/TLS/autentikasi/topik). Cek konfigurasi atau putuskan.','error');});
    }catch{if(config){config.password='';config.username='';}if(generation===mqttGeneration){stopMQTT('MQTT tidak tersambung. Pustaka atau jaringan tidak tersedia.');mqttStatus('MQTT tidak tersambung. Pustaka atau jaringan tidak tersedia.','error');}}
  }
  function fillMQTTTestSettings(makeTopic=false){
    const brokerId=el('mqtt-test-broker').value||DEFAULT_MQTT_TEST_BROKER;const broker=PUBLIC_MQTT_TEST_BROKERS[brokerId];
    if(!broker)return false;
    el('mqtt-test-url').value=broker.url;el('mqtt-test-user').value=broker.username||'Tidak diperlukan';el('mqtt-test-password').value=broker.password||'Tidak diperlukan';el('mqtt-test-docs').href=broker.docs;
    if(makeTopic){
      try{mqttTestSession=createMQTTTestSession(brokerId,mqttTestCrypto);mqttTestPrepared=true;el('mqtt-test-topic').value=mqttTestSession.topic;mqttTestStatus('Setelan uji terisi. Tekan Uji koneksi MQTT; belum ada koneksi atau pengiriman paket.');return true;}
      catch{mqttTestSession=null;mqttTestPrepared=false;el('mqtt-test-topic').value='';mqttTestStatus('Generator acak aman tidak tersedia. Gunakan browser modern melalui HTTPS.','error');return false;}
    }
    mqttTestSession=null;mqttTestPrepared=false;el('mqtt-test-topic').value='';mqttTestStatus('Belum diuji. Tekan Uji koneksi MQTT untuk menerima paket nyata dari broker.');return true;
  }
  function cancelMQTTTest(report=true){mqttTestGeneration++;const old=mqttTestAbort;mqttTestAbort=null;if(old)old.abort();updateButtons();if(old&&report)mqttTestStatus('Uji dibatalkan; koneksi ditutup. Tidak ada hasil uji sukses.','error');}
  async function startMQTTTest(){
    if(mqttTestAbort)return;
    if(!mqttTestPrepared&&!fillMQTTTestSettings(true))return;
    const session=mqttTestSession;mqttTestPrepared=false;const generation=++mqttTestGeneration;const runAbort=new AbortController();mqttTestAbort=runAbort;updateButtons();mqttTestStatus('Menyiapkan uji MQTT…','pending');
    const phases={connecting:'Menghubungkan WSS ke broker uji…',subscribing:'WSS/MQTT tersambung · meminta satu topik acak…',awaiting_echo:'Topik diakui broker · mengirim 1 paket uji sintetis dan menunggu kembali…'};
    try{
      const mqtt=await mqttLoader();if(generation!==mqttTestGeneration)return;
      const result=await runMQTTTest(mqtt,session,{timeoutMs:mqttTestTimeoutMs,signal:runAbort.signal,onProgress:phase=>{if(generation===mqttTestGeneration)mqttTestStatus(phases[phase]||phase,'pending');}});
      if(generation!==mqttTestGeneration)return;
      mqttTestAbort=null;updateButtons();
      if(result.ok){mqttTestStatus(`BERHASIL · 1/1 paket uji diterima kembali dari broker (${result.elapsedMs} ms total). Koneksi ditutup. Ini bukti transport MQTT bekerja saat uji, bukan sensor lapangan.`,'ready');}
      else{const reason={timeout:'waktu koneksi/paket habis',subscription_denied:'topik tidak disetujui broker',publish_failed:'paket gagal dikirim',connection_error:'koneksi WSS/TLS/broker gagal',connection_closed:'koneksi broker ditutup sebelum paket kembali',cancelled:'uji dibatalkan',invalid_session:'setelan uji tidak valid'}[result.reason]||'hasil belum diterima';mqttTestStatus(`BELUM BERHASIL · ${reason}. Tidak ada hasil palsu. Coba kembali atau pilih broker uji cadangan; jaringan/broker publik dapat tidak tersedia.`,'error');}
    }catch{if(generation===mqttTestGeneration){mqttTestAbort=null;updateButtons();mqttTestStatus('Pustaka MQTT atau koneksi uji tidak tersedia. Tidak ada paket yang diklaim sukses.','error');}}
  }
  async function readBoundedJSON(response){
    const type=(response.headers?.get('content-type')||'').toLowerCase();if(!type.includes('application/json'))throw new Error('Endpoint tidak mengembalikan JSON');
    const max=1_000_000, declared=response.headers?.get('content-length');if(declared&&Number(declared)>max)throw new Error('Respons backend terlalu besar');
    if(!response.body?.getReader){const value=await response.text();if(value.length>max)throw new Error('Respons backend terlalu besar');return JSON.parse(value);}
    const localReader=response.body.getReader(), decoder=new TextDecoder();let size=0,content='';
    try{while(true){const {value,done}=await localReader.read();if(done)break;size+=value.byteLength;if(size>max){await localReader.cancel();throw new Error('Respons backend terlalu besar');}content+=decoder.decode(value,{stream:true});}content+=decoder.decode();return JSON.parse(content);}finally{localReader.releaseLock();}
  }
  function stopBackend(message='Backend HTTP terputus.'){
    backendGeneration++;const old=backendSession;backendSession=null;backendPolling=false;clearInterval(backendTimer);backendTimer=null;
    if(old){old.abort.abort();old.token='';}connection('backend',false);updateButtons();backendStatus(message);el('backend-form').elements.token.value='';
  }
  async function pollBackend(generation){
    if(!backendSession||generation!==backendGeneration||backendPolling)return;
    const session=backendSession;backendPolling=true;const controller=new AbortController();const timeout=setTimeout(()=>controller.abort(),backendTimeoutMs);const abort=()=>controller.abort();session.abort.signal.addEventListener('abort',abort,{once:true});
    try{
      const headers={Accept:'application/json'};if(session.token)headers['X-DrainWatch-Read-Token']=session.token;
      const response=await fetchImpl(session.origin+'/api/v1/sensors',{method:'GET',cache:'no-store',credentials:'omit',redirect:'error',signal:controller.signal,headers});
      if(response.status===401||response.status===403){if(generation===backendGeneration){stopBackend('Token baca ditolak. Periksa token backend.');backendStatus('Autentikasi pembaca gagal.','error');}return;}
      if(!response.ok)throw new Error('HTTP '+response.status);
      const payload=await readBoundedJSON(response);
      if(generation!==backendGeneration)return;
      if(!payload||Array.isArray(payload)||typeof payload!=='object'||Object.keys(payload).length>200)throw new Error('Format atau ukuran snapshot tidak valid');
      connection('backend',true,{quiet:true});
      let accepted=0,invalid=0;const present=new Set();
      for(const [id,raw] of Object.entries(payload)){
        if(!raw||raw.sensor_id!==id){invalid++;continue;}
        try{const {row,inserted}=store.ingest(raw,{transport:'backend',now:now()});present.add(store.key(row));if(inserted)accepted++;}catch{invalid++;}
      }
      store.markMissingTransportRows('backend',present);
      backendStatus(`Backend terhubung · ${present.size} stream diterima (${accepted} baru)${invalid?` · ${invalid} ditolak`:''}. ${fmtTime(now())}`,'ready');render();
    }catch(error){if(generation===backendGeneration){connection('backend',false);backendStatus(`Backend offline (${error.name==='AbortError'?'waktu habis': 'HTTP/CORS/TLS/format gagal'}). Rekaman lama tidak dihitung live; polling akan mencoba ulang.`,'error');}}
    finally{clearTimeout(timeout);session.abort.signal.removeEventListener('abort',abort);if(generation===backendGeneration)backendPolling=false;}
  }
  function startBackend(event){event.preventDefault();if(backendSession||!fetchImpl)return;const form=el('backend-form');let config;
    try{config=validateBackendConfig({url:form.elements.url.value.trim(),token:form.elements.token.value},browserLocation);}catch(error){backendStatus(error.message,'error');return;}
    form.elements.token.value='';backendSession={...config,abort:new AbortController()};config.token='';const generation=++backendGeneration;
    updateButtons();connection('backend',false);backendStatus('Menghubungkan ke backend HTTPS…','pending');pollBackend(generation);backendTimer=setInterval(()=>pollBackend(generation),Math.max(1000,backendPollMs));
  }
  function demoSample(){demoTick++;const level=Number((48+12*Math.sin(demoTick/6)).toFixed(1));ingest({sensor_id:'DEMO-01',location:'Lokasi fiktif untuk latihan sintetis',source:'simulated',distance_cm:Number((120-level).toFixed(1)),water_level_cm:level,max_capacity_cm:120},{transport:'demo'});}
  function toggleDemo(){if(demoTimer){clearInterval(demoTimer);demoTimer=null;connection('demo',false);text(el('demo'),'Mulai latihan (data sintetis)');feedback('Latihan dihentikan. Rekaman tetap berlabel data sintetis.');return;}
    connection('demo',true);demoSample();demoTimer=setInterval(demoSample,2000);text(el('demo'),'Hentikan latihan');}
  async function loadArchive(){
    if(archiveRecords)return archiveRecords;
    const value=archiveLoader?await archiveLoader():await fetchImpl(ARCHIVE_URL,{credentials:'omit',cache:'force-cache'}).then(response=>{if(!response.ok)throw new Error('Arsip lokal tidak tersedia');return response.json();});
    archiveRecords=validateUSGSArchive(value);return archiveRecords;
  }
  function stopReplay(message='Replay dijeda. Waktu rekaman asli tetap dipertahankan.'){
    replayGeneration++;if(replayTimer){clearInterval(replayTimer);replayTimer=null;}archiveBusy=false;el('replay').disabled=false;el('archive-load').disabled=false;text(el('replay'),'Putar arsip 73 sampel');text(el('archive-status'),message);
  }
  async function beginArchive(play){
    if(replayTimer){stopReplay();return;}
    if(archiveBusy)return;archiveBusy=true;const generation=++replayGeneration;el('replay').disabled=true;el('archive-load').disabled=true;text(el('archive-status'),'Memuat arsip lokal terukur USGS…');
    try{const records=await loadArchive();if(generation!==replayGeneration)return;store.clearSource('dataset');selectedKey='dataset:USGS-08074500';let index=0;
      const add=()=>{const row=records[index++];store.ingest(row,{transport:'dataset',now:now()});render();text(el('archive-status'),`${index}/${records.length} pengukuran asli USGS · ${row.original_value_ft} ft · ${new Date(row.timestamp*1000).toISOString()} · bukan live Bandung.`);};
      if(!play){while(index<records.length){store.ingest(records[index++],{transport:'dataset',now:now()});}render();stopReplay(`${records.length} pengukuran Approved dimuat. Arsip gage height USGS, bukan data drainase Bandung.`);return;}
      archiveBusy=false;el('replay').disabled=false;text(el('replay'),'Hentikan replay');add();replayTimer=setInterval(()=>{if(generation!==replayGeneration)return;add();if(index>=records.length)stopReplay(`Replay selesai · ${records.length} pengukuran Approved USGS. Tidak ada klaim kondisi terkini.`);},Math.max(50,replayIntervalMs));
    }catch{if(generation===replayGeneration)stopReplay('Arsip USGS tidak dapat dimuat/validasi. Tidak dibuat data pengganti.');}
  }
  async function importFile(event){const file=event.target.files?.[0];event.target.value='';if(!file)return;
    if(file.size>1_000_000){feedback('Arsip terlalu besar (maks. 1 MB).');return;}
    try{const lines=(await file.text()).split(/\r?\n/).filter(line=>line.trim());if(lines.length>500){feedback('Arsip dibatasi 500 baris NDJSON.');return;}
      let accepted=0;for(const line of lines)if(ingestLine(line,{transport:'import'},{quiet:true}))accepted++;
      feedback(`${accepted}/${lines.length} baris ditambahkan sebagai IMPOR / ARSIP, bukan telemetri live.`);render();
    }catch{feedback('Arsip tidak dapat dibaca.');}}
  function downloadCSV(){const file=new Blob([toCSV(store.rows())],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(file);const a=document.createElement('a');a.href=url;a.download='drainwatch-iot-history.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  const clearHistory=()=>{if(globalThis.confirm?.('Hapus seluruh riwayat IoT yang tersimpan di browser ini?')){store.clear();feedback('Riwayat lokal dihapus.');render();}};
  el('serial-connect').addEventListener('click',startSerial);el('serial-disconnect').addEventListener('click',()=>stopSerial());el('mqtt-form').addEventListener('submit',startMQTT);el('mqtt-disconnect').addEventListener('click',()=>stopMQTT());el('mqtt-test-broker').addEventListener('change',()=>fillMQTTTestSettings(false));el('mqtt-test-fill').addEventListener('click',()=>fillMQTTTestSettings(true));el('mqtt-test-run').addEventListener('click',startMQTTTest);el('mqtt-test-cancel').addEventListener('click',()=>cancelMQTTTest());el('backend-form').addEventListener('submit',startBackend);el('backend-disconnect').addEventListener('click',()=>stopBackend());el('demo').addEventListener('click',toggleDemo);el('replay').addEventListener('click',()=>beginArchive(true));el('archive-load').addEventListener('click',()=>beginArchive(false));el('import').addEventListener('change',importFile);el('csv').addEventListener('click',downloadCSV);el('clear').addEventListener('click',clearHistory);el('history-select').addEventListener('change',event=>{selectedKey=event.target.value;render();});
  if(!serialAPI?.requestPort || globalThis.isSecureContext===false)serialStatus('Web Serial tidak tersedia pada browser/perangkat ini. Gunakan Chrome/Edge desktop dengan HTTPS atau MQTT WSS.','error');
  const pageHide=()=>{cancelMQTTTest(false);stopSerial();stopMQTT();stopBackend();if(replayTimer||archiveBusy)stopReplay();if(demoTimer){clearInterval(demoTimer);demoTimer=null;connection('demo',false);}};
  globalThis.addEventListener?.('pagehide',pageHide);
  fillMQTTTestSettings(false);updateButtons();render();renderTimer=setInterval(render,5000);
  return {store, render, destroy(){clearInterval(renderTimer);globalThis.removeEventListener?.('pagehide',pageHide);pageHide();delete root.dataset.iotMounted;}};
}

// Independent module, loaded as type=module by the dashboard; no network connection on startup.
if (typeof document !== 'undefined') {
  const attach = () => {const root=document.getElementById('iot-workspace');if(root)mountIoT(root);};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',attach,{once:true});else attach();
}
