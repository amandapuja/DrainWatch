/** Pure browser telemetry logic. No network, hardware, or generated readings in this module. */
export const STALE_SECONDS = 120;
export const HISTORY_LIMIT = 80;
export const STREAM_LIMIT = 24;
export const STORAGE_KEY = 'drainwatch.iot.v4.observations';
export const MAX_LINE = 16_384;
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const TRANSPORT = new Set(['serial', 'mqtt', 'import', 'demo']);
const DECLARED = new Set(['live', 'simulated', 'unknown']);

function number(value, name, min, max, optional = false) {
  if (value === null || value === undefined) {
    if (optional) return null;
    throw new Error(`${name} wajib berupa angka`);
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    throw new Error(`${name} di luar batas valid`);
  }
  return value;
}

export function normalizeTelemetry(input, {transport, now = Date.now() / 1000, topic = null, retained = false} = {}) {
  if (!TRANSPORT.has(transport) || !input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Format telemetri tidak valid');
  if (typeof input.sensor_id !== 'string' || !ID.test(input.sensor_id)) throw new Error('sensor_id tidak valid');
  if (transport === 'mqtt') {
    const match = /^drainwatch\/sensor\/([^/]+)\/telemetry$/.exec(topic || '');
    if (!match || match[1] !== input.sensor_id) throw new Error('Topik MQTT tidak sesuai dengan ID sensor');
  }
  const declared = input.source ?? 'unknown';
  if (!DECLARED.has(declared)) throw new Error('source tidak valid');
  const distance_cm = number(input.distance_cm, 'distance_cm', 0, 10000);
  const water_level_cm = number(input.water_level_cm, 'water_level_cm', 0, 10000);
  const max_capacity_cm = number(input.max_capacity_cm, 'max_capacity_cm', 0.001, 10000, true);
  if (max_capacity_cm !== null && (distance_cm > max_capacity_cm + 0.2 || water_level_cm > max_capacity_cm + 0.2 || Math.abs(distance_cm + water_level_cm - max_capacity_cm) > 2)) {
    throw new Error('Jarak + tinggi air tidak sesuai dengan kapasitas terkalibrasi');
  }
  const location = input.location ?? null;
  if (location !== null && (typeof location !== 'string' || location.length > 160)) throw new Error('location tidak valid');
  const latitude = number(input.latitude, 'latitude', -90, 90, true);
  const longitude = number(input.longitude, 'longitude', -180, 180, true);
  if ((latitude === null) !== (longitude === null)) throw new Error('Koordinat harus lengkap');
  const captured = number(input.timestamp, 'timestamp', 1, now + 300, true);
  const source = transport === 'import' ? 'imported' : (transport === 'demo' ? 'simulated' : declared);
  return {
    sensor_id: input.sensor_id, location, latitude, longitude, distance_cm, water_level_cm, max_capacity_cm,
    flow_rate_m3h: number(input.flow_rate_m3h, 'flow_rate_m3h', 0, Number.MAX_SAFE_INTEGER, true),
    temperature_c: number(input.temperature_c, 'temperature_c', -20, 100, true),
    ph: number(input.ph, 'ph', 0, 14, true),
    turbidity_ntu: number(input.turbidity_ntu, 'turbidity_ntu', 0, Number.MAX_SAFE_INTEGER, true),
    source, declared_source: declared, transport,
    timestamp: captured ?? now, received_at: now,
    timestamp_source: captured === null ? 'browser_receipt' : 'declared_device',
    retained: Boolean(retained), cached: false,
  };
}

export function levelStatus(level) { return level >= 80 ? 'critical' : level >= 50 ? 'warning' : 'normal'; }
export function isStale(observation, now = Date.now() / 1000) {
  return observation.source === 'imported' || observation.retained || observation.cached || now - observation.timestamp > STALE_SECONDS || now - observation.received_at > STALE_SECONDS;
}

export function trendFor(history, now = Date.now() / 1000, horizon = 30) {
  const last = history.at(-1);
  const result = {sample_count: 0, span_seconds: 0, trend_cm_per_min: null, projection_cm: null, projected_status: null, horizon_minutes: horizon, confidence: 'insufficient_data', validated: false};
  if (!last) return result;
  const samples = history.filter(s => s.timestamp >= last.timestamp - 900 && s.timestamp <= last.timestamp && !s.retained);
  result.sample_count = samples.length;
  result.span_seconds = samples.length ? samples.at(-1).timestamp - samples[0].timestamp : 0;
  if (isStale(last, now) || samples.length < 3 || result.span_seconds < 10) return result;
  const x = samples.map(s => (s.timestamp - samples[0].timestamp) / 60);
  const y = samples.map(s => s.water_level_cm);
  const mean = a => a.reduce((p, c) => p + c, 0) / a.length;
  const mx = mean(x), my = mean(y);
  const divisor = x.reduce((sum, n) => sum + (n - mx) ** 2, 0);
  if (divisor <= 0) return result;
  const slope = x.reduce((sum, n, i) => sum + (n - mx) * (y[i] - my), 0) / divisor;
  let projection = Math.max(0, last.water_level_cm + slope * horizon);
  if (last.max_capacity_cm !== null) projection = Math.min(last.max_capacity_cm, projection);
  if (!Number.isFinite(projection) || !Number.isFinite(slope)) return result;
  return {...result, trend_cm_per_min: Number(slope.toFixed(3)), projection_cm: Number(projection.toFixed(1)), projected_status: levelStatus(projection), confidence: 'limited'};
}

/** In-memory histories partitioned by source and node. Only bounded normalized rows persist. */
export class TelemetryStore {
  constructor({storage = null, maxStreams = STREAM_LIMIT, historyLimit = HISTORY_LIMIT} = {}) {
    this.storage = storage;
    this.maxStreams = maxStreams;
    this.historyLimit = historyLimit;
    this.streams = new Map();
    this.persistenceAvailable = Boolean(storage);
    if (storage) {
      try {
        const rows = JSON.parse(storage.getItem(STORAGE_KEY) || '[]');
        if (Array.isArray(rows)) for (const row of rows.slice(0, maxStreams * historyLimit)) {
          // Restore untrusted local data through the same schema. Never restore credentials or network state.
          try {
            const now = Date.now() / 1000;
            const transport = row.transport;
            if (!TRANSPORT.has(transport) || !Number.isFinite(row.received_at) || row.received_at > now + 300) continue;
            const normalized = normalizeTelemetry({...row, source: row.declared_source, timestamp: row.timestamp}, {
              transport, now, retained: row.retained,
              topic: transport === 'mqtt' ? `drainwatch/sensor/${row.sensor_id}/telemetry` : null,
            });
            normalized.received_at = row.received_at;
            normalized.cached = true; // Restored history is never an active connection or fresh live observation.
            if (['browser_receipt', 'declared_device'].includes(row.timestamp_source)) normalized.timestamp_source = row.timestamp_source;
            this.insert(normalized, false);
          } catch { /* broken storage rows are ignored */ }
        }
      } catch { this.persistenceAvailable = false; }
    }
  }
  key(row) { return `${row.source}:${row.sensor_id}`; }
  insert(row, persist = true) {
    const key = this.key(row);
    const list = this.streams.get(key) ?? [];
    if (list.some(s => s.timestamp === row.timestamp && s.water_level_cm === row.water_level_cm && s.distance_cm === row.distance_cm)) return false;
    list.push(row);
    list.sort((a, b) => a.timestamp - b.timestamp || a.received_at - b.received_at);
    this.streams.set(key, list.slice(-this.historyLimit));
    if (this.streams.size > this.maxStreams) {
      const entries = [...this.streams.entries()];
      entries.sort((a, b) => a[1].at(-1).received_at - b[1].at(-1).received_at);
      this.streams.delete(entries[0][0]);
    }
    if (persist) this.persist();
    return true;
  }
  ingest(input, opts) { const row = normalizeTelemetry(input, opts); return {row, inserted: this.insert(row)}; }
  persist() {
    if (!this.storage) return;
    try { this.storage.setItem(STORAGE_KEY, JSON.stringify(this.rows())); }
    catch { this.persistenceAvailable = false; }
  }
  clear() {
    this.streams.clear();
    try { this.storage?.removeItem(STORAGE_KEY); }
    catch { this.persistenceAvailable = false; }
  }
  rows() { return [...this.streams.values()].flat().sort((a,b) => a.timestamp - b.timestamp); }
  latest(now = Date.now()/1000) {
    return [...this.streams.entries()].map(([key, history]) => {
      const last = history.at(-1);
      return {key, last, history, stale: isStale(last, now), status: levelStatus(last.water_level_cm), trend: trendFor(history, now)};
    }).sort((a,b) => a.last.sensor_id.localeCompare(b.last.sensor_id) || a.last.source.localeCompare(b.last.source));
  }
  summary(now = Date.now()/1000) {
    const all = this.latest(now);
    const live = all.filter(r => r.last.source === 'live' && !r.stale);
    const simulated = all.filter(r => r.last.source === 'simulated' && !r.stale);
    return {count: all.length, live: live.length, simulated: simulated.length, stale: all.filter(r => r.stale).length, critical: live.filter(r => r.status === 'critical').length};
  }
}

export function validateMQTTConfig({url, topic, username, password}) {
  let destination;
  try { destination = new URL(url); } catch { throw new Error('URL broker WSS tidak valid'); }
  if (destination.protocol !== 'wss:' || destination.username || destination.password || destination.search || destination.hash || !destination.hostname) throw new Error('Gunakan wss://host:port/path tanpa kredensial atau query pada URL');
  if (typeof topic !== 'string' || !/^drainwatch\/sensor\/(?:\+|[A-Za-z0-9][A-Za-z0-9_-]{0,63})\/telemetry$/.test(topic)) throw new Error('Topik harus drainwatch/sensor/<ID atau +>/telemetry');
  if (typeof username !== 'string' || !username.trim() || typeof password !== 'string' || !password) throw new Error('Kredensial broker privat wajib diisi');
  return {url: destination.href, topic, username, password};
}

/** Incremental bounded newline decoder; discard whole oversized line, not its tail. */
export class LineFramer {
  constructor(max = MAX_LINE) { this.pending = ''; this.max = max; this.dropping = false; }
  push(text) {
    const lines = [];
    let start = 0;
    while (start < text.length) {
      const end = text.indexOf('\n', start);
      const piece = text.slice(start, end < 0 ? text.length : end);
      if (!this.dropping && this.pending.length + piece.length <= this.max) this.pending += piece;
      else { this.pending = ''; this.dropping = true; }
      if (end < 0) break;
      if (!this.dropping && this.pending.trim()) lines.push(this.pending.trim());
      this.pending = '';
      this.dropping = false;
      start = end + 1;
    }
    return lines;
  }
}

export function toCSV(rows) {
  const columns = ['sensor_id','source','declared_source','transport','location','latitude','longitude','timestamp','received_at','timestamp_source','retained','cached','distance_cm','water_level_cm','max_capacity_cm','flow_rate_m3h','temperature_c','ph','turbidity_ntu'];
  const safe = value => {
    if (value === null || value === undefined) return '';
    let string = String(value);
    if (typeof value === 'string' && /^[\s]*[=+\-@\t\r]/.test(string)) string = `'${string}`;
    return `"${string.replaceAll('"', '""')}"`;
  };
  return [columns.join(','), ...rows.map(row => columns.map(key => safe(row[key])).join(','))].join('\r\n') + '\r\n';
}
