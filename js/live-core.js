// Pure UI data helpers shared with tests. Missing values remain missing.
export const FRESH_SECONDS = 120;
export function numberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
export function unixSeconds(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value > 1e12 ? value / 1000 : value;
  if (typeof value === 'string' && value.trim()) { const parsed = Date.parse(value); return Number.isFinite(parsed) ? parsed / 1000 : null; }
  return null;
}
export function normalizeSource(source) { return source === 'live' || source === 'simulated' || source === 'test' ? source : 'unknown'; }
export function normalizeReading(raw, id = '', now = Date.now()/1000) {
  if (!raw || typeof raw !== 'object') return null;
  const sensorId = String(raw.sensor_id || id);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(sensorId)) return null;
  const time = unixSeconds(raw.timestamp), level = numberOrNull(raw.water_level_cm);
  const source = normalizeSource(raw.source);
  const received=unixSeconds(raw.received_at);
  const stale = raw.stale === true || time === null || now - time > FRESH_SECONDS || time - now > 60 || (received!==null&&now-received>FRESH_SECONDS);
  const status = stale || level === null ? 'unknown' : (['normal','warning','critical'].includes(raw.status) ? raw.status : 'unknown');
  return {id:sensorId, location:typeof raw.location === 'string' ? raw.location.slice(0,160) : '', source, time, stale, status, level,
    distance:numberOrNull(raw.distance_cm), flow:numberOrNull(raw.flow_rate_m3h), temperature:numberOrNull(raw.temperature_c), ph:numberOrNull(raw.ph), turbidity:numberOrNull(raw.turbidity_ntu), latitude:numberOrNull(raw.latitude), longitude:numberOrNull(raw.longitude)};
}
export function backendOrigin(input, pageOrigin) {
  const page = new URL(pageOrigin), url = new URL(input.trim() || page.origin);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || !['','/'].includes(url.pathname)) throw Error('Gunakan origin HTTP/HTTPS tanpa path, query atau kredensial.');
  if (page.protocol === 'https:' && url.protocol !== 'https:') throw Error('Dashboard HTTPS memerlukan backend HTTPS. Jalankan backend lokal dari http://localhost:8000.');
  return url.origin;
}
export function websocketURL(origin,path) { const url = new URL(path,origin); url.protocol = url.protocol==='https:' ? 'wss:' : 'ws:'; return url.href; }
export function csvCell(v) { if (v === null || v === undefined) return ''; const s=String(v); return /^[-+=@\t\r]/.test(s) && typeof v !=='number' ? `"'${s.replace(/"/g,'""')}"` : `"${s.replace(/"/g,'""')}"`; }
export function historyCsv(samples) { return ['timestamp_utc,sensor_id,source,water_level_cm,flow_rate_m3h,temperature_c,ph,turbidity_ntu', ...samples.map(s=>[s.time===null?'':new Date(s.time*1000).toISOString(),s.id,s.source,s.level,s.flow,s.temperature,s.ph,s.turbidity].map(csvCell).join(','))].join('\r\n'); }
export function validJpegBase64(value) { return typeof value==='string' && value.length>3 && value.length<=3_000_000 && value.startsWith('/9j/') && /^[A-Za-z0-9+/]+={0,2}$/.test(value); }
