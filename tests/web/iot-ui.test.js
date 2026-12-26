import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {JSDOM} from 'jsdom';
import {mountIoT} from '../../js/v4-iot.js';

const tick=()=>new Promise(resolve=>setTimeout(resolve,0));

test('IoT starts empty, demo explicit, MQTT connect receives provenance without credential storage',async()=>{
 const dom=new JSDOM('<div id="workspace"></div>',{url:'https://drainwatch.test/'});
 globalThis.document=dom.window.document;globalThis.CustomEvent=dom.window.CustomEvent;
 const root=dom.window.document.getElementById('workspace');
 let observed=null;root.addEventListener('drainwatch:iot',e=>observed=e.detail);
 let connection=null;
 const client=new EventEmitter();client.subscribe=(topic,opts,cb)=>cb(null,[{topic,qos:1}]);client.end=()=>{};
 const app=mountIoT(root,{storage:dom.window.localStorage,mqttLoader:async()=>({connect:(url,options)=>{connection={url,options};return client;}}),serialAPI:null});
 const el=name=>root.querySelector(`[data-iot="${name}"]`);
 try {
  assert.equal(observed.count,0);assert.match(el('rows').textContent,/Belum ada pengukuran/);assert.equal(el('serial-connect').disabled,true);
  el('demo').click();assert.equal(observed.simulated,1);assert.equal(observed.live,0);el('demo').click();
  const form=el('mqtt-form');form.elements.url.value='wss://broker.example/mqtt';form.elements.username.value='user';form.elements.password.value='secret';form.dispatchEvent(new dom.window.Event('submit',{cancelable:true,bubbles:true}));
  await tick();assert.ok(connection);assert.equal(form.elements.password.value,'');client.emit('connect');assert.match(el('mqtt-status').textContent,/menunggu/);
  const packet={sensor_id:'S-01',source:'live',water_level_cm:40,distance_cm:80,max_capacity_cm:120};
  client.emit('message','drainwatch/sensor/S-01/telemetry',Buffer.from(JSON.stringify(packet)),{retain:false});assert.equal(observed.live,1);
  assert.doesNotMatch(JSON.stringify(dom.window.localStorage),/secret|user/);assert.match(el('rows').textContent,/deklarasi live/);
  el('mqtt-disconnect').click();assert.match(el('mqtt-status').textContent,/terputus/);
 } finally {app.destroy();dom.window.close();delete globalThis.document;delete globalThis.CustomEvent;}
});

test('Web Serial makes requestPort only after explicit click, reassembles USB JSON, and releases port',async()=>{
 const dom=new JSDOM('<div id="workspace"></div>',{url:'https://drainwatch.test/'});
 globalThis.document=dom.window.document;globalThis.CustomEvent=dom.window.CustomEvent;
 const root=dom.window.document.getElementById('workspace');let controller,requests=0,opened=false,closed=false;
 const readable=new ReadableStream({start(value){controller=value;}});
 const port={readable,async open(config){assert.equal(config.baudRate,115200);opened=true;},async close(){assert.equal(readable.locked,false);closed=true;}};
 const serialAPI={async requestPort(){requests++;return port;}};
 let observed;root.addEventListener('drainwatch:iot',e=>observed=e.detail);
 const app=mountIoT(root,{storage:null,serialAPI});const el=name=>root.querySelector(`[data-iot="${name}"]`);
 try{
  assert.equal(requests,0);assert.equal(observed.count,0);el('serial-connect').click();await tick();assert.ok(opened);assert.equal(requests,1);
  const packet=JSON.stringify({sensor_id:'USB-01',source:'live',water_level_cm:40,distance_cm:80,max_capacity_cm:120});
  const encoder=new TextEncoder();controller.enqueue(encoder.encode('[boot log]\n'+packet.slice(0,20)));controller.enqueue(encoder.encode(packet.slice(20)+'\n'));
  await tick();assert.equal(observed.live,1);assert.match(el('serial-status').textContent,/pengukuran diterima/);
  el('serial-disconnect').click();await tick();assert.ok(closed);assert.match(el('serial-status').textContent,/terputus/);
 }finally{app.destroy();dom.window.close();delete globalThis.document;delete globalThis.CustomEvent;}
});
