import {normalizeTelemetry, STORAGE_KEY, STREAM_LIMIT, HISTORY_LIMIT, STALE_SECONDS} from './iot-core.js';

import {BIG_MAPSERVER,BIG_TILE_TEMPLATE,REFERENCE_VIEW,tileURL,tileAt,VIEW_BOUNDS,MAP_MIN_ZOOM,MAP_MAX_ZOOM,inViewBounds,tileTemplateFor} from './map-geo.js';
export {BIG_MAPSERVER,BIG_TILE_TEMPLATE,REFERENCE_VIEW,tileURL,tileAt};
export const BIG_ATTRIBUTION = `&copy; <a href="${BIG_MAPSERVER}" target="_blank" rel="noopener noreferrer">Badan Informasi Geospasial (BIG) · RBI 2019</a>`;
const LIBRARY = new URL('./vendor/leaflet-1.9.4/leaflet.js', import.meta.url).href;
let leafletPromise;

/** Only coordinates explicitly supplied by a declared real USB/MQTT/backend node are eligible.
 * Latest record missing coordinates means no marker; never geocode a label or fill in an approximate node.
 */
export function telemetryPoints(rows, now=Date.now()/1000) {
  if (!Array.isArray(rows)) return [];
  const latest = new Map();
  for (const raw of rows.slice(-(STREAM_LIMIT * HISTORY_LIMIT))) {
    if(!raw || raw.source !== 'live' || raw.declared_source !== 'live' || !['serial','mqtt','backend'].includes(raw.transport) || !Number.isFinite(raw.timestamp) || !Number.isFinite(raw.received_at)) continue;
    try {
      const row=normalizeTelemetry({...raw,source:'live'},{transport:raw.transport,now,retained:raw.retained,topic:raw.transport==='mqtt'?`drainwatch/sensor/${raw.sensor_id}/telemetry`:null});
      if(raw.received_at > now+300 || raw.received_at <= 0)continue;
      const previous=latest.get(row.sensor_id);
      if(!previous || row.timestamp>previous.timestamp || (row.timestamp===previous.timestamp && raw.received_at>previous.received_at)) latest.set(row.sensor_id,{...row,received_at:raw.received_at,cached:Boolean(raw.cached),disconnected:Boolean(raw.disconnected),backend_stale:Boolean(raw.backend_stale)});
    } catch { /* malformed local records cannot supply map points */ }
  }
  return [...latest.values()].filter(row=>row.latitude!==null && row.longitude!==null && Math.abs(row.latitude)<=85.05112878 && row.longitude<180).map(row=>({
    sensor_id:row.sensor_id, latitude:row.latitude, longitude:row.longitude, location:row.location,
    timestamp:row.timestamp, transport:row.transport,
    stale:row.retained || row.cached || row.disconnected || row.backend_stale || now-row.timestamp>STALE_SECONDS || now-row.received_at>STALE_SECONDS,
  })).sort((a,b)=>a.sensor_id.localeCompare(b.sensor_id));
}

function loadLeaflet() {
  if(leafletPromise)return leafletPromise;
  leafletPromise=new Promise((resolve,reject)=>{
    const script=document.createElement('script');script.src=LIBRARY;script.async=true;
    script.onload=()=>globalThis.L?.version==='1.9.4'?resolve(globalThis.L):reject(new Error('Leaflet tidak tersedia'));
    script.onerror=()=>{script.remove();reject(new Error('Leaflet tidak dapat dimuat'));};document.head.append(script);
  }).catch(error=>{leafletPromise=null;throw error;});
  return leafletPromise;
}

export function mapLoadState(success, failure, inProgress=false) {
  if(inProgress)return {kind:'loading',label:'Meminta tile RBI dari layanan resmi BIG…'};
  if(success>0 && failure>0)return {kind:'partial',label:'Sebagian tile RBI berhasil dimuat; sebagian area gagal. Geser atau coba lagi.'};
  if(success>0)return {kind:'ready',label:'Tile peta dasar RBI dari BIG berhasil dimuat.'};
  if(failure>0)return {kind:'error',label:'Tile RBI tidak dapat dimuat. Periksa internet / ketersediaan layanan BIG, lalu coba lagi.'};
  return {kind:'idle',label:'Peta belum dimuat.'};
}

function dateLabel(timestamp) {
  return new Intl.DateTimeFormat('id-ID',{dateStyle:'short',timeStyle:'medium',timeZone:'Asia/Jakarta'}).format(new Date(timestamp*1000))+' WIB';
}
function safePopup(point) {
  const card=document.createElement('div');card.className='dw-map-popup';
  const title=document.createElement('strong');title.textContent=point.sensor_id;card.append(title);
  for(const line of [point.location || 'Lokasi tidak dilaporkan',`${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`,`Sumber: deklarasi perangkat · ${point.transport.toUpperCase()}`,`Rekaman: ${dateLabel(point.timestamp)}`,point.stale?'Arsip / kedaluwarsa; bukan kondisi terkini.':'Koordinat dilaporkan; belum diverifikasi lapangan.']){const p=document.createElement('p');p.textContent=line;card.append(p);}
  return card;
}

export function mountOfficialMap(root,{leafletLoader=loadLeaflet,storage,visible,now=()=>Date.now()/1000}={}){
  if(!root || root.dataset.officialMapMounted==='true')return null;
  root.dataset.officialMapMounted='true';
  if(storage===undefined){try{storage=globalThis.localStorage;}catch{storage=null;}}
  root.innerHTML=`
    <div class="dw-official-map">
      <header class="dw-map-header"><div><span class="dw-map-eyebrow">GEOSPASIAL · PETA DASAR NASIONAL</span><h3>Rupabumi Indonesia (RBI)</h3><p>Jelajahi peta dasar resmi Badan Informasi Geospasial: jaringan jalan, perairan, permukiman, dan toponimi sesuai tile yang tersedia.</p></div><span class="dw-map-source"><span aria-hidden="true"></span> BIG · RBI 2019</span></header>
      <div class="dw-map-toolbar"><div class="dw-map-actions"><button type="button" data-map="reset">Pusatkan Bojongsoang</button><button type="button" data-map="fit" disabled>Lihat koordinat node</button><button type="button" data-map="retry">Muat ulang peta</button></div><span class="dw-map-view" data-map="view">Pusat tampilan perkiraan Bojongsoang; bukan titik sensor.</span></div>
      <div class="dw-map-stage"><div data-map="canvas" class="dw-map-canvas" aria-label="Peta interaktif Rupabumi Indonesia dari BIG"></div><div data-map="placeholder" class="dw-map-placeholder"><span class="dw-map-placeholder-icon" aria-hidden="true">⌖</span><strong>Menyiapkan peta dasar resmi</strong><p>Tile diambil langsung dari BIG saat halaman peta dibuka.</p></div></div>
      <div class="dw-map-status" data-map="status" data-state="idle" role="status">Peta belum dimuat.</div>
      <div class="dw-map-details"><div class="dw-map-detail"><span class="dw-map-detail-kicker">LAPISAN</span><strong>Peta dasar RBI (2019)</strong><p>Web Mercator · EPSG:3857 · skala sumber 1:5.000–1:1.000.000. Cakupan Bandung, bukan peta bahaya banjir real-time.</p></div><div class="dw-map-detail"><span class="dw-map-detail-kicker">TELEMETRI NODE</span><strong data-map="node-count">0 koordinat perangkat tersedia</strong><p data-map="nodes-note">Tidak ada titik sensor buatan. Hanya koordinat yang dilaporkan perangkat USB/MQTT/backend yang dapat ditampilkan.</p></div></div>
      <p class="dw-map-credit">Sumber peta: <a href="${BIG_MAPSERVER}" target="_blank" rel="noopener noreferrer">Badan Informasi Geospasial · BASEMAP/Rupabumi_Indonesia/MapServer ↗</a>. Pusat awal merujuk perkiraan lokasi Bojongsoang yang digunakan konfigurasi cuaca DrainWatch. Bukan bukti pemasangan node atau peringatan resmi.</p>
    </div>`;
  const el=name=>root.querySelector(`[data-map="${name}"]`);
  const canvas=el('canvas');
  const isVisible=visible || (()=>{const rect=canvas.getBoundingClientRect();return rect.width>0 && rect.height>0;});
  let map=null, layer=null, markers=null, L=null, initializing=false, destroyed=false, points=[], success=0, failure=0, waitTimer=null;
  let resizeObserver=null, mutationObserver=null;
  const placeholder=el('placeholder');
  function status(state){el('status').dataset.state=state.kind;el('status').textContent=state.label;}
  function placeholderState(show,title='Menyiapkan peta dasar resmi',note='Tile diambil langsung dari BIG saat halaman peta dibuka.'){
    placeholder.hidden=!show;placeholder.querySelector('strong').textContent=title;placeholder.querySelector('p').textContent=note;
  }
  function clearWait(){if(waitTimer!==null){clearTimeout(waitTimer);waitTimer=null;}}
  function beginLoad(){success=0;failure=0;clearWait();status(mapLoadState(0,0,true));placeholderState(!layer || !canvas.querySelector('.leaflet-tile-loaded'));
    waitTimer=setTimeout(()=>{if(!destroyed){status(success>0?{kind:'partial',label:'Sebagian tile RBI dimuat, layanan masih menunggu respons.'}:{kind:'error',label:'Belum menerima tile RBI dari BIG. Periksa koneksi atau coba lagi.'});if(success===0)placeholderState(true,'Tile resmi belum tersedia','Tidak ada peta pengganti buatan yang ditampilkan. Coba lagi saat layanan BIG tersedia.');}},14000);
  }
  function finishLoad(){clearWait();status(mapLoadState(success,failure));if(success>0 || canvas.querySelector('.leaflet-tile-loaded'))placeholderState(false);else if(failure>0)placeholderState(true,'Peta resmi tidak dapat dimuat','Periksa internet atau ketersediaan BIG lalu tekan Muat ulang peta.');}
  function updateView(){if(!map)return;const center=map.getCenter();el('view').textContent=`Tampilan peta: ${center.lat.toFixed(4)}, ${center.lng.toFixed(4)} · Zoom ${map.getZoom()}`;}
  function refreshPoints(){
    let rows=[];try{rows=JSON.parse(storage?.getItem(STORAGE_KEY)||'[]');}catch{/* malformed / unavailable storage */}
    const reported=telemetryPoints(rows,now());
    points=reported.filter(point=>inViewBounds(point.latitude,point.longitude));
    const outside=reported.length-points.length;
    el('node-count').textContent=`${points.length} koordinat perangkat tersedia`;
    el('nodes-note').textContent=(points.length?'Titik biru = koordinat yang dilaporkan perangkat, belum diverifikasi lapangan; abu-abu = arsip/stale.':'Tidak ada titik sensor buatan. Hanya koordinat yang dilaporkan perangkat USB/MQTT/backend yang dapat ditampilkan.')+(outside?` ${outside} node di luar cakupan tampilan Bandung.`:'');
    el('fit').disabled=!(points.length && map);
    if(!markers || !L)return;
    markers.clearLayers();
    for(const point of points){
      const color=point.stale?'#667781':'#126c9a';
      const marker=L.circleMarker([point.latitude,point.longitude],{radius:7,weight:2,color:'#fff',fillColor:color,fillOpacity:.95,className:'dw-map-node'});
      marker.bindPopup(safePopup(point));markers.addLayer(marker);
    }
  }
  async function initialize(force=false){
    if(destroyed || initializing || map || (!force && !isVisible()))return;
    initializing=true;el('retry').disabled=true;status({kind:'loading',label:'Menyiapkan mesin peta lokal…'});
    try{
      L=await leafletLoader();if(destroyed)return;
      map=L.map(canvas,{zoomControl:true,attributionControl:true,minZoom:MAP_MIN_ZOOM,maxZoom:MAP_MAX_ZOOM,maxBounds:[[VIEW_BOUNDS.south,VIEW_BOUNDS.west],[VIEW_BOUNDS.north,VIEW_BOUNDS.east]],maxBoundsViscosity:1,preferCanvas:false}).setView([REFERENCE_VIEW.latitude,REFERENCE_VIEW.longitude],REFERENCE_VIEW.zoom);
      // Use official PNG cache; no crossOrigin attr required for ordinary tile display.
      layer=L.tileLayer(tileTemplateFor(globalThis.location),{attribution:BIG_ATTRIBUTION,tileSize:256,minZoom:MAP_MIN_ZOOM,maxZoom:MAP_MAX_ZOOM,maxNativeZoom:MAP_MAX_ZOOM,noWrap:true,keepBuffer:1,updateWhenIdle:true});
      layer.on('loading',beginLoad);
      layer.on('tileload',()=>{success++;placeholderState(false);});
      layer.on('tileerror',()=>{failure++;});
      layer.on('load',finishLoad);
      markers=L.layerGroup().addTo(map);
      L.control.scale({imperial:false,position:'bottomleft'}).addTo(map);
      map.on('moveend zoomend',updateView);
      beginLoad();layer.addTo(map);
      refreshPoints();updateView();
    }catch{
      clearWait();try{map?.remove();}catch{}map=null;layer=null;markers=null;
      status({kind:'error',label:'Mesin peta gagal diinisialisasi. Tekan Muat ulang peta.'});placeholderState(true,'Peta resmi belum tersedia','Tidak ada peta buatan yang digunakan sebagai pengganti.');
    }finally{initializing=false;if(!destroyed)el('retry').disabled=false;}
  }
  function resize(){if(destroyed || !isVisible())return;if(map){map.invalidateSize({pan:false,debounceMoveend:true});}else initialize();}
  function reset(){if(map){map.setView([REFERENCE_VIEW.latitude,REFERENCE_VIEW.longitude],REFERENCE_VIEW.zoom,{animate:false});updateView();}else initialize(true);}
  function retry(){if(map && layer){beginLoad();layer.redraw();}else initialize(true);}
  function fit(){if(map && points.length)map.fitBounds(points.map(p=>[p.latitude,p.longitude]),{padding:[40,40],maxZoom:16});}
  el('reset').addEventListener('click',reset);el('retry').addEventListener('click',retry);el('fit').addEventListener('click',fit);
  document.addEventListener('drainwatch:iot',refreshPoints);
  const storageListener=event=>{if(event.key===STORAGE_KEY || event.key===null)refreshPoints();};
  globalThis.addEventListener?.('storage',storageListener);
  if(typeof globalThis.ResizeObserver==='function'){resizeObserver=new ResizeObserver(resize);resizeObserver.observe(canvas);}
  if(typeof globalThis.MutationObserver==='function'){
    const panel=root.closest('[data-panel]');if(panel){mutationObserver=new MutationObserver(resize);mutationObserver.observe(panel,{attributes:true,attributeFilter:['hidden','class','style']});}
  }
  refreshPoints();resize();
  return {initialize,refreshPoints,reset,retry,get map(){return map;},destroy(){destroyed=true;clearWait();resizeObserver?.disconnect();mutationObserver?.disconnect();document.removeEventListener('drainwatch:iot',refreshPoints);globalThis.removeEventListener?.('storage',storageListener);map?.remove();map=null;delete root.dataset.officialMapMounted;}};
}

if(typeof document!=='undefined'){
  const attach=()=>{const root=document.getElementById('official-map');if(root)mountOfficialMap(root);};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',attach,{once:true});else attach();
}
