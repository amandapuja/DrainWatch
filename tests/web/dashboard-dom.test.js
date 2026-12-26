import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
const html=readFileSync(new URL('./v3-dashboard.fixture.html',import.meta.url),'utf8');
const sleep=()=>new Promise(r=>setTimeout(r,10));
const context=()=>new Proxy({createLinearGradient:()=>({addColorStop(){}}),measureText:()=>({width:10})},{get:(target,key)=>target[key]||(()=>{}),set:(target,key,value)=>(target[key]=value,true)});
test('live-monitor DOM uses backend samples and keeps a simulated source distinct',async()=>{
 const dom=new JSDOM(html,{url:'http://localhost:8000'}),w=dom.window;w.HTMLCanvasElement.prototype.getContext=context;
 const keys=['document','window','location','fetch','WebSocket'];const previous=Object.fromEntries(keys.map(k=>[k,globalThis[k]]));
 const timestamp=Date.now()/1000;const node={sensor_id:'S-TEST',source:'simulated',water_level_cm:20,flow_rate_m3h:0,status:'normal',timestamp};
 class FakeWS{static OPEN=1;constructor(){this.readyState=1;}close(){this.readyState=3;}}
 const response=v=>({ok:true,json:async()=>v});
 try{Object.assign(globalThis,{document:w.document,window:w,location:w.location,WebSocket:FakeWS,fetch:async url=>{if(url.endsWith('/health'))return response({mqtt_connected:false});if(url.includes('/history'))return response({samples:[node]});if(url.includes('/risk'))return response({projection_cm:null,confidence:'insufficient_data'});return response({'S-TEST':node});}});
 await import('../../js/live-monitor.js');const $=id=>w.document.getElementById(id);assert.match($('dw-connection').textContent,/Belum terhubung/);$('dw-connect').click();await sleep();await sleep();assert.equal($('dw-live-count').textContent,'0');assert.equal($('dw-other-count').textContent,'1');assert.match($('dw-live-sensors').textContent,/S-TEST.*Simulasi/);assert.match($('dw-live-sensors').textContent,/0\.0 m³\/h/);assert.match($('dw-history-label').textContent,/1 sampel/);assert.match($('dw-risk-label').textContent,/belum tersedia/);$('dw-source-filter').value='live';$('dw-source-filter').dispatchEvent(new w.Event('change'));assert.match($('dw-live-sensors').textContent,/Tidak ada/);$('dw-disconnect').click();assert.match($('dw-connection').textContent,/Terputus/);assert.equal($('dw-live-count').textContent,'—');
 }finally{w.document.getElementById('dw-disconnect')?.click();w.close();Object.assign(globalThis,previous);}
});
test('main DOM weather preserves zero and demo webcam uses no synthetic boxes',async()=>{
 const dom=new JSDOM(html,{url:'http://localhost:8000',runScripts:'outside-only'}),w=dom.window;w.HTMLCanvasElement.prototype.getContext=context;w.CanvasRenderingContext2D=class{};w.setTimeout=()=>0;w.setInterval=()=>0;w.requestAnimationFrame=()=>0;
 w.fetch=async()=>({ok:true,json:async()=>({status:'success',current:{temperature_c:26.2,relative_humidity_pct:81,rain_mm_h:0,time:new Date().toISOString()}})});
 try{w.eval(readFileSync(new URL('../../js/main.js',import.meta.url),'utf8')+'\nwindow.__test={fetchRealtimeWeatherData,renderTable,updateOverviewCards,renderLocalDetectionResults};');await w.__test.fetchRealtimeWeatherData();assert.equal(w.document.getElementById('wh-rain').textContent,'0.0 mm/jam');assert.match(w.document.getElementById('weather-status-label').textContent,/MODEL CUACA/);w.__test.renderLocalDetectionResults();assert.match(w.document.getElementById('detection-list').textContent,/Aktifkan COCO/);assert.doesNotMatch(w.document.getElementById('detection-list').textContent,/Penyumbatan Parah/);w.fetch=async()=>{throw Error('offline')};await w.__test.fetchRealtimeWeatherData();assert.equal(w.document.getElementById('wh-rain').textContent,'—');assert.match(w.document.getElementById('weather-status-label').textContent,/OFFLINE/);}
 finally{w.close();}
});
