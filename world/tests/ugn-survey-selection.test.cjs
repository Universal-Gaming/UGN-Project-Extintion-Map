const test=require('node:test');
const assert=require('node:assert/strict');
test('survey tiles stream from water toward nearby land and remain bounded',async()=>{
 const {selectSurveyTiles,tileTouchesLand}=await import('../js/survey-selection.mjs');
 const {tileAt,toWorld}=await import('../js/nyc-survey.mjs');
 const p=toWorld(-73.95,40.76),center=tileAt(-73.95,40.76);
 const edge=toWorld(center.bounds[2],center.center[1]);
 const land=(x,z)=>x>edge.x+20;
 const pos={...p,y:100};
 assert.equal(land(pos.x,pos.z),false);
 const result=selectSurveyTiles(pos,land,{look:{x:1,z:0},limit:9});
 assert.ok(result.length>0&&result.length<=9);
 assert.ok(result.every(t=>tileTouchesLand(t,land)));
 assert.equal(new Set(result.map(t=>t.id)).size,result.length);
});
test('a shoreline tile remains eligible if its center is over water',async()=>{
 const {tileTouchesLand}=await import('../js/survey-selection.mjs');
 const {tileAt,toWorld}=await import('../js/nyc-survey.mjs');
 const t=tileAt(-73.95,40.76),p=toWorld(...t.center);
 const land=(x,z)=>x>p.x+10;
 assert.equal(land(p.x,p.z),false);
 assert.equal(tileTouchesLand(t,land),true);
 assert.equal(tileTouchesLand(t,()=>false),false);
});
