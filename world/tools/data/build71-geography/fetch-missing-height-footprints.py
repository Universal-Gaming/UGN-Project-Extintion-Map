#!/usr/bin/env python3
"""Recover raw footprints omitted for missing/nonpositive height, without inventing height.

Usage:
  python fetch-missing-height-footprints.py --artifacts nyc-v2-artifacts --output recovered
  python fetch-missing-height-footprints.py --artifacts nyc-v2-artifacts --output recovered --verify-only

Inputs are the four immutable V2 artifact manifests. Source FID, DOITT_ID and BIN
must all match the original record. GeoJSON is canonicalized for stable hashing;
the source's coordinates, roof height and ground elevation remain unchanged.
"""

import argparse
import datetime
import hashlib
import json
import math
import pathlib
import urllib.parse
import urllib.request

SOURCE = "https://services2.arcgis.com/IsDCghZ73NgoYoz5/ArcGIS/rest/services/NYC_Building_Footprint/FeatureServer/0"
BOROUGHS = ("bronx", "brooklyn", "queens", "staten")
FIELDS = "FID,DOITT_ID,NAME,BIN,HEIGHTROOF,GROUNDELEV"


def canonical(value):
    return (json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False) + "\n").encode("utf-8")


def source_records(artifact_root):
    expected = {}
    inputs = []
    for borough in BOROUGHS:
        name = "nyc-v2-" + borough + "/manifest.json"
        data = (artifact_root / name).read_bytes()
        manifest = json.loads(data)
        if manifest.get("borough") != borough or manifest.get("version") != 1:
            raise ValueError("Unexpected manifest identity: " + name)
        inputs.append({"path": name, "sha256": hashlib.sha256(data).hexdigest()})
        for tile in manifest["tiles"].values():
            for record in tile.get("missingHeightRecords", []):
                fid = record["sourceId"]
                if not isinstance(fid, int) or isinstance(fid, bool) or fid < 0:
                    raise ValueError("Invalid source FID")
                value = {"sourceId": fid, "id": record["id"], "bin": record.get("bin")}
                if fid in expected and expected[fid] != value:
                    raise ValueError("Conflicting repeated source identity: " + str(fid))
                expected[fid] = value
    if not expected:
        raise ValueError("No missing-height IDs present in artifact manifests")
    return expected, inputs


def validate(collection, expected):
    if collection.get("type") != "FeatureCollection" or not isinstance(collection.get("features"), list):
        raise ValueError("Expected a GeoJSON FeatureCollection")
    if collection.get("exceededTransferLimit") or collection.get("properties", {}).get("exceededTransferLimit"):
        raise ValueError("Source truncated the feature response")
    found = set()
    polygons = vertices = holes = 0
    for feature in collection["features"]:
        properties = feature.get("properties", {})
        fid = properties.get("FID", feature.get("id"))
        if fid not in expected or fid in found:
            raise ValueError("Missing, duplicate, or unrequested source FID: " + str(fid))
        found.add(fid)
        record = expected[fid]
        if properties.get("DOITT_ID") != record["id"] or properties.get("BIN") != record["bin"]:
            raise ValueError("Source FID now refers to a different building: " + str(fid))
        geometry = feature.get("geometry") or {}
        kind = geometry.get("type")
        if kind not in ("Polygon", "MultiPolygon"):
            raise ValueError("Expected Polygon or MultiPolygon for FID " + str(fid))
        groups = [geometry["coordinates"]] if kind == "Polygon" else geometry["coordinates"]
        if not groups:
            raise ValueError("Empty geometry for FID " + str(fid))
        for rings in groups:
            if not rings:
                raise ValueError("Empty polygon for FID " + str(fid))
            polygons += 1
            holes += len(rings) - 1
            for ring in rings:
                if len(ring) < 4 or ring[0][:2] != ring[-1][:2]:
                    raise ValueError("Invalid or unclosed source ring for FID " + str(fid))
                for point in ring:
                    if len(point) < 2 or not all(isinstance(v, (int, float)) and math.isfinite(v) for v in point[:2]):
                        raise ValueError("Non-finite source coordinate")
                    if not (-74.27 <= point[0] < -73.69 and 40.49 <= point[1] < 40.92):
                        raise ValueError("Source coordinate outside declared NYC world bounds")
                    vertices += 1
    if found != set(expected):
        raise ValueError("Incomplete source response: missing " + str(sorted(set(expected) - found)))
    collection["features"].sort(key=lambda f: f["properties"].get("FID", f.get("id")))
    return {"features": len(found), "polygons": polygons, "holes": holes, "vertices": vertices, "identityValidated": True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--artifacts", type=pathlib.Path, required=True)
    parser.add_argument("--output", type=pathlib.Path, required=True)
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    expected, inputs = source_records(args.artifacts)
    geo_path = args.output / "missing-height-footprints.geojson"
    if args.verify_only:
        data = geo_path.read_bytes()
        collection = json.loads(data)
        counts = validate(collection, expected)
        if canonical(collection) != data:
            raise ValueError("Stored GeoJSON is not canonical")
        metadata = json.loads((args.output / "missing-height-footprints.metadata.json").read_text())
        digest = hashlib.sha256(data).hexdigest()
        if metadata["canonicalSHA256"] != digest:
            raise ValueError("Stored GeoJSON does not match metadata SHA256")
        print(json.dumps({**counts, "sha256": digest, "bytes": len(data), "verified": True}))
        return
    ids = sorted(expected)
    features = []
    requests = []
    for start in range(0, len(ids), 200):
        parameters = {"f": "geojson", "objectIds": ",".join(map(str, ids[start:start + 200])), "outFields": FIELDS, "outSR": "4326", "returnGeometry": "true"}
        url = SOURCE + "/query?" + urllib.parse.urlencode(parameters)
        with urllib.request.urlopen(url, timeout=40) as response:
            raw = response.read()
        batch = json.loads(raw)
        if batch.get("type") != "FeatureCollection" or batch.get("error") or batch.get("exceededTransferLimit") or batch.get("properties", {}).get("exceededTransferLimit"):
            raise ValueError("Invalid or truncated GIS response")
        features.extend(batch["features"])
        requests.append({"parameters": parameters, "responseSHA256": hashlib.sha256(raw).hexdigest()})
    collection = {"type": "FeatureCollection", "crs": {"type": "name", "properties": {"name": "EPSG:4326"}}, "features": features}
    counts = validate(collection, expected)
    data = canonical(collection)
    metadata = {"source": SOURCE, "sourceRun": 48761880295, "sourceIdField": "FID", "crs": "EPSG:4326", "requestedSourceIds": ids, "requestedCount": len(ids), "returnedCount": len(features), "inputManifests": inputs, "requests": requests, "fetchedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(), "canonicalSHA256": hashlib.sha256(data).hexdigest(), "canonicalBytes": len(data), "validation": counts, "note": "Raw source geometry retained without inventing or changing HEIGHTROOF or GROUNDELEV. Source height may change in a later data release; current values are always retained."}
    args.output.mkdir(parents=True, exist_ok=True)
    geo_path.write_bytes(data)
    (args.output / "missing-height-footprints.metadata.json").write_text(json.dumps(metadata, indent=2) + "\n")
    print(json.dumps({**counts, "sha256": metadata["canonicalSHA256"], "bytes": len(data)}))


if __name__ == "__main__":
    main()
