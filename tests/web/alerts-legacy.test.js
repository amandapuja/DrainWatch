import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {AlertEngine} from '../../js/alerts-v6.js';
const html=readFileSync(new URL('./v3-dashboard.fixture.html',import.meta.url),'utf8');
const pause=()=>new Promise(resolve=>setTimeout(resolve,12));
const context=()=>new Proxy({measureText:()=>({width:10})},{get:(obj,key)=>obj[key]||(()=>{}),set:(obj,key,v)=>(obj[key]=v,true)});

test('legacy backend alerts require current successful telemetry; token never redirects or uses remote HTTP/WS',async()=>{
 const dom=new JSDOM(html,{url:'http://localhost:8000'}),w=dom.window;w.HTMLCanvasElement.prototype.getContext=context;
 const keys=['document','window','location','fetch','WebSocket','setInterval','clearInterval','__dwAlertSensors'];const prior=Object.fromEntries(keys.map(k=>[k,globalThis[k]]));
 const records=[],engine=new AlertEngine(),calls=[];let fail=false,intervalFn=null,wsCount=0;
 class FakeWS{static OPEN=1;constructor(){wsCount++;this.readyState=1;}close(){this.readyState=3;}}
 const response=v=>({ok:true,json:async()=>v});const time=Date.now()/1000;
 const calibrated={sensor_id:'LIVE-1',source:'live',water_level_cm:87,location:'Fixture',status:'critical',timestamp:time, timestamp_source:'backend_receipt'};
 const testSample={sensor_id:'TEST-1',source:'test',water_level_cm:100,status:'critical',timestamp:time};
 try{
  Object.assign(globalThis,{document:w.document,window:w,location:w.location,WebSocket:FakeWS,setInterval:fn=>{intervalFn=fn;return 123;},clearInterval:()=>{},fetch:async(url,options)=>{
    calls.push({url,options});if(fail)throw Error('offline');if(url.endsWith('/health'))return response({mqtt_connected:false});if(url.includes('/history'))return response({samples:[calibrated]});if(url.includes('/risk'))return response({projection_cm:null,confidence:'insufficient_data'});return response({'LIVE-1':calibrated,'TEST-1':testSample});}});
  w.document.addEventListener('drainwatch:sensor-alerts',event=>{records.push(event.detail);engine.setSensors(event.detail);});
  await import('../../js/live-monitor.js');const $=id=>w.document.getElementById(id);
  $('dw-backend-url').value='http://external.example';$('dw-read-token').value='test-read-token';$('dw-connect').click();
  assert.match($('dw-connection').textContent,/memerlukan HTTPS/);assert.equal(calls.length,0);
  $('dw-backend-url').value='https://backend.example';$('dw-connect').click();await pause();await pause();
  assert.equal(wsCount,0);assert.ok(calls.length>=2);assert.ok(calls.every(c=>c.url.startsWith('https://backend.example/')&&c.options.redirect==='error'&&c.options.headers['X-DrainWatch-Read-Token']==='test-read-token'));
  assert.equal($('dw-read-token').value,'');assert.match($('dw-cv-empty').textContent,/YOLO di browser/);
  assert.equal($('dw-live-count').textContent,'1');assert.equal($('dw-critical-count').textContent,'1');assert.equal(engine.active.size,1);assert.equal(engine.history.length,1);assert.match([...engine.active.values()][0].source,/Backend terhubung/);assert.equal([...engine.active.values()][0].timeLabel,'Waktu diterima backend');
  assert.equal(records.at(-1).connected,true);assert.equal(records.at(-1).streamRecords.find(s=>s.id==='TEST-1').source,'test');
  fail=true;intervalFn();await pause();await pause();assert.equal(records.at(-1).connected,false);assert.ok(records.at(-1).streamRecords.every(s=>s.stale));assert.equal(engine.active.size,0);assert.equal(engine.history.length,1);assert.equal($('dw-live-count').textContent,'—');assert.match($('dw-live-sensors').textContent,/USANG/);
  $('dw-disconnect').click();assert.equal(records.at(-1).connected,false);assert.equal(records.at(-1).streamRecords.length,0);assert.equal(globalThis.__dwAlertSensors.backend.connected,false);assert.equal(engine.active.size,0);
 }finally{w.document.getElementById('dw-disconnect')?.click();w.close();Object.assign(globalThis,prior);}
});
