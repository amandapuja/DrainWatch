import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,webcrypto} from 'node:crypto';
import {readVerifiedModelCache,writeVerifiedModelCache,clearVerifiedModelCache,MODEL_CACHE_NAME} from '../../js/model-cache.js';
const sample=new Uint8Array([10,20,30,40]);const spec={id:'trash',bytes:sample.length,sha256:createHash('sha256').update(sample).digest('hex')};
function memoryStorage(){
  const contents=new Map();const cache={async put(k,r){contents.set(k,r.clone());},async match(k){return contents.get(k)?.clone();},async delete(k){return contents.delete(k);}};
  return {contents,async open(name){assert.equal(name,MODEL_CACHE_NAME);return cache;}};
}
const opts=storage=>({storage,origin:'https://drainwatch.test',crypto:webcrypto});

test('persistent browser-style cache returns only verified same-revision bytes and supports clearing',async()=>{
 const storage=memoryStorage();assert.equal(await readVerifiedModelCache(spec,opts(storage)),null);
 assert.equal(await writeVerifiedModelCache(spec,sample.buffer,opts(storage)),true);
 const cached=await readVerifiedModelCache(spec,opts(storage));assert.deepEqual(new Uint8Array(cached),sample);
 const other={...spec,sha256:'a'.repeat(64)};assert.equal(await readVerifiedModelCache(other,opts(storage)),null);
 assert.equal(await clearVerifiedModelCache(spec,opts(storage)),true);assert.equal(await readVerifiedModelCache(spec,opts(storage)),null);
});
test('corrupt cache entries are removed and never returned as usable model',async()=>{
 const storage=memoryStorage();await writeVerifiedModelCache(spec,sample.buffer,opts(storage));
 const key=[...storage.contents.keys()][0];storage.contents.set(key,new Response(new Uint8Array([10,99,30,40]),{headers:{'Content-Length':'4'}}));
 assert.equal(await readVerifiedModelCache(spec,opts(storage)),null);assert.equal(storage.contents.has(key),false);
});
test('wrong local weights are rejected before storing even if byte length matches',async()=>{
 const storage=memoryStorage();await assert.rejects(writeVerifiedModelCache(spec,new Uint8Array([1,2,3,4]).buffer,opts(storage)),/Checksum/);
 assert.equal(storage.contents.size,0);
});
test('unavailable or quota-limited cache degrades to verified memory use without faking success',async()=>{
 const storage={async open(){throw Error('quota');}};
 assert.equal(await readVerifiedModelCache(spec,opts(storage)),null);assert.equal(await writeVerifiedModelCache(spec,sample.buffer,opts(storage)),false);assert.equal(await clearVerifiedModelCache(spec,opts(storage)),false);
});
