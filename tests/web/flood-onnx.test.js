import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRGB, decodeLogits } from '../../js/flood-onnx.js';

test('RGB input uses normalized channel planes and ignores alpha', () => {
  const n = 512*512;
  const pixels = new Uint8ClampedArray(4*n);
  pixels.set([255,128,0,255]);
  const rgb = normalizeRGB(pixels);
  assert.equal(rgb.length, 3*n);
  assert.ok(Math.abs(rgb[0] - 0.515/0.229) < 1e-5);
  assert.ok(Math.abs(rgb[n] - (128/255-0.456)/0.224) < 1e-5);
  assert.ok(Math.abs(rgb[2*n] + 0.406/0.225) < 1e-5);
});

test('only winning water classes contribute to the scaled mask', () => {
  const data = new Float32Array(150*6).fill(-5);
  [21,26,60,128,1,1].forEach((id,i) => {data[id*6+i]=-1;});
  data[21*6+5]=-2;
  const result = decodeLogits({data,dims:[1,150,2,3]},6,2);
  assert.deepEqual([...result.mask],[1,1,1,1,1,1,1,1,0,0,0,0]);
  assert.deepEqual(result.labels,['lake','river','sea','water']);
  assert.equal(result.returnedSegmentCount,5);
});

test('distinguish no water from invalid predictions', () => {
  const data = new Float32Array(150);
  const dims = [1,150,1,1];
  assert.deepEqual([...decodeLogits({data,dims},2,1).mask],[0,0]);
  assert.throws(() => decodeLogits({data,dims:[1,1,1,150]},2,1));
  data[3] = NaN;
  assert.throws(() => decodeLogits({data,dims},2,1));
});
