# Build 71 geography preview inputs

`../../build71-geography-preview.mjs` assembles the current Build 71 branch into a standalone `world` directory. It performs no network request or deployment. The output directory contains `index.html` directly.

The six original Build 71 file hashes remain recorded against commit `95436037cf12d5327dd29a950e94295f36bd29e7`. Five runtime files must still match those original bytes. The main entry has a separately recorded startup compatibility delta, reconstructed and verified against the immutable original as described below. Intended geography adapter, land, map, and index changes are copied from the current worktree. Pass the actual commit SHA as `--revision` for a published artifact, or `working-tree` for an uncommitted local check.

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

`--three-root` must point to a clean checkout of `mrdoob/three.js` at commit `1d3772857eb8970ce24b3757980c5e9d46c0d6ff`, the exact engine revision in Build 71's import map. The checkout needs `build/`, `examples/jsm/`, and `LICENSE`. The engine version and vendored source bytes are unchanged. Explicit startup compatibility changes to the application's main entry and its WGSL helper are recorded separately.

The assembler verifies checkout HEAD, absence of tracked edits, pinned SHA256 values for the four engine build modules and license, and every required addon's bytes against its committed Git blob. It follows the world modules' Three imports and transitive ESM dependencies. The current graph is 22 JavaScript files plus the original MIT license, about 4.3 MB. These exact bytes are copied to `vendor/three/`, and only the fixed CDN prefix in the **assembled** index import map changes to `./vendor/three/`. Vendoring does not modify the source index or application modules.

The preview report records the pinned revision, complete dependency hashes/imports, and both source and assembled index hashes. This makes engine loading independent of CDN availability; optional Google Fonts and live GIS fallback requests remain separate external resources.

## Explicit startup compatibility

`baseline/main.js` is the exact 44,104-byte main entry retrieved from Build 71 commit `95436037cf12d5327dd29a950e94295f36bd29e7`. Its SHA256 remains `dbef4558c824d66b80236d0cf8027f3ca29abf9f81353d38b5043733ca748cd3`; the original anchor in `sources.json` is not replaced with a new hash.

`startup-compatibility.json` identifies only `js/main.js` as the exception. It pins the source commit and baseline snapshot, corrected main bytes, the explicit ordered `before`/`after` edits, and the sole approved helper `js/ugn-wgsl-floats.mjs`. Each original fragment must match exactly once, and applying all recorded edits to the verified original must reproduce the entire current main entry byte for byte. The delta, corrected main, and helper hashes must also match. A manifest marked unfinalized, a different target, extra/missing helpers, changed source bytes, ambiguous edits, or a changed original anchor fails assembly.

The five other anchors retain their original strict checks: Manhattan geographic data, baseline building payload, building renderer, controls, and vehicle physics. This is an explicit startup compatibility exception, not a general allowance to modify protected files.

The original Build 71 worked on the same phone where the earlier isolated preview `aaee7a5a02952ad0d1024a93872f04f16be7fcd0` lost its graphics device during first-frame preparation, including in reduced graphics. The user subsequently confirmed on December 11, 2026 that the new corrected preview `f44398d14157463d639b6d64c8e1912d3e3bd526`, from source `838eb2afae1ea85a6b31c5dd89a34bc7aee0cf17`, works on that phone. This is user-confirmed startup success; it does not establish measured frame rate, camera-movement results, or citywide geographic accuracy.

Output `provenance/build71-main.js` preserves the original main entry, and `provenance/startup-compatibility.json` preserves the exact reviewed delta. The report separates `base71SourceFiles`, the five `protectedBuild71Files`, and `startupCompatibility`; it does not label the corrected main as unchanged. The provenance test rejects source tampering even when someone updates the corrected-main hash without providing a matching delta. Startup behavior still needs its separate runtime tests and actual browser observation.

The current finalized record contains 9 unique-context edits and pins corrected main SHA256 `e3eaca8084da0f432c47bc1a869dd6a463658236929a757b1cc81751fa9c34a7` plus helper SHA256 `39670b37a109123017fabc36f7eaa1726c2378694aa1b3a98d23f69fe515fa36`. For that phone-confirmed startup revision, the full source suite passed 277 tests, and the asset/provenance assembly suite passed 4 tests, with no failures or skips. The landing package defaults to the normal graphics profile for all five starts and keeps reduced graphics optional. The user's successful phone startup confirmation is recorded separately from these source/package checks. The subsequent geography corrections leave this startup entry and its recorded hashes unchanged.

## Subsequent street and atlas corrections

The [official NYC Centerline schema](https://data.cityofnewyork.us/api/views/exjm-f27b/files/cba8af99-6cd5-49fd-9019-b4a6c2d9dff7?download=true&filename=Centerline.pdf) defines `FRM_LVL_CO` and `TO_LVL_CO` value 13 as at grade. The old survey-rendering predicate incorrectly required zero and rejected every packaged street record. The shared `nyc-street-types.mjs` predicate now requires two explicit grade-13 endpoints, an eligible surface-road type, and a width of 2–80 metres; signal candidates use the same rule. Of 6,090 clipped source records in the 183 tiles, 4,886 records now qualify, representing 3,799 distinct source IDs. Tile clipping can produce several records for one source feature. These are restored rendering candidates, not a claim that every road has been visually inspected.

The Canvas2D atlas fits the actual borough and island extents with a common viewport-aware zoom floor, including phone landscape displays and long-street searches. Rectangular 3D horizon scenery is no longer drawn as map land. Ferry route type 14 is omitted from atlas road strokes, labels, and search: 421 records are excluded and 118,714 remain. The immutable navigation source still contains all 119,135 records. Physical roads named Ferry St, bridges, and tunnels remain in the atlas.

The atlas suite passes 20 tests with no failures or skips, including every coastline vertex at 320 × 180, 360 × 640, and 844 × 210. Actual browser Canvas2D before/after captures at the first two sizes recorded no page errors and used corrected atlas SHA256 `2ee960fafe93c7e69a46e36432cbc6ccfc60e62521ac62091f28398f02e61383`, identical to the reviewed source. This evidence is limited to the atlas. It does not establish 3D gameplay or phone acceptance of the subsequent street correction.

The complete current geography validation passes 287 source/behavior tests and 4 complete-asset assembly tests, totaling 291 passes with zero failures or skips. Outline generation and diff checks also pass. The actual portrait atlas capture is included as `world/css/geography-overview.png` and linked from the preview landing page.

At the street/atlas checkpoint the citywide measured-road input was prepared but not integrated. The subsequent street-only extension described below uses that same source, while detailed building coverage remains bounded to the four packaged clusters. The phone-confirmed startup and protected runtime anchors are preserved.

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

The detailed building input remains bounded: 196 requested cells, 183 generated cells, 13 confirmed empty cells, 17,506 measured building polygons, 6,090 clipped street lines, and 105 missing-height source records. The street-only extension below is counted separately. The report does not claim complete citywide building coverage or verified gameplay. Those require separate observation.

## Preserved citywide road checkpoint

`build-citywide-road-surface.mjs` can fetch the official CSCL service or reuse its
verified local snapshot. The metadata in `citywide-road-source.json` records a
complete 119,135-record source and 96,678 street candidates with recorded width
and at-grade endpoint codes. Two independent local builds produced the same
compressed SHA256. The accepted compact snapshot, accepted/source ID inventories,
retrieval provenance and service metadata are now checked in under
`citywide-road-source/`. The raw 119,135-feature GeoJSON is represented by its
recorded hash and retrieval provenance; it is not included in this directory.
The accepted compact snapshot is sufficient to reproduce every new road cell.

`build-citywide-road-tiles.mjs` verifies the compact snapshot's compressed and
decoded hashes and byte lengths, policy and coordinate frame, then clips all
nonzero lines to the existing canonical grid. It produces 6,715 centerline cells
plus 32 width-only neighboring cells, for 6,747 candidates.
All 196,431 nonzero source segments are retained; 3,458 zero-length consecutive
duplicates are accounted separately. No source segment lies outside the usable
grid. Half-open edge ownership and long-segment clipping prevent tile-boundary
duplication or missing crossing roads.

At source `100bc35dd5155d689d82607db997e04e5d138f09`, the assembler preserved all 183 detailed cells and all explicit empty/error
outcomes before adding 6,565 street-only cells. That checkpoint packaged 6,748 cells total:
6,565 contain only streets, 183 retain the detailed source. The 130,395 added
canonical clipped line records retain their audit ownership. Another 136,582
width-support line records represent 93,390 distinct source IDs, not that many named
streets or buildings. The citywide input includes Manhattan records, but the
runtime continues to select the existing eligible outer-borough and upper-Manhattan survey land. The full-city
navigation dataset is unchanged.

Each new payload declares `coverage: "roads-only"` and
`buildingCoverage: "not-included"`. Zero building records means the building
survey is not supplied, not that the real location contains no buildings.
Detailed cells take precedence. At that checkpoint, street-only cells did not query live building
enrichment; the following building stage adds it. `surfaceStreets` preserves original road geometry
within a width/sidewalk buffer so the renderer can clip full-width ribbons to
each cell's actual ground triangles without border wedges. Pavement and ground
queries use those same retained Float32 triangles to avoid hill burial. The
existing streamer retains its nine-cell limit and
one request at a time. Road-only cells avoid external signal requests and
generated furniture/textures. Their source and packaging counts are recorded in
`provenance/citywide-road-surface.json` and `preview-verification.json`.

Construction status, bridges/tunnels and continuous surveyed road elevations
are not established by the street records. Distant generated scenery persists
outside the nearby streamed region. Full-city buildings remain unfinished.

## Measured building expansion and background loading

The next package preserves all **183 original detailed tile payloads byte for
byte** and upgrades 254 road cells with measured buildings or confirmed building
survey outcomes. Three additional cells contain measured footprints without an
accepted street. The result has **6,751 cells**: 183 original detailed cells,
257 expanded building-survey cells, and 6,311 remaining road-only cells.

The six bounded regions cover Downtown Brooklyn, Long Island City, the South
Bronx, Staten Island's north shore, Flushing, and East 175th Street. Each region
uses a 9 by 9 selection on the same canonical grid; their union has 471 cells.
The pinned source has 45,456 distinct records. After preserving existing cells,
source identities, and canonical ownership, the package adds **27,041 measured
building records and polygons**, for **44,547 total**. It also retains 151 new
unknown-height footprints and keeps 13 permit placeholders separate from
renderable buildings. The existing 105-record missing-height supplement remains
available with its original ownership report.

`build-building-expansion.mjs` retrieves the official archived footprint
service in bounded 150-ID batches, verifies every returned identity, and checks
source editing metadata and every region's ID list again after retrieval.
`building-expansion-source/` contains the compressed GeoJSON, source ID inventory,
service metadata, and checksum provenance. The archived service's last-edit
timestamp is retained: downloading it in 2026 does not establish a 2026 survey.
Assembly performs no network requests and validates both compressed and decoded
hashes before use. `HEIGHTROOF` is converted from feet above ground to metres;
`GROUNDELEV` is preserved separately. No height is invented for unknown records.

Expanded cells declare `coverage: "roads-with-buildings"` with independent
`buildingSource` provenance. Their canonical road and width-support arrays remain
exactly equal to the previous road package. The runtime uses the same retained
terrain triangles for pavement and ground queries. Buildings receive level roofs
and buried foundations to meet local terrain. Muted materials, window patterns,
and foundation details are visual interpretations, not surveyed facade assets.
Window detail is bounded and distributed across the cell; this limit never
truncates measured building volumes.

Other nearby road-only cells use one cancellable, nearest-first building worker.
It requests building records only, independently from road loading. The renderer
constructs the building layer off-scene, then attaches it synchronously and adds
its collision data. Failed, malformed, aborted, and stale requests cannot remove
the roads or attach buildings to a retired cell. Empty successful surveys are
remembered. Automatic retries stop after three failures during a cell's residency.
The nine-active-cell limit is unchanged. Building results use a separate cache
limited to 24 memory entries and 64 persistent entries across preview revisions,
with a seven-day lifetime and integrity validation.

Reproduce the source and assembly checks with the commands above. The full gate
passes **340 source tests and four assembly tests**. The assembly test reads all
6,751 packaged cells through the production integrity-checking reader and checks
deterministic reassembly, ownership, source counts, original geometry, and runtime
anchors. Additional inspection results are retained in `building-validation/`.
The renderer tests load the exact pinned geometry utility with an explicit engine
module URL, matching the browser import map. They also pass against the sparse CI
engine checkout without relying on a package manifest or installed `three` package.
These checks and the offscreen WebGPU component views do not establish phone FPS
or full-gameplay performance. Full-city architectural detail remains unfinished.
