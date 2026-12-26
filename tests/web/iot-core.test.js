import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {normalizeTelemetry,TelemetryStore,LineFramer,isStale,trendFor,toCSV,validateMQTTConfig,validateBackendConfig,validateUSGSArchive,STORAGE_KEY} from '../../js/iot-core.js';
const now=Date.now()/1000;
const packet=(level=30,source='live',extras={})=>({sensor_id:'S-01',source,water_level_cm:level,distance_cm:120-level,max_capacity_cm:120,...extras});
const mem=()=>{const data=new Map();return {getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};};

test('normalization validates geometry, types, time and optional fields',()=>{
 const result=normalizeTelemetry(packet(),{transport:'serial',now});assert.equal(result.temperature_c,null);assert.equal(result.source,'live');assert.equal(result.timestamp_source,'browser_receipt');
 for(const p of [packet(-2),packet(20,'unknown',{sensor_id:'../bad'}),packet(20,'live',{ph:15}),packet(20,'live',{distance_cm:30}),packet(20,'live',{timestamp:now+301}),packet(20,'live',{water_level_cm:'20'}),packet(20,'fake')]) assert.throws(()=>normalizeTelemetry(p,{transport:'serial',now}));
 assert.throws(()=>normalizeTelemetry(packet(),{transport:'mqtt',topic:'drainwatch/sensor/S-02/telemetry',now}));
 assert.equal(normalizeTelemetry(packet(),{transport:'mqtt',topic:'drainwatch/sensor/S-01/telemetry',now}).source,'live');
 assert.equal(normalizeTelemetry(packet(),{transport:'import',now}).source,'imported');
});

test('bounded per-source history never overwrites real data, retained/import are stale',()=>{
 const store=new TelemetryStore({maxStreams:2,historyLimit:3});
 for(let i=0;i<4;i++)store.ingest(packet(30+i,'live',{timestamp:now-15+i*5}),{transport:'serial',now});
 store.ingest(packet(99,'simulated',{timestamp:now}),{transport:'demo',now});
 assert.equal(store.latest(now).find(r=>r.last.source==='live').last.water_level_cm,33);
 assert.equal(store.latest(now).find(r=>r.last.source==='live').history.length,3);
 assert.deepEqual(store.summary(now),{count:2,live:1,simulated:1,test:0,dataset:0,offline:0,stale:0,critical:0});
 assert.equal(store.latest(now+121).filter(r=>r.stale).length,2);
 assert.equal(isStale(normalizeTelemetry(packet(),{transport:'mqtt',topic:'drainwatch/sensor/S-01/telemetry',now,retained:true}),now),true);
 assert.equal(isStale(normalizeTelemetry(packet(),{transport:'import',now}),now),true);
});

test('local storage reload is historical, capped, and no credentials persist',()=>{
 const storage=mem(),s=new TelemetryStore({storage});s.ingest(packet(30,'live',{password:'super-secret'}),{transport:'serial',now});
 assert.doesNotMatch(storage.getItem(STORAGE_KEY),/super-secret/);
 const restored=new TelemetryStore({storage});assert.equal(restored.latest(now).length,1);assert.equal(restored.summary(now).live,0);assert.equal(restored.summary(now).stale,1);
 restored.clear();assert.equal(restored.rows().length,0);assert.equal(storage.getItem(STORAGE_KEY),undefined);
});

test('trend requires samples spanning time; no official forecast',()=>{
 const store=new TelemetryStore();for(let i=0;i<3;i++)store.ingest(packet(30+i,'live',{timestamp:now-20+i*10}),{transport:'serial',now});
 const trend=trendFor(store.latest(now)[0].history,now);assert.equal(trend.trend_cm_per_min,6);assert.equal(trend.projection_cm,120);assert.equal(trend.validated,false);
 assert.equal(trendFor(store.latest(now)[0].history,now+200).projection_cm,null);
});

test('NDJSON framing handles splits, CRLF, overflow without false tails',()=>{
 const framer=new LineFramer(10);assert.deepEqual(framer.push('{"a":'),[]);assert.deepEqual(framer.push('1}\r\n{"b":2}\n'),['{"a":1}','{"b":2}']);
 assert.deepEqual(framer.push('123456789012345'),[]);assert.deepEqual(framer.push('end\nOK\n'),['OK']);
});

test('MQTT requires explicit WSS auth and read-only topic; CSV neutralizes formula text',()=>{
 const valid={url:'wss://broker.example:443/mqtt',topic:'drainwatch/sensor/+/telemetry',username:'reader',password:'secret'};
 assert.equal(validateMQTTConfig(valid).topic,valid.topic);
 for(const broken of [{url:'ws://broker.example/mqtt'},{url:'wss://user:secret@broker.example/mqtt'},{topic:'drainwatch/sensor/+/pump'},{topic:'#'},{password:''}])assert.throws(()=>validateMQTTConfig({...valid,...broken}));
 const csv=toCSV([normalizeTelemetry(packet(30,'live',{location:'=1+1'}),{transport:'serial',now})]);assert.match(csv,/"'=1\+1"/);
});


test('transport outage makes fresh rows offline immediately, persists flag; new session needs actual packet',()=>{
 const storage=mem(),s=new TelemetryStore({storage});s.setTransportOnline('serial',true);s.ingest(packet(82,'live',{timestamp:now}),{transport:'serial',now});
 assert.equal(s.summary(now).live,1);s.setTransportOnline('serial',false);assert.equal(s.summary(now).live,0);assert.equal(s.summary(now).offline,1);assert.equal(s.summary(now).critical,0);assert.match(storage.getItem(STORAGE_KEY),/"disconnected":true/);
 s.setTransportOnline('serial',true);assert.equal(s.summary(now).live,0);s.ingest(packet(83,'live',{timestamp:now+1}),{transport:'serial',now:now+1});assert.equal(s.summary(now+1).live,1);
});
test('backend reads require safe origin, preserve observation timestamp, test never counted live',()=>{
 const loc={hostname:'drainwatch.test'};assert.equal(validateBackendConfig({url:'https://backend.example/',token:'reader'},loc).origin,'https://backend.example');
 assert.throws(()=>validateBackendConfig({url:'http://backend.example',token:'reader'},loc));assert.throws(()=>validateBackendConfig({url:'https://backend.example/api/v1',token:'reader'},loc));assert.throws(()=>validateBackendConfig({url:'https://backend.example',token:''},loc));
 const s=new TelemetryStore();const raw=packet(90,'test',{timestamp:now-10,received_at:now-9,timestamp_source:'server_receipt',ingest_transport:'mqtt'});s.ingest(raw,{transport:'backend',now});s.ingest(raw,{transport:'backend',now:now+5});
 assert.equal(s.rows().length,1);assert.equal(s.rows()[0].received_at,now-9);assert.equal(s.rows()[0].timestamp_source,'backend_receipt');assert.equal(s.summary(now).test,1);assert.equal(s.summary(now).live,0);s.markMissingTransportRows('backend',new Set());assert.equal(s.summary(now).test,0);
});
test('real USGS archive has exact 73 approved observations, datum feet not drain depth, no live projection',()=>{
 const fixture=JSON.parse(readFileSync(new URL('../../assets/datasets/usgs-whiteoak-gage-20240502.json',import.meta.url),'utf8'));const records=validateUSGSArchive(fixture);assert.equal(records.length,73);assert.equal(records[0].original_value_ft,'7.89');assert.equal(records.at(-1).original_value_ft,'12.44');assert.equal(Math.max(...records.map(r=>r.gage_height_ft)),21.51);
 const storage=mem(),s=new TelemetryStore({storage});for(const row of records)s.ingest(row,{transport:'dataset',now});const entry=s.latest(now)[0];assert.equal(entry.last.source,'dataset');assert.equal(entry.last.water_level_cm,null);assert.equal(entry.last.distance_cm,null);assert.equal(entry.last.latitude,null);assert.equal(entry.trend.projection_cm,null);assert.equal(s.summary(now).dataset,1);assert.equal(s.summary(now).live,0);assert.equal(new TelemetryStore({storage}).rows().length,73);
});
