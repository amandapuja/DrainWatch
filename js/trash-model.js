/** Waste-specific YOLO11n adapter for MIRA EXP-017, a public research model.
 * The model is downloaded directly from its pinned upstream repository and its
 * exact checksum is verified by the worker. No weight copies are bundled.
 * Source: https://huggingface.co/Jeremy341/MIRA-AI/tree/77320d9f5f0b2bfe42ad8ef9b469052c023fd175
 * Embedded ONNX export reports AGPL-3.0 (https://ultralytics.com/license);
 * upstream card says MIT where applicable. Follow both applicable terms.
 */
export const TRASH_INPUT_SIZE = 640;
export const TRASH_MODEL_URL = 'https://huggingface.co/Jeremy341/MIRA-AI/resolve/77320d9f5f0b2bfe42ad8ef9b469052c023fd175/mira_exp017.onnx';
// Publisher mirrors the exact same bytes in models/detection/ (verified checksum).
export const TRASH_MODEL_MIRROR = 'https://huggingface.co/Jeremy341/MIRA-AI/resolve/77320d9f5f0b2bfe42ad8ef9b469052c023fd175/models/detection/mira_exp017.onnx';
export const TRASH_MODEL_SHA256 = 'dfa45816bac10619dc66bedab8ae139a3f0371a6e8871388a273013f7950a6b3';
export const TRASH_MODEL_BYTES = 10607290;
export const TRASH_CLASSES = Object.freeze(['glass', 'metal', 'paper', 'plastic', 'trash']);
export const TRASH_OUTPUT_DIMS = Object.freeze([1,9,8400]);
const MAX_ANCHORS=8400, CHANNELS=4+TRASH_CLASSES.length;
const clamp=(x,max)=>Math.max(0,Math.min(max,x));

// Ultralytics YOLO static export uses centered letterboxing with value 114.
// Keep original-size coordinates mathematically consistent with integer resize.
export function trashLetterboxSize(width,height,size=TRASH_INPUT_SIZE) {
  if (![width,height,size].every(v=>Number.isInteger(v)&&v>0)) throw new Error('Dimensi gambar sampah tidak valid.');
  const ratio=Math.min(size/width,size/height);
  const w=Math.max(1,Math.round(width*ratio)),h=Math.max(1,Math.round(height*ratio));
  const left=Math.max(0,Math.round((size-w)/2-0.1)),top=Math.max(0,Math.round((size-h)/2-0.1));
  return {ratio,width:w,height:h,left,top,scaleX:w/width,scaleY:h/height};
}

// Actual input: Float32 RGB planar CHW normalized to [0,1]. Unlike YOLOX-Tiny,
// this export does NOT accept BGR 0-255 tensors.
export function preprocessTrashRGBA(rgba,size=TRASH_INPUT_SIZE) {
  const pixels=size*size;
  if (!Number.isInteger(size)||size<=0||!(rgba instanceof Uint8ClampedArray||rgba instanceof Uint8Array)||rgba.length!==pixels*4)
    throw new Error('Tensor RGBA limbah tidak valid.');
  const tensor=new Float32Array(3*pixels);
  for(let i=0;i<pixels;i++){
    tensor[i]=rgba[4*i]/255;tensor[i+pixels]=rgba[4*i+1]/255;tensor[i+2*pixels]=rgba[4*i+2]/255;
  }
  return tensor;
}

function iou(a,b){
  const common=Math.max(0,Math.min(a[2],b[2])-Math.max(a[0],b[0]))*Math.max(0,Math.min(a[3],b[3])-Math.max(a[1],b[1]));
  const area=(a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1]);
  return common/(area-common||1);
}

// Class-aware NMS retains separate adjacent objects with different labels. A
// nearly identical box across two classes (>0.90 IoU) is considered an ambiguous
// duplicate: keep strongest label rather than double-counting the same object.
export function suppressTrashOverlaps(detections,nmsThreshold=.45,maxResults=80){
  if (!Number.isFinite(nmsThreshold)||nmsThreshold<0||nmsThreshold>1||!Number.isInteger(maxResults)||maxResults<1||maxResults>300)throw new Error('Pengaturan NMS tidak valid.');
  const sorted=[...detections].sort((a,b)=>b.score-a.score).slice(0,500);
  const kept=[];
  for(const d of sorted){
    if(!kept.some(k=>{const overlap=iou(k.box,d.box);return k.classId===d.classId?overlap>nmsThreshold:overlap>.90;}))kept.push(d);
    if(kept.length>=maxResults)break;
  }
  return kept;
}

/** Decode pinned export output0: Float32 [1,9,8400], channels-first,
 * 4 already-decoded (cx,cy,w,h) in letterboxed image pixels + 5 sigmoid class
 * scores. YOLO11 detection head has NO separate objectness field. There is no
 * grid/exponential decode and no embedded NMS. Transform back to image pixels.
 */
export function decodeTrashTensor(output,dims,imageWidth,imageHeight,threshold=.35,{nmsThreshold=.45,maxResults=80}={}){
  if (!Array.isArray(dims)||dims.length!==3||dims.some((v,i)=>v!==TRASH_OUTPUT_DIMS[i])||!(output instanceof Float32Array)||output.length!==CHANNELS*MAX_ANCHORS)
    throw new Error('Bentuk keluaran YOLO11 limbah tidak sesuai model yang dipin.');
  if (!Number.isFinite(threshold)||threshold<.05||threshold>.95)throw new Error('Ambang confidence limbah tidak valid.');
  const transform=trashLetterboxSize(imageWidth,imageHeight);
  const result=[];
  for(let i=0;i<MAX_ANCHORS;i++){
    let bestClass=-1,bestScore=-1;
    for(let c=0;c<TRASH_CLASSES.length;c++){
      const p=output[(4+c)*MAX_ANCHORS+i];
      if(Number.isFinite(p)&&p>=0&&p<=1&&p>bestScore){bestClass=c;bestScore=p;}
    }
    if(bestClass<0||bestScore<threshold)continue;
    const cx=output[i],cy=output[MAX_ANCHORS+i],w=output[2*MAX_ANCHORS+i],h=output[3*MAX_ANCHORS+i];
    if(![cx,cy,w,h].every(Number.isFinite)||w<=0||h<=0)continue;
    const [x1,y1,x2,y2]=[
      clamp((cx-w/2-transform.left)/transform.scaleX,imageWidth),
      clamp((cy-h/2-transform.top)/transform.scaleY,imageHeight),
      clamp((cx+w/2-transform.left)/transform.scaleX,imageWidth),
      clamp((cy+h/2-transform.top)/transform.scaleY,imageHeight),
    ];
    if(x2-x1<1||y2-y1<1)continue;
    result.push({classId:bestClass,label:TRASH_CLASSES[bestClass],score:bestScore,box:[x1,y1,x2,y2]});
  }
  return suppressTrashOverlaps(result,nmsThreshold,maxResults);
}

export const TRASH_MODEL=Object.freeze({
  id:'trash',label:'MIRA EXP-017 · YOLO11n (5 kelas limbah)',
  description:'Deteksi kandidat limbah: kaca, logam, kertas, plastik, dan sampah. Dilatih pada data limbah umum, bukan model penyumbatan drainase terkalibrasi.',
  inputSize:TRASH_INPUT_SIZE,pad:'center',normalize:'rgb01',threshold:.35,
  bytes:TRASH_MODEL_BYTES,sha256:TRASH_MODEL_SHA256,urls:Object.freeze([TRASH_MODEL_URL,TRASH_MODEL_MIRROR]),
  letterbox:trashLetterboxSize,preprocess:preprocessTrashRGBA,decode:decodeTrashTensor,
  isCandidate:d=>TRASH_CLASSES.includes(d?.label),
  revision:'77320d9f5f0b2bfe42ad8ef9b469052c023fd175',
  source:'https://huggingface.co/Jeremy341/MIRA-AI/tree/77320d9f5f0b2bfe42ad8ef9b469052c023fd175',
  license:'AGPL-3.0 (tertanam pada ekspor ONNX; kartu model MIT bila berlaku)',
  licenseUrl:'https://ultralytics.com/license',
  caveat:'Kandidat limbah hasil model; confidence bukan akurasi lapangan, tidak membuktikan penyumbatan, tidak mengukur area fisik. Tidak ada validasi pada foto drainase pengguna.',
});
