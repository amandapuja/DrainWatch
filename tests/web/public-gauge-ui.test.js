import test from 'node:test';import assert from 'node:assert/strict';import {JSDOM} from 'jsdom';
import {mountPublicServer} from '../../js/server-public-v61.js';import {GAUGE_META,VERIFIED_GAUGE_ARCHIVE} from '../../js/public-gauge-core.js';
const now=Date.parse('2026-12-26T04:02:18.827Z');const reading={...VERIFIED_GAUGE_ARCHIVE,record_type:'latest',freshness:'current'};
const sleep=()=>new Promise(r=>setTimeout(r,20));
test('public one-click connects with autofilled same-origin address and no token; outage archive remains separate',async()=>{
 const dom=new JSDOM('<section data-panel="backend"><div id="public-server-workspace"></div></section>',{url:'https://drainwatch.example/dashboard'});const w=dom.window;const prior={document:globalThis.document,window:globalThis.window};globalThis.document=w.document;globalThis.window=w;
 let fail=false,events=0;const calls=[];w.document.addEventListener('drainwatch:sensor-alerts',()=>events++);let mounted;
 try{const fetchImpl=async(path,options)=>{calls.push({path,options});if(path==='/api/health')return{ok:true,status:200,json:async()=>({status:'online',scope:'serverless_liveness',version:'6.1.0'})};return fail?{ok:false,status:503,json:async()=>({status:'unavailable',reading:null,archive:VERIFIED_GAUGE_ARCHIVE})}:{ok:true,status:200,json:async()=>({status:'success',reading,archive:VERIFIED_GAUGE_ARCHIVE})};};
  mounted=mountPublicServer(w.document.getElementById('public-server-workspace'),{fetchImpl,origin:w.location.origin,now:()=>now,setTicker:()=>1,clearTicker:()=>{}});const $=name=>w.document.querySelector(`[data-public="${name}"]`);
  assert.equal($('origin').value,'https://drainwatch.example');assert.equal($('origin').readOnly,true);assert.match(w.document.querySelector('input[aria-label="Token API publik tidak diperlukan"]').value,/Tidak diperlukan/);assert.equal(calls.length,0);
  $('connect').click();await sleep();assert.match($('badge').textContent,/Server terhubung/);assert.match($('value').textContent,/8,25 ft/);assert.match($('sample-time').textContent,/10\.45\.00 WIB/);assert.match($('fresh').textContent,/TERKINI/);assert.match($('approval').textContent,/Provisional/);assert.equal($('archive').hidden,true);assert.equal(events,0);assert.ok(calls.every(c=>c.options.credentials==='omit'&&c.options.redirect==='error'&&!c.options.headers['X-DrainWatch-Read-Token']));
  fail=true;$('connect').click();await sleep();assert.match($('badge').textContent,/USGS offline/);assert.equal($('value').textContent,'— ft');assert.equal($('archive').hidden,false);assert.match($('archive-data').textContent,/8,25 ft/);assert.equal($('archive').open,false);assert.equal(events,0);
  $('disconnect').click();assert.match($('badge').textContent,/dihentikan/);assert.equal(events,0);
 }finally{mounted?.destroy();w.close();Object.assign(globalThis,prior);}
});
