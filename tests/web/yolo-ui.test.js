import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountYolo } from '../../js/v4-yolo.js';

const delay = () => new Promise(resolve => setTimeout(resolve, 5));
function mockedCanvasContext() {
  return new Proxy({ getImageData: () => ({data:new Uint8ClampedArray(416*416*4)}), measureText: () => ({ width: 100 }) }, {
    get: (target, key) => target[key] || (() => {}), set: (target,key,value) => (target[key]=value,true)
  });
}

test('YOLO panel receives shared local image and renders real-worker contract, clears errors without fake boxes', async () => {
  const dom = new JSDOM('<div id="yolo-workspace"></div>', { url:'http://localhost:3000' }); const w=dom.window;
  const keys=['document','window','Worker','Image','Blob']; const saved=Object.fromEntries(keys.map(k=>[k,globalThis[k]]));
  const oldCreate=URL.createObjectURL, oldRevoke=URL.revokeObjectURL;
  let workerInstance=null;
  class FakeWorker {
    constructor(url, options) { this.url=url; this.options=options; workerInstance=this; }
    postMessage(msg, transfer) { this.request=msg; this.transfer=transfer; }
    terminate() { this.terminated=true; }
  }
  class FakeImage { constructor() { this.naturalWidth=800; this.naturalHeight=600; } async decode() {} }
  w.HTMLCanvasElement.prototype.getContext=mockedCanvasContext;
  try {
    globalThis.document=w.document;globalThis.window=w;globalThis.Worker=FakeWorker;globalThis.Image=FakeImage;globalThis.Blob=w.Blob;
    w.Worker=FakeWorker; URL.createObjectURL=()=> 'blob:mock'; URL.revokeObjectURL=()=>{};
    mountYolo(w.document.querySelector('#yolo-workspace'));
    const $=name=>w.document.querySelector(`[data-yolo="${name}"]`);
    assert.ok($('analyze').disabled);
    const file=new w.File(['image'],'drain.png',{type:'image/png'});
    w.document.dispatchEvent(new w.CustomEvent('drainwatch:image',{detail:{file}}));
    await delay();
    assert.match($('filename').textContent,/Dari analisis citra: drain.png/);
    assert.equal($('analyze').disabled,false);
    $('analyze').click();
    assert.ok($('analyze').disabled);assert.equal(workerInstance.options.type,'module');
    assert.match(workerInstance.url.href,/yolo-worker\.js$/);
    assert.equal(workerInstance.request.rgba.byteLength,416*416*4);
    assert.equal(workerInstance.request.threshold,.3);
    const id=workerInstance.request.id;
    // Only UI contract is mocked here; model accuracy is tested separately in runtime smoke tests.
    workerInstance.onmessage({data:{type:'result',id,detections:[{classId:39,label:'bottle',score:.72,box:[10,20,50,80]}],inferenceMs:411}});
    assert.equal($('count').textContent,'1');assert.equal($('duration').textContent,'411 ms');
    assert.match($('results').textContent,/bottle.*72%/);assert.equal($('save').disabled,false);
    $('threshold').value='50'; $('threshold').dispatchEvent(new w.Event('input'));
    assert.equal($('count').textContent,'—');assert.equal($('save').disabled,true);
    $('analyze').click();assert.equal(workerInstance.request.threshold,.5);
    workerInstance.onmessage({data:{type:'error',id:workerInstance.request.id,message:'Fetch gagal'}});
    assert.equal($('count').textContent,'—');assert.match($('status').textContent,/tidak tersedia/);
    assert.match($('results').textContent,/tidak ada hasil deteksi/);assert.equal($('save').disabled,true);
    w.document.dispatchEvent(new w.CustomEvent('drainwatch:image-reset'));
    assert.equal($('analyze').disabled,true); assert.equal($('canvas').hidden,true);
    assert.match($('status').textContent,/dihapus/);
    w.dispatchEvent(new w.Event('pagehide'));assert.ok(workerInstance.terminated);
  } finally { w.close(); Object.assign(globalThis,saved); URL.createObjectURL=oldCreate; URL.revokeObjectURL=oldRevoke; }
});
