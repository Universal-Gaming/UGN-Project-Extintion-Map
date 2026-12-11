#!/usr/bin/env python3
"""Inspect an independently downloaded NYC CityGML ZIP without inventing heights.

Usage: python3 world/tools/queens-citygml-inspect.py path/to/official.zip [report.json]
This is a *source inventory*, not a spatial match or height recovery.
"""
import json, sys, zipfile, xml.etree.ElementTree as ET
from pathlib import Path

MAX_XML_BYTES = 100_000_000
TARGET_BINS = {"4539161","4617740","4622985","4620870","4005129",
               "4620885","4618849","4615211","4623859","4624843"}

def inspect(path):
    report = {"archive":str(path),"status":"inventory-only","xmlFiles":0,
              "buildingElements":0,"measuredHeightElements":0,
              "targetIdTextMatches":{}, "warnings":[],
              "spatiallyMatchedBuildings":0,"verifiedReplacementHeights":0}
    with zipfile.ZipFile(path) as archive:
        entries=[i for i in archive.infolist() if i.filename.lower().endswith((".gml",".xml"))]
        report["xmlFiles"]=len(entries)
        for info in entries:
            if info.file_size>MAX_XML_BYTES:
                report["warnings"].append(f"Skipped oversized XML: {info.filename}")
                continue
            with archive.open(info) as stream:
                # Streaming XML; do not assume any particular GML namespace.
                for event, elem in ET.iterparse(stream,events=("end",)):
                    local=elem.tag.rsplit("}",1)[-1]
                    if local=="Building": report["buildingElements"]+=1
                    elif local=="measuredHeight":report["measuredHeightElements"]+=1
                    # Attribute/text matches are only leads, not spatial evidence.
                    if local in ("name","identifier","externalReference","externalObject"):
                        value=" ".join(elem.itertext()).strip()
                        for bin_id in TARGET_BINS:
                            if bin_id in value:report["targetIdTextMatches"].setdefault(bin_id,[]).append(info.filename)
                    elem.clear()
    report["warnings"].append("CityGML IDs are not assumed to equal current NYC BINs.")
    report["warnings"].append("No heights may be applied until CRS, footprint overlap, vertical datum and capture date are verified.")
    return report

if __name__=="__main__":
    if len(sys.argv)<2:sys.exit("Usage: queens-citygml-inspect.py official-citygml.zip [report.json]")
    result=inspect(Path(sys.argv[1]))
    output=json.dumps(result,indent=2)
    if len(sys.argv)>2:Path(sys.argv[2]).write_text(output+"\n")
    print(output)
