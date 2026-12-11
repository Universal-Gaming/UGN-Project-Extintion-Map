// Validate generated Queens GIS artifacts before expansion. No gameplay claims.
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
const dir=process.argv[2]||'queens-pilot-tiles';
const manifest=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'));
const errors=[],warnings=[],byId=new Map();
let buildings=0,streets=0,missingHeights=0;
for(const [tileId,meta] of Object.entries(manifest.tiles)){
 const bytes=await readFile(join(dir,meta.file));
 if(createHash('sha256').update(bytes).digest('hex')!==meta.sha256)errors.push(tileId+': checksum mismatch');
 const data=JSON.parse(gunzipSync(bytes).toString());
 if(data.id!==tileId)errors.push(tileId+': tile ID mismatch');
 if(data.raw.buildings.length!==meta.renderableBuildings||data.raw.streets.length!==meta.streetLines)errors.push(tileId+': count mismatch');
 buildings+=data.raw.buildings.length;streets+=data.raw.streets.length;
 missingHeights+=meta.missingHeights||0;
 if((meta.missingHeightRecords||[]).length!==(meta.missingHeights||0))errors.push(tileId+': missing height source IDs do not match count');
 for(const b of data.raw.buildings){
  if(!Number.isFinite(b.height)||b.height<=0)errors.push(tileId+': invalid height '+b.id);
  const prior=byId.get(String(b.id));
  if(prior){
   if(JSON.stringify(prior.polygons)!==JSON.stringify(b.polygons)||prior.height!==b.height)errors.push('Conflicting duplicate building '+b.id+' in '+prior.tile+' and '+tileId);
   prior.tiles.push(tileId);
  }else byId.set(String(b.id),{polygons:b.polygons,height:b.height,tile:tileId,tiles:[tileId]});
 }
}
const duplicateIds=[...byId.entries()].filter(([,v])=>v.tiles.length>1);
if(missingHeights)warnings.push(missingHeights+' source building heights missing; these records are not renderable');
if(duplicateIds.length)warnings.push(duplicateIds.length+' building IDs occur across multiple tiles; renderer must deduplicate by ID');
const accounted=manifest.generatedTiles+(manifest.emptyTiles||[]).length+Object.keys(manifest.unrenderableTiles||{}).length+Object.keys(manifest.failures||{}).length;
if(manifest.generatedTiles!==Object.keys(manifest.tiles).length||accounted!==manifest.requestedTiles)errors.push('Tile accounting mismatch: '+accounted+' of '+manifest.requestedTiles);
if(Object.keys(manifest.failures||{}).length)errors.push('GIS source failures: '+Object.keys(manifest.failures).join(','));
if(Object.keys(manifest.unrenderableTiles||{}).length)warnings.push('Unrenderable source tiles require review');
const report={status:errors.length?'failed':'passed-with-limitations',scope:'data integrity only; no independent geographic or gameplay verification',generatedTiles:manifest.generatedTiles,buildingRecords:buildings,uniqueBuildingIds:byId.size,duplicateBuildingIds:duplicateIds.length,streetLines:streets,missingSourceHeights:missingHeights,errors,warnings};
await writeFile(join(dir,'validation-report.json'),JSON.stringify(report,null,2));
console.log('QUEENS_GIS_VALIDATION',JSON.stringify(report));
if(errors.length)process.exitCode=1;
