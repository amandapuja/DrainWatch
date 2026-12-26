import test from 'node:test';
import assert from 'node:assert/strict';
import {AlertEngine, ALERT_LIMITS, mountAlerts} from '../../js/alerts-v6.js';
import {JSDOM} from 'jsdom';
const initial=Date.parse('2026-12-26T03:00:00Z');
function setup(){let now=initial;return {engine:new AlertEngine({now:()=>now}),advance:ms=>{now+=ms;return now;},now:()=>now};}
const weather=(rain,time=initial)=>({status:'success',rain,time});
const sensor=(level,overrides={})=>({id:'S-1',location:'Bojongsoang',source:'live',level,time:initial/1000,stale:false,streamKey:'serial/S-1',transport:'serial',connected:true,timestampSource:'declared_device',...overrides});
const stream=(records,connected=true,transports=['serial'])=>({channel:'browser-iot',connected,connectedTransports:transports,streamRecords:records});

test('model weather thresholds, no fabricated data, explicit provenance',()=>{
 const {engine}=setup();assert.deepEqual(engine.setWeather(weather(0)),[]);assert.equal(engine.active.size,0);assert.equal(engine.sources()[0].ready,true);
 const [a]=engine.setWeather(weather(10));assert.equal(a.severity,'warning');assert.match(a.source,/model cuaca/);assert.match(a.message,/10\.0 mm\/jam/);
 const [b]=engine.setWeather(weather(20,initial+1000));assert.equal(b.severity,'critical');assert.equal(engine.history.length,2);
 engine.setWeather({status:'unavailable'});assert.equal(engine.active.size,0);assert.equal(engine.sources()[0].ready,false);assert.equal(engine.history.length,2);
});

test('rejects malformed, stale, unknown rain and online recovery waits for new weather',()=>{
 const {engine}=setup();for(const data of [weather(null),weather('20'),weather(-1),weather(100,initial-ALERT_LIMITS.weatherFreshMs-1),weather(100,initial+901000),{status:'fallback',rain:12,time:initial}])assert.deepEqual(engine.setWeather(data),[]);
 engine.setWeather(weather(22));assert.equal(engine.active.size,1);engine.setOnline(false);assert.equal(engine.active.size,0);assert.match(engine.sources()[0].detail,/offline/);engine.setOnline(true);assert.equal(engine.active.size,0);
});

test('real live sensor warning and critical; malformed/simulated/imported/stale/unknown/disconnected ignored',()=>{
 const {engine,advance}=setup();const bad=[sensor(100,{id:'A',source:'simulated'}),sensor(100,{id:'B',source:'imported'}),sensor(100,{id:'C',source:'unknown'}),sensor(100,{id:'D',stale:true}),sensor(100,{id:'E',connected:false}),sensor(100,{id:'F',transport:'mqtt'}),sensor(100,{id:'G',time:initial/1000-121}),sensor(100,{id:'H',time:initial/1000+61}),sensor('100',{id:'I'}),sensor(null,{id:'J'})];
 assert.deepEqual(engine.setSensors(stream(bad)),[]);assert.equal(engine.active.size,0);
 const [warning]=engine.setSensors(stream([sensor(50),...bad]));assert.equal(warning.severity,'warning');assert.match(warning.source,/USB Serial/);assert.match(warning.source,/belum diverifikasi/);
 advance(1000);const [critical]=engine.setSensors(stream([sensor(80,{time:initial/1000+1})]));assert.equal(critical.severity,'critical');
 assert.deepEqual(engine.setSensors(stream([sensor(80)],false)),[]);assert.equal(engine.active.size,0);
});

test('backend source and per-transport status correctly isolated; serial remains when browser offline',()=>{
 const {engine}=setup();const backend={channel:'backend',connected:true,streamRecords:[sensor(90,{id:'BACK-1',streamKey:'backend1',transport:'backend'})]};
 engine.setSensors(backend);assert.equal(engine.active.size,1);assert.match([...engine.active.values()][0].source,/Backend/);
 engine.setSensors(stream([sensor(70),sensor(95,{id:'MQTT',streamKey:'mqtt/MQTT',transport:'mqtt',connected:false})],true,['serial','mqtt']));assert.equal(engine.active.size,2);
 engine.setOnline(false);assert.equal(engine.active.size,1);assert.match([...engine.active.values()][0].source,/USB Serial/);
});

test('unified IoT optional backend transport and receiving-time label work',()=>{
 const {engine}=setup();const [a]=engine.setSensors(stream([sensor(82,{transport:'backend',timestampSource:'browser_receipt'})],true,['backend']));assert.equal(a.timeLabel,'Waktu diterima browser');assert.match(a.source,/FastAPI/);
});

test('deduplication: persistent level, stale source, reappearance in cooldown, older sample, escalation',()=>{
 const {engine,advance,now}=setup();assert.equal(engine.setSensors(stream([sensor(51)])).length,1);
 advance(1000);assert.equal(engine.setSensors(stream([sensor(62,{time:now()/1000})])).length,0);assert.equal(engine.history.length,1);assert.equal([...engine.active.values()][0].value,62);
 assert.equal(engine.setSensors(stream([],false)).length,0);assert.equal(engine.active.size,0);
 advance(1000);assert.equal(engine.setSensors(stream([sensor(65,{time:now()/1000})])).length,0);assert.equal(engine.history.length,1);
 advance(1000);assert.equal(engine.setSensors(stream([sensor(89,{time:now()/1000})])).length,1);assert.equal(engine.history.length,2);
 engine.setSensors(stream([sensor(25,{time:now()/1000})]));assert.equal(engine.active.size,0);advance(301000);
 assert.equal(engine.setSensors(stream([sensor(55,{time:now()/1000})])).length,1);assert.equal(engine.history.length,3);engine.markRead();assert.equal(engine.unread(),0);
});

test('automatic expiration removes active alert without claiming recovery',()=>{
 const {engine,advance}=setup();engine.setSensors(stream([sensor(85)]));assert.equal(engine.active.size,1);advance(121000);assert.deepEqual(engine.evaluate(),[]);assert.equal(engine.active.size,0);assert.equal(engine.history.length,1);assert.equal(engine.sources()[1].ready,false);
});

test('notification panel prompts permission from user action; shows real source, dedup, unread, offline',async()=>{
 const dom=new JSDOM('<div class="topbar-right"></div><section data-panel="overview"><div id="alerts-workspace"></div></section>',{url:'http://localhost:3000'});const w=dom.window;
 const saved={document:globalThis.document,window:globalThis.window};globalThis.document=w.document;globalThis.window=w;
 let prompts=0,notifications=[];
 class FakeNotification {static permission='default';static async requestPermission(){prompts++;this.permission='granted';return 'granted';}constructor(title,options){notifications.push({title,...options});}close(){}}
 const {engine}=setup();let timer;
 try{
  const mounted=mountAlerts(w.document.getElementById('alerts-workspace'),{engine,notificationAPI:FakeNotification,setTicker:fn=>{timer=fn;return 1;},clearTicker:()=>{timer=null;}});
  const $=name=>w.document.querySelector(`[data-alerts="${name}"]`);assert.equal(prompts,0);assert.match($('active').textContent,/belum tersedia|offline/i);
  $('test').click();assert.match(w.document.querySelector('.dw-alert-toast').textContent,/Uji notifikasi — tidak ada peringatan lapangan/);assert.equal(engine.active.size,0);assert.equal(engine.history.length,0);assert.equal(notifications.length,0);assert.equal(prompts,0);
  w.document.dispatchEvent(new w.CustomEvent('drainwatch:weather',{detail:weather(11)}));assert.match($('active').textContent,/11\.0 mm\/jam/);assert.match($('history').textContent,/Open-Meteo/);assert.equal($('unread').textContent,'1 baru');assert.equal(notifications.length,0);
  $('desktop').click();await new Promise(r=>setTimeout(r,0));assert.equal(prompts,1);assert.match($('desktop-status').textContent,/Aktif/);
  $('test').click();assert.equal(notifications.length,1);assert.match(notifications[0].title,/Uji notifikasi/);assert.equal(engine.history.length,1);assert.equal(engine.active.size,1);
  w.document.dispatchEvent(new w.CustomEvent('drainwatch:sensor-alerts',{detail:stream([sensor(90)])}));assert.equal(notifications.length,2);assert.match(notifications[1].body,/Buka dasbor/);assert.doesNotMatch(notifications[1].body,/Bojongsoang|S-1/);
  w.document.dispatchEvent(new w.CustomEvent('drainwatch:sensor-alerts',{detail:stream([sensor(90)])}));assert.equal(notifications.length,2);
  $('read').click();assert.equal($('unread').textContent,'0 baru');
  w.document.dispatchEvent(new w.CustomEvent('drainwatch:weather',{detail:{status:'unavailable'}}));assert.equal(engine.active.size,1);
  w.document.dispatchEvent(new w.CustomEvent('drainwatch:sensor-alerts',{detail:stream([],false)}));assert.equal(engine.active.size,0);assert.match($('active').textContent,/offline/);
  mounted.destroy();assert.equal(timer,null);assert.equal(w.document.querySelector('.dw-alert-toast'),null);
 }finally{w.close();Object.assign(globalThis,saved);}
});
