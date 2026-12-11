const test = require('node:test');
const assert = require('node:assert/strict');
const {gzipSync} = require('node:zlib');
const {createHash} = require('node:crypto');

async function fixture() {
  const {tileAt,toWorld} = await import('../js/nyc-survey.mjs');
  const tile = tileAt(-73.83,40.76), center = toWorld(...tile.center);
  const polygon = {outer:[[-8,-6],[8,-6],[8,6],[-8,6]].map(([x,z])=>({x:center.x+x,z:center.z+z})),holes:[]};
  const raw = {bounds:tile.bounds,center:tile.center,coverage:'roads-with-buildings',buildingCoverage:'surveyed',
    buildingSource:{kind:'packaged-building-survey',source:'https://example.invalid/official-footprints',sourceSnapshotSHA256:'a'.repeat(64)},
    buildings:[{id:91,sourceId:17,height:12.5,groundElevation:4,featureCode:2100,polygons:[polygon]}],
    streets:[],surfaceStreets:[],sourceCounts:{buildings:1,streets:0},missingHeights:0,
    missingHeightRecords:[],missingHeightFootprints:[],placeholderFootprints:[]};
  return {tile,polygon,raw,payload:{version:1,id:tile.id,bounds:tile.bounds,raw}};
}

test('expanded measured buildings without an accepted road load from a checksum-verified offline cell',async()=>{
  const {tile,payload} = await fixture();
  const {createOfflineTileReader} = await import('../js/survey-offline.mjs');
  const decoded=Buffer.from(JSON.stringify(payload)),bytes=gzipSync(decoded);
  const sha256=createHash('sha256').update(bytes).digest('hex');
  const entry={bounds:tile.bounds,bytes:bytes.length,decodedBytes:decoded.length,sha256,file:tile.id+'-'+sha256.slice(0,16)+'.json.gz'};
  let requests=0;
  const reader=createOfflineTileReader({base:new URL('https://example.invalid/tiles/'),fetcher:async url=>{
    requests++;return new Response(new URL(url).pathname.endsWith('/manifest.json')?JSON.stringify({version:1,tiles:{[tile.id]:entry}}):bytes);
  }});
  const data=await reader(tile);
  assert.equal(requests,2);assert.equal(data.source,'offline');assert.equal(data.buildings[0].height,12.5);
  assert.equal(data.streets.length,0);assert.equal(data.surfaceStreets.length,0);
  assert.equal(data.buildingSource.sourceSnapshotSHA256,'a'.repeat(64));
});

test('building expansion rejects missing provenance, permit triangles, invented height and unsupported road grades',async()=>{
  const {tile,payload} = await fixture();
  const {validateTilePayload} = await import('../js/survey-offline.mjs');
  for (const edit of [
    value=>{delete value.raw.buildingSource;},
    value=>{value.raw.buildingSource.sourceSnapshotSHA256='bad';},
    value=>{value.raw.buildings[0].featureCode=1003;},
    value=>{value.raw.buildings[0].sourceId=null;},
    value=>{value.raw.buildings[0].height=0;},
    value=>{value.raw.surfaceStreets=[{sourceId:9,roadType:1,levels:[17,17],width:9,points:[{x:0,z:0},{x:10,z:10}]}];},
    value=>{value.raw.sourceCounts.buildings=0;}
  ]) {
    const changed=structuredClone(payload);edit(changed);
    assert.throws(()=>validateTilePayload(changed,tile));
  }
});

test('a retained missing-height footprint can load without fabricating a volume or roadway',async()=>{
  const {tile,payload,polygon} = await fixture();
  const {validateTilePayload} = await import('../js/survey-offline.mjs');
  payload.raw.buildings=[];
  payload.raw.missingHeightFootprints=[{id:91,sourceId:17,height:null,sourceHeight:0,polygons:[polygon]}];
  const data=validateTilePayload(payload,tile);
  assert.equal(data.buildings.length,0);assert.equal(data.missingHeightFootprints[0].height,null);
  const changed=structuredClone(payload);changed.raw.missingHeightFootprints[0].height=12;
  assert.throws(()=>validateTilePayload(changed,tile),/Unknown building heights/);
  changed.raw.missingHeightFootprints[0].height=null;changed.raw.missingHeightFootprints[0].featureCode=1003;
  assert.throws(()=>validateTilePayload(changed,tile),/Unknown building heights/);
  const placeholder=structuredClone(payload);placeholder.raw.placeholderFootprints=placeholder.raw.missingHeightFootprints;
  placeholder.raw.missingHeightFootprints=[];
  assert.throws(()=>validateTilePayload(placeholder,tile),error=>error.code==='UNRENDERABLE_TILE');
});
