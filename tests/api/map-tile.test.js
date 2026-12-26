import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import handler,{parseTileQuery,cachePolicy,isOfficialTileImage} from '../../api/map-tile.js';
import {BIG_MAPSERVER,BIG_TILE_TEMPLATE,BIG_PROXY_TEMPLATE,tileTemplateFor,allowedProxyTile} from '../../js/map-geo.js';
const valid={z:'14',x:'13090',y:'8510'};
function crc32(buf){let crc=0xffffffff;for(const v of buf){crc^=v;for(let j=0;j<8;j++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^0xffffffff)>>>0;}
const chunk=(name,data)=>{const type=Buffer.from(name),len=Buffer.alloc(4),crc=Buffer.alloc(4);len.writeUInt32BE(data.length);crc.writeUInt32BE(crc32(Buffer.concat([type,data])));return Buffer.concat([len,type,data,crc]);};
const hdr=Buffer.alloc(13);hdr.writeUInt32BE(256,0);hdr.writeUInt32BE(256,4);hdr[8]=8;hdr[9]=0;
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',hdr),chunk('IDAT',deflateSync(Buffer.alloc(257*256))),chunk('IEND',Buffer.alloc(0))]);
function makeRes(){return{code:null,headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v;},status(code){this.code=code;return this;},json(body){this.body=body;return this;},send(body){this.body=body;return this;}};}

test('bounded query allows only Bandung zoom and canonical integer z/x/y',()=>{
 assert.deepEqual(parseTileQuery(valid),{z:14,x:13090,y:8510});assert.equal(allowedProxyTile(14,13090,8510),true);
 for(const bad of [{...valid,z:'9'},{...valid,z:'18'},{...valid,x:'1'},{...valid,x:'13090/../../'},{...valid,x:['13090']},{...valid,url:'https://elsewhere.example'},{...valid,y:'99999'}])assert.equal(parseTileQuery(bad),null,bad);
 assert.equal(tileTemplateFor({hostname:'drainwatch.vercel.app',protocol:'https:'}),BIG_PROXY_TEMPLATE);
 assert.equal(tileTemplateFor({hostname:'127.0.0.1',protocol:'http:'}),BIG_TILE_TEMPLATE);
});
test('cache honors upstream max age and private/no-store flags',()=>{
 assert.equal(cachePolicy(new Headers({'cache-control':'max-age=86400','age':'60'})),'public, max-age=3600, s-maxage=86340');
 assert.equal(cachePolicy(new Headers({'cache-control':'max-age=100, s-maxage=40'})),'public, max-age=40, s-maxage=40');
 assert.equal(cachePolicy(new Headers({'cache-control':'private, max-age=100'})),'no-store');
 assert.equal(cachePolicy(new Headers({'cache-control':'max-age=20','age':'21'})),'no-store');
 assert.equal(cachePolicy(new Headers()),'no-store');
});
test('image validation requires source tile dimensions, valid PNG structure, allowed type/size',()=>{
 assert.equal(isOfficialTileImage(png,'image/png'),true);
 assert.equal(isOfficialTileImage(png.subarray(0,33),'image/png'),false);
 assert.equal(isOfficialTileImage(png,'text/html'),false);
 assert.equal(isOfficialTileImage(Buffer.alloc(512*1024+1),'image/png'),false);
});
test('relay fetches exactly fixed BIG origin, forwards tile and cache only; rejects invalid requests without fetch',async()=>{
 const original=globalThis.fetch;let called=0;
 globalThis.fetch=async(url,options)=>{called++;assert.equal(url,BIG_MAPSERVER+'/tile/14/8510/13090');assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');return new Response(png,{headers:{'content-type':'image/png','cache-control':'max-age=86400'}});};
 try{
 const res=makeRes();await handler({method:'GET',query:valid},res);assert.equal(res.code,200);assert.equal(res.body.equals(png),true);assert.equal(res.headers['x-map-source'],'Badan Informasi Geospasial - RBI 2019');assert.equal(res.headers['cache-control'],'public, max-age=3600, s-maxage=86400');
 for(const request of [{method:'POST',query:valid},{method:'GET',query:{...valid,url:'http://x'}},{method:'GET',query:valid,headers:{'sec-fetch-site':'cross-site'}}]){const r=makeRes();await handler(request,r);assert.ok([400,403,405].includes(r.code));assert.equal(r.headers['cache-control'],'no-store');}
 assert.equal(called,1);
 }finally{globalThis.fetch=original;}
});
test('relay honors source denial, rejects invalid type/oversized response; no mock fallback',async()=>{
 const original=globalThis.fetch;
 try{
 for(const [response,expected] of [[new Response('',{status:403}),403],[new Response('',{status:429}),429],[new Response('<html>',{headers:{'content-type':'text/html'}}),502],[new Response(Buffer.alloc(512*1024+1),{headers:{'content-type':'image/png'}}),502],[new Response(png,{headers:{'content-type':'image/png','content-length':'999999'}}),502]]){
 globalThis.fetch=async()=>response;const r=makeRes();await handler({method:'GET',query:valid},r);assert.equal(r.code,expected);assert.equal(r.headers['cache-control'],'no-store');assert.equal(r.body.status,'unavailable');}
 }finally{globalThis.fetch=original;}
});
