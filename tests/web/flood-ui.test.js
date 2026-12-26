import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { mountFloodLab } from '../../js/v4-flood.js';

test('flood workspace mounts once and makes measurement/AI opt-in and unavailable before photo',()=>{
  const dom=new JSDOM('<!doctype html><main id="flood-workspace"></main>');
  const previousDocument=globalThis.document, previousEvent=globalThis.CustomEvent;
  globalThis.document=dom.window.document;globalThis.CustomEvent=dom.window.CustomEvent;
  try {
    const root=document.querySelector('#flood-workspace');const lab=mountFloodLab(root);
    assert.ok(lab);assert.equal(root.querySelectorAll('.dwf-lab').length,1);
    assert.equal(mountFloodLab(root),undefined);assert.equal(root.querySelectorAll('.dwf-lab').length,1);
    assert.equal(root.querySelector('#dwf-roi-percent').textContent,'—');
    assert.equal(root.querySelector('#dwf-ai').disabled,true);
    assert.equal(root.querySelector('#dwf-measure').disabled,true);
    assert.equal(root.querySelector('#dwf-csv').disabled,true);
    assert.equal(root.querySelector('#dwf-research').checked,false);
    assert.equal(root.querySelector('#dwf-canvas').hidden,true);
    assert.match(root.textContent,/nonkomersial/i);assert.match(root.textContent,/bukan luas fisik/i);
    let resetEvent=false;document.addEventListener('drainwatch:image-reset',()=>{resetEvent=true;});lab.resetPhoto();assert.equal(resetEvent,true);
  } finally {globalThis.document=previousDocument;globalThis.CustomEvent=previousEvent;dom.window.close();}
});
