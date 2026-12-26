// Build static Vercel output; keep runtime first-party and retain network fallback.
// All user photos stay in-browser. Only public model assets are downloaded at build.
import { cp, mkdir, readFile, rm, writeFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
const out=join(root,'public');await rm(out,{recursive:true,force:true});await mkdir(out,{recursive:true});
for(const path of ['assets','css','js'])await cp(join(root,path),join(out,path),{recursive:true});
await cp(join(root,'index.html'),join(out,'dashboard.html'));
await cp(join(root,'landing.html'),join(out,'index.html'));
const ortDir=join(out,'js','vendor','ort');await mkdir(ortDir,{recursive:true});
const ortPackage=JSON.parse(await readFile(join(root,'node_modules','onnxruntime-web','package.json'),'utf8'));
if(ortPackage.version!=='1.20.1')throw Error('Unexpected ONNX Runtime version.');
for(const name of ['ort.min.mjs','ort-wasm-simd-threaded.mjs','ort-wasm-simd-threaded.wasm'])await cp(join(root,'node_modules','onnxruntime-web','dist',name),join(ortDir,name));
await cp(join(root,'licenses','ONNXRUNTIME-MIT.txt'),join(ortDir,'LICENSE.txt'));
const modelDir=join(out,'models');await mkdir(modelDir,{recursive:true});
const urls=['https://github.com/Megvii-BaseDetection/YOLOX/releases/download/0.1.1rc0/yolox_tiny.onnx','https://huggingface.co/hr16/yolox-onnx/resolve/a124b32c3b7c5cebda1c7cd96178f0f9d2050125/yolox_tiny.onnx'];
const digest='427cc366d34e27ff7a03e2899b5e3671425c262ea2291f88bb942bc1cc70b0f7',size=20219662;
// Real YOLOX general fallback, Apache-2.0. Specialized MIRA weights remain at the
// publisher link because they carry separate AGPL terms; we do not redistribute them.
let hosted=false;
for(const url of urls){try{const resp=await fetch(url,{signal:AbortSignal.timeout(22000)});if(!resp.ok)throw Error('HTTP '+resp.status);const b=Buffer.from(await resp.arrayBuffer());if(b.length!==size||createHash('sha256').update(b).digest('hex')!==digest)throw Error('SHA256 or size mismatch');await cp(join(root,'licenses','YOLOX-APACHE-2.0.txt'),join(modelDir,'YOLOX-LICENSE.txt'));await writeFile(join(modelDir,'yolox_tiny.onnx'),b);await writeFile(join(modelDir,'YOLOX-SOURCE.txt'),`YOLOX-Tiny official release weights, Apache-2.0.\nSource: https://github.com/Megvii-BaseDetection/YOLOX\nSHA256: ${digest}\n`);hosted=true;break;}catch(e){console.warn('Public YOLOX model unavailable from build source:', e.message);}}
await writeFile(join(out,'build-info.json'),JSON.stringify({version:'6.1.0',onnxruntime:'1.20.1',runtimeHosted:true,generalYoloxHosted:hosted}));
console.log(`DrainWatch V6.1 static build ready; runtime hosted (${(await stat(join(ortDir,'ort-wasm-simd-threaded.wasm'))).size} bytes), optional general YOLOX hosted=${hosted}`);
