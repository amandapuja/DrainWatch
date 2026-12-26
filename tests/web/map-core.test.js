import test from 'node:test';
import assert from 'node:assert/strict';
import {BIG_MAPSERVER,BIG_TILE_TEMPLATE,REFERENCE_VIEW,tileURL,tileAt,telemetryPoints,mapLoadState} from '../../js/v5-map.js';
const now=Date.now()/1000;
const node=(extra={})=>({sensor_id:'S-01',source:'live',declared_source:'live',transport:'serial',timestamp:now-10,received_at:now-9,water_level_cm:30,distance_cm:90,max_capacity_cm:120,latitude:-6.9745,longitude:107.6303,...extra});

test('official BIG ArcGIS tile endpoint uses z/y/x and weather reference view',()=>{
 const coords=tileAt(REFERENCE_VIEW.latitude,REFERENCE_VIEW.longitude,14);
 assert.deepEqual(coords,{z:14,x:13090,y:8510});
 assert.equal(tileURL(coords.z,coords.x,coords.y),BIG_MAPSERVER+'/tile/14/8510/13090');
 assert.equal(BIG_TILE_TEMPLATE,BIG_MAPSERVER+'/tile/{z}/{y}/{x}');
 assert.throws(()=>tileURL(14,16384,8510));assert.throws(()=>tileAt(90,100,14));
});

test('telemetry coordinates never use named location only, simulation or imported data',()=>{
 const points=telemetryPoints([node(),node({sensor_id:'DEMO-01',source:'simulated',transport:'demo'}),node({sensor_id:'IMPORT-01',source:'imported',transport:'import'}),node({sensor_id:'S-02',latitude:null,longitude:null,location:'Bojongsoang'}),node({sensor_id:'S-03',latitude:91}),node({sensor_id:'S-04',declared_source:'unknown'})],now);
 assert.equal(points.length,1);assert.equal(points[0].sensor_id,'S-01');assert.equal(points[0].latitude,-6.9745);assert.equal(points[0].longitude,107.6303);
});

test('latest device record wins, missing coordinates removes marker, retained/stale labeled',()=>{
 assert.equal(telemetryPoints([node(),node({timestamp:now,received_at:now,latitude:null,longitude:null})],now).length,0);
 const p=telemetryPoints([node(),node({timestamp:now,received_at:now,latitude:-7,longitude:107.61,retained:true})],now)[0];
 assert.equal(p.latitude,-7);assert.equal(p.stale,true);
 assert.equal(telemetryPoints([node({timestamp:now-200,received_at:now-200})],now)[0].stale,true);
});

test('tile status accurately distinguishes idle/loading/ready/partial/error',()=>{
 assert.equal(mapLoadState(0,0).kind,'idle');assert.equal(mapLoadState(0,0,true).kind,'loading');assert.equal(mapLoadState(3,0).kind,'ready');assert.equal(mapLoadState(3,2).kind,'partial');assert.equal(mapLoadState(0,3).kind,'error');
});

test('backend-reported coordinates are included; disconnected or stale records remain archive markers',()=>{
 const p=telemetryPoints([node({transport:'backend',timestamp_source:'device',disconnected:true})],now);
 assert.equal(p.length,1);assert.equal(p[0].transport,'backend');assert.equal(p[0].stale,true);
 assert.equal(telemetryPoints([node({transport:'backend',backend_stale:true})],now)[0].stale,true);
 assert.equal(telemetryPoints([node({transport:'backend'})],now)[0].stale,false);
});
