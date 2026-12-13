#!/usr/bin/env python3
"""Export Project: Extinction's sourced NYC geography as editable UGN Engine scenes.

No browser game, shader, character or physics code is ported. Each real surveyed
building is represented by an individually editable axis-aligned massing mesh;
the complete source footprints are retained for future exact-mesh conversion.
"""
from __future__ import annotations

import argparse
from collections import Counter, defaultdict
import gzip
import json
import math
import os
from pathlib import Path
import shutil
import struct
import zipfile

SOURCE = Path(__file__).resolve().parents[1] / "world" / "js"
CELL_METERS = 400
BOROUGHS = ("Manhattan", "Brooklyn", "Queens", "Bronx", "Staten_Island", "Unassigned")


def dec(number: float) -> str:
    number = float(number)
    if not math.isfinite(number):
        raise ValueError("Non-finite scene coordinate")
    rounded = round(number, 3)
    return str(0.0 if rounded == 0 else rounded)


def vector(x: float, y: float, z: float) -> str:
    return f"Vector3({dec(x)}, {dec(y)}, {dec(z)})"


def quote(text: str) -> str:
    return json.dumps(text, ensure_ascii=True)


def load_geo() -> dict:
    raw = (SOURCE / "nyc-geodata.js").read_text(encoding="utf-8")
    marker = "export const GEO = "
    if marker not in raw:
        raise ValueError("NYC geography export changed")
    return json.loads(raw.split(marker, 1)[1].rsplit(";", 1)[0])


class Varints:
    def __init__(self, data: bytes, start: int, end: int):
        self.data, self.at, self.end = data, start, end

    def read(self) -> int:
        value = 0
        for shift in range(0, 35, 7):
            if self.at >= self.end:
                raise ValueError("Truncated NYC binary stream")
            byte = self.data[self.at]
            self.at += 1
            value |= (byte & 127) << shift
            if not (byte & 128):
                return value
        raise ValueError("Oversized NYC varint")

    def done(self) -> bool:
        return self.at == self.end


def signed(varints: Varints) -> int:
    u = varints.read()
    return (u >> 1) ^ -(u & 1)


def load_buildings():
    data = gzip.decompress((SOURCE / "building-geodata.bin.gz").read_bytes())
    if len(data) < 12:
        raise ValueError("NYC building archive is empty")
    magic, meta_bytes, xs_bytes = struct.unpack_from("<III", data)
    x_start, z_start = 12 + meta_bytes, 12 + meta_bytes + xs_bytes
    if magic != 0x3142594E or z_start > len(data):
        raise ValueError("Unsupported NYC building format")
    meta = Varints(data, 12, x_start)
    xs = Varints(data, x_start, z_start)
    zs = Varints(data, z_start, len(data))
    count = meta.read()
    if count < 1 or count > 500000:
        raise ValueError("Invalid NYC building count")
    x = z = 0
    for building_index in range(count):
        height = meta.read()
        year_bucket = meta.read()
        polygons_count = meta.read()
        min_x = min_z = math.inf
        max_x = max_z = -math.inf
        vertices = 0
        for _ in range(polygons_count):
            rings = meta.read()
            for _ in range(rings):
                vertex_count = meta.read()
                for _ in range(vertex_count):
                    x += signed(xs)
                    z += signed(zs)
                    fx, fz = x * 0.5, z * 0.5
                    min_x = min(min_x, fx)
                    max_x = max(max_x, fx)
                    min_z = min(min_z, fz)
                    max_z = max(max_z, fz)
                    vertices += 1
        if vertices < 3 or max_x <= min_x or max_z <= min_z:
            raise ValueError(f"Malformed footprint {building_index}")
        yield {
            "source_id": building_index + 1,
            "cx": (min_x + max_x) / 2.0,
            "cz": (min_z + max_z) / 2.0,
            "w": max_x - min_x,
            "d": max_z - min_z,
            "h": max(3.0, height),
            "reported_height": height,
            "year": (year_bucket + 159) * 10 if year_bucket else None,
            "vertices": vertices,
        }
    if not (meta.done() and xs.done() and zs.done()):
        raise ValueError("Trailing data in source NYC archive")


def inside_ring(x: float, z: float, ring: list) -> bool:
    inside = False
    for i in range(0, len(ring) - 2, 2):
        x1, z1 = ring[i], ring[i + 1]
        x2, z2 = ring[i + 2], ring[i + 3]
        if (z1 > z) != (z2 > z):
            cross_x = (x2 - x1) * (z - z1) / (z2 - z1) + x1
            if x < cross_x:
                inside = not inside
    if len(ring) >= 6:
        x1, z1 = ring[-2:]
        x2, z2 = ring[:2]
        if (z1 > z) != (z2 > z):
            if x < (x2 - x1) * (z - z1) / (z2 - z1) + x1:
                inside = not inside
    return inside


def district_at(x: float, z: float, geo: dict) -> str:
    if inside_ring(x, z, geo["manhattan"]) or inside_ring(x, z, geo["upperManhattan"]):
        return "Manhattan"
    mapping = (("brooklyn", "Brooklyn"), ("queens", "Queens"), ("bronx", "Bronx"),
               ("statenIsland", "Staten_Island"))
    for key, label in mapping:
        rings = geo["boroughs"].get(key, [])
        if any(inside_ring(x, z, ring) for ring in rings if len(ring) >= 6):
            return label
    return "Unassigned"


def grid_id(x: float, z: float) -> tuple[int, int]:
    return (math.floor(x / CELL_METERS), math.floor(z / CELL_METERS))


def center(ix: int, iz: int) -> tuple[float, float]:
    return ((ix + 0.5) * CELL_METERS, (iz + 0.5) * CELL_METERS)


def tile_name(ix: int, iz: int) -> str:
    return f"tile_x{ix:+05d}_z{iz:+05d}".replace("+", "p").replace("-", "m")


def material_defs() -> list[str]:
    return [
        '[sub_resource type="BoxMesh" id="UnitBox"]',
        'size = Vector3(1, 1, 1)',
        '',
        '[sub_resource type="BoxMesh" id="TileGround"]',
        f'size = {vector(CELL_METERS, 0.2, CELL_METERS)}',
        '',
        '[sub_resource type="StandardMaterial3D" id="Asphalt"]',
        'albedo_color = Color(0.16, 0.18, 0.21, 1)',
        'roughness = 0.95',
        '',
        '[sub_resource type="StandardMaterial3D" id="Street"]',
        'albedo_color = Color(0.10, 0.12, 0.15, 1)',
        'roughness = 0.92',
        '',
        '[sub_resource type="StandardMaterial3D" id="Masonry"]',
        'albedo_color = Color(0.43, 0.38, 0.34, 1)',
        'roughness = 0.88',
        '',
        '[sub_resource type="StandardMaterial3D" id="Concrete"]',
        'albedo_color = Color(0.40, 0.43, 0.46, 1)',
        'roughness = 0.86',
        '',
        '[sub_resource type="StandardMaterial3D" id="Glass"]',
        'albedo_color = Color(0.24, 0.36, 0.43, 1)',
        'roughness = 0.31',
        'metallic = 0.16',
        '',
        '[sub_resource type="StandardMaterial3D" id="Unknown"]',
        'albedo_color = Color(0.31, 0.33, 0.37, 1)',
        'roughness = 0.8',
        '',
    ]


def make_tile(path: Path, ix: int, iz: int, buildings: list, roads: list) -> None:
    ox, oz = center(ix, iz)
    out = ['[orb_scene load_steps=10 format=3]', '', *material_defs(),
           '[node name="NYC_Tile" type="Entity3D"]', '',
           '[node name="Ground" type="MeshInstance3D" parent="."]',
           f'position = {vector(0, -0.17, 0)}',
           'mesh = SubResource("TileGround")',
           'material_override = SubResource("Asphalt")', '']
    for b in buildings:
        # An individually editable native node. The source polygon is retained
        # in building-geodata.bin.gz, NOT approximated as an exact mesh here.
        year = b["year"]
        mat = ("Masonry" if year is not None and year < 1945 else
               "Glass" if b["h"] > 60 else
               "Concrete" if year is not None else "Unknown")
        out.extend([f'[node name="B_{b["source_id"]:06d}" type="MeshInstance3D" parent="."]',
                    f'position = {vector(b["cx"]-ox, b["h"]/2, b["cz"]-oz)}',
                    f'scale = {vector(b["w"], b["h"], b["d"])}',
                    'mesh = SubResource("UnitBox")',
                    f'material_override = SubResource("{mat}")', ''])
    for road_idx, r in enumerate(roads, 1):
        # Each road segment has an independent editor-selectable transform.
        dx, dz = r["x2"]-r["x1"], r["z2"]-r["z1"]
        length = math.hypot(dx, dz)
        if length < 0.5:
            continue
        wx = (r["x1"]+r["x2"])/2 - ox
        wz = (r["z1"]+r["z2"])/2 - oz
        out.extend([f'[node name="R_{road_idx:05d}" type="MeshInstance3D" parent="."]',
                    f'position = {vector(wx, 0.025, wz)}',
                    f'rotation = {vector(0, math.atan2(dx, dz), 0)}',
                    f'scale = {vector(r["width"], 0.13, length)}',
                    'mesh = SubResource("UnitBox")',
                    'material_override = SubResource("Street")', ''])
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(out) + "\n", encoding="utf-8")


def make_main(project: Path, tile_path: str) -> None:
    content = [
        '[orb_scene load_steps=4 format=3]', '',
        f'[ext_resource type="Prefab" path="res://{tile_path}" id="1"]', '',
        '[sub_resource type="Environment" id="NYCSky"]',
        'background_mode = 1',
        'background_color = Color(0.60, 0.72, 0.82, 1)',
        'ambient_light_source = 2',
        'ambient_light_color = Color(0.72, 0.78, 0.86, 1)',
        'ambient_light_energy = 0.85', '',
        '[node name="ProjectExtinction_NYC" type="Entity3D"]', '',
        '[node name="Atmosphere" type="WorldEnvironment" parent="."]',
        'environment = SubResource("NYCSky")', '',
        '[node name="Sun" type="DirectionalLight3D" parent="."]',
        'rotation = Vector3(-0.7, -0.55, 0)',
        'light_color = Color(1.0, 0.92, 0.82, 1)',
        'light_energy = 1.1',
        'shadow_enabled = false', '',
        '[node name="EditorPreviewCamera" type="Camera3D" parent="."]',
        'position = Vector3(0, 180, 345)',
        'rotation = Vector3(-0.48, 0, 0)',
        'current = true',
        'far = 10000.0', '',
        '[node name="EditThisMidtownTile" parent="." instance=ExtResource("1")]', '',
    ]
    (project / "scenes" / "main.oscn").write_text("\n".join(content), encoding="utf-8")


def make_borough_overview(project: Path, name: str, rings: list) -> None:
    # Lightweight editable outline; exact original geometry remains in source-data.
    points = [(float(r[i]), float(r[i+1])) for r in rings
              for i in range(0, len(r)-1, 2)]
    if not points:
        return
    minx = min(p[0] for p in points)
    minz = min(p[1] for p in points)
    maxx = max(p[0] for p in points)
    maxz = max(p[1] for p in points)
    ox, oz = (minx+maxx)/2, (minz+maxz)/2
    extent = max(maxx-minx, maxz-minz)
    out = [
        '[orb_scene load_steps=4 format=3]', '',
        '[sub_resource type="BoxMesh" id="Line"]',
        'size = Vector3(1, 1, 1)', '',
        '[sub_resource type="StandardMaterial3D" id="Border"]',
        'albedo_color = Color(0.19, 0.8, 0.87, 1)',
        'shading_mode = 0', '',
        f'[node name="{name}_Outline" type="Entity3D"]', '',
        '[node name="OverviewCamera" type="Camera3D" parent="."]',
        f'position = {vector(0, max(700, extent*1.0), 0)}',
        f'rotation = {vector(-math.pi/2, 0, 0)}',
        'current = true',
        'far = 100000.0', '',
    ]
    idx = 0
    for ring in rings:
        if len(ring) < 6:
            continue
        # Decimate ONLY this editor overview, not the underlying source.
        n = len(ring)//2
        step = max(1, math.ceil(n/240))
        pts = [(ring[i*2], ring[i*2+1]) for i in range(0,n,step)]
        if pts[0] != pts[-1]:
            pts.append(pts[0])
        for (x1,z1),(x2,z2) in zip(pts,pts[1:]):
            dx,dz=x2-x1,z2-z1
            length=math.hypot(dx,dz)
            if length<1:
                continue
            idx += 1
            out.extend([f'[node name="Border_{idx:04d}" type="MeshInstance3D" parent="."]',
                        f'position = {vector((x1+x2)/2-ox, 0, (z1+z2)/2-oz)}',
                        f'rotation = {vector(0, math.atan2(dx,dz), 0)}',
                        f'scale = {vector(15, 0.8, length)}',
                        'mesh = SubResource("Line")',
                        'material_override = SubResource("Border")', ''])
    file = project / "scenes" / "overviews" / (name + ".oscn")
    file.parent.mkdir(parents=True,exist_ok=True)
    file.write_text("\n".join(out),encoding="utf-8")


def split_roads(geo: dict) -> dict:
    roads = defaultdict(list)
    for record in geo["roads"]:
        name, width, direction, lanes, highway, pts = record
        if not isinstance(pts, list) or len(pts) < 4:
            continue
        for p in range(0, len(pts)-2, 2):
            ax, az, bx, bz = map(float, pts[p:p+4])
            dist = math.hypot(bx-ax, bz-az)
            for sub in range(max(1, math.ceil(dist/100))):
                count = max(1, math.ceil(dist/100))
                a, b = sub/count, (sub+1)/count
                x1, z1 = ax+(bx-ax)*a, az+(bz-az)*a
                x2, z2 = ax+(bx-ax)*b, az+(bz-az)*b
                mx, mz = (x1+x2)/2, (z1+z2)/2
                key = (district_at(mx, mz, geo), *grid_id(mx, mz))
                roads[key].append({"name": name, "x1": x1, "z1": z1, "x2": x2, "z2": z2,
                                   "width": max(3.0, min(40.0, float(width)))})
    return roads


def export(outdir: Path) -> dict:
    if outdir.exists():
        raise FileExistsError(f"Refusing to overwrite existing output: {outdir}")
    outdir.mkdir(parents=True)
    geo = load_geo()
    buildings_by_tile = defaultdict(list)
    count_by_borough = Counter()
    total = 0
    for building in load_buildings():
        district = district_at(building["cx"], building["cz"], geo)
        key = (district, *grid_id(building["cx"], building["cz"]))
        buildings_by_tile[key].append(building)
        count_by_borough[district] += 1
        total += 1
    roads_by_tile = split_roads(geo)
    keys = sorted(set(buildings_by_tile) | set(roads_by_tile))
    tiles = []
    for district, ix, iz in keys:
        file = Path("scenes")/"tiles"/district/(tile_name(ix,iz)+".oscn")
        buildings, roads = buildings_by_tile[(district,ix,iz)],roads_by_tile[(district,ix,iz)]
        make_tile(outdir/file,ix,iz,buildings,roads)
        tiles.append({"borough":district.replace("_"," "),"ix":ix,"iz":iz,
                      "origin_x":center(ix,iz)[0],"origin_z":center(ix,iz)[1],
                      "buildings":len(buildings),"roads":len(roads),
                      "scene":str(file).replace("\\","/"),
                      "building_id_start":min((b["source_id"] for b in buildings),default=None),
                      "building_id_end":max((b["source_id"] for b in buildings),default=None)})
    focus_tiles=[t for t in tiles if t["borough"]=="Manhattan" and abs(t["ix"])<=1 and abs(t["iz"])<=1]
    if not focus_tiles:
        raise ValueError("No Manhattan Midtown preview tile found in NYC survey")
    chosen=max(focus_tiles,key=lambda t:(t["buildings"],-abs(t["ix"])-abs(t["iz"])))
    make_main(outdir,chosen["scene"])
    for label, rings in [
        ("Manhattan", [geo["manhattan"],geo["upperManhattan"]]),
        ("Brooklyn",geo["boroughs"].get("brooklyn",[])),
        ("Queens",geo["boroughs"].get("queens",[])),
        ("Bronx",geo["boroughs"].get("bronx",[])),
        ("Staten_Island",geo["boroughs"].get("statenIsland",[])),
    ]:
        make_borough_overview(outdir,label,rings)
    (outdir/"project.orblit").write_text(
        'config_version=5\n\n'
        '[application]\n'
        'config/name="Project: Extinction | NYC Editor"\n'
        'run/main_scene="res://scenes/main.oscn"\n'
        'config/description="Source-based NYC geography, editable one tile at a time. No browser gameplay is ported."\n\n'
        '[display]\n'
        'window/size/viewport_width=1280\n'
        'window/size/viewport_height=720\n\n'
        '[rendering]\n'
        'renderer/rendering_method="gl_compatibility"\n'
        'renderer/rendering_method.mobile="gl_compatibility"\n'
        'environment/defaults/default_clear_color=Color(0.12, 0.16, 0.19, 1)\n',
        encoding="utf-8")
    source_dst=outdir/"source-data"
    source_dst.mkdir()
    for source in ["nyc-geodata.js","building-geodata.bin.gz","building-geodata.js"]:
        shutil.copy2(SOURCE/source,source_dst/source)
    manifest = {
        "format":"UGN Engine native editable scene package (Preview 5 target)",
        "source_repo":"https://github.com/Universal-Gaming/UGN-Project-Extintion-Map",
        "source_revision":os.getenv("GITHUB_SHA","source checkout at export time"),
        "origin":"5th Ave & 42nd St (Manhattan grid), x east / z south",
        "units":"metres","grid_size_m":CELL_METERS,
        "input_building_footprints":total,
        "building_massing_nodes":sum(t["buildings"] for t in tiles),
        "source_road_polylines":len(geo["roads"]),
        "road_massing_segments":sum(t["roads"] for t in tiles),
        "tile_scenes":len(tiles),
        "borough_counts":dict(sorted(count_by_borough.items())),
        "default_midtown_scene":chosen["scene"],
        "tiles":tiles,
        "limitations":[
            "Building geometry is axis-aligned bounding-box massing, not exact footprint extrusion.",
            "Original surveyed footprint polygons are preserved in source-data for subsequent conversion.",
            "The current browser Three.js renderer, driving, movement, physics and gameplay are NOT ported.",
            "Only roads present in the source NYC geodata are drawn; coverage is not borough-complete.",
            "Geographic data are flat in this first editor import: elevation, terrain and bridge decks need work.",
            "Open one tile scene at a time; a 37k-node all-city scene would be impractical in Preview 5.",
        ],
    }
    (outdir/"city-index.json").write_text(json.dumps(manifest,indent=2)+"\n",encoding="utf-8")
    (outdir/"README-START-HERE.txt").write_text(
        "PROJECT: EXTINCTION - NEW YORK CITY EDITOR IMPORT\n"
        "=================================================\n\n"
        "TARGET: UGN Engine Preview 5 for Windows.\n\n"
        "1. Unzip this entire folder. Do not extract only project.orblit.\n"
        "2. Open UGN-Engine.exe, choose Import/Scan Project, and select project.orblit.\n"
        "3. Open scenes/main.oscn. Press F5 for a STATIC flyover preview.\n"
        "4. To edit another district, browse scenes/tiles/<Borough>/ and open a tile .oscn.\n"
        "5. Each B_XXXXXX mesh is editable individually. Each R_XXXXX is a road section.\n"
        "6. scenes/overviews/ has rough outline reference scenes for the five boroughs.\n"
        "7. city-index.json contains exact original tile origins and counts (metres).\n\n"
        "IMPORTANT: This is a first-pass EDITABLE GEOGRAPHY project, not the original\n"
        "browser game in another engine. Building geometry is rectangular massing\n"
        "aligned to surveyed bounding boxes; exact original footprint polygons\n"
        "are kept in source-data/building-geodata.bin.gz for future native conversion.\n"
        "Gameplay, vehicles, physics, textures, real terrain and true building shapes\n"
        "still need migration. Do NOT judge visual fidelity against the browser map.\n\n"
        "SOURCE: https://github.com/Universal-Gaming/UGN-Project-Extintion-Map\n"
        "Geography: NYC Open Data and OpenStreetMap contributors (ODbL).\n"
        "Code and metadata credit: original Project: Extinction/Slop New York licenses.\n"
        "See SOURCE-ATTRIBUTION.txt for obligations. Keep attribution when redistributing.\n",
        encoding="utf-8")
    (outdir/"SOURCE-ATTRIBUTION.txt").write_text(
        "Original browser project and source data:\n"
        "https://github.com/Universal-Gaming/UGN-Project-Extintion-Map\n"
        "https://github.com/mrdoob/slop-newyork\n\n"
        "Source simulation code: MIT license; see original source LICENSE files.\n"
        "NYC building footprints/heights, street centerlines, parks and boundaries:\n"
        "NYC Open Data, including https://data.cityofnewyork.us/City-Government/BUILDING/5zhs-2jue\n"
        "Additional geodata: OpenStreetMap contributors (ODbL),\n"
        "https://www.openstreetmap.org/copyright\n"
        "Data licenses continue to apply; do not relabel geographic data as original artwork.\n",
        encoding="utf-8")
    expected=37353
    if total!=expected:
        raise ValueError(f"Source changed: expected {expected} footprints, saw {total}")
    if len(tiles)<5 or sum(t["buildings"] for t in tiles)!=total:
        raise ValueError("Missing building geometry during tile export")
    for t in tiles:
        if not (outdir/t["scene"]).is_file():
            raise ValueError("Missing generated tile scene")
    if "res://"+chosen["scene"] not in (outdir/"scenes"/"main.oscn").read_text():
        raise ValueError("Main scene fails to reference Midtown")
    print(json.dumps({k:v for k,v in manifest.items() if k not in ("tiles","limitations")},indent=2))
    return manifest


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--out",type=Path,default=Path("generated/Project-Extinction-NYC-UGN"))
    parser.add_argument("--zip",type=Path,default=Path("generated/UGN-Project-Extinction-NYC-Preview5.zip"))
    args=parser.parse_args()
    out=args.out.resolve()
    zip_path=args.zip.resolve()
    manifest=export(out)
    zip_path.parent.mkdir(parents=True,exist_ok=True)
    with zipfile.ZipFile(zip_path,"w",compression=zipfile.ZIP_DEFLATED,compresslevel=6) as archive:
        for file in sorted(out.rglob("*")):
            if file.is_file():
                archive.write(file,arcname=str(Path(out.name)/file.relative_to(out)))
    with zipfile.ZipFile(zip_path) as archive:
        bad=archive.testzip()
        if bad:
            raise ValueError("Failed archive CRC: "+bad)
        if not any(x.endswith("/project.orblit") for x in archive.namelist()):
            raise ValueError("Native project file missing from archive")
    print(f"Created {zip_path} ({zip_path.stat().st_size} bytes), "
          f"{manifest['building_massing_nodes']} building nodes in {manifest['tile_scenes']} tiles.")


if __name__=="__main__":
    main()
