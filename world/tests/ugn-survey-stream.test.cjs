const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../js/survey-stream.js'),'utf8');

async function harness({sourceKind='offline',editData=()=>{}}={}){
 const geo=await import('../js/nyc-survey.mjs');
 // Execute the production stream with real geographic math and a scene-builder
 // stub. Node does not need to import Three or create a GPU for this lifecycle test.
 const names=['tileAt','toLonLat','toWorld','inside','canonicalOfflineTile'];
 const create=new Function(...names,'buildSurveyPilot',
  source.replace(/^import .*;\r?\n/gm,'').replace('export function createSurveyStream','return function createSurveyStream'));
 const tile=geo.tileAt(...geo.PILOTS.brooklyn.center),calls=[],values=[],reports=[];
 const make=(t,kind)=>{
  const value={source:kind,colliders:[{tileId:t.id}],center:geo.toWorld(...t.center),
   data:{bounds:[...t.bounds],center:[...t.center],source:kind,dataSource:{kind,tileId:t.id}},
   groundAt:()=>22,disposed:0,extinction:[],
   dispose(){this.disposed++;},setExtinction(v){this.extinction.push(v);}};
  values.push(value);return value;
 };
 const initial=make(tile,sourceKind);editData(initial.data);
 const untouched={baseline:true},controller={colliders:[untouched,...initial.colliders],_colliderCells:{cached:true}};
 const build=async(_scene,_boroughs,t)=>{calls.push(t);return make(t,'offline');};
 const createSurveyStream=create(...names.map(n=>geo[n]),build);
 const stream=createSurveyStream({}, {landAt:()=>({borough:'brooklyn',filler:false})},controller,
  {name:'brooklyn',initial,report:message=>reports.push(message)});
 const tick=async(position,time)=>{stream.update(position,time);await new Promise(resolve=>setImmediate(resolve));};
 return {geo,tile,calls,values,reports,initial,controller,untouched,stream,tick};
}

test('offline named pilot immediately streams neighbors and never reloads its initial canonical tile',async()=>{
 const h=await harness();
 await h.tick(h.initial.center,0);
 assert.equal(h.calls.length,1,'neighbor starts at the initial position');
 assert.notEqual(h.calls[0].id,h.tile.id);
 for(let t=1000;t<=7000;t+=1000)await h.tick(h.initial.center,t);
 assert.equal(h.calls.length,8,'exactly the eight neighboring tiles are added');
 assert.equal(new Set(h.calls.map(t=>t.id)).size,8);
 assert.ok(h.calls.every(t=>t.id!==h.tile.id));
 assert.equal(h.initial.disposed,0);
 assert.equal(h.controller.colliders.length,10,'initial, eight neighbors, and baseline collider remain');
 assert.equal(h.stream.groundAt(h.initial.center.x,h.initial.center.z),22);
 h.stream.setExtinction(true);
 assert.ok(h.values.every(v=>v.extinction.at(-1)===true));

 const next=h.geo.toWorld(h.tile.center[0]+.004,h.tile.center[1]);
 await h.tick(next,8000);
 assert.equal(h.initial.disposed,0,'initial tile remains while it is still a desired neighbor');
 assert.ok(h.calls.every(t=>t.id!==h.tile.id));

 const far=h.geo.toWorld(h.tile.center[0]+.024,h.tile.center[1]);
 await h.tick(far,9000);
 assert.equal(h.initial.disposed,1,'initial tile is disposed when it leaves the desired neighborhood');
 assert.ok(!h.controller.colliders.includes(h.initial.colliders[0]));
 assert.ok(h.controller.colliders.includes(h.untouched),'unrelated baseline collision is preserved');
 assert.equal(h.controller._colliderCells,null);
 assert.ok(h.values.slice(0,-1).every(v=>v.disposed===1),'each retired tile is disposed once');
});

test('live named pilot retains the original vicinity behavior and disposes when streaming takes over',async()=>{
 const h=await harness({sourceKind:'live'});
 await h.tick(h.initial.center,0);
 await h.tick({x:h.initial.center.x+449,z:h.initial.center.z},1000);
 assert.equal(h.calls.length,0);
 assert.equal(h.initial.disposed,0);
 assert.equal(h.controller.colliders.length,2);
 h.stream.setExtinction(true);
 assert.deepEqual(h.initial.extinction,[true]);
 await h.tick({x:h.initial.center.x+451,z:h.initial.center.z},2000);
 assert.equal(h.calls.length,1);
 assert.equal(h.initial.disposed,1);
 assert.ok(!h.controller.colliders.includes(h.initial.colliders[0]));
 assert.ok(h.controller.colliders.includes(h.untouched));
 assert.deepEqual(h.values.at(-1).extinction,[true]);
});

test('unverified or geographically mismatched offline metadata cannot impersonate the initial grid tile',async()=>{
 for(const editData of [
  d=>{d.dataSource.tileId='grid-0-0';},
  d=>{d.bounds[0]+=.0001;},
  d=>{d.center[0]+=.0001;},
  d=>{d.dataSource.kind='live';},
  d=>{delete d.dataSource;}
 ]){
  const h=await harness({editData});
  await h.tick(h.initial.center,0);
  assert.equal(h.calls.length,0,'a malformed initial identity keeps named-pilot retention');
  assert.equal(h.initial.disposed,0);
  assert.equal(h.controller.colliders.length,2);
 }
});

test('offline named pilot ownership uses the same canonical grid as its streamed neighbors',async()=>{
 const {tileAt,toWorld,canonicalOfflineTile,ownedTileData}=await import('../js/nyc-survey.mjs');
 const tile=tileAt(-73.985,40.691),neighbor=tileAt(tile.center[0]+.004,tile.center[1]);
 const polygon=t=>({outer:[[t.center[0],t.center[1]],[t.center[0]+.0001,t.center[1]],[t.center[0],t.center[1]+.0001]].map(p=>toWorld(...p)),holes:[]});
 const raw={source:'offline',dataSource:{kind:'offline',tileId:tile.id},bounds:tile.bounds,center:tile.center,
  buildings:[{id:1,polygons:[polygon(tile)]},{id:2,polygons:[polygon(neighbor)]}],streets:[],
  missingHeightFootprints:[{id:3,polygons:[polygon(tile)]},{id:4,polygons:[polygon(neighbor)]}]};
 const canonical=canonicalOfflineTile(raw);
 assert.equal(canonical.id,tile.id);
 const owned=ownedTileData(raw,canonical);
 assert.deepEqual(owned.buildings.map(b=>b.id),[1]);
 assert.deepEqual(owned.missingHeightFootprints.map(b=>b.id),[3]);
 assert.equal(canonicalOfflineTile({...raw,source:'live'}),null,'live named geometry is not assigned new bounds');
});
