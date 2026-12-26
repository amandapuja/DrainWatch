/* Optional local generic-object inference; only model assets are fetched.
 * No capture data is sent by this application to a server. COCO-SSD is not a
 * drainage-trained detector and does not diagnose blockage or sediment. */
(() => {
  const state={model:null,status:'idle',predictions:[],source:null,gen:0,busy:false,lastRun:0,latency:null,error:null};
  const urls=[
    'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js',
    'https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js'
  ];
  function notify(message){const e=document.getElementById('dw-browser-ai-status');if(e)e.textContent=message;}
  function script(url){return new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=url;s.crossOrigin='anonymous';const timer=setTimeout(()=>{s.remove();reject(Error('unduhan model terlalu lama'));},30000);s.onload=()=>{clearTimeout(timer);resolve();};s.onerror=()=>{clearTimeout(timer);s.remove();reject(Error('aset model tidak dapat diunduh'));};document.head.append(s);});}
  async function enable(){if(state.status==='loading'||state.status==='ready')return;state.status='loading';notify('Mengunduh model COCO-SSD (model umum)…');const btn=document.getElementById('dw-browser-ai');if(btn)btn.disabled=true;try{if(!window.tf)await script(urls[0]);if(!window.cocoSsd)await script(urls[1]);await window.tf.ready();state.model=await window.cocoSsd.load({base:'lite_mobilenet_v2'});state.status='ready';notify('COCO-SSD siap · hanya kandidat objek umum, bukan ukuran sumbatan.');}catch(e){state.status='error';state.error=e.message;notify('Model COCO tidak tersedia: '+e.message+'. Analisis citra lokal tetap bisa dipakai.');if(btn)btn.disabled=false;}}
  function reset(source=null){state.source=source;state.predictions=[];state.gen++;state.lastRun=0;state.latency=null;}
  function tick(source){if(!source)return;if(source!==state.source)reset(source);if(state.status!=='ready'||state.busy||performance.now()-state.lastRun<500)return;state.lastRun=performance.now();state.busy=true;const generation=state.gen,started=performance.now();Promise.resolve().then(()=>state.model.detect(source,15,0.3)).then(p=>{if(generation!==state.gen)return;state.predictions=p.filter(x=>Array.isArray(x.bbox)&&x.bbox.length===4&&x.bbox.every(Number.isFinite)&&Number.isFinite(x.score)&&typeof x.class==='string');state.latency=performance.now()-started;}).catch(e=>{if(generation!==state.gen)return;state.predictions=[];state.status='error';notify('Inferensi COCO gagal. '+e.message);const btn=document.getElementById('dw-browser-ai');if(btn)btn.disabled=false;}).finally(()=>{state.busy=false;});}
  document.addEventListener('DOMContentLoaded',()=>document.getElementById('dw-browser-ai')?.addEventListener('click',enable));
  window.DW_BROWSER_CV={state,reset,tick,enable};
})();
