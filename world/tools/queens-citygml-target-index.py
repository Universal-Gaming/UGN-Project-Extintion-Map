#!/usr/bin/env python3
"""Streaming, evidence-only scan of NYC 3D CityGML archive. Never alters game assets."""
import json,sys,zipfile,xml.etree.ElementTree as ET,os
archive,out=sys.argv[1:3]
os.makedirs(out,exist_ok=True)
targets=set()
# The source manifest is generated separately; use ID matching only if a target list exists.
target_path=os.path.join(out,'target-ids.json')
if os.path.exists(target_path):
    with open(target_path) as f:targets={str(v) for v in json.load(f)}
report={'archive':os.path.basename(archive),'targetIds':sorted(targets),'gmlFiles':[],'totalBuildingElements':0,'matchedTargetIds':[],'limitations':['CityGML gml:id is not necessarily NYC FID/BIN; ID matches require geographic verification','No height values have been substituted or game assets modified']}
with zipfile.ZipFile(archive) as z:
    for info in z.infolist():
        if not info.filename.lower().endswith(('.gml','.xml')):continue
        count=0;matched=[]
        try:
            with z.open(info) as fp:
                for event,elem in ET.iterparse(fp,events=('end',)):
                    if elem.tag.rsplit('}',1)[-1] in ('Building','BuildingPart'):
                        count+=1
                        ids=[str(v) for k,v in elem.attrib.items() if k.rsplit('}',1)[-1]=='id']
                        matched.extend(i for i in ids if i in targets)
                        elem.clear()
            report['gmlFiles'].append({'file':info.filename,'buildingElements':count,'matchedIds':matched[:100]})
            report['totalBuildingElements']+=count
            report['matchedTargetIds'].extend(matched)
        except Exception as e:
            report['gmlFiles'].append({'file':info.filename,'error':str(e)[:300]})
with open(os.path.join(out,'citygml-target-index.json'),'w') as f:json.dump(report,f,indent=2)
print('CITYGML_INDEX',json.dumps({'files':len(report['gmlFiles']),'buildings':report['totalBuildingElements'],'matched':len(report['matchedTargetIds'])}))
if not report['totalBuildingElements']:raise RuntimeError('No CityGML Building elements parsed; inspect source format')
