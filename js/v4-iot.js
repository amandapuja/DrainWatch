import {TelemetryStore, LineFramer, MAX_LINE, validateMQTTConfig, toCSV} from './iot-core.js';

const SOURCE_LABEL = {live: 'Perangkat (deklarasi live)', simulated: 'Simulasi', imported: 'Impor / arsip', unknown: 'Asal belum terverifikasi'};
const STATUS_LABEL = {normal: 'Normal contoh', warning: 'Waspada contoh', critical: 'Kritis contoh'};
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

export function mountIoT(root, {storage, mqttLoader = loadMQTT, serialAPI = globalThis.navigator?.serial, now = () => Date.now()/1000} = {}) {
  if (!root) return null;
  if (root.dataset.iotMounted === 'true') return null;
  root.dataset.iotMounted = 'true';
  if (storage === undefined) {
    try { storage = globalThis.localStorage; } catch { storage = null; }
  }
  const store = new TelemetryStore({storage});
  root.innerHTML = `
  <div class="iot-lab">
    <div class="iot-topline"><div><span class="iot-kicker">AKUISISI DATA · WEB NATIVE</span><h3>IoT Observation Lab</h3><p>Hubungkan ESP32 melalui USB serial, atau gunakan broker MQTT WSS privat. Tidak perlu backend lokal untuk antarmuka ini.</p></div><span class="iot-tag">READ ONLY</span></div>
    <div class="iot-notice"><strong>Data tidak otomatis tersedia.</strong> Sensor harus benar-benar mengirim pengukuran. Label live adalah deklarasi perangkat, bukan verifikasi lapangan; ambang 50/80 cm dan proyeksi tren hanya contoh penelitian.</div>
    <div class="iot-controls-grid">
      <article class="iot-control-card"><h4>01 / Web Serial USB</h4><p>Chrome/Edge desktop dengan HTTPS dan kabel data USB. Firmware: 115200 baud, satu JSON per baris.</p><div class="iot-controls"><button type="button" data-iot="serial-connect" class="iot-primary">Hubungkan perangkat</button><button type="button" data-iot="serial-disconnect" disabled>Putuskan</button></div><div class="iot-state" data-iot="serial-status" role="status">Belum tersambung.</div></article>
      <article class="iot-control-card"><h4>02 / MQTT over WSS</h4><p>Broker privat dengan TLS, WebSocket, autentikasi, dan ACL baca telemetri. Tidak ada broker publik bawaan.</p>
        <form data-iot="mqtt-form" autocomplete="off"><label>URL WSS<input name="url" type="url" placeholder="wss://broker-anda:443/mqtt" required autocomplete="off" spellcheck="false"></label><label>Topik telemetri<input name="topic" type="text" value="drainwatch/sensor/+/telemetry" required autocomplete="off" spellcheck="false"></label><div class="iot-form-pair"><label>Username<input name="username" type="text" required autocomplete="off" spellcheck="false"></label><label>Password<input name="password" type="password" required autocomplete="new-password"></label></div><div class="iot-controls"><button class="iot-primary" type="submit" data-iot="mqtt-connect">Hubungkan MQTT</button><button type="button" data-iot="mqtt-disconnect" disabled>Putuskan</button></div></form><div class="iot-state" data-iot="mqtt-status" role="status">Belum tersambung. Kredensial tidak disimpan.</div></article>
    </div>
    <div class="iot-toolbar"><button type="button" data-iot="demo">Mulai simulasi</button><label class="iot-file-button">Impor NDJSON <input data-iot="import" type="file" accept=".ndjson,.jsonl,text/plain,application/x-ndjson"></label><button type="button" data-iot="csv" disabled>Ekspor CSV</button><button type="button" data-iot="clear" disabled>Hapus riwayat lokal</button><span data-iot="feedback" role="status"></span></div>
    <div class="iot-stats-grid" data-iot="stats"></div>
    <div class="iot-table-wrap"><table class="iot-table"><thead><tr><th>Node / lokasi</th><th>Sumber & waktu</th><th>Tinggi air</th><th>Status</th><th>Tren 30 menit</th><th>Parameter tambahan</th></tr></thead><tbody data-iot="rows"></tbody></table></div>
    <div class="iot-history-panel"><div><h4>Riwayat pengukuran</h4><label>Pilih stream <select data-iot="history-select" disabled><option value="">Belum ada riwayat</option></select></label><p data-iot="history-info">Data per sumber dan node dipisah untuk mencegah simulasi dianggap live.</p></div><div data-iot="chart" class="iot-chart" aria-label="Grafik tinggi air"></div></div>
    <div class="iot-footnote" data-iot="storage">Riwayat tersimpan di browser ini, maks. 24 stream × 80 rekaman. Tidak dikirim ke server DrainWatch.</div>
  </div>`;
  const el = name => root.querySelector(`[data-iot="${name}"]`);
  let port = null, reader = null, readerDone = null, serialGeneration = 0, serialActive = false;
  let mqttClient = null, mqttGeneration = 0, mqttActive = false;
  let demoTimer = null, renderTimer = null, demoTick = 0, selectedKey = '';
  let invalidCount = 0;
  const feedback = msg => text(el('feedback'), msg);
  function serialStatus(value, color = '') { text(el('serial-status'), value); el('serial-status').dataset.state = color; }
  function mqttStatus(value, color = '') { text(el('mqtt-status'), value); el('mqtt-status').dataset.state = color; }
  function updateButtons() {
    const hasSerial = Boolean(serialAPI?.requestPort) && globalThis.isSecureContext !== false;
    el('serial-connect').disabled = !hasSerial || serialActive;
    el('serial-disconnect').disabled = !serialActive;
    el('mqtt-connect').disabled = mqttActive;
    el('mqtt-disconnect').disabled = !mqttActive;
  }
  function render() {
    const moment = now();
    const rows = store.latest(moment);
    const summary = store.summary(moment);
    const stats = el('stats');
    stats.replaceChildren();
    for (const [label, value] of [['Stream tersimpan', summary.count], ['Perangkat live (deklarasi)', summary.live], ['Simulasi aktif', summary.simulated], ['Arsip / kedaluwarsa', summary.stale], ['Kritis contoh (live)', summary.critical]]) {
      const block = document.createElement('div');
      const big = document.createElement('strong'); text(big, String(value));
      const small = document.createElement('span'); text(small, label);
      block.append(big, small); stats.append(block);
    }
    const body = el('rows'); body.replaceChildren();
    if (!rows.length) {
      const row = document.createElement('tr'); const cell = document.createElement('td'); cell.colSpan = 6; cell.className = 'iot-empty'; text(cell, 'Belum ada pengukuran. Hubungkan perangkat / MQTT, impor arsip, atau aktifkan simulasi secara eksplisit.'); row.append(cell); body.append(row);
    }
    for (const entry of rows) {
      const r = entry.last;
      const row = document.createElement('tr');
      const add = (main, detail = '', tagClass = '') => {
        const cell = document.createElement('td'); const top = document.createElement('strong'); text(top, main); if (tagClass) top.className = tagClass;
        cell.append(top); if (detail) { const bottom = document.createElement('small'); text(bottom, detail); cell.append(bottom); } row.append(cell);
      };
      add(r.sensor_id, r.location || 'Lokasi tidak dilaporkan');
      add(SOURCE_LABEL[r.source], `${r.transport.toUpperCase()} · ${fmtTime(r.timestamp)}${r.timestamp_source === 'browser_receipt' ? ' (waktu terima)' : ''}`);
      add(`${finiteText(r.water_level_cm)} cm`, `Jarak ${finiteText(r.distance_cm)} cm | kapasitas ${finiteText(r.max_capacity_cm)}${r.max_capacity_cm !== null ? ' cm' : ''}`);
      add(entry.stale ? 'Arsip / stale' : STATUS_LABEL[entry.status], entry.stale ? 'Tidak dipakai sebagai kondisi terkini' : 'Bukan peringatan resmi', `iot-badge ${entry.stale ? 'iot-stale' : `iot-${entry.status}`}`);
      add(entry.trend.projection_cm === null ? 'Belum cukup data' : `${finiteText(entry.trend.projection_cm)} cm (ekstrapolasi)`, entry.trend.trend_cm_per_min === null ? `${entry.trend.sample_count} sampel; perlu ≥3 sepanjang ≥10 detik` : `${finiteText(entry.trend.trend_cm_per_min, 2)} cm/menit · ${entry.trend.sample_count} sampel`);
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
  }
  function renderChart(entry) {
    const chart = el('chart'); chart.replaceChildren();
    if (!entry) { text(chart, 'Grafik muncul setelah ada rekaman.'); return; }
    const history = entry.history;
    text(el('history-info'), `${history.length} rekaman · ${SOURCE_LABEL[entry.last.source]} · terakhir ${fmtTime(entry.last.timestamp)}`);
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg'); svg.setAttribute('viewBox','0 0 520 150'); svg.setAttribute('role','img'); svg.setAttribute('aria-label','Tren riwayat tinggi air per stream');
    const highest = Math.max(1, ...history.map(v=>v.water_level_cm), entry.last.max_capacity_cm || 0);
    const start = history[0].timestamp, span = Math.max(1, history.at(-1).timestamp - start);
    const points=history.map((v,i)=>`${history.length===1?260:35+(v.timestamp-start)/span*450},${130-v.water_level_cm/highest*110}`);
    const grid = document.createElementNS(svg.namespaceURI,'path'); grid.setAttribute('d','M35 20H485 M35 75H485 M35 130H485'); grid.setAttribute('class','iot-chart-grid'); svg.append(grid);
    const line = document.createElementNS(svg.namespaceURI,'polyline'); line.setAttribute('points',points.join(' ')); line.setAttribute('class','iot-chart-line'); svg.append(line);
    if(history.length===1){const dot=document.createElementNS(svg.namespaceURI,'circle');dot.setAttribute('cx','260');dot.setAttribute('cy',String(130-history[0].water_level_cm/highest*110));dot.setAttribute('r','4');dot.setAttribute('class','iot-chart-dot');svg.append(dot);}
    const top=document.createElementNS(svg.namespaceURI,'text');top.setAttribute('x','2');top.setAttribute('y','15');text(top,`${highest.toFixed(0)} cm`);svg.append(top);
    const bottom=document.createElementNS(svg.namespaceURI,'text');bottom.setAttribute('x','12');bottom.setAttribute('y','145');text(bottom,'0 cm');svg.append(bottom);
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
    catch { return false; }
  }
  async function stopSerial(message='Serial terputus.') {
    serialGeneration++; serialActive=false; updateButtons();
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
      serialStatus('Port terbuka; menunggu JSON telemetri dari perangkat.','ready');
      try {
        while(generation===serialGeneration){const {value,done}=await localReader.read();if(done)break;
          for(const line of framer.push(decoder.decode(value,{stream:true}))){
            if(!line.startsWith('{'))continue; // boot/debug text bukan telemetri
            if(ingestLine(line,{transport:'serial'}))serialStatus('Serial aktif · pengukuran diterima.','ready');
          }
        }
      } finally { try{localReader.releaseLock();}finally{releaseReading();if(reader===localReader){reader=null;readerDone=null;}} }
      if(generation===serialGeneration)await stopSerial('Serial ditutup / perangkat terlepas.');
    } catch {
      if(generation===serialGeneration){await stopSerial('Serial tidak tersambung. Izin ditolak, port sibuk, atau perangkat terlepas.');serialStatus('Serial gagal / tidak aktif.','error');}
      else {try{await selected?.close();}catch{}}
    }
  }
  function stopMQTT(message='MQTT terputus.') {
    mqttGeneration++; mqttActive=false; const old=mqttClient;mqttClient=null;
    if(old){try{old.end(true,()=>{});}catch{}}
    updateButtons();mqttStatus(message);
    const form=el('mqtt-form');form.elements.password.value='';form.elements.username.value='';
  }
  async function startMQTT(event) {
    event.preventDefault();if(mqttActive)return;
    const form=el('mqtt-form');let config;
    try{config=validateMQTTConfig({url:form.elements.url.value.trim(),topic:form.elements.topic.value.trim(),username:form.elements.username.value,password:form.elements.password.value});}
    catch(error){mqttStatus(error.message,'error');return;}
    mqttActive=true;updateButtons();mqttStatus('Memulai koneksi broker WSS…','pending');
    const generation=++mqttGeneration;
    form.elements.password.value='';form.elements.username.value='';
    try{
      const mqtt=await mqttLoader();if(generation!==mqttGeneration)return;
      const requestedTopic=config.topic;
      const client=mqtt.connect(config.url,{username:config.username,password:config.password,protocolVersion:4,connectTimeout:10000,reconnectPeriod:2500,clean:true,resubscribe:false});
      config.password='';config.username=''; config=null; mqttClient=client;
      client.on('connect',()=>{if(generation!==mqttGeneration)return;
        mqttStatus('TLS/MQTT tersambung; meminta akses topik…','pending');
        client.subscribe(requestedTopic,{qos:1},(err,granted)=>{
          if(generation!==mqttGeneration)return;
          if(err || !granted?.some(g=>g.topic===requestedTopic && g.qos<128)){mqttStatus('Broker menolak akses topik telemetri.','error');return;}
          mqttStatus('MQTT tersambung · menunggu pesan telemetri.','ready');
        });
      });
      client.on('message',(topic,message,packet)=>{if(generation!==mqttGeneration || message.length>MAX_LINE || (!requestedTopic.includes('+') && topic!==requestedTopic))return;
        const data=new TextDecoder().decode(message);
        if(ingestLine(data,{transport:'mqtt',topic,retained:packet?.retain===true}))mqttStatus(packet?.retain?'MQTT tersambung · arsip retained diterima.':'MQTT tersambung · paket diterima.','ready');
      });
      client.on('reconnect',()=>{if(generation===mqttGeneration)mqttStatus('Broker belum terhubung; mencoba ulang…','pending');});
      client.on('offline',()=>{if(generation===mqttGeneration)mqttStatus('Broker offline; data terakhir dapat kedaluwarsa.','error');});
      client.on('close',()=>{if(generation===mqttGeneration)mqttStatus('Koneksi broker terputus; belum ada data baru.','error');});
      client.on('error',()=>{if(generation===mqttGeneration)mqttStatus('Koneksi WSS gagal (broker/TLS/autentikasi/topik). Cek konfigurasi atau putuskan.','error');});
    }catch{if(config){config.password='';config.username='';}if(generation===mqttGeneration){stopMQTT('MQTT tidak tersambung. Pustaka atau jaringan tidak tersedia.');mqttStatus('MQTT tidak tersambung. Pustaka atau jaringan tidak tersedia.','error');}}
  }
  function demoSample(){demoTick++;const level=Number((48+12*Math.sin(demoTick/6)).toFixed(1));ingest({sensor_id:'DEMO-01',location:'Lokasi fiktif untuk simulasi',source:'simulated',distance_cm:Number((120-level).toFixed(1)),water_level_cm:level,max_capacity_cm:120},{transport:'demo'});}
  function toggleDemo(){if(demoTimer){clearInterval(demoTimer);demoTimer=null;text(el('demo'),'Mulai simulasi');feedback('Simulasi dihentikan. Rekaman tetap berlabel simulasi.');return;}
    demoSample();demoTimer=setInterval(demoSample,2000);text(el('demo'),'Hentikan simulasi');}
  async function importFile(event){const file=event.target.files?.[0];event.target.value='';if(!file)return;
    if(file.size>1_000_000){feedback('Arsip terlalu besar (maks. 1 MB).');return;}
    try{const lines=(await file.text()).split(/\r?\n/).filter(line=>line.trim());if(lines.length>500){feedback('Arsip dibatasi 500 baris NDJSON.');return;}
      let accepted=0;for(const line of lines)if(ingestLine(line,{transport:'import'},{quiet:true}))accepted++;
      feedback(`${accepted}/${lines.length} baris ditambahkan sebagai IMPOR / ARSIP, bukan telemetri live.`);render();
    }catch{feedback('Arsip tidak dapat dibaca.');}}
  function downloadCSV(){const file=new Blob([toCSV(store.rows())],{type:'text/csv;charset=utf-8'});const url=URL.createObjectURL(file);const a=document.createElement('a');a.href=url;a.download='drainwatch-iot-history.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  const clearHistory=()=>{if(globalThis.confirm?.('Hapus seluruh riwayat IoT yang tersimpan di browser ini?')){store.clear();feedback('Riwayat lokal dihapus.');render();}};
  el('serial-connect').addEventListener('click',startSerial);el('serial-disconnect').addEventListener('click',()=>stopSerial());el('mqtt-form').addEventListener('submit',startMQTT);el('mqtt-disconnect').addEventListener('click',()=>stopMQTT());el('demo').addEventListener('click',toggleDemo);el('import').addEventListener('change',importFile);el('csv').addEventListener('click',downloadCSV);el('clear').addEventListener('click',clearHistory);el('history-select').addEventListener('change',event=>{selectedKey=event.target.value;render();});
  if(!serialAPI?.requestPort || globalThis.isSecureContext===false)serialStatus('Web Serial tidak tersedia pada browser/perangkat ini. Gunakan Chrome/Edge desktop dengan HTTPS atau MQTT WSS.','error');
  updateButtons();render();renderTimer=setInterval(render,5000);
  return {store, render, destroy(){clearInterval(renderTimer);if(demoTimer)clearInterval(demoTimer);stopSerial();stopMQTT();delete root.dataset.iotMounted;}};
}

// Independent module, loaded as type=module by the dashboard; no network connection on startup.
if (typeof document !== 'undefined') {
  const attach = () => {const root=document.getElementById('iot-workspace');if(root)mountIoT(root);};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',attach,{once:true});else attach();
}
