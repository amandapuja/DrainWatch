import test from 'node:test';
import assert from 'node:assert/strict';
import { INPUT_SIZE, EXPECTED_ROWS, COCO_CLASSES, MODEL_BYTES, MODEL_SHA256, MODEL_URL, ORT_BASE, letterboxSize, rgbaToBgrChw, decodeYolox, suppressOverlaps, verifyModel, detailTiles, mergeTileDetections, normalizeRoi, inspectRoi, isGeneralCandidate } from '../../js/yolo-core.js';

const output = () => new Float32Array(EXPECTED_ROWS * 85);
function setBox(out, row, {dx=0.5, dy=0.5, logw=0, logh=0, obj=0.9, cls=39, prob=0.8}={}) {
  const o = row * 85; out[o]=dx;out[o+1]=dy;out[o+2]=logw;out[o+3]=logh;out[o+4]=obj;out[o+5+cls]=prob;
}

test('pins actual verified YOLOX-Tiny artifact and ONNX Runtime version', () => {
  assert.equal(INPUT_SIZE, 416); assert.equal(EXPECTED_ROWS, 3549); assert.equal(COCO_CLASSES.length, 80);
  assert.equal(COCO_CLASSES[39], 'bottle'); assert.equal(COCO_CLASSES[16], 'dog');
  assert.match(MODEL_URL, /resolve\/a124b32c3b7c5cebda1c7cd96178f0f9d2050125\/yolox_tiny\.onnx$/);
  assert.match(MODEL_SHA256, /^[a-f0-9]{64}$/); assert.equal(MODEL_BYTES, 20219662);
  assert.match(ORT_BASE, /onnxruntime-web@1\.20\.1\/dist\/$/);
});

test('letterbox uses top-left scaled dimensions; no centered offset', () => {
  assert.deepEqual(letterboxSize(832,416), {ratio:.5,width:416,height:208});
  assert.deepEqual(letterboxSize(416,832), {ratio:.5,width:208,height:416});
  assert.throws(() => letterboxSize(0,416));
});

test('colors convert RGBA to unnormalized planar BGR', () => {
  const rgba = new Uint8ClampedArray([11,22,33,255,44,55,66,255,77,88,99,255,0,128,255,255]);
  assert.deepEqual([...rgbaToBgrChw(rgba,2)], [33,66,99,255,22,55,88,128,11,44,77,0]);
  assert.throws(() => rgbaToBgrChw(new Uint8Array(3),2));
});

test('decodes grid/stride, raw sizes, objectness × class score, scale and confidence threshold', () => {
  const o = output(); setBox(o, 10*52+10, {dx:.5,dy:.5,logw:Math.log(2),logh:Math.log(4)});
  const [d] = decodeYolox(o,[1,3549,85],832,416,.3);
  assert.equal(d.label,'bottle'); assert.ok(Math.abs(d.score-.72)<1e-6);
  for (const [a,b] of d.box.map((v,i)=>[v,[152,136,184,200][i]])) assert.ok(Math.abs(a-b) < 1e-5);
  assert.equal(decodeYolox(o,[1,3549,85],832,416,.75).length,0);
});

test('stride-16 predictions decode correctly after first 52×52 grid', () => {
  const o = output(); setBox(o, 52*52+5*26+7,{cls:16});
  const [d] = decodeYolox(o,[1,3549,85],416,416,.3);
  assert.equal(d.label,'dog'); assert.deepEqual(d.box,[112,80,128,96]);
});

test('clips boxes to image not letterbox padding, rejects boxes only in padding', () => {
  const o = output(); setBox(o,0,{dx:0,dy:0,logw:Math.log(2),logh:Math.log(2)});
  setBox(o,40*52+10,{cls:1});
  const ds = decodeYolox(o,[1,3549,85],832,416,.3);
  assert.equal(ds.length,1); assert.ok(ds[0].box[0]===0 && ds[0].box[1]===0);
  assert.ok(ds[0].box.every(n=>n>=0));
});

test('NMS keeps highest-scored overlapping object regardless of class and keeps distinct objects', () => {
  const highest = {classId:1,score:.9,box:[0,0,20,20]};
  const duplicate = {classId:2,score:.7,box:[1,1,20,20]};
  const other = {classId:1,score:.6,box:[70,70,80,80]};
  assert.deepEqual(suppressOverlaps([other,duplicate,highest]),[highest,other]);
});

test('no detections never creates synthetic objects; invalid output is rejected', () => {
  const o = output(); assert.deepEqual(decodeYolox(o,[1,3549,85],416,416,.3),[]);
  assert.throws(() => decodeYolox(o,[1,8400,85],416,416,.3));
  assert.throws(() => decodeYolox(o,[1,3549,85],416,416,NaN));
  setBox(o,0,{logw:10000}); setBox(o,1,{obj:1.1}); setBox(o,2,{prob:1.1});
  assert.deepEqual(decodeYolox(o,[1,3549,85],416,416,.3),[]);
});

test('model integrity check rejects wrong content and accepts exact pinned digest', async () => {
  await assert.rejects(verifyModel(new ArrayBuffer(10)),/Ukuran/);
  const bytes = new ArrayBuffer(MODEL_BYTES);
  await assert.rejects(verifyModel(bytes,{}),/HTTPS/);
  await assert.rejects(verifyModel(bytes,{subtle:{digest:async()=>new ArrayBuffer(32)}}),/Checksum/);
  const matching = Uint8Array.from(MODEL_SHA256.match(/../g),h=>parseInt(h,16));
  assert.equal(await verifyModel(bytes,{subtle:{digest:async()=>matching.buffer}}),bytes);
});


test('explicit ROI clips candidate boxes and computes union without double counting',()=>{
  assert.deepEqual(normalizeRoi([100,100],[-1,-1],200,150),[0,0,100,100]);
  assert.equal(normalizeRoi([2,2],[2,2],100,100),null);
  const ds=[{candidate:true,box:[0,0,60,50]},{candidate:true,box:[40,0,120,50]},{candidate:false,box:[0,0,100,100]}];
  assert.equal(inspectRoi(ds,null),null);
  const result=inspectRoi(ds,[0,0,100,100]);assert.equal(result.candidateCount,2);assert.equal(result.unionArea,5000);assert.equal(result.coveragePercent,50);assert.deepEqual(result.cluster,[0,0,100,50]);
  assert.deepEqual(inspectRoi([],[0,0,100,100]),{candidateCount:0,unionArea:0,roiArea:10000,coveragePercent:0,cluster:null});
  assert.equal(isGeneralCandidate({label:'bottle'}),true);assert.equal(isGeneralCandidate({label:'person'}),false);
});

test('detail mode generates four overlapping crops plus full frame and merges duplicate boxes',()=>{
  const tiles=detailTiles(1000,800);assert.equal(tiles.length,5);assert.deepEqual(tiles[0],{x:0,y:0,width:1000,height:800});
  for(const t of tiles){assert.ok(t.x>=0&&t.y>=0&&t.x+t.width<=1000&&t.y+t.height<=800);}
  assert.equal(detailTiles(1000,800,false).length,1);assert.equal(detailTiles(100,100,true).length,1);
  const a={box:[0,0,30,30],classId:3,score:.8},b={box:[1,1,30,30],classId:3,score:.7},c={box:[50,50,75,75],classId:3,score:.6};
  assert.deepEqual(mergeTileDetections([a,b,c]),[a,c]);
});
