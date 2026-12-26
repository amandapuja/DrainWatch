/** One-shot public-broker transport diagnostic. Never handles field telemetry or user credentials. */
export const PUBLIC_MQTT_TEST_BROKERS = Object.freeze({
  emqx: Object.freeze({name:'EMQX public test',url:'wss://broker.emqx.io:8084/mqtt',username:'',password:'',docs:'https://www.emqx.com/en/mqtt/public-mqtt5-broker'}),
  mosquitto: Object.freeze({name:'Eclipse Mosquitto public test',url:'wss://test.mosquitto.org:8091/mqtt',username:'rw',password:'readwrite',docs:'https://test.mosquitto.org/'}),
});
export const DEFAULT_MQTT_TEST_BROKER='emqx';
const TOPIC_PREFIX='drainwatch/transport-test/';
const HEX32=/^[a-f0-9]{32}$/;
const CLIENT=/^dw[a-f0-9]{20}$/;
function randomHex(bytes,cryptoProvider){
  if(!cryptoProvider?.getRandomValues)throw new Error('Generator acak aman tidak tersedia pada konteks browser ini');
  const values=new Uint8Array(bytes);cryptoProvider.getRandomValues(values);return Array.from(values,v=>v.toString(16).padStart(2,'0')).join('');
}
export function createMQTTTestSession(brokerId=DEFAULT_MQTT_TEST_BROKER,cryptoProvider=globalThis.crypto){
  if(!Object.hasOwn(PUBLIC_MQTT_TEST_BROKERS,brokerId))throw new Error('Broker uji tidak dikenal');
  return Object.freeze({brokerId,topic:TOPIC_PREFIX+randomHex(16,cryptoProvider),clientId:'dw'+randomHex(10,cryptoProvider),nonce:randomHex(16,cryptoProvider)});
}
export function publicTestBrokerHostname(url){
  try{const host=new URL(url).hostname.toLowerCase();return Object.values(PUBLIC_MQTT_TEST_BROKERS).some(b=>new URL(b.url).hostname===host);}catch{return false;}
}
export function testPayload(session){
  return JSON.stringify({kind:'drainwatch_transport_test_v1',source:'test',nonce:session.nonce});
}
function validSession(session){return session&&Object.hasOwn(PUBLIC_MQTT_TEST_BROKERS,session.brokerId)&&typeof session.topic==='string'&&session.topic.startsWith(TOPIC_PREFIX)&&HEX32.test(session.topic.slice(TOPIC_PREFIX.length))&&CLIENT.test(session.clientId)&&HEX32.test(session.nonce);}

/** Subscribe single random topic -> publish one nonretained QoS0 packet -> match exact echo -> end.
 * Connection/protocol errors, cancellation and timeout all terminate; no reconnection/fallback/fake success.
 */
export function runMQTTTest(mqtt,session,{timeoutMs=12000,signal,onProgress=()=>{},clock=()=>performance.now()}={}){
  if(!mqtt?.connect||!validSession(session))return Promise.resolve({ok:false,reason:'invalid_session',elapsedMs:0});
  if(signal?.aborted)return Promise.resolve({ok:false,reason:'cancelled',elapsedMs:0});
  const broker=PUBLIC_MQTT_TEST_BROKERS[session.brokerId],payload=testPayload(session),started=clock();
  return new Promise(resolve=>{
    let client=null,done=false,published=false,subscribing=false,timer=null;
    const report=phase=>{try{onProgress(phase);}catch{/* diagnostics cannot change protocol state */}};
    const finish=(ok,reason)=>{
      if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);
      try{client?.end(true);}catch{/* already closed */}
      resolve({ok,reason,elapsedMs:Math.max(0,Math.round(clock()-started))});
    };
    const abort=()=>finish(false,'cancelled');
    timer=setTimeout(()=>finish(false,'timeout'),Math.max(50,Math.min(timeoutMs,20000)));
    signal?.addEventListener('abort',abort,{once:true});
    try{
      report('connecting');
      const options={clientId:session.clientId,clean:true,protocolVersion:4,reconnectPeriod:0,resubscribe:false,connectTimeout:Math.max(50,Math.min(timeoutMs,20000)),queueQoSZero:false};
      if(broker.username){options.username=broker.username;options.password=broker.password;}
      client=mqtt.connect(broker.url,options);
      client.on('connect',()=>{
        if(done||subscribing||published)return;subscribing=true;report('subscribing');
        try{client.subscribe(session.topic,{qos:0},(error,granted)=>{
          if(done||published)return;
          if(error||!granted?.some(item=>item.topic===session.topic&&item.qos===0)){finish(false,'subscription_denied');return;}
          published=true;report('awaiting_echo');
          try{client.publish(session.topic,payload,{qos:0,retain:false},err=>{if(err)finish(false,'publish_failed');});}
          catch{finish(false,'publish_failed');}
        });}catch{finish(false,'subscription_denied');}
      });
      client.on('message',(topic,bytes,packet)=>{
        if(done||!published||topic!==session.topic||packet?.retain===true||!bytes||bytes.length>512)return;
        // Exact serialized packet (including source=test and random independent nonce) only.
        let received;try{received=typeof bytes==='string'?bytes:new TextDecoder().decode(bytes);}catch{return;}
        if(received!==payload)return;
        finish(true,'echo_received');
      });
      client.on('error',()=>finish(false,'connection_error'));
      client.on('close',()=>finish(false,'connection_closed'));
      client.on('offline',()=>finish(false,'connection_closed'));
      if(signal?.aborted)abort();
    }catch{finish(false,'connection_error');}
  });
}
