// Fixed-query public USGS gauge; never routed into Bandung sensor thresholds.
// API docs: https://api.waterdata.usgs.gov/docs/ogcapi/migration/
// Data: U.S. Government work, public domain; source and exact observation time retained.
import {GAUGE_META,GAUGE_FRESH_MS,VERIFIED_GAUGE_ARCHIVE,gaugeAge,archiveGauge} from '../js/public-gauge-core.js';
const CACHE_MS=120000,MAX_RESPONSE_BYTES=256000;
let cached=null,cacheUntil=0,inFlight=null;

function parseNumeric(value){if(typeof value==='string'&&/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value.trim()))value=Number(value);return typeof value==='number'&&Number.isFinite(value)&&Math.abs(value)<=10000?value:null;}
export function normalizePublicGauge(payload,now=new Date()){
  if(payload?.type!=='FeatureCollection'||!Array.isArray(payload.features))throw Error('Respons USGS tidak valid.');
  const records=[];
  for(const feature of payload.features){
    const p=feature?.properties;
    if(p?.monitoring_location_id!==GAUGE_META.station_id||p.parameter_code!==GAUGE_META.parameter_code||p.statistic_id!==GAUGE_META.statistic_id||p.unit_of_measure!=='ft')continue;
    const value=parseNumeric(p.value),age=gaugeAge(p.time,now.getTime());if(value===null||age===null)continue;
    records.push({value_ft:value,measurement_time:new Date(p.time).toISOString(),approval_status:typeof p.approval_status==='string'?p.approval_status.slice(0,40):'Unknown',qualifier:typeof p.qualifier==='string'?p.qualifier.slice(0,120):null});
  }
  if(!records.length)throw Error('Tidak ada observasi USGS untuk stasiun/parameter yang diminta.');
  records.sort((a,b)=>Date.parse(b.measurement_time)-Date.parse(a.measurement_time));
  const reading=records[0],age=gaugeAge(reading.measurement_time,now.getTime());
  return {...GAUGE_META,...reading,retrieved_at:now.toISOString(),record_type:'latest',freshness:age<=GAUGE_FRESH_MS?'current':'stale'};
}
function responsePayload(reading,now=new Date()){
  const age=gaugeAge(reading.measurement_time,now.getTime()),freshness=age!==null&&age<=GAUGE_FRESH_MS?'current':'stale';
  return {status:'success',...GAUGE_META,reading:{...reading,freshness,age_seconds:age===null?null:Math.floor(age/1000)},freshness,archive:archiveGauge(VERIFIED_GAUGE_ARCHIVE)};
}
async function readBounded(response){
  const declared=Number(response.headers?.get?.('content-length')||0);if(declared>MAX_RESPONSE_BYTES)throw Error('Respons USGS terlalu besar.');
  if(!response.body?.getReader){const raw=await response.text();if(raw.length>MAX_RESPONSE_BYTES)throw Error('Respons USGS terlalu besar.');return JSON.parse(raw);}
  const reader=response.body.getReader();let size=0,text='';const decoder=new TextDecoder();try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_RESPONSE_BYTES){await reader.cancel();throw Error('Respons USGS terlalu besar.');}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();return JSON.parse(text);}finally{reader.releaseLock();}
}
async function queryLatest(){
  const headers={Accept:'application/geo+json'};
  // Anonymous low-volume queries work. Optional provider key stays server-only.
  if(process.env.USGS_API_KEY)headers['X-Api-Key']=process.env.USGS_API_KEY;
  const r=await fetch(GAUGE_META.api_url,{signal:AbortSignal.timeout(8500),redirect:'error',headers});
  if(!r.ok){const error=Error('USGS request failed');error.upstreamStatus=r.status;throw error;}
  return normalizePublicGauge(await readBounded(r));
}

export default async function handler(req,res){
  if(req.method&&req.method!=='GET'){res.setHeader('Allow','GET');res.setHeader('Cache-Control','no-store');return res.status(405).json({status:'error',message:'Metode tidak didukung.'});}
  // No user-supplied URL, station, token or passthrough query.
  try{
    if(!cached||Date.now()>=cacheUntil){
      if(!inFlight)inFlight=queryLatest().then(record=>{cached=record;cacheUntil=Date.now()+CACHE_MS;return record;}).finally(()=>{inFlight=null;});
      await inFlight;
    }
    res.setHeader('Cache-Control','public, max-age=0, s-maxage=120');return res.status(200).json(responsePayload(cached));
  }catch(error){
    const code=error?.name==='TimeoutError'||error?.name==='AbortError'?504:error?.upstreamStatus===429?503:502;
    res.setHeader('Cache-Control','no-store');if(code===503)res.setHeader('Retry-After','120');
    return res.status(code).json({status:'unavailable',...GAUGE_META,reading:null,freshness:'unavailable',archive:archiveGauge(cached||VERIFIED_GAUGE_ARCHIVE),message:code===503?'Kapasitas permintaan USGS sedang dibatasi. Coba lagi nanti.':'Observasi terkini USGS tidak dapat diperoleh. Arsip tersedia terpisah, bukan pembacaan terbaru.'});
  }
}
