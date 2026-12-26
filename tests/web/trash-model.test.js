import test from 'node:test';
import assert from 'node:assert/strict';
import { TRASH_MODEL,TRASH_CLASSES,TRASH_OUTPUT_DIMS,trashLetterboxSize,preprocessTrashRGBA,decodeTrashTensor,suppressTrashOverlaps } from '../../js/trash-model.js';
const anchors=8400;
function makeTensor(rows){const out=new Float32Array(9*anchors);for(let i=0;i<rows.length;i++){const row=rows[i];for(let c=0;c<9;c++)out[c*anchors+i]=row[c]??0;}return out;}
function close(actual,expected,tolerance=.001){assert.ok(Math.abs(actual-expected)<tolerance,`${actual} != ${expected}`);}

test('public model metadata identifies pinned actual waste model, source and embedded license',()=>{
 assert.match(TRASH_MODEL.urls[0],/77320d9f5f0b2bfe42ad8ef9b469052c023fd175\/mira_exp017\.onnx$/);
 assert.equal(TRASH_MODEL.bytes,10607290);assert.match(TRASH_MODEL.sha256,/^[a-f0-9]{64}$/);assert.match(TRASH_MODEL.license,/AGPL-3\.0/);
 assert.deepEqual(TRASH_CLASSES,['glass','metal','paper','plastic','trash']);assert.equal(TRASH_MODEL.isCandidate({label:'plastic'}),true);assert.equal(TRASH_MODEL.isCandidate({label:'person'}),false);
});
test('center letterbox preserves aspect ratio and padding',()=>{
 const t=trashLetterboxSize(800,400);assert.deepEqual(t,{ratio:.8,width:640,height:320,left:0,top:160,scaleX:.8,scaleY:.8});
 const p=trashLetterboxSize(399,800);assert.equal(p.width,319);assert.equal(p.height,640);assert.equal(p.left,160);assert.equal(p.top,0);assert.throws(()=>trashLetterboxSize(0,500));
});
test('YOLO11 RGBA preprocessing uses correct channel order and RGB [0,1] values',()=>{
 const m=preprocessTrashRGBA(new Uint8Array([255,128,0,255,0,0,255,255,114,114,114,255,1,2,3,255]),2);
 close(m[0],1);close(m[4],128/255);close(m[8],0);close(m[1],0);close(m[9],1);close(m[2],114/255);close(m[6],114/255);close(m[10],114/255);
 assert.throws(()=>preprocessTrashRGBA(new Uint8Array(4),2));
});
test('real-format channel-major YOLO11 output decodes class score directly and removes centered padding',()=>{
 // 100,50 to 300,150 in the original 800 x 400 photo. Scale .8 + top pad 160.
 const arr=makeTensor([[160,240,160,80,.1,.2,.3,.8,.2],[400,100,20,20,.9,0,0,0,0]]);
 const result=decodeTrashTensor(arr,[1,9,8400],800,400,.25);
 assert.equal(result.length,1,'detection only inside padding must be discarded');assert.equal(result[0].label,'plastic');close(result[0].score,.8);
 result[0].box.forEach((v,i)=>close(v,[100,50,300,150][i]));
});
test('low scores, invalid coordinates and invalid output layout never manufacture a detection',()=>{
 const arr=makeTensor([[100,100,40,40,.24,0,0,0,0],[NaN,100,20,20,.9,0,0,0,0],[100,100,-20,20,.9,0,0,0,0],[100,100,20,20,2,0,0,0,0]]);
 assert.deepEqual(decodeTrashTensor(arr,[1,9,8400],640,640,.25),[]);
 assert.throws(()=>decodeTrashTensor(arr,[1,8400,9],640,640,.25));assert.throws(()=>decodeTrashTensor(arr,TRASH_OUTPUT_DIMS,640,640,.01));
});
test('class-aware NMS removes duplicate objects without suppressing neighboring different objects',()=>{
 const a={classId:3,label:'plastic',score:.9,box:[0,0,100,100]};
 const duplicate={classId:3,label:'plastic',score:.7,box:[2,2,98,98]};
 const ambiguous={classId:4,label:'trash',score:.8,box:[1,1,99,99]};
 const neighboring={classId:1,label:'metal',score:.65,box:[30,30,130,130]};
 assert.deepEqual(suppressTrashOverlaps([duplicate,neighboring,ambiguous,a]),[a,neighboring]);
});
