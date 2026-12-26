import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {mountOfficialMap,BIG_TILE_TEMPLATE} from '../../js/v5-map.js';
import {STORAGE_KEY} from '../../js/iot-core.js';

function fakeLeaflet(){
 let layer=null;let map=null;let markerGroup=null;
 const lib={
  map(){map={point:[0,0],zoom:0,handlers:{},on(name,fn){this.handlers[name]=fn;return this;},setView(point,zoom){this.point=point;this.zoom=zoom;return this;},getCenter(){return{lat:this.point[0],lng:this.point[1]};},getZoom(){return this.zoom;},invalidateSize(){},fitBounds(points){this.fitted=points;},remove(){}};return map;},
  tileLayer(template,options){layer={template,options,events:{},on(name,fn){this.events[name]=fn;return this;},emit(name){this.events[name]?.();},addTo(){this.emit('loading');return this;},redraw(){this.emit('loading');return this;}};return layer;},
  layerGroup(){markerGroup={items:[],addTo(){return this;},clearLayers(){this.items=[];},addLayer(marker){this.items.push(marker);}};return markerGroup;},
  circleMarker(point,options){return{point,options,bindPopup(popup){this.popup=popup;return this;}};},
  control:{scale(){return{addTo(){}};}}
 };
 return{lib,get layer(){return layer;},get map(){return map;},get markers(){return markerGroup;}};
}

test('map only initializes on visible/manual load, uses BIG attribution, accepts no fabricated nodes, handles failure and coordinate updates',async()=>{
 const dom=new JSDOM('<div id="test-root"></div>',{url:'https://example.test/'});
 globalThis.document=dom.window.document;const root=document.getElementById('test-root');const f=fakeLeaflet();let loads=0;
 const controller=mountOfficialMap(root,{visible:()=>false,storage:dom.window.localStorage,leafletLoader:async()=>{loads++;return f.lib;}});
 const el=name=>root.querySelector(`[data-map="${name}"]`);
 try{
  assert.equal(loads,0);assert.equal(el('fit').disabled,true);assert.match(el('node-count').textContent,/^0 /);
  await controller.initialize(true);assert.equal(loads,1);assert.equal(f.layer.template,BIG_TILE_TEMPLATE);assert.match(f.layer.options.attribution,/Badan Informasi Geospasial/);
  f.layer.emit('tileload');f.layer.emit('load');assert.equal(el('status').dataset.state,'ready');assert.equal(el('placeholder').hidden,true);
  const now=Date.now()/1000;
  dom.window.localStorage.setItem(STORAGE_KEY,JSON.stringify([{sensor_id:'S-01',source:'live',declared_source:'live',transport:'serial',timestamp:now,received_at:now,latitude:-6.97,longitude:107.63,water_level_cm:30,distance_cm:90,max_capacity_cm:120,location:'<b>untrusted</b>'}]));
  controller.refreshPoints();assert.equal(f.markers.items.length,1);assert.deepEqual(f.markers.items[0].point,[-6.97,107.63]);assert.equal(f.markers.items[0].popup.querySelector('b'),null);el('fit').click();assert.deepEqual(f.map.fitted,[[-6.97,107.63]]);
  controller.retry();f.layer.emit('tileerror');f.layer.emit('load');assert.equal(el('status').dataset.state,'error');assert.equal(el('placeholder').hidden,false);
 }finally{controller.destroy();dom.window.close();delete globalThis.document;}
});
