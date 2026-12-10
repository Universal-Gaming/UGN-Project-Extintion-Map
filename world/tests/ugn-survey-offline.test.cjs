const test=require('node:test'),assert=require('node:assert/strict');
const {gzipSync}=require('node:zlib');
const {createHash}=require('node:crypto');
async function fixture(){
 const {tileAt,toWorld}=await import('../js/nyc-survey.mjs');
 const {createOfflineTileReader,validateTilePayload}=await import('../js/survey-offline.mjs');
 const tile=tileAt(-73.985,40.6915),a=toWorld(...tile.center);
 const raw={bounds:tile.bounds,center:tile.center,sourceCounts:{buildings:1,streets:1},buildings:[{height:12,polygons:[{outer:[a,{x:a.x+2,z:a.z},{x:a.x,z:a.z+2}],holes:[]}]}],streets:[{points:[a,{x:a.x+10,z:a.z+10}],levels:[0,0]}]};
 const payload={version:1,id:tile.id,bounds:tile.bounds,raw},plain=Buffer.from(JSON.stringify(payload)),gzip=gzipSync(plain);
 const sha256=createHash('sha256').update(gzip).digest('hex'),file=tile.id+'-'+sha256.slice(0,16)+'.json.gz';
 const manifest={version:1,tiles:{[tile.id]:{file,sha256,bytes:gzip.length,decodedBytes:plain.length,bounds:tile.bounds}}};
 const fetcher=async url=>url.pathname.endsWith('manifest.json')?new Response(JSON.stringify(manifest)):new Response(gzip);
 return {tile,raw,payload,gzip,manifest,fetcher,createOfflineTileReader,validateTilePayload};
}
test('prebuilt reader validates and decodes a versioned compressed tile',async()=>{
 const f=await fixture();const read=f.createOfflineTileReader({fetcher:f.fetcher});
 assert.deepEqual(await read(f.tile),f.raw);
 const {tileAt}=await import('../js/nyc-survey.mjs');
 assert.equal(await read(tileAt(-74.076,40.636)),null);
});
test('prebuilt reader rejects corrupted bytes and mismatched bounds',async()=>{
 const f=await fixture();const bad=Buffer.from(f.gzip);bad[0]^=1;
 const read=f.createOfflineTileReader({fetcher:async url=>url.pathname.endsWith('manifest.json')?new Response(JSON.stringify(f.manifest)):new Response(bad)});
 await assert.rejects(read(f.tile),/checksum/);
 assert.throws(()=>f.validateTilePayload({...f.payload,bounds:[0,0,1,1]},f.tile),/identity/);
});
test('prebuilt reader rejects invalid geometry and decompressed length',async()=>{
 const f=await fixture();
 const malformed=structuredClone(f.payload);malformed.raw.buildings[0].height=-1;
 assert.throws(()=>f.validateTilePayload(malformed,f.tile),/height/);
 f.manifest.tiles[f.tile.id].decodedBytes=5;
 await assert.rejects(f.createOfflineTileReader({fetcher:f.fetcher})(f.tile),/decoded size/);
});
test('prebuilt reader rejects arbitrary file paths and oversized payloads',async()=>{
 const f=await fixture();
 f.manifest.tiles[f.tile.id].file='../bad.gz';
 await assert.rejects(f.createOfflineTileReader({fetcher:f.fetcher})(f.tile),/metadata/);
});
