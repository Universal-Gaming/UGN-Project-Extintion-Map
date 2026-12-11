import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
const boroughs=['queens','brooklyn','bronx','staten'];
const reports={};const all=new Map();let errors=[];
for(const borough of boroughs){
 const dir=join('nyc-v2-artifacts','nyc-v2-'+borough);
 const manifest=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'));
 const audit=JSON.parse(await readFile(join(dir,'borough-audit.json'),'utf8'));
 const generated=Object.keys(manifest.tiles).length;
 const empty=(manifest.emptyTiles||[]).length;
 const unrenderable=Object.keys(manifest.unrenderableTiles||{}).length;
 const failed=Object.keys(manifest.failures||{}).length;
 if(generated+empty+unrenderable+failed!==manifest.requestedTiles)errors.push(borough+': tile accounting mismatch');
 if(failed)errors.push(borough+': '+failed+' failed GIS tiles');
 if(generated!==audit.generatedTiles)errors.push(borough+': report mismatch');
 for(const [id,meta] of Object.entries(manifest.tiles)){
  if(all.has(id))errors.push('Overlapping global tile '+id+' in '+borough+' and '+all.get(id));
  else all.set(id,borough);
 }
 reports[borough]={requested:manifest.requestedTiles,generated,empty,unrenderable,failed,buildings:audit.renderableBuildings,streets:audit.streetLines,missingHeightIds:audit.missingHeightBuildingIds};
}
const summary={status:errors.length?'failed':'passed-with-limitations',scope:'Four bounded borough batches; Manhattan preserved; not full city coverage or playable',reports,uniqueGlobalTiles:all.size,errors,limitations:['Full borough boundaries and complete coverage not verified','Terrain and road seams with existing Manhattan not measured','Missing-height footprints are still excluded by current source normalization','No gameplay or rendering validation']};
await mkdir('nyc-v2-master',{recursive:true});
await writeFile('nyc-v2-master/master-report.json',JSON.stringify(summary,null,2));
console.log('NYC_V2_MASTER_REPORT',JSON.stringify(summary));
if(errors.length)process.exitCode=1;
