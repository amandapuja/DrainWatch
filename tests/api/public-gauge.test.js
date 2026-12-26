import test from 'node:test';import assert from 'node:assert/strict';
import {normalizePublicGauge} from '../../api/public-gauge.js';
import {GAUGE_META,VERIFIED_GAUGE_ARCHIVE} from '../../js/public-gauge-core.js';
const now=new Date('2026-12-26T04:02:18.827Z');
const fixture=(overrides={})=>({type:'FeatureCollection',features:[{properties:{monitoring_location_id:'USGS-08074500',parameter_code:'00065',statistic_id:'00011',time:'2026-12-26T03:45:00+00:00',value:'8.25',unit_of_measure:'ft',approval_status:'Provisional',qualifier:null,...overrides}}]});
function res(){return{headers:{},code:null,body:null,setHeader(k,v){this.headers[k.toLowerCase()]=v;},status(c){this.code=c;return this;},json(v){this.body=v;return this;}};}

test('normalizes verified USGS datum-relative height without mapping to Bandung sensor or alerts',()=>{
 const d=normalizePublicGauge(fixture(),now);assert.equal(d.station_id,'USGS-08074500');assert.equal(d.value_ft,8.25);assert.equal(d.unit,'ft');assert.equal(d.measurement_time,'2026-12-26T03:45:00.000Z');assert.equal(d.retrieved_at,now.toISOString());assert.equal(d.approval_status,'Provisional');assert.equal(d.freshness,'current');assert.equal(d.local_alert_eligible,false);assert.equal(d.water_level_cm,undefined);assert.match(d.region,/Texas/);assert.match(d.datum_description,/bukan kedalaman/);
});
test('stale values remain actual time; wrong location, unit, parameter, future dates, empty values rejected',()=>{
 assert.equal(normalizePublicGauge(fixture(),new Date('2026-12-26T05:00:00Z')).freshness,'stale');
 for(const invalid of [{monitoring_location_id:'USGS-999'},{parameter_code:'00060'},{unit_of_measure:'m'},{statistic_id:'00003'},{value:''},{value:null},{value:'NaN'},{time:'2027-01-01T00:00:00Z'}])assert.throws(()=>normalizePublicGauge(fixture(invalid),now));
 assert.throws(()=>normalizePublicGauge({},now));assert.equal(normalizePublicGauge(fixture({value:'-0.25'}),now).value_ft,-.25);
});
test('fixed anonymous public query, bounded timeout, no redirects and 120-second cache',async t=>{
 const fresh=new Date(Date.now()-15*60000).toISOString();const mocked=t.mock.method(globalThis,'fetch',async(url,opts)=>{assert.equal(url,GAUGE_META.api_url);assert.equal(opts.redirect,'error');assert.ok(opts.signal instanceof AbortSignal);return new Response(JSON.stringify(fixture({time:fresh})),{status:200,headers:{'Content-Type':'application/geo+json'}});});
 const {default:handle}=await import('../../api/public-gauge.js?success');let r=res();await handle({method:'GET',query:{url:'https://example.com'}},r);assert.equal(r.code,200);assert.equal(r.body.reading.value_ft,8.25);assert.equal(r.body.freshness,'current');assert.match(r.headers['cache-control'],/s-maxage=120/);assert.equal(r.body.archive.record_type,'archive');assert.equal(r.body.archive.freshness,'archive');
 r=res();await handle({method:'GET'},r);assert.equal(mocked.mock.callCount(),1);
});
test('rate-limited or offline source has no latest reading; actual archive is separate',async t=>{
 t.mock.method(globalThis,'fetch',async()=>new Response('',{status:429}));const {default:handle}=await import('../../api/public-gauge.js?limited');let r=res();await handle({method:'GET'},r);assert.equal(r.code,503);assert.equal(r.body.status,'unavailable');assert.equal(r.body.reading,null);assert.equal(r.body.archive.value_ft,VERIFIED_GAUGE_ARCHIVE.value_ft);assert.equal(r.body.archive.record_type,'archive');assert.equal(r.body.archive.local_alert_eligible,false);assert.equal(r.headers['cache-control'],'no-store');
 t.mock.restoreAll();t.mock.method(globalThis,'fetch',async()=>{throw new DOMException('Timeout','TimeoutError');});const {default:other}=await import('../../api/public-gauge.js?timeout');r=res();await other({method:'GET'},r);assert.equal(r.code,504);assert.equal(r.body.reading,null);
});
test('non-GET rejected independently',async()=>{const {default:handle}=await import('../../api/public-gauge.js?method');const r=res();await handle({method:'POST'},r);assert.equal(r.code,405);assert.equal(r.headers.allow,'GET');});
