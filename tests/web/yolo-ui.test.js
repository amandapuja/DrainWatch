import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {TRASH_MODEL} from '../../js/trash-model.js';
import { mountYolo } from '../../js/v4-yolo.js';

const delay = () => new Promise(resolve => setTimeout(resolve, 5));
function mockedCanvasContext() {
  return new Proxy({ getImageData: (_x,_y,width,height) => ({data:new Uint8ClampedArray(width*height*4)}), measureText: () => ({ width: 100 }) }, {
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
    w.document.dispatchEvent(new w.CustomEvent('drainwatch:analyze-waste'));
    await delay();
    assert.match($('filename').textContent,/Dari analisis citra: drain.png/);
    assert.ok($('analyze').disabled);assert.equal(workerInstance.options.type,'module');
    assert.match(workerInstance.url.href,/yolo-worker\.js$/);
    assert.equal(workerInstance.request.modelId,'trash');
    assert.equal(workerInstance.request.tiles.length,5);
    assert.equal(workerInstance.request.tiles[0].rgba.byteLength,640*640*4);
    assert.equal(workerInstance.request.threshold,TRASH_MODEL.threshold);
    workerInstance.onmessage({data:{type:'progress',id:workerInstance.request.id,phase:'model-download',message:'Mengunduh model · 45%',percent:45}});
    assert.equal($('progress').value,45);assert.equal($('progress').hidden,false);
    const id=workerInstance.request.id;
    // Only UI contract is mocked here; model accuracy is tested separately in runtime smoke tests.
    workerInstance.onmessage({data:{type:'result',id,detections:[{classId:3,label:'plastic',score:.72,box:[10,20,50,80],candidate:true}],inferenceMs:411,passes:5,modelId:'trash'}});
    assert.equal($('count').textContent,'1');assert.equal($('duration').textContent,'411 ms');
    assert.match($('results').textContent,/Plastik.*72%/);assert.equal($('candidate-count').textContent,'1');assert.equal($('save').disabled,false);
    assert.equal($('roi-coverage').textContent,'—');
    const canvas=$('canvas');canvas.getBoundingClientRect=()=>({left:0,top:0,width:800,height:600});
    $('roi-draw').click();canvas.dispatchEvent(new w.MouseEvent('pointerdown',{clientX:0,clientY:0}));canvas.dispatchEvent(new w.MouseEvent('pointerup',{clientX:100,clientY:100}));
    assert.equal($('roi-coverage').textContent,'24.0%');assert.match($('roi-result').textContent,/perlu diperiksa/);
    $('threshold').value='50'; $('threshold').dispatchEvent(new w.Event('input'));
    assert.equal($('count').textContent,'—');assert.equal($('save').disabled,true);
    $('analyze').click();assert.equal(workerInstance.request.threshold,.5);
    workerInstance.onmessage({data:{type:'error',id:workerInstance.request.id,message:'Fetch gagal'}});
    assert.equal($('count').textContent,'—');assert.match($('status').textContent,/belum berhasil/);
    assert.match($('results').textContent,/belum ada hasil deteksi/);assert.equal($('save').disabled,true);
    $('model-select').value='general'; $('model-select').dispatchEvent(new w.Event('change'));
    $('analyze').click(); assert.equal(workerInstance.request.modelId,'general');assert.equal(workerInstance.request.tiles.length,1);assert.equal(workerInstance.request.tiles[0].rgba.byteLength,416*416*4);
    workerInstance.onmessage({data:{type:'result',id:workerInstance.request.id,detections:[],inferenceMs:125,passes:1}});
    assert.equal($('count').textContent,'0');assert.match($('status').textContent,/Inferensi berhasil: 0 objek/);
    w.document.dispatchEvent(new w.CustomEvent('drainwatch:image-reset'));
    assert.equal($('analyze').disabled,true); assert.equal($('canvas').hidden,true);
    assert.match($('status').textContent,/dihapus/);
    w.dispatchEvent(new w.Event('pagehide'));assert.ok(workerInstance.terminated);
  } finally { w.dispatchEvent(new w.Event('pagehide')); w.close(); Object.assign(globalThis,saved); URL.createObjectURL=oldCreate; URL.revokeObjectURL=oldRevoke; }
});
