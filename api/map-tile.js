/** Narrow public BIG RBI cached tile relay for same-origin Vercel deployment.
 * No arbitrary host, redirect, credentials, bulk download, or fabricated fallback.
 */
import {tileURL,allowedProxyTile} from '../js/map-geo.js';
const MAX_BYTES=512*1024, TIMEOUT_MS=8000, MAX_CACHE_SECONDS=86400;

export function parseTileQuery(query) {
  if(!query || typeof query!=='object'||Array.isArray(query)||Object.keys(query).sort().join(',')!=='x,y,z')return null;
  const result={};
  for(const key of ['z','x','y']){const value=query[key];if(typeof value!=='string'||! /^(0|[1-9]\d{0,7})$/.test(value))return null;result[key]=Number(value);}
  return allowedProxyTile(result.z,result.x,result.y)?result:null;
}

export function cachePolicy(headers){
  const directives=(headers.get('cache-control')||'').toLowerCase().split(',').map(v=>v.trim());
  if(directives.some(v=>/^(?:no-store|no-cache|private)(?:=|$)/.test(v)))return 'no-store';
  const age=Number(headers.get('age')||0);const read=name=>{const d=directives.find(x=>x.startsWith(name+'='));if(!d)return null;const value=d.slice(name.length+1).replace(/^"|"$/g,'');return /^\d+$/.test(value)?Number(value):null;};
  const maxAge=read('max-age'), shared=read('s-maxage');
  if(maxAge===null&&shared===null)return 'no-store';
  const ttl=Math.floor(Math.max(0,Math.min(maxAge??MAX_CACHE_SECONDS,shared??MAX_CACHE_SECONDS,MAX_CACHE_SECONDS)-(Number.isFinite(age)&&age>0?age:0)));
  return ttl>0?`public, max-age=${maxAge===null?0:Math.min(ttl,3600)}, s-maxage=${ttl}`:'no-store';
}

async function boundedBody(response){
  if(!response.body?.getReader)throw new Error('Empty body');
  const length=response.headers.get('content-length');
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>MAX_BYTES))throw new Error('Tile too large');
  const reader=response.body.getReader();const chunks=[];let total=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX_BYTES){await reader.cancel();throw new Error('Tile too large');}chunks.push(Buffer.from(value));}}
  finally{reader.releaseLock();}
  return Buffer.concat(chunks,total);
}

function jpegDimensions(buffer){
  if(buffer.length<8||buffer[0]!==0xff||buffer[1]!==0xd8||buffer.at(-2)!==0xff||buffer.at(-1)!==0xd9)return null;
  let i=2;
  while(i+4<buffer.length){
    if(buffer[i++]!==0xff)return null;while(buffer[i]===0xff)i++;
    const marker=buffer[i++];if(marker===0xda||marker===0xd9)return null;
    if(marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;
    if(i+2>buffer.length)return null;const len=buffer.readUInt16BE(i);if(len<2||i+len>buffer.length)return null;
    if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker))return len>=7?{height:buffer.readUInt16BE(i+3),width:buffer.readUInt16BE(i+5)}:null;
    i+=len;
  }
  return null;
}
function validPNG(buffer){
  if(buffer.length<45||!buffer.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||buffer.readUInt32BE(8)!==13||buffer.toString('ascii',12,16)!=='IHDR'||buffer.readUInt32BE(16)!==256||buffer.readUInt32BE(20)!==256)return false;
  let offset=8,hasData=false;
  while(offset+12<=buffer.length){const length=buffer.readUInt32BE(offset);const type=buffer.toString('ascii',offset+4,offset+8);const end=offset+12+length;if(end>buffer.length)return false;
    if(type==='IDAT'&&length>0)hasData=true;
    if(type==='IEND')return length===0&&hasData&&end===buffer.length;
    offset=end;
  }
  return false;
}
export function isOfficialTileImage(buffer,type){
  if(!Buffer.isBuffer(buffer)||buffer.length>MAX_BYTES)return false;
  if(type==='image/png')return validPNG(buffer);
  if(type==='image/jpeg'){const dims=jpegDimensions(buffer);return dims?.height===256&&dims?.width===256;}
  return false;
}

function errorResponse(res,status,message){res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');return res.status(status).json({status:'unavailable',source:'BIG RBI',message});}
export default async function handler(req,res){
  if(req.method!=='GET'){res.setHeader('Allow','GET');return errorResponse(res,405,'Metode tidak didukung.');}
  if(req.headers?.['sec-fetch-site']==='cross-site')return errorResponse(res,403,'Relay hanya untuk penggunaan peta aplikasi ini.');
  const tile=parseTileQuery(req.query);
  if(!tile)return errorResponse(res,400,'Tile di luar cakupan demonstrasi Bandung atau parameter tidak valid.');
  try{
    const response=await fetch(tileURL(tile.z,tile.x,tile.y),{signal:AbortSignal.timeout(TIMEOUT_MS),redirect:'error',credentials:'omit',headers:{Accept:'image/png,image/jpeg;q=0.9'}});
    if(!response.ok){const status=[403,404,429].includes(response.status)?response.status:502;return errorResponse(res,status,'Tile BIG tidak tersedia atau ditolak oleh layanan sumber.');}
    const type=(response.headers.get('content-type')||'').split(';')[0].trim().toLowerCase();
    if(!['image/png','image/jpeg'].includes(type))throw new Error('Unexpected response type');
    const bytes=await boundedBody(response);
    if(!isOfficialTileImage(bytes,type))throw new Error('Unexpected tile image');
    res.setHeader('Cache-Control',cachePolicy(response.headers));res.setHeader('Content-Type',type);res.setHeader('Content-Length',String(bytes.length));res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Map-Source','Badan Informasi Geospasial - RBI 2019');
    return res.status(200).send(bytes);
  }catch(error){return errorResponse(res,['TimeoutError','AbortError'].includes(error?.name)?504:502,'Tile resmi BIG belum dapat dimuat. Tidak ada gambar pengganti.');}
}
