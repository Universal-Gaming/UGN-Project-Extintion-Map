const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const source=fs.readFileSync(require.resolve('../js/survey-stream.js'),'utf8');
const flush=()=>new Promise(resolve=>setImmediate(resolve));

async function harness({single=true,coverage='roads-only',legacy=false,buildings,failGeometry=false}={}){
 const geo=await import('../js/nyc-survey.mjs'),tile=geo.tileAt(-73.94,40.75),position=geo.toWorld(...tile.center);
 const names=['tileAt','toLonLat','toWorld','inside','canonicalOfflineTile'];
 const calls=[],built=[],values=[],reports=[];let clock=0;
 const complete=t=>({tileId:t.id,bounds:t.bounds,center:t.center,buildingSource:{complete:true},buildings:[{sourceId:1}],sourceCounts:{buildings:1,streets:0}});
 const make=t=>{
 const value={source:'offline',center:geo.toWorld(...t.center),colliders:[],disposed:0,commits:0,
  data:{bounds:t.bounds,center:t.center,source:'offline',dataSource:{kind:'offline',tileId:t.id},coverage},
  groundAt:()=>17,dispose(){this.disposed++;},setExtinction(){}};
 if(!legacy)value.enrichBuildings=data=>{
   if(failGeometry)throw Error('geometry failed');
   assert.equal(value.disposed,0,'a retired scene must never receive a late enrichment');value.commits++;
   value.data={...value.data,coverage:'roads-with-buildings',buildingSource:data.buildingSource};
   const added=data.buildings.length?[{tileId:t.id,measured:true}]:[];value.colliders.push(...added);return added;
 };
 values.push(value);return value;
 };
 const initial=make(tile),baseline={baseline:true},controller={colliders:[baseline],_colliderCells:{prior:true}};
 const build=async(_scene,_boroughs,t)=>{built.push(t);return make(t);};
 const load=async(t,_fetcher,options)=>{
   const call={tile:t,signal:options.signal};calls.push(call);
   return buildings?buildings(call,calls.length):complete(t);
 };
 const create=new Function(...names,'loadBuildingEnrichment','buildSurveyPilot','performance','console',
  source.replace(/^import .*;\r?\n/gm,'').replace('export function createSurveyStream','return function createSurveyStream'));
 const stream=create(...names.map(n=>geo[n]),load,build,{now:()=>clock},{warn(){}})({},
  {landAt(x,z){return {borough:single&&geo.tileAt(...geo.toLonLat(x,z))?.id!==tile.id?'manhattan':'queens',filler:false};}},
  controller,{name:'queens',initial,report:message=>reports.push(message)});
 const tick=async(pos,time)=>{clock=time;stream.update(pos,time);await flush();};
 return {geo,tile,position,complete,initial,baseline,controller,values,built,calls,reports,stream,tick};
}

test('building enrichment keeps verified roads attached while loading and commits added colliders atomically',async()=>{
 let resolve;
 const h=await harness({buildings:call=>new Promise(done=>{resolve=()=>done(h.complete(call.tile));})});
 await h.tick(h.position,0);await h.tick(h.position,1000);
 assert.equal(h.calls.length,1,'only one building query runs while pending');
 assert.equal(h.initial.disposed,0);assert.equal(h.initial.commits,0);
 assert.deepEqual(h.controller.colliders,[h.baseline]);
 assert.equal(h.stream.groundAt(h.position.x,h.position.z),17);
 resolve();await flush();
 assert.equal(h.initial.commits,1);assert.equal(h.initial.disposed,0);
 assert.equal(h.controller.colliders.length,2);assert.ok(h.controller.colliders.includes(h.initial.colliders[0]));
 assert.equal(h.controller._colliderCells,null);
 await h.tick(h.position,2000);assert.equal(h.calls.length,1,'completed cells are never repeatedly enriched');
 const far=h.geo.toWorld(h.tile.center[0]+.04,h.tile.center[1]);await h.tick(far,3000);
 assert.equal(h.initial.disposed,1);assert.deepEqual(h.controller.colliders,[h.baseline]);
});

test('roads keep streaming independently while one building worker is slow; retired work is aborted and cannot attach late',async()=>{
 const pending=[];
 const h=await harness({single:false,buildings:call=>new Promise(resolve=>pending.push({call,resolve}))});
 for(let time=0;time<=7000;time+=1000)await h.tick(h.position,time);
 assert.equal(h.built.length,8,'all eight neighboring road cells load while building data waits');
 assert.equal(h.values.filter(v=>!v.disposed).length,9);assert.equal(h.calls.length,1);
 const old=h.initial,far=h.geo.toWorld(h.tile.center[0]+.04,h.tile.center[1]);
 await h.tick(far,8000);
 assert.equal(old.disposed,1);assert.equal(pending[0].call.signal.aborted,true);
 pending.shift().resolve(h.complete(h.tile));await flush();
 assert.equal(old.commits,0);assert.ok(h.controller.colliders.every(c=>!c.measured),'late geometry cannot install stale collisions');
 await h.tick(far,9000);assert.equal(h.calls.length,2,'the single worker resumes for the new active neighborhood');
 const current=pending.shift();current.resolve(h.complete(current.call.tile));await flush();
 assert.equal(h.calls.length,2);
});

test('source failures use bounded retries and preserve roads, original collisions and loaded geometry',async()=>{
 const h=await harness({buildings:async()=>{throw Error('GIS offline');}});
 await h.tick(h.position,0);assert.equal(h.calls.length,1);
 await h.tick(h.position,9000);assert.equal(h.calls.length,1);
 await h.tick(h.position,10000);assert.equal(h.calls.length,2);
 await h.tick(h.position,69000);assert.equal(h.calls.length,2);
 await h.tick(h.position,70000);assert.equal(h.calls.length,3);
 await h.tick(h.position,1000000000);assert.equal(h.calls.length,3,'three failures end automatic retries for this residency');
 assert.equal(h.initial.disposed,0);assert.equal(h.initial.commits,0);
 assert.equal(h.initial.data.coverage,'roads-only');assert.deepEqual(h.controller.colliders,[h.baseline]);
 assert.ok(h.reports.some(message=>message.includes('verified streets remain')));
});

test('verified empty building results complete once without adding fabricated collision',async()=>{
 const h=await harness({buildings:async call=>({tileId:call.tile.id,buildingSource:{complete:true},buildings:[],sourceCounts:{buildings:0,streets:0}})});
 await h.tick(h.position,0);await h.tick(h.position,1000);
 assert.equal(h.calls.length,1);assert.equal(h.initial.commits,1);assert.equal(h.initial.data.buildingSource.complete,true);
 assert.deepEqual(h.controller.colliders,[h.baseline]);assert.equal(h.initial.disposed,0);
});

test('a failed detached geometry build cannot replace streets or mutate the collision list',async()=>{
 const h=await harness({failGeometry:true});await h.tick(h.position,0);
 assert.equal(h.calls.length,1);assert.equal(h.initial.commits,0);assert.equal(h.initial.data.coverage,'roads-only');
 assert.deepEqual(h.controller.colliders,[h.baseline]);assert.equal(h.initial.disposed,0);
});

test('preserved detailed cells and legacy renderers do not start useless enrichment queries',async()=>{
 for(const options of [{coverage:'buildings-and-streets'},{coverage:'roads-with-buildings'},{legacy:true}]){
 const h=await harness(options);await h.tick(h.position,0);await h.tick(h.position,1000);
 assert.equal(h.calls.length,0);assert.equal(h.initial.disposed,0);
 }
});
