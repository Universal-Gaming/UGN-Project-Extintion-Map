# Build 71 geography preview inputs

`../../build71-geography-preview.mjs` assembles the current Build 71 branch into a standalone `world` directory. It performs no network request or deployment. The output directory contains `index.html` directly.

The six pinned Build 71 engine and Manhattan files must match commit `95436037cf12d5327dd29a950e94295f36bd29e7`. Intended geography adapter, land, map, and index changes are copied from the current worktree. Pass the actual commit SHA as `--revision` for a published artifact, or `working-tree` for an uncommitted local check.

## Assemble

```sh
node world/tools/build71-geography-preview.mjs \
  --assets-root /absolute/path/build71-assets \
  --three-root /absolute/path/three-pinned \
  --output /absolute/path/build71-preview \
  --revision working-tree

BUILD71_ASSETS_ROOT=/absolute/path/build71-assets \
  BUILD71_THREE_ROOT=/absolute/path/three-pinned \
  node --test world/tests/ugn-build71-preview-assembly.test.mjs
```

The output must be outside this repository, the asset directory, and the pinned engine checkout. A nonempty output is replaced only if it carries this assembler's ownership marker. Source files are read, never modified. All source checks finish before the staging output is created.

## Pinned engine dependency

`--three-root` must point to a clean checkout of `mrdoob/three.js` at commit `1d3772857eb8970ce24b3757980c5e9d46c0d6ff`, the exact engine revision in Build 71's import map. The checkout needs `build/`, `examples/jsm/`, and `LICENSE`. There is no engine update or renderer code change.

The assembler verifies checkout HEAD, absence of tracked edits, pinned SHA256 values for the four engine build modules and license, and every required addon's bytes against its committed Git blob. It follows the world modules' Three imports and transitive ESM dependencies. The current graph is 22 JavaScript files plus the original MIT license, about 4.3 MB. These exact bytes are copied to `vendor/three/`, and only the fixed CDN prefix in the **assembled** index import map changes to `./vendor/three/`. The source index and all renderer/gameplay files remain untouched.

The preview report records the pinned revision, complete dependency hashes/imports, and both source and assembled index hashes. This makes engine loading independent of CDN availability; optional Google Fonts and live GIS fallback requests remain separate external resources.

## External asset layout

Place these files under the supplied asset directory:

- `baseline-71-clean/js/citywide-streets.json.gz`
- `baseline-71-clean/js/terrain/nyc-dem.json`
- `baseline-71-clean/js/terrain/nyc-dem.f32.gz`
- `nyc-v2-artifacts/nyc-v2-bronx/manifest.json` and its referenced gzip tiles
- `nyc-v2-artifacts/nyc-v2-queens/manifest.json` and its referenced gzip tiles
- `nyc-v2-artifacts/nyc-v2-staten/manifest.json` and its referenced gzip tiles
- `nyc-v2-artifacts/nyc-v2-brooklyn/manifest.json` and its referenced gzip tiles

`sources.json` pins their source URLs, GitHub artifact IDs, compressed SHA256 values, original manifests, source counts, and baseline anchors. The four borough archives originate in GitHub Actions run `48761880295`. The original `github-pages` archive from run `48479565999` was unavailable, so the three generated baseline files were recovered from the preserved `baseline-71-clean` live URLs and pinned by content hash. A missing file, HTML substituted for data, modified checksum, mismatched canonical tile bounds, or inconsistent source count fails assembly.

## Missing-height recovery

`missing-height-footprints.geojson` preserves all 105 source features omitted from the measured-height lists in the original tile archives. `missing-height-footprints.metadata.json` records the official NYC endpoint, FID list, request parameters, recovery time, identity validation, and response/canonical hashes. All returned `HEIGHTROOF` values are zero. The assembly uses `normalizeBuildings` and `ownedTileData`; it never assigns a replacement height.

There are 101 recovered footprints whose canonical owner is in the 183 packaged tiles. Those are added to `raw.missingHeightFootprints` in 64 tiles. Four owners are outside these bounded clusters. All 105 raw source geometries and an owner index remain in the output supplement under `js/survey-tiles/`.

To requery the exact recorded IDs without changing the pinned inputs:

```sh
python world/tools/data/build71-geography/fetch-missing-height-footprints.py \
  --artifacts /absolute/path/build71-assets/nyc-v2-artifacts \
  --output /absolute/path/separate-recovery
```

The source can change; newly retrieved bytes require deliberate review before changing `sources.json`. Recovery checks source FID, DOITT_ID, and BIN against the original manifests, finite closed polygon geometry, and complete response identity. It does not infer roof height.

## What the report proves

`preview-verification.json` contains source and output hashes, revision, source commit, canonical grid and unique polygon ownership results, per-borough coverage, the 119,135-record citywide street source, and the 1536 × 1536 DEM. The test also reads every assembled tile through the browser's actual offline reader and verifies a deterministic repeated assembly.

Coverage is bounded: 196 requested tiles, 183 generated tiles, 13 confirmed empty tiles, 17,506 measured building polygons, 6,090 clipped street lines, and 105 missing-height source records. The report does not claim complete citywide building coverage, verified terrain seams, browser appearance, movement, or gameplay. Those require separate observation.
