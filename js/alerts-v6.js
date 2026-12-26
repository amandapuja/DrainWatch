// Threshold notifications based on received observations, not generated readings.
// These are prototype research thresholds, NOT BPBD/BMKG warnings or flood predictions.
export const ALERT_LIMITS = Object.freeze({ rainWarning:10, rainCritical:20, levelWarning:50, levelCritical:80, sensorFreshSeconds:120, weatherFreshMs:2*60*60*1000, cooldownMs:5*60*1000, historyLimit:30 });
const CHANNELS = ['browser-iot','backend'];
const SEVERITY_RANK = { warning:1, critical:2 };
const finite = value => typeof value==='number' && Number.isFinite(value);
const boundedText = (value,max=160) => typeof value==='string' ? value.slice(0,max) : '';
const label = severity => severity==='critical' ? 'Ambang tinggi' : 'Ambang perhatian';
const nowWib = ms => new Date(ms).toLocaleString('id-ID',{timeZone:'Asia/Jakarta',dateStyle:'short',timeStyle:'medium'})+' WIB';
const cleanLevel = level => finite(level)&&level>=0&&level<=10000;
const freshSensor = (s,now) => s?.source==='live'&&s?.stale!==true&&s?.connected!==false&&cleanLevel(s.level)&&finite(s.time)&&s.time>0&&now/1000-s.time<=ALERT_LIMITS.sensorFreshSeconds&&s.time-now/1000<=60;
const freshWeather = (w,now) => !!w&&w.status==='success'&&finite(w.time)&&w.time>0&&now-w.time<=ALERT_LIMITS.weatherFreshMs&&w.time-now<=900000&&finite(w.rain)&&w.rain>=0;
const levelSeverity = v => v>=ALERT_LIMITS.levelCritical?'critical':v>=ALERT_LIMITS.levelWarning?'warning':null;
const rainSeverity = v => v>=ALERT_LIMITS.rainCritical?'critical':v>=ALERT_LIMITS.rainWarning?'warning':null;

export class AlertEngine {
  constructor({now=()=>Date.now(), limits=ALERT_LIMITS}={}) {
    this.now=now;this.limits={...ALERT_LIMITS,...limits};this.weather=null;this.online=true;this.channels=new Map();this.active=new Map();this.history=[];this.emitted=new Map();this.counter=0;
  }
  setWeather(detail){
    this.weather=detail?.status==='success'?{status:'success',rain:detail.rain,time:detail.time}:null;
    return this.evaluate();
  }
  setOnline(online){this.online=online!==false;if(!this.online)this.weather=null;return this.evaluate();}
  setSensors(detail){
    if(!CHANNELS.includes(detail?.channel))return [];
    const records=Array.isArray(detail.streamRecords)?detail.streamRecords.slice(0,512):[];
    this.channels.set(detail.channel,{connected:detail.connected===true,connectedTransports:Array.isArray(detail.connectedTransports)?detail.connectedTransports.filter(t=>t==='serial'||t==='mqtt'||t==='backend'):null,records:records.map(s=>s&&typeof s==='object'?{
      id:boundedText(s.id,64),location:boundedText(s.location),source:s.source,level:s.level,time:s.time,stale:s.stale,streamKey:boundedText(s.streamKey,200),transport:boundedText(s.transport,30),connected:s.connected,timestampSource:boundedText(s.timestampSource,30)
    }:null).filter(Boolean)});
    return this.evaluate();
  }
  weatherReady(now=this.now()) {return this.online&&freshWeather(this.weather,now);}
  validRows(channel,now=this.now()){
    const snapshot=this.channels.get(channel);if(!snapshot?.connected)return [];
    return snapshot.records.filter(s=>s.id&&freshSensor(s,now)&&(!snapshot.connectedTransports||snapshot.connectedTransports.includes(s.transport))&&(this.online||channel==='browser-iot'&&s.transport==='serial'));
  }
  candidates(now=this.now()){
    const result=[];
    if(this.weatherReady(now)){
      const w=this.weather,severity=rainSeverity(w.rain);
      if(severity)result.push({key:'weather:bojongsoang',severity,title:'Laju hujan model melewati ambang',message:`${w.rain.toFixed(1)} mm/jam di Bojongsoang · ambang contoh ${severity==='critical'?ALERT_LIMITS.rainCritical:ALERT_LIMITS.rainWarning} mm/jam.`,source:'Open-Meteo · model cuaca, bukan pengukuran rain gauge',sampleTime:w.time,timeLabel:'Waktu keluaran model',value:w.rain,unit:'mm/jam'});
    }
    for(const channel of CHANNELS){
      for(const s of this.validRows(channel,now)){
        const severity=levelSeverity(s.level);if(!severity)continue;
        const name=s.location||s.id;
        const transport=channel==='backend'?'Backend terhubung':s.transport==='serial'?'USB Serial':s.transport==='mqtt'?'MQTT WSS':s.transport==='backend'?'FastAPI / HTTPS':'IoT browser';
        result.push({key:`sensor:${channel}:${s.streamKey||s.id}`,severity,title:`Tinggi air melewati ambang · ${s.id}`,message:`${s.level.toFixed(1)} cm di ${name} · ambang contoh ${severity==='critical'?ALERT_LIMITS.levelCritical:ALERT_LIMITS.levelWarning} cm.`,source:`${transport} · sumber live dideklarasikan perangkat (belum diverifikasi lapangan)`,sampleTime:s.time*1000,timeLabel:s.timestampSource==='browser_receipt'?'Waktu diterima browser':s.timestampSource==='backend_receipt'?'Waktu diterima backend':'Waktu sampel dilaporkan',value:s.level,unit:'cm'});
      }
    }
    return result;
  }
  evaluate(){
    const now=this.now(),next=new Map(),created=[];
    // Keep one latest candidate per source key; malformed duplicate snapshots do not create duplicate alerts.
    for(const a of this.candidates(now)){const prev=next.get(a.key);if(!prev||a.sampleTime>prev.sampleTime||a.sampleTime===prev.sampleTime&&SEVERITY_RANK[a.severity]>SEVERITY_RANK[prev.severity])next.set(a.key,a);}
    for(const [key,a] of next){
      const previous=this.active.get(key),escalated=previous&&SEVERITY_RANK[a.severity]>SEVERITY_RANK[previous.severity];
      const last=this.emitted.get(`${key}|${a.severity}`),newSample=!last||a.sampleTime>last.sampleTime;
      // Same active level updates details but never floods notifications. Reconnection within the cooldown is silent.
      if((!previous||escalated)&&newSample&&(escalated||!last||now-last.at>=this.limits.cooldownMs)){
        const item={...a,id:++this.counter,createdAt:now,read:false};this.history.unshift(item);created.push(item);
        this.emitted.set(`${key}|${a.severity}`,{at:now,sampleTime:a.sampleTime});
      }
    }
    this.active=next;this.history=this.history.slice(0,this.limits.historyLimit);
    // Limit dedup memory while retaining recent fingerprints for reconnects and stale source transitions.
    if(this.emitted.size>1024){for(const [key,value] of this.emitted)if(now-value.at>24*60*60*1000)this.emitted.delete(key);while(this.emitted.size>1024)this.emitted.delete(this.emitted.keys().next().value);}
    return created;
  }
  markRead(){this.history.forEach(item=>{item.read=true;});}
  unread(){return this.history.filter(a=>!a.read).length;}
  sources(){
    const now=this.now(),weather={name:'Cuaca Open-Meteo',ready:this.weatherReady(now),detail:this.weatherReady(now)?`Model tersedia · ${nowWib(this.weather.time)}`:!this.online?'Jaringan offline · tidak memperbarui peringatan cuaca':'Tidak tersedia / data hujan usang'};
    return [weather,...CHANNELS.map(channel=>{const snapshot=this.channels.get(channel),valid=this.validRows(channel,now),ignored=(snapshot?.records.length||0)-valid.length;return {name:channel==='browser-iot'?'IoT browser (USB / WSS)':'Server terhubung',ready:valid.length>0,detail:!snapshot?.connected||(!this.online&&channel==='backend')?'Belum terhubung / offline':valid.length?`${valid.length} sampel live terkini · ${ignored} tidak dievaluasi`:`Terhubung; belum ada sampel live terkini${ignored?` · ${ignored} tidak dievaluasi`:''}`};})];
  }
}

function node(tag,text,className){const element=document.createElement(tag);if(text!=null)element.textContent=text;if(className)element.className=className;return element;}
function addAlertRow(item,{history=false}={}){
  const article=node('article',null,'dw-alert-row');article.dataset.severity=item.severity;
  const badge=node('span',label(item.severity),'dw-alert-level');
  const body=node('div',null,'dw-alert-body');body.append(node('strong',item.title),node('p',item.message),node('small',item.source),node('small',`${item.timeLabel}: ${nowWib(item.sampleTime)}`));
  if(history){body.append(node('small',`Dicatat ${nowWib(item.createdAt)} · riwayat pengamatan (bukan status aktif)`));if(!item.read)badge.textContent+=' · baru';}
  article.append(badge,body);return article;
}

export function mountAlerts(root,{engine=new AlertEngine(),notificationAPI=globalThis.Notification,setTicker=setInterval,clearTicker=clearInterval}={}){
  if(!root||root.dataset.alertsMounted)return null;root.dataset.alertsMounted='true';root.classList.add('dw-alert-center');
  root.innerHTML=`<div class="dw-alert-head"><div><div class="dw-alert-kicker">PENGAMATAN LANGSUNG</div><h2>Pusat notifikasi peringatan</h2><p>Ambang pengamatan dari data yang diterima. Data uji/arsip tidak memicu peringatan lapangan; pembacaan usang dan sumber offline juga dikecualikan.</p></div><span class="dw-alert-count" data-alerts="active-count">0 aktif</span></div>
  <div class="dw-alert-sources" data-alerts="sources"></div>
  <div class="dw-alert-controls"><button type="button" class="dw-alert-button" data-alerts="desktop">Aktifkan notifikasi browser</button><button type="button" class="dw-alert-button dw-alert-secondary" data-alerts="test">Uji notifikasi</button><button type="button" class="dw-alert-button dw-alert-secondary" data-alerts="read">Tandai sudah dibaca</button><span data-alerts="desktop-status" class="dw-alert-desktop-status" role="status">Notifikasi browser belum diaktifkan.</span></div>
  <div class="dw-alert-grid"><div><h3>Peringatan aktif</h3><p class="dw-alert-caption">Dievaluasi ulang dari kondisi sumber dan waktu sampel.</p><div class="dw-alert-list" data-alerts="active"></div></div><div><h3>Riwayat sesi <span data-alerts="unread" class="dw-alert-unread">0 baru</span></h3><p class="dw-alert-caption">Maks. 30 peristiwa selama halaman ini berjalan.</p><div class="dw-alert-list" data-alerts="history"></div></div></div>
  <p class="dw-alert-note"><strong>Ambang contoh penelitian:</strong> hujan model ≥10 / ≥20 mm/jam; tinggi air ≥50 / ≥80 cm. Ambang ini tidak dikalibrasi untuk setiap drainase. Tidak adanya peringatan bukan jaminan aman. Pantau informasi <a href="https://www.bmkg.go.id/" target="_blank" rel="noopener noreferrer">BMKG</a> dan BPBD; DrainWatch bukan sistem peringatan darurat resmi. Notifikasi browser hanya saat halaman aktif, bukan push saat tab ditutup.</p>`;
  const el=name=>root.querySelector(`[data-alerts="${name}"]`);let desktopEnabled=false,desktopFailed=false,toastTimer;
  const topbar=document.querySelector('.topbar-right');const bell=node('button',null,'dw-alert-bell');
  bell.type='button';bell.setAttribute('aria-label','Buka pusat notifikasi peringatan');bell.innerHTML='<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></svg><span>Peringatan</span><b data-alert-bell-count>0</b>';
  if(topbar&&!topbar.querySelector('.dw-alert-bell')){const view=root.closest('[data-panel]')?.dataset.panel;if(view)bell.dataset.view=view;topbar.prepend(bell);bell.addEventListener('click',()=>{setTimeout(()=>{root.scrollIntoView?.({behavior:'smooth',block:'start'});root.setAttribute('tabindex','-1');root.focus?.({preventScroll:true});},35);});}
  const toast=node('div',null,'dw-alert-toast');toast.hidden=true;toast.setAttribute('role','status');toast.setAttribute('aria-live','polite');document.body.append(toast);
  function paint(){
    const sources=engine.sources();el('sources').replaceChildren(...sources.map(s=>{const card=node('div',null,'dw-alert-source');card.dataset.ready=String(s.ready);card.append(node('span',s.name),node('strong',s.ready?'Data tersedia':'Tidak ada data terkini'),node('small',s.detail));return card;}));
    const active=[...engine.active.values()].sort((a,b)=>SEVERITY_RANK[b.severity]-SEVERITY_RANK[a.severity]||b.sampleTime-a.sampleTime);
    el('active-count').textContent=`${active.length} aktif`;el('unread').textContent=`${engine.unread()} baru`;el('read').disabled=!engine.unread();
    const badge=bell.querySelector('[data-alert-bell-count]');badge.textContent=String(engine.unread());bell.dataset.hasAlerts=String(engine.unread()>0);bell.setAttribute('aria-label',`Buka pusat notifikasi: ${engine.unread()} baru, ${active.length} aktif`);
    el('active').replaceChildren(...(active.length?active.map(a=>addAlertRow(a)):[node('p',sources.some(s=>s.ready)?'Belum ada ambang terlampaui dari sumber yang tersedia. Bukan jaminan aman.':'Belum ada peringatan yang dapat dievaluasi. Sumber data belum tersedia atau offline.','dw-alert-empty')]));
    el('history').replaceChildren(...(engine.history.length?engine.history.map(a=>addAlertRow(a,{history:true})):[node('p','Belum ada peristiwa peringatan pada sesi ini.','dw-alert-empty')]));
    const perm=notificationAPI?.permission;
    if(!notificationAPI||typeof notificationAPI.requestPermission!=='function'){el('desktop').disabled=true;el('desktop').textContent='Notifikasi browser tidak tersedia';el('desktop-status').textContent='Browser tidak mendukung notifikasi desktop. Peringatan dalam aplikasi tetap berjalan.';}
    else if(perm==='denied'){el('desktop').disabled=true;el('desktop').textContent='Izin notifikasi ditolak';el('desktop-status').textContent='Izin notifikasi ditolak. Ubah pengaturan situs bila ingin mengaktifkannya.';}
    else if(desktopFailed){el('desktop-status').textContent='Notifikasi desktop tidak dapat ditampilkan di browser ini. Peringatan aplikasi tetap tersedia.';}
    else if(desktopEnabled&&perm==='granted'){el('desktop').disabled=false;el('desktop').textContent='Matikan notifikasi browser';el('desktop-status').textContent='Aktif untuk peristiwa baru, selama halaman berjalan.';}
    else{el('desktop').disabled=false;el('desktop').textContent='Aktifkan notifikasi browser';el('desktop-status').textContent='Opsional · memerlukan izin browser, tidak dikirim saat tab ditutup.';}
  }
  function showToast(title,message,severity,caption){
    toast.replaceChildren(node('strong',title),node('p',message),node('small',caption));
    toast.dataset.severity=severity;toast.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>{toast.hidden=true;},7500);
  }
  function showDesktop(title,body,tag){
    if(!desktopEnabled||notificationAPI?.permission!=='granted')return;
    try{const n=new notificationAPI(title,{body,tag,icon:'assets/drainwatch-logo.png',renotify:false});n.onclick=()=>{window.focus?.();bell.click();n.close?.();};}
    catch{desktopFailed=true;desktopEnabled=false;}
  }
  function announce(items){
    if(!items.length)return;const first=items[0];
    showToast(items.length>1?`${items.length} peringatan pengamatan baru`:first.title,items.length>1?'Buka pusat notifikasi untuk rincian sumber dan waktu.':first.message,items.some(a=>a.severity==='critical')?'critical':'warning','Ambang riset · bukan peringatan resmi');
    // OS notification omits private sensor location and exact observation.
    showDesktop('DrainWatch · Peringatan pengamatan',`${items.length} peristiwa baru dari ambang riset. Buka dasbor untuk memeriksa sumber dan waktu.`,'drainwatch-observation');
  }
  el('test').addEventListener('click',()=>{
    // A deliberate UI test only; no engine events, sensor/forecast values, active alerts or history are generated.
    const title='Uji notifikasi — tidak ada peringatan lapangan',body='Tampilan notifikasi sedang diuji. Tidak ada pembacaan sensor atau model cuaca yang ditambahkan.';
    showToast(title,body,'test','UJI ANTARMUKA · bukan data lapangan');showDesktop(title,body,'drainwatch-notification-test');paint();
  });
  function consume(items){announce(items);paint();}
  const onWeather=event=>consume(engine.setWeather(event.detail));const onSensor=event=>consume(engine.setSensors(event.detail));const onOnline=()=>consume(engine.setOnline(window.navigator.onLine!==false));
  document.addEventListener('drainwatch:weather',onWeather);document.addEventListener('drainwatch:sensor-alerts',onSensor);window.addEventListener('online',onOnline);window.addEventListener('offline',onOnline);
  el('read').addEventListener('click',()=>{engine.markRead();paint();});
  el('desktop').addEventListener('click',async()=>{
    if(desktopEnabled){desktopEnabled=false;paint();return;}
    try{desktopFailed=false;const permission=notificationAPI?.permission==='granted'?'granted':await notificationAPI.requestPermission();desktopEnabled=permission==='granted';}catch{desktopEnabled=false;desktopFailed=true;}paint();
  });
  onOnline();
  // Other modules may mount before this module; replay only their authoritative latest snapshots.
  if(globalThis.__dwAlertWeather)onWeather({detail:globalThis.__dwAlertWeather});
  if(globalThis.__dwAlertSensors&&typeof globalThis.__dwAlertSensors==='object')for(const detail of Object.values(globalThis.__dwAlertSensors))onSensor({detail});
  const ticker=setTicker(()=>consume(engine.evaluate()),15_000);
  const destroy=()=>{clearTicker(ticker);clearTimeout(toastTimer);toast.remove();bell.remove();document.removeEventListener('drainwatch:weather',onWeather);document.removeEventListener('drainwatch:sensor-alerts',onSensor);window.removeEventListener('online',onOnline);window.removeEventListener('offline',onOnline);window.removeEventListener('pagehide',destroy);delete root.dataset.alertsMounted;};
  window.addEventListener('pagehide',destroy,{once:true});return {engine,paint,destroy};
}
if(typeof document!=='undefined'){
  const init=()=>{let root=document.getElementById('alerts-workspace');if(!root){const overview=document.getElementById('view-overview');if(overview){root=document.createElement('div');root.id='alerts-workspace';overview.append(root);}}if(root)mountAlerts(root);};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
  window.addEventListener('pageshow',event=>{if(event.persisted)init();});
}
