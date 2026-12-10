import {loadPilot,PILOTS} from '../js/nyc-survey.mjs';
let failures=0;
for(const name of Object.keys(PILOTS)){
 try{
 const d=await loadPilot(name);
 if(!d.buildings.length||!d.streets.some(s=>s.name&&s.width>0))throw Error('Missing named street or building data');
 console.log(JSON.stringify({name,sourceCounts:d.sourceCounts,renderableBuildings:d.buildings.length,streetRecords:d.streets.length,missingHeights:d.missingHeights,invalid:d.invalid}));
 }catch(error){failures++;console.error(name,error);}
}
if(failures)process.exitCode=1;
