import test from 'node:test';
import assert from 'node:assert/strict';
import { fitDimensions, fullROI, normalizeROI, polygonMask, addPolygon, combineSemanticMasks, measureMask, relativeWaterline, analysisCSV } from '../../js/flood-core.js';
const rect=(x1,y1,x2,y2)=>[{x:x1,y:y1},{x:x2,y:y1},{x:x2,y:y2},{x:x1,y:y2}];
const sum=mask=>mask.reduce((a,b)=>a+(b>0),0);

test('bounded dimensions retain aspect ratio and deny oversized images',()=>{
  assert.deepEqual(fitDimensions(1920,1080),{width:960,height:540,scale:.5});
  assert.deepEqual(fitDimensions(240,120),{width:240,height:120,scale:1});
  assert.throws(()=>fitDimensions(10000,10000));assert.throws(()=>fitDimensions(0,720));
});
test('ROI normalization clips reversed corners to integer image boundaries',()=>{
  assert.deepEqual(normalizeROI({x:5.2,y:7.1},{x:-1,y:2.3},8,8),{x1:0,y1:2,x2:6,y2:8});
  assert.throws(()=>normalizeROI({x:2,y:2},{x:2,y:2},8,8));
});
test('pixel-center rasterizer measures an exact 4 by 3 rectangle',()=>{
  const mask=polygonMask(rect(1,1,5,4),8,6);assert.equal(sum(mask),12);
  assert.equal(mask[2*8+2],1);assert.equal(mask[4*8+2],0);
  assert.equal(sum(polygonMask(rect(-10,-10,2,2),8,6)),4);
});
test('overlapping manual shapes are unioned and erase affects only marked pixels',()=>{
  const first=addPolygon(new Uint8Array(100),rect(0,0,6,6),10,10);
  const second=addPolygon(first,rect(4,4,10,10),10,10);assert.equal(sum(second),68);
  const erased=addPolygon(second,rect(4,4,6,6),10,10,true);assert.equal(sum(erased),64);assert.equal(sum(second),68);
});
test('candidate class mask uses water, river, lake, sea and ignores unrelated labels',()=>{
  const segment=(label,data)=>({label,mask:{width:2,height:2,channels:1,data:Uint8ClampedArray.from(data)}});
  const merged=combineSemanticMasks([segment('water',[255,0,0,0]),segment('River',[1,1,0,0]),segment('car',[0,0,1,1]),segment('sky',[0,0,1,1])],4,4);
  assert.deepEqual(merged.labels,['river','water']);assert.equal(sum(merged.mask),8);assert.equal(merged.returnedSegmentCount,4);
  assert.equal(measureMask(merged.mask,4,4).percent,50);
  const lake=combineSemanticMasks([segment('lake',[0,0,1,0]),segment('sea',[0,0,0,1])],2,2);
  assert.equal(sum(lake.mask),2);assert.deepEqual(lake.labels,['lake','sea']);
});
test('valid model output with no water classes yields 0, missing or malformed output fails',()=>{
  const normal=combineSemanticMasks([{label:'road',mask:{width:2,height:2,data:new Uint8Array(4)}}],2,2);
  assert.equal(sum(normal.mask),0);assert.throws(()=>combineSemanticMasks([],2,2));
  assert.throws(()=>combineSemanticMasks([{label:'water',mask:{width:2,height:2,channels:3,data:new Uint8Array(12)}}],2,2));
});
test('measurement reports both full image and ROI area without physical units',()=>{
  const mask=polygonMask(rect(0,0,5,5),10,10);const m=measureMask(mask,10,10,{x1:0,y1:0,x2:5,y2:10});
  assert.equal(m.candidatePixels,25);assert.equal(m.roiPixels,50);assert.equal(m.percent,50);assert.equal(m.imagePercent,25);
  assert.throws(()=>measureMask(mask,10,10,{x1:0,y1:0,x2:20,y2:10}));assert.throws(()=>measureMask(mask,9,10));
});
test('same-plane two-point calibration calculates a relative height and rejects extrapolation',()=>{
  const args={zero:{x:20,y:100},reference:{x:20,y:20},waterline:{x:21,y:70},knownCm:120,samePlane:true};
  assert.equal(relativeWaterline(args).relativeCm,45);
  assert.equal(relativeWaterline({...args,waterline:args.zero}).relativeCm,0);
  for(const change of [{samePlane:false},{knownCm:0},{waterline:{x:80,y:60}},{waterline:{x:20,y:10}},{reference:{x:20,y:95}}]) assert.throws(()=>relativeWaterline({...args,...change}));
});
test('export carries provenance, candidate pixel counts, and safe filenames',()=>{
  const csv=analysisCSV({fileName:'=SUM(1,2).png',method:'manual_polygon',measurement:measureMask(new Uint8Array([1,0,0,0]),2,2,fullROI(2,2))});
  assert.match(csv,/"file","'=SUM\(1,2\)\.png"/);assert.match(csv,/"candidate_percent_roi","25"/);assert.match(csv,/"metrics_validated","false"/);assert.match(csv,/not physical flood area/);
});
