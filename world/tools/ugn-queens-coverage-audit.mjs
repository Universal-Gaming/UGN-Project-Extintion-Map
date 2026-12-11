// Deterministic, offline Queens geographic grid audit. Does not modify map assets.
import {writeFileSync} from 'node:fs';
import {tileAt,toWorld,toLonLat,PILOTS} from '../js/nyc-survey.mjs';
import assert from 'node:assert/strict';
const bounds=[-73.965,40.535,-73.70,40.805]; // Broad Queens envelope; includes neighboring land and water.
const ids=new Set();
for(let lat=bounds[1];lat<bounds[3];lat+=0.003)for(let lon=bounds[0];lon<bounds[2];lon+=0.004){
 const tile=tileAt(lon+0.00001,lat+0.00001);
 assert(tile,'Expected Queens survey grid cell');
 ids.add(tile.id);
 const center=tile.center, world=toWorld(...center),back=toLonLat(world.x,world.z);
 assert(Math.abs(center[0]-back[0])<1e-9&&Math.abs(center[1]-back[1])<1e-9,'Projection round-trip failed');
}
const pilot=tileAt(...PILOTS.queens.center);
assert(ids.has(pilot.id),'Queens pilot not covered');
const report={status:'grid-only',region:'Queens broad geographic envelope (includes neighboring land and water)',bounds,gridCells:ids.size,pilot:pilot.id,verified:['tile grid','projection round trips','pilot included'],notVerified:['actual Queens borough polygon','GIS data downloaded for all cells','building coverage','street coverage','terrain','collisions','playable preview'],note:'This is a planning and integrity audit, not a complete Queens build.'};
writeFileSync('queens-audit.json',JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
