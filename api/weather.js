// Open-Meteo provides numerical weather-model estimates, not local rain-gauge observations.
// Docs: https://open-meteo.com/en/docs
const LOCATION = Object.freeze({
  name: 'Bojongsoang, Kabupaten Bandung (DAS Citarum)',
  latitude: -6.9745,
  longitude: 107.6303,
  timezone: 'Asia/Jakarta'
});
const CURRENT_VARS = 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,rain,weather_code,surface_pressure,wind_speed_10m';
const HOURLY_VARS = 'precipitation_probability,precipitation,rain';
const MAX_AGE_SECONDS = 2 * 60 * 60;
const TIMEOUT_MS = 8_000;
const SOURCE = Object.freeze({source: 'Open-Meteo', source_type: 'weather_model'});

export const WEATHER_URL = new URL('https://api.open-meteo.com/v1/forecast');
WEATHER_URL.search = new URLSearchParams({
  latitude: String(LOCATION.latitude), longitude: String(LOCATION.longitude),
  current: CURRENT_VARS, hourly: HOURLY_VARS,
  timezone: LOCATION.timezone, timeformat: 'unixtime',
  temperature_unit: 'celsius', wind_speed_unit: 'kmh', precipitation_unit: 'mm',
  // One extra timestep because the current hour may already have passed.
  forecast_hours: '73'
}).toString();

// Invalid, absent and null values are unknown, not zero.
function numberOrNull(value, min = -Infinity, max = Infinity) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    ? value : null;
}
function isoFromEpoch(seconds) {
  if (!Number.isSafeInteger(seconds) || seconds < 946684800 || seconds > 4102444800) return null;
  return new Date(seconds * 1000).toISOString();
}
function millimetresPerHour(amount, interval) {
  // Open-Meteo returns a sum over current.interval seconds (normally 900), not mm/h.
  return amount === null || interval === null ? null : Number((amount * 3600 / interval).toFixed(3));
}
function normalizeForecast(hourly, currentEpoch) {
  const times = Array.isArray(hourly?.time) ? hourly.time : [];
  const forecast = { hourly_times: [], hourly_rain_mm: [], hourly_precipitation_prob: [], hourly_precipitation_mm: [] };
  let lastEpoch = -Infinity;
  for (let i = 0; i < times.length && forecast.hourly_times.length < 72; i++) {
    const epoch = times[i];
    const iso = isoFromEpoch(epoch);
    if (!iso || epoch < currentEpoch || epoch > currentEpoch + 72 * 3600 || epoch <= lastEpoch) continue;
    lastEpoch = epoch;
    forecast.hourly_times.push(iso);
    forecast.hourly_rain_mm.push(numberOrNull(hourly.rain?.[i], 0));
    forecast.hourly_precipitation_mm.push(numberOrNull(hourly.precipitation?.[i], 0));
    forecast.hourly_precipitation_prob.push(numberOrNull(hourly.precipitation_probability?.[i], 0, 100));
  }
  return forecast.hourly_times.length ? forecast : null;
}

export function normalizeWeather(payload, now = new Date()) {
  const current = payload?.current;
  const currentTime = isoFromEpoch(current?.time);
  const nowEpoch = Math.floor(now.getTime() / 1000);
  const age = currentTime ? nowEpoch - current.time : null;
  if (!currentTime || age < -900 || age > MAX_AGE_SECONDS) {
    throw new Error('Model timestamp missing, invalid, or stale');
  }
  const interval = numberOrNull(current.interval, 1, 3600);
  if (interval === null || !Number.isInteger(interval)) throw new Error('Invalid model interval');
  const precipitation = numberOrNull(current.precipitation, 0);
  const rain = numberOrNull(current.rain, 0);
  const normalized = {
    temperature_c: numberOrNull(current.temperature_2m),
    apparent_temperature_c: numberOrNull(current.apparent_temperature),
    relative_humidity_pct: numberOrNull(current.relative_humidity_2m, 0, 100),
    precipitation_mm: precipitation,
    rain_mm: rain,
    precipitation_mm_h: millimetresPerHour(precipitation, interval),
    rain_mm_h: millimetresPerHour(rain, interval),
    interval_seconds: interval,
    weather_code: numberOrNull(current.weather_code, 0, 99),
    wind_speed_kmh: numberOrNull(current.wind_speed_10m, 0),
    surface_pressure_hpa: numberOrNull(current.surface_pressure, 0),
    time: currentTime
  };
  // A timestamp without any meaningful current measurements is not usable weather data.
  if ([normalized.temperature_c, normalized.relative_humidity_pct, normalized.precipitation_mm, normalized.rain_mm].every(v => v === null)) {
    throw new Error('No usable current weather values');
  }
  return {
    status: 'success', ...SOURCE,
    location: { ...LOCATION, grid_latitude: numberOrNull(payload.latitude, -90, 90),
      grid_longitude: numberOrNull(payload.longitude, -180, 180), elevation_m: numberOrNull(payload.elevation) },
    current: normalized,
    forecast_72h: normalizeForecast(payload.hourly, current.time),
    data_timestamp: currentTime,
    data_age_seconds: Math.max(0, age),
    timestamp: now.toISOString()
  };
}

export default async function handler(req, res) {
  if (req.method && req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(405).json({ status: 'error', message: 'Metode tidak didukung.' });
  }
  try {
    const response = await fetch(WEATHER_URL.toString(), { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
    if (!response.ok) throw new Error('Open-Meteo request failed');
    const data = normalizeWeather(await response.json());
    // Do not permit stale cache responses to masquerade as recently retrieved data.
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=120');
    return res.status(200).json(data);
  } catch (error) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(error?.name === 'TimeoutError' || error?.name === 'AbortError' ? 504 : 502).json({
      status: 'unavailable', ...SOURCE, location: LOCATION,
      current: null, forecast_72h: null, data_timestamp: null, timestamp: null,
      message: 'Data model cuaca tidak tersedia. Tidak ada nilai atau waktu pengukuran pengganti.'
    });
  }
}
