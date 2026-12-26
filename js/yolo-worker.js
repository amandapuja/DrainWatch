import { GENERAL_MODEL, ORT_BASE, ORT_FALLBACK_BASE, verifyModel, mergeTileDetections } from './yolo-core.js';
import { TRASH_MODEL } from './trash-model.js';
import { readVerifiedModelCache, writeVerifiedModelCache } from './model-cache.js';

const MODELS = { general: GENERAL_MODEL, trash: TRASH_MODEL };
const RUNTIME_BASES = [new URL('./vendor/ort/', import.meta.url).href, ORT_BASE, ORT_FALLBACK_BASE];
let activeRuntime = null, activeSession = null, activeModelId = null, activeModelSource = null;
function progress(id, phase, message, percent = null) { self.postMessage({ type:'progress', id, phase, message, percent }); }
function timeout(promise, ms, message) {
  let timer; return Promise.race([promise, new Promise((_,reject) => { timer=setTimeout(()=>reject(new Error(message)),ms); })]).finally(()=>clearTimeout(timer));
}

async function fetchModel(spec, id) {
  // Same-origin model is optional for COCO. Specialized weight remains on the pinned source.
  const urls = spec.id === 'general' ? [new URL('../models/yolox_tiny.onnx', import.meta.url).href, ...spec.urls] : spec.urls;
  const errors=[];
  for (let index=0; index<urls.length; index++) {
    const url=urls[index], controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(), index===0 && spec.id==='general' ? 35_000 : 75_000);
    try {
      progress(id,'model-download',`Mengunduh ${spec.label} · ${((spec.bytes||0)/1e6).toFixed(1)} MB · sumber ${index+1}/${urls.length}`,0);
      const response=await fetch(url,{signal:controller.signal,credentials:'omit'});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      let bytes;
      if (response.body?.getReader) {
        const reader=response.body.getReader(); const data=new Uint8Array(spec.bytes); let offset=0, lastPercent=-1;
        try {
          while (true) {
            const {done,value}=await reader.read(); if (done) break;
            if (offset+value.byteLength>spec.bytes) throw new Error('Ukuran unduhan melebihi model yang dipin.');
            data.set(value,offset); offset+=value.byteLength;
            const pct=Math.floor(100*offset/spec.bytes);
            if (pct!==lastPercent) { lastPercent=pct; progress(id,'model-download',`Mengunduh ${spec.label} · ${pct}%`,pct); }
          }
          if (offset!==spec.bytes) throw new Error(`Ukuran unduhan ${offset} byte, seharusnya ${spec.bytes}.`);
          bytes=data.buffer;
        } finally { reader.releaseLock(); }
      } else bytes=await response.arrayBuffer();
      progress(id,'model-verify','Memeriksa SHA-256 bobot model…');
      await verifyModel(bytes,globalThis.crypto,spec);
      const source = new URL(url).origin===self.location.origin ? 'site-hosted' : 'publisher-download';
      return {bytes,source};
    } catch (error) { controller.abort(); errors.push(error?.name==='AbortError'?'waktu unduh habis':error?.message||'unduhan gagal'); }
    finally { clearTimeout(timer); }
  }
  throw new Error(`Bobot model tidak berhasil diunduh dan diverifikasi (${errors.join('; ')}).`);
}

async function obtainModel(spec,id,manualBytes) {
  if (manualBytes!==undefined && manualBytes!==null) {
    progress(id,'model-verify','Memeriksa SHA-256 berkas ONNX lokal…');
    await verifyModel(manualBytes,globalThis.crypto,spec);
    const saved=await timeout(writeVerifiedModelCache(spec,manualBytes),8000,'Cache lokal lambat').catch(()=>false);
    progress(id,'model-cache',saved?'Bobot ONNX lokal terverifikasi dan tersimpan di cache perangkat.':'Bobot ONNX lokal terverifikasi; cache tidak tersedia, tetap dapat digunakan di tab ini.');
    return {bytes:manualBytes,source:'local-import'};
  }
  progress(id,'model-cache','Memeriksa cache bobot terverifikasi di perangkat…');
  const cached=await timeout(readVerifiedModelCache(spec),8000,'Cache lokal lambat').catch(()=>null);
  if(cached){progress(id,'model-cache','Menggunakan bobot cache yang lolos SHA-256. Tidak perlu unduh ulang.',100);return {bytes:cached,source:'verified-cache'};}
  const loaded=await fetchModel(spec,id);
  const saved=await timeout(writeVerifiedModelCache(spec,loaded.bytes),8000,'Cache lokal lambat').catch(()=>false);
  progress(id,'model-cache',saved?'Bobot terverifikasi tersimpan di cache browser.':'Bobot terverifikasi telah dimuat; cache tidak tersedia.');
  return loaded;
}

async function createSession(spec, id, manualBytes) {
  if (activeSession && activeModelId===spec.id) { if(manualBytes)await verifyModel(manualBytes,globalThis.crypto,spec);progress(id,'model-ready',`${spec.label} sudah dimuat dan terverifikasi di perangkat.`); return activeSession; }
  if (activeSession) { try { await activeSession.release?.(); } catch {} activeSession=null; activeModelId=null;activeModelSource=null; }
  const {bytes,source}=await obtainModel(spec,id,manualBytes);
  let errors=[];
  // Reuse a known working runtime, then try same origin and two version-pinned CDNs.
  const choices=activeRuntime ? [activeRuntime.base,...RUNTIME_BASES.filter(b=>b!==activeRuntime.base)] : RUNTIME_BASES;
  for (let i=0;i<choices.length;i++) {
    const base=choices[i];
    try {
      progress(id,'runtime-download',`Menyiapkan runtime ONNX 1.20.1 · sumber ${i+1}/${choices.length}…`);
      const ort=activeRuntime?.base===base ? activeRuntime.ort : await timeout(import(base+'ort.min.mjs'),20_000,'Unduhan runtime terlalu lama');
      ort.env.wasm.wasmPaths=base; ort.env.wasm.numThreads=1; ort.env.wasm.proxy=false;
      progress(id,'runtime-init','Memuat model terverifikasi di WebAssembly…');
      const session=await timeout(ort.InferenceSession.create(bytes,{executionProviders:['wasm'],graphOptimizationLevel:'all'}),55_000,'Inisialisasi WebAssembly terlalu lama');
      if (session.inputNames.length!==1 || session.outputNames.length!==1) { await session.release?.(); throw new Error('Antarmuka model tidak sesuai.'); }
      activeRuntime={base,ort}; activeSession=session; activeModelId=spec.id; activeModelSource=source; return session;
    } catch(error) { errors.push(error?.message||'runtime gagal'); if(activeRuntime?.base===base) activeRuntime=null; }
  }
  throw new Error(`Runtime ONNX/WebAssembly tidak siap (${errors.join('; ')}).`);
}

let busy=false;
self.onmessage=async ({data}) => {
  if (!data || data.type!=='analyze') return;
  const {id,rgba,width,height,threshold,modelId='general',tiles,manualModelBytes}=data;
  const spec=MODELS[modelId];
  if (busy) { self.postMessage({type:'error',id,phase:'worker',message:'Inferensi lain sedang berjalan.'}); return; }
  if (!spec) { self.postMessage({type:'error',id,phase:'model',message:'Pilihan model tidak tersedia.'}); return; }
  busy=true; let input, result, phase='model-load';
  try {
    const session=await createSession(spec,id,manualModelBytes);
    const passes=Array.isArray(tiles)&&tiles.length ? tiles : [{rgba,x:0,y:0,width,height}];
    if(passes.length>5 || passes.some(t=>![t.x,t.y,t.width,t.height].every(Number.isFinite)||t.x<0||t.y<0||t.width<=0||t.height<=0||t.x+t.width>width||t.y+t.height>height))throw new Error('Area crop tidak valid.');
    let inferenceMs=0;const all=[];
    for(let i=0;i<passes.length;i++){
      const tile=passes[i];
      phase='inference';progress(id,phase,`${spec.label} · inferensi lokal ${i+1}/${passes.length}…`);
      const pixels=spec.preprocess(new Uint8ClampedArray(tile.rgba));
      input=new activeRuntime.ort.Tensor('float32',pixels,[1,3,spec.inputSize,spec.inputSize]);
      const start=performance.now();result=await session.run({[session.inputNames[0]]:input});inferenceMs+=performance.now()-start;
      const output=result[session.outputNames[0]];
      phase='postprocess';
      for(const d of spec.decode(output.data,output.dims,tile.width,tile.height,threshold))all.push({...d,box:[d.box[0]+tile.x,d.box[1]+tile.y,d.box[2]+tile.x,d.box[3]+tile.y],candidate:spec.isCandidate(d)});
      input.dispose?.();input=null;Object.values(result).forEach(t=>t?.dispose?.());result=null;
    }
    progress(id,'postprocess','Menggabungkan kotak berdasarkan confidence dan NMS…');
    const detections=passes.length>1?mergeTileDetections(all):all;
    self.postMessage({type:'result',id,detections,inferenceMs,threshold,model:spec.label,modelId:spec.id,modelSource:activeModelSource,passes:passes.length});
  } catch(error) {
    self.postMessage({type:'error',id,phase,message:error?.message||'Runtime atau model YOLO tidak tersedia.'});
  } finally { input?.dispose?.(); if(result) Object.values(result).forEach(t=>t?.dispose?.()); busy=false; }
};
