import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {webcrypto} from 'node:crypto';
import {JSDOM} from 'jsdom';
import {createMQTTTestSession,runMQTTTest,testPayload,PUBLIC_MQTT_TEST_BROKERS,publicTestBrokerHostname} from '../../js/mqtt-public-test.js';
import {mountIoT} from '../../js/v4-iot.js';
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
function mockMQTT(){const client=new EventEmitter(),calls={subscribe:[],publish:[],end:0};client.subscribe=(topic,opts,cb)=>{calls.subscribe.push({topic,opts,cb});};client.publish=(topic,payload,opts,cb)=>{calls.publish.push({topic,payload,opts});cb?.();};client.end=()=>{calls.end++};return{client,calls,mqtt:{connect:(url,opts)=>{calls.url=url;calls.opts=opts;return client;}}};}

test('public sessions use independent secure nonce, topic and client id without wildcards or private credentials',()=>{
 const a=createMQTTTestSession('emqx',webcrypto),b=createMQTTTestSession('emqx',webcrypto);assert.notEqual(a.topic,b.topic);assert.notEqual(a.nonce,b.nonce);assert.notEqual(a.clientId,b.clientId);assert.notEqual(a.topic.split('/').at(-1),a.nonce);assert.match(a.topic,/^drainwatch\/transport-test\/[a-f0-9]{32}$/);assert.match(a.clientId,/^dw[a-f0-9]{20}$/);assert.equal(JSON.parse(testPayload(a)).source,'test');assert.throws(()=>createMQTTTestSession('arbitrary',webcrypto));assert.equal(publicTestBrokerHostname(PUBLIC_MQTT_TEST_BROKERS.emqx.url),true);assert.equal(publicTestBrokerHostname('wss://private.example/mqtt'),false);
});

test('subscribe exactly once, publish once nonretained, reject wrong nonce/topic/source/retained, accept exact echo only',async()=>{
 const {mqtt,client,calls}=mockMQTT(),session=createMQTTTestSession('emqx',webcrypto);const progress=[];const pending=runMQTTTest(mqtt,session,{onProgress:p=>progress.push(p)});assert.equal(calls.url,PUBLIC_MQTT_TEST_BROKERS.emqx.url);assert.equal(calls.opts.username,undefined);assert.equal(calls.opts.reconnectPeriod,0);client.emit('connect');client.emit('connect');assert.equal(calls.subscribe.length,1);assert.equal(calls.subscribe[0].topic,session.topic);assert.equal(calls.publish.length,0);calls.subscribe[0].cb(null,[{topic:session.topic,qos:0}]);assert.equal(calls.publish.length,1);assert.deepEqual(calls.publish[0].opts,{qos:0,retain:false});assert.equal(calls.publish[0].payload,testPayload(session));
 client.emit('message',session.topic+'/outside',Buffer.from(testPayload(session)),{retain:false});client.emit('message',session.topic,Buffer.from(JSON.stringify({source:'live',nonce:session.nonce})),{retain:false});client.emit('message',session.topic,Buffer.from(JSON.stringify({kind:'drainwatch_transport_test_v1',source:'test',nonce:'wrong'})),{retain:false});client.emit('message',session.topic,Buffer.from(testPayload(session)),{retain:true});assert.equal(calls.end,0);
 client.emit('message',session.topic,Buffer.from(testPayload(session)),{retain:false});const result=await pending;assert.equal(result.ok,true);assert.equal(result.reason,'echo_received');assert.equal(calls.end,1);assert.deepEqual(progress,['connecting','subscribing','awaiting_echo']);
});

test('Mosquitto uses documented public credentials only; rejected SUBACK, timeout and cancellation close with no success',async()=>{
 const a=mockMQTT(),session=createMQTTTestSession('mosquitto',webcrypto);const p=runMQTTTest(a.mqtt,session);assert.equal(a.calls.opts.username,'rw');assert.equal(a.calls.opts.password,'readwrite');a.client.emit('connect');a.calls.subscribe[0].cb(null,[{topic:session.topic,qos:128}]);assert.equal((await p).ok,false);assert.equal(a.calls.publish.length,0);assert.equal(a.calls.end,1);
 const b=mockMQTT();const timed=await runMQTTTest(b.mqtt,session,{timeoutMs:50});assert.equal(timed.reason,'timeout');assert.equal(b.calls.end,1);const c=mockMQTT(),abort=new AbortController(),pending=runMQTTTest(c.mqtt,session,{signal:abort.signal});abort.abort();assert.equal((await pending).reason,'cancelled');assert.equal(c.calls.end,1);
});

test('actual IoT UI fills test-only settings, performs one-click roundtrip without store/alert/live, and uses new topic each run',async()=>{
 const dom=new JSDOM('<div id="workspace"></div>',{url:'https://drainwatch.example/'});globalThis.document=dom.window.document;globalThis.CustomEvent=dom.window.CustomEvent;const root=document.getElementById('workspace');let calls=0,observed,alerts;
 root.addEventListener('drainwatch:iot',e=>observed=e.detail);root.addEventListener('drainwatch:sensor-alerts',e=>alerts=e.detail);
 const clients=[];const app=mountIoT(root,{storage:dom.window.localStorage,serialAPI:null,mqttTestCrypto:webcrypto,mqttLoader:async()=>({connect(url,options){calls++;const c=new EventEmitter();c.end=()=>{};c.subscribe=(t,o,cb)=>cb(null,[{topic:t,qos:0}]);c.publish=(t,p,o,cb)=>{clients.push({t,p,o,url,options});cb?.();queueMicrotask(()=>c.emit('message',t,Buffer.from(p),{retain:false}));};queueMicrotask(()=>c.emit('connect'));return c;}})});
 const el=name=>root.querySelector(`[data-iot="${name}"]`);
 try{assert.equal(el('mqtt-test-url').value,'wss://broker.emqx.io:8084/mqtt');assert.equal(el('mqtt-test-user').value,'Tidak diperlukan');assert.equal(calls,0);el('mqtt-test-fill').click();assert.match(el('mqtt-test-topic').value,/^drainwatch\/transport-test\//);assert.equal(calls,0);
 el('mqtt-test-run').click();await tick();assert.match(el('mqtt-test-status').textContent,/BERHASIL · 1\/1/);assert.equal(calls,1);assert.equal(observed.live,0);assert.equal(observed.count,0);assert.equal(app.store.rows().length,0);assert.equal(alerts.connected,false);assert.deepEqual(alerts.streamRecords,[]);assert.doesNotMatch(JSON.stringify(dom.window.localStorage),/transport-test/);
 el('mqtt-test-run').click();await tick();assert.equal(calls,2);assert.notEqual(clients[0].t,clients[1].t);assert.ok(root.querySelector('button[data-view=backend]'));assert.equal(el('mqtt-form').elements.url.value,'');
 const privateForm=el('mqtt-form');privateForm.elements.url.value=PUBLIC_MQTT_TEST_BROKERS.emqx.url;privateForm.elements.username.value='private';privateForm.elements.password.value='private';privateForm.dispatchEvent(new dom.window.Event('submit',{cancelable:true,bubbles:true}));await tick();assert.equal(calls,2);assert.match(el('mqtt-status').textContent,/Broker publik ini hanya untuk/);
 }finally{app.destroy();dom.window.close();delete globalThis.document;delete globalThis.CustomEvent;delete globalThis.__dwAlertSensors;}
});
