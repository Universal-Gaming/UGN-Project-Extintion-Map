// Deterministic global grid seam contract for NYC V2; no network, no game changes.
import assert from 'node:assert/strict';
import {tileAt,toWorld,toLonLat,PILOTS} from '../js/nyc-survey.mjs';
const stepLon=.004,stepLat=.003;
let checked=0;
for(const [borough,p] of Object.entries(PILOTS)){
 const t=tileAt(...p.center);
 assert(t,borough+' missing anchor');
 for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){
  const n=tileAt(t.center[0]+dx*stepLon,t.center[1]+dy*stepLat);
  assert(n,borough+' missing neighbor');
  if(dx===1)assert(Math.abs(t.bounds[2]-n.bounds[0])<1e-9);
  if(dx===-1)assert(Math.abs(t.bounds[0]-n.bounds[2])<1e-9);
  if(dy===1)assert(Math.abs(t.bounds[3]-n.bounds[1])<1e-9);
  if(dy===-1)assert(Math.abs(t.bounds[1]-n.bounds[3])<1e-9);
  for(const pt of [t.center,n.center]){
   const w=toWorld(...pt),back=toLonLat(w.x,w.z);
   assert(Math.abs(back[0]-pt[0])<1e-9&&Math.abs(back[1]-pt[1])<1e-9,'Projection roundtrip');
  }
  checked++;
 }
}
console.log(JSON.stringify({status:'pass',boroughAnchors:Object.keys(PILOTS).length,neighborSeams:checked,scope:'grid and projection only; not terrain or gameplay'}));
