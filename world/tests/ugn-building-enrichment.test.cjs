const test=require('node:test'),assert=require('node:assert/strict');
const json=value=>new Response(JSON.stringify(value));
async function fixture(){
 const geo=await import('../js/nyc-survey.mjs'),tile=geo.tileAt(-73.94,40.75),neighbor=geo.tileAt(tile.center[0]+.004,tile.center[1]);
 const polygon=t=>{const [x,y]=t.center;return [[[x,y],[x+.0001,y],[x+.0001,y+.0001],[x,y+.0001],[x,y]]];};
 const feature=(id,{height=30,code=1001,owner=tile}={})=>({type:'Feature',properties:{FID:id,DOITT_ID:1000+id,BIN:2000+id,
  HEIGHTROOF:height,GROUNDELEV:5,FEAT_CODE:code,NAME:null},geometry:{type:'Polygon',coordinates:polygon(owner)}});
 const features=[feature(1),feature(2,{height:0}),feature(3,{height:90,code:1003}),feature(4,{owner:neighbor}),feature(5)];
 features[4].geometry={type:'MultiPolygon',coordinates:[polygon(tile),polygon(neighbor)]};
 let rows=features,calls=[];
 const fetcher=async(input,options)=>{
 const url=new URL(input);calls.push({url,signal:options?.signal});
 assert.ok(url.pathname.includes('/NYC_Building_Footprint/'),'enrichment must never repeat street queries');
 if(url.searchParams.has('returnIdsOnly'))return json({objectIds:rows.map(f=>f.properties.FID)});
 assert.ok(url.searchParams.get('outFields').includes('FEAT_CODE'));
 return json({type:'FeatureCollection',features:rows});
 };
 return {geo,tile,neighbor,features,fetcher,calls,setRows:value=>{rows=value;}};
}

test('building-only enrichment keeps measured height, missing-height outlines and source identities with one canonical owner',async()=>{
 const f=await fixture(),data=await f.geo.loadBuildingEnrichment(f.tile,f.fetcher);
 assert.deepEqual(data.buildings.map(b=>b.sourceId),[1,5]);
 assert.equal(data.buildings[1].polygons.length,1,'neighbor polygon is owned by its own tile');
 assert.equal(data.buildings[0].height,30*.3048,'source HEIGHTROOF is above-ground feet, not absolute elevation');
 assert.equal(data.buildings[0].groundElevation,5*.3048);
 assert.deepEqual(data.missingHeightFootprints.map(b=>b.sourceId),[2]);
 assert.equal(data.missingHeightFootprints[0].height,null);
 assert.deepEqual(data.missingHeightRecords.map(b=>b.sourceId),[2]);
 assert.equal(data.missingHeights,1);
 assert.equal(data.placeholderCount,1);
 assert.equal(data.placeholderFootprints[0].sourceId,3);
 assert.equal(data.placeholderFootprints[0].sourceHeight,90,'positive placeholder height is retained only as source metadata');
 assert.equal(data.placeholderFootprints[0].height,null);
 assert.equal(data.sourceCounts.buildings,5,'query count includes features whose polygons belong elsewhere');
 assert.equal(data.buildingSource.complete,true);
 assert.deepEqual(data.buildingSource.queriedSourceIds,[1,2,3,4,5]);
 assert.match(data.buildingSource.rawSHA256,/^[a-f0-9]{64}$/);
 assert.equal(f.calls.length,2);
 assert.ok(f.calls.every(c=>c.signal instanceof AbortSignal));
 const repeated=await f.geo.loadBuildingEnrichment(f.tile,f.fetcher);
 assert.deepEqual(repeated,data);assert.equal(f.calls.length,2,'completed valid geometry is reused');
});

test('confirmed empty building queries are complete cached results and do not fabricate geometry',async()=>{
 const f=await fixture();f.setRows([]);
 const data=await f.geo.loadBuildingEnrichment(f.tile,f.fetcher);
 assert.equal(data.buildings.length,0);assert.equal(data.missingHeightFootprints.length,0);
 assert.equal(data.placeholderCount,0);assert.equal(data.buildingSource.complete,true);assert.equal(data.sourceCounts.buildings,0);
 await f.geo.loadBuildingEnrichment(f.tile,f.fetcher);assert.equal(f.calls.length,1,'an empty source needs no feature batch and no repeated query');
});

test('malformed or partial building sources are never cached as completion and a subsequent valid source can succeed',async()=>{
 const f=await fixture(),bad=structuredClone(f.features);bad[0].geometry.coordinates[0].pop();f.setRows(bad);
 await assert.rejects(f.geo.loadBuildingEnrichment(f.tile,f.fetcher),/open building source ring/);
 f.setRows(f.features);const data=await f.geo.loadBuildingEnrichment(f.tile,f.fetcher);
 assert.equal(data.buildings.length,2);assert.equal(f.calls.length,4);
 const partial=async(input)=>new URL(input).searchParams.has('returnIdsOnly')?json({objectIds:[1,2]}):json({type:'FeatureCollection',features:[f.features[0]]});
 await assert.rejects(f.geo.loadBuildingEnrichment(f.tile,partial),/Incomplete GIS feature batch/);
 const missingCode=structuredClone(f.features);delete missingCode[0].properties.FEAT_CODE;
 const missing=async(input)=>new URL(input).searchParams.has('returnIdsOnly')?json({objectIds:missingCode.map(r=>r.properties.FID)}):json({type:'FeatureCollection',features:missingCode});
 await assert.rejects(f.geo.loadBuildingEnrichment(f.tile,missing),/FEAT_CODE/);
});

test('invalid cached ownership, fabricated heights and source accounting cannot pass the enrichment validator',async()=>{
 const f=await fixture(),data=await f.geo.loadBuildingEnrichment(f.tile,f.fetcher);
 for(const edit of [
  d=>{d.bounds[0]+=.001;},d=>{d.buildings[0].height=0;},d=>{d.buildings[0].sourceId=999;},
  d=>{d.buildings[0].polygons[0].outer=d.buildings[0].polygons[0].outer.map(p=>{const ll=f.geo.toLonLat(p.x,p.z);return f.geo.toWorld(ll[0]+.004,ll[1]);});},
  d=>{d.missingHeightFootprints[0].height=12;},d=>{d.placeholderFootprints[0].height=90;},
  d=>{d.buildingSource.complete=false;},d=>{d.sourceCounts.buildings=4;},
  d=>{d.buildings.push(structuredClone(d.buildings[0]));}
 ]){const changed=structuredClone(data);edit(changed);assert.throws(()=>f.geo.validateBuildingEnrichment(changed,f.tile));}
 let calls=0;await assert.rejects(f.geo.loadBuildingEnrichment({...f.tile,bounds:[0,0,1,1]},async()=>{calls++;}),/Invalid building enrichment tile/);
 assert.equal(calls,0);
});

test('aborted building work is cancelled before a tile can become a cached completed result',async()=>{
 const f=await fixture(),controller=new AbortController();let calls=0,started;
 const ready=new Promise(resolve=>{started=resolve;});
 const fetcher=async(input,{signal})=>{
 calls++;started();await new Promise((resolve,reject)=>{signal.addEventListener('abort',()=>reject(signal.reason),{once:true});});
 return json({objectIds:[]});
 };
 const pending=f.geo.loadBuildingEnrichment(f.tile,fetcher,{signal:controller.signal});
 await ready;controller.abort();await assert.rejects(pending,error=>error.name==='AbortError');
 assert.equal(calls,1);
 const cancelled=new AbortController();cancelled.abort();
 await assert.rejects(f.geo.loadBuildingEnrichment(f.tile,fetcher,{signal:cancelled.signal}),error=>error.name==='AbortError');
 assert.equal(calls,1);
});

test('concurrent consumers share a complete building query while distinct fetch sources stay isolated',async()=>{
 const f=await fixture();
 const [a,b]=await Promise.all([f.geo.loadBuildingEnrichment(f.tile,f.fetcher),f.geo.loadBuildingEnrichment(f.tile,f.fetcher)]);
 assert.deepEqual(a,b);assert.equal(f.calls.length,2);
 let calls=0;const other=async()=>{calls++;return json({objectIds:[]});};
 const empty=await f.geo.loadBuildingEnrichment(f.tile,other);assert.equal(empty.buildings.length,0);assert.equal(calls,1);
});
