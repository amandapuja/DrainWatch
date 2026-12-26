/** Public USGS observation, deliberately separate from DrainWatch sensor and alert schemas. */
export const GAUGE_FRESH_MS=60*60*1000;
export const GAUGE_META=Object.freeze({
  source:'USGS Water Data for the Nation',source_type:'external_public_gauge',
  station_id:'USGS-08074500',station_name:'Whiteoak Bayou at Houston, TX',region:'Houston, Texas, Amerika Serikat',
  parameter_code:'00065',statistic_id:'00011',parameter:'Gage height',unit:'ft',
  datum_description:'Tinggi muka air relatif terhadap datum alat ukur USGS (bukan kedalaman drainase).',
  source_url:'https://waterdata.usgs.gov/monitoring-location/USGS-08074500/',
  api_url:'https://api.waterdata.usgs.gov/ogcapi/v1/collections/latest-continuous/items?monitoring_location_id=USGS-08074500&parameter_code=00065&f=json&limit=10',
  local_alert_eligible:false
});
// Verified official response retrieved without a key, 2026-12-26 04:02:18 UTC.
// Snapshot is kept separately so network failure can never masquerade as live data.
export const VERIFIED_GAUGE_ARCHIVE=Object.freeze({
  ...GAUGE_META,value_ft:8.25,measurement_time:'2026-12-26T03:45:00.000Z',
  retrieved_at:'2026-12-26T04:02:18.827Z',approval_status:'Provisional',qualifier:null,
  record_type:'archive',freshness:'archive'
});
export function gaugeAge(time,now=Date.now()){
  if(typeof time!=='string'||!/^\d{4}-\d\d-\d\dT/.test(time)||!/(?:Z|[+-]\d\d:\d\d)$/.test(time))return null;
  const ms=Date.parse(time);if(!Number.isFinite(ms)||ms>now+5*60*1000)return null;
  return Math.max(0,now-ms);
}
export function validGaugeRecord(record,now=Date.now()){
  return !!record&&record.source_type===GAUGE_META.source_type&&record.local_alert_eligible===false&&record.station_id===GAUGE_META.station_id&&record.parameter_code===GAUGE_META.parameter_code&&record.unit==='ft'&&typeof record.value_ft==='number'&&Number.isFinite(record.value_ft)&&Math.abs(record.value_ft)<=10000&&gaugeAge(record.measurement_time,now)!==null;
}
export function archiveGauge(record=VERIFIED_GAUGE_ARCHIVE){return {...record,record_type:'archive',freshness:'archive',local_alert_eligible:false};}
