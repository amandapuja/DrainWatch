/** Persists a user's public-model download locally. This is not a model mirror:
 * no model is uploaded, re-hosted, or published by DrainWatch. Every read is
 * verified against the pinned size and SHA-256 before it can be used. */
import {verifyModel} from './yolo-core.js';

export const MODEL_CACHE_NAME='drainwatch-verified-models-v1';
function keyFor(spec,origin){
  if(!spec||!Number.isSafeInteger(spec.bytes)||spec.bytes<1||!/^[-a-z0-9]+$/i.test(spec.id)||!/^[a-f0-9]{64}$/i.test(spec.sha256))throw Error('Identitas model cache tidak valid.');
  const base=new URL(origin);if(!['https:','http:'].includes(base.protocol))throw Error('Cache model membutuhkan HTTP(S).');
  return new URL(`/__drainwatch_local_model_cache__/${encodeURIComponent(spec.id)}/${spec.sha256}.onnx`,base.origin).href;
}
function context(options){return {storage:options.storage??globalThis.caches,origin:options.origin??globalThis.location?.origin,crypto:options.crypto??globalThis.crypto};}

/** Return verified bytes or null. Missing/quota/private-mode/cache errors are
 * nonfatal; malformed or outdated cached bytes are removed, never used. */
export async function readVerifiedModelCache(spec,options={}){
  const {storage,origin,crypto}=context(options);let cache,key;
  if(!storage||!origin||!crypto?.subtle)return null;
  try{
    key=keyFor(spec,origin);cache=await storage.open(MODEL_CACHE_NAME);const hit=await cache.match(key);
    if(!hit)return null;
    const length=hit.headers?.get?.('Content-Length');
    if(length!==null&&length!==undefined&&Number(length)!==spec.bytes)throw Error('Ukuran cache tidak sesuai.');
    const bytes=await hit.arrayBuffer();return await verifyModel(bytes,crypto,spec);
  }catch{if(cache&&key){try{await cache.delete(key);}catch{}}return null;}
}

/** Store only verified model bytes in the current origin's browser cache.
 * Return false on cache quota/private-mode errors. The caller may still use
 * its already-verified in-memory copy. Verification failure is not silently
 * ignored, so callers cannot accidentally accept unknown local weights. */
export async function writeVerifiedModelCache(spec,bytes,options={}){
  const {storage,origin,crypto}=context(options);await verifyModel(bytes,crypto,spec);
  if(!storage||!origin)return false;
  try{
    const key=keyFor(spec,origin),cache=await storage.open(MODEL_CACHE_NAME);
    await cache.put(key,new Response(bytes.slice(0),{headers:{'Content-Type':'application/octet-stream','Content-Length':String(spec.bytes),'X-DrainWatch-Model-SHA256':spec.sha256}}));
    return true;
  }catch{return false;}
}
export async function clearVerifiedModelCache(spec,options={}){
  const {storage,origin}=context(options);if(!storage||!origin)return false;
  try{const cache=await storage.open(MODEL_CACHE_NAME);return await cache.delete(keyFor(spec,origin));}catch{return false;}
}
