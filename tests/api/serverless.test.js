import test from 'node:test';
import assert from 'node:assert/strict';
import weather, { normalizeWeather, WEATHER_URL } from '../../api/weather.js';
import sensors from '../../api/sensors.js';
import health from '../../api/health.js';

function mockRes() {
  return {
    headers: {}, code: null, body: null,
    setHeader(key, value) { this.headers[key.toLowerCase()] = value; },
    status(code) { this.code = code; return this; },
    json(body) { this.body = body; return this; }
  };
}
function weatherFixture(epoch) {
  const hour = Math.floor(epoch / 3600) * 3600;
  const time = Array.from({ length: 75 }, (_, i) => hour - 3600 + i * 3600);
  return {
    latitude: -6.97, longitude: 107.63, elevation: 660,
    current: {
      time: epoch, interval: 900,
      temperature_2m: 27.5, relative_humidity_2m: 78,
      apparent_temperature: 29, precipitation: 1.5, rain: 1.25,
      weather_code: 61, surface_pressure: 940, wind_speed_10m: 8.5
    },
    hourly: { time, rain: time.map((_, i) => i / 10), precipitation: time.map((_, i) => i / 5), precipitation_probability: time.map(() => 40) }
  };
}

const modelEpoch = Date.parse('2026-12-26T02:15:00Z') / 1000;
const retrievalTime = new Date('2026-12-26T02:17:00Z');

test('Open-Meteo request explicitly asks for Unix seconds and metric model variables', () => {
  assert.equal(WEATHER_URL.origin, 'https://api.open-meteo.com');
  assert.equal(WEATHER_URL.searchParams.get('timeformat'), 'unixtime');
  assert.equal(WEATHER_URL.searchParams.get('timezone'), 'Asia/Jakarta');
  assert.equal(WEATHER_URL.searchParams.get('precipitation_unit'), 'mm');
  assert.equal(WEATHER_URL.searchParams.get('forecast_hours'), '73');
});

test('normalizes preceding 15-minute precipitation sums and marks model provenance', () => {
  const data = normalizeWeather(weatherFixture(modelEpoch), retrievalTime);
  assert.equal(data.source, 'Open-Meteo');
  assert.equal(data.source_type, 'weather_model');
  assert.equal(data.current.temperature_c, 27.5);
  assert.equal(data.current.precipitation_mm, 1.5);
  assert.equal(data.current.precipitation_mm_h, 6);
  assert.equal(data.current.rain_mm_h, 5);
  assert.equal(data.current.interval_seconds, 900);
  assert.equal(data.current.time, '2026-12-26T02:15:00.000Z');
  assert.equal(data.timestamp, retrievalTime.toISOString());
  assert.equal(data.data_timestamp, data.current.time);
  assert.equal(data.data_age_seconds, 120);
});

test('preserves valid zero while unknown/null/malformed fields remain null', () => {
  const raw = weatherFixture(modelEpoch);
  Object.assign(raw.current, { precipitation: 0, rain: null, relative_humidity_2m: 0, apparent_temperature: NaN, temperature_2m: '12', wind_speed_10m: -5 });
  const data = normalizeWeather(raw, retrievalTime);
  assert.equal(data.current.precipitation_mm_h, 0);
  assert.equal(data.current.relative_humidity_pct, 0);
  assert.equal(data.current.rain_mm_h, null);
  assert.equal(data.current.apparent_temperature_c, null);
  assert.equal(data.current.temperature_c, null);
  assert.equal(data.current.wind_speed_kmh, null);
});

test('future forecast starts after current model time with consistent array lengths', () => {
  const raw = weatherFixture(modelEpoch);
  raw.hourly.rain[2] = null;
  raw.hourly.precipitation_probability[2] = 120;
  const forecast = normalizeWeather(raw, retrievalTime).forecast_72h;
  assert.equal(forecast.hourly_times.length, 72);
  assert.equal(forecast.hourly_times[0], '2026-12-26T03:00:00.000Z');
  assert.equal(forecast.hourly_rain_mm[0], null);
  assert.equal(forecast.hourly_precipitation_prob[0], null);
  assert.equal(forecast.hourly_rain_mm.length, forecast.hourly_times.length);
  assert.equal(forecast.hourly_precipitation_mm.length, forecast.hourly_times.length);
});

test('invalid, stale, and future timestamps or unusable payloads are rejected', () => {
  assert.throws(() => normalizeWeather({}, retrievalTime));
  const stale = weatherFixture(modelEpoch - 3 * 3600);
  assert.throws(() => normalizeWeather(stale, retrievalTime));
  assert.throws(() => normalizeWeather(weatherFixture(modelEpoch + 3600), retrievalTime));
  const invalidInterval = weatherFixture(modelEpoch);
  invalidInterval.current.interval = 0;
  assert.throws(() => normalizeWeather(invalidInterval, retrievalTime));
  const unusable = { current: { time: modelEpoch, interval: 900 } };
  assert.throws(() => normalizeWeather(unusable, retrievalTime));
});

test('weather route fulfills only real upstream response, with bounded timeout and no stale cache', async t => {
  const epoch = Math.floor(Date.now() / 1000 / 900) * 900;
  const mocked = t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(url, WEATHER_URL.toString());
    assert.ok(opts.signal instanceof AbortSignal);
    assert.equal(opts.redirect, 'error');
    return { ok: true, json: async () => weatherFixture(epoch) };
  });
  const res = mockRes();
  await weather({ method: 'GET' }, res);
  assert.equal(mocked.mock.callCount(), 1);
  assert.equal(res.code, 200);
  assert.equal(res.body.status, 'success');
  assert.equal(res.body.current.precipitation_mm_h, 6);
  assert.match(res.headers['cache-control'], /s-maxage=120/);
  assert.equal(res.headers['access-control-allow-origin'], undefined);
});

test('weather error/invalid JSON never generates measurements or a fresh timestamp', async t => {
  t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 503 }));
  const res = mockRes();
  await weather({ method: 'GET' }, res);
  assert.equal(res.code, 502);
  assert.equal(res.body.status, 'unavailable');
  assert.equal(res.body.current, null);
  assert.equal(res.body.timestamp, null);
  assert.equal(res.body.data_timestamp, null);
  assert.equal(res.body.forecast_72h, null);
  assert.equal(res.headers['cache-control'], 'no-store');
  t.mock.restoreAll();
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => { throw new SyntaxError('invalid JSON'); } }));
  await weather({ method: 'GET' }, res);
  assert.equal(res.code, 502);
});

test('weather timeout is marked unavailable, not as fake healthy weather', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new DOMException('Timeout', 'TimeoutError'); });
  const res = mockRes();
  await weather({ method: 'GET' }, res);
  assert.equal(res.code, 504);
  assert.equal(res.body.current, null);
});

test('fixed sensors clearly identified as demo and no measurement timestamps are added', () => {
  const res = mockRes();
  sensors({ method: 'GET' }, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.data_mode, 'demo');
  assert.equal(res.body.source, 'simulated');
  assert.equal(res.body.timestamp, null);
  assert.equal(res.body.sensors.length, 15);
  assert.ok(res.body.sensors.every(s => s.source === 'simulated' && s.timestamp === null));
  assert.ok(res.body.sensors.every(s => /demo/i.test(s.time)));
  assert.equal(res.body.summary.total_sensors, 15);
  assert.equal(res.body.summary.critical_count + res.body.summary.warning_count + res.body.summary.normal_count, 15);
});

test('serverless health checks liveness only, not actual hardware or ML', () => {
  const res = mockRes();
  health({ method: 'GET' }, res);
  assert.equal(res.code, 200);
  assert.equal(res.body.scope, 'serverless_liveness');
  assert.equal(res.body.features.sensors.status, 'demo_only');
  assert.ok(Object.values(res.body.features).every(v => v.checked === false));
});

test('read-only serverless endpoints reject other methods', async () => {
  for (const handler of [weather, sensors, health]) {
    const res = mockRes();
    await handler({ method: 'POST' }, res);
    assert.equal(res.code, 405);
    assert.equal(res.headers.allow, 'GET');
  }
});
