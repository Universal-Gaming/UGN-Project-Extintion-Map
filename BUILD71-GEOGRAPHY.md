# Build 71 NYC geography preview

This development branch starts at the exact user-tested Build 71 source,
`95436037cf12d5327dd29a950e94295f36bd29e7`.
The original main entry, renderer configuration, controls, lighting, Manhattan
geometry and baseline building data remain unchanged. No production Pages
deployment is part of this workflow.

## What changes

The outer-borough land now uses all 81 polygons and 74,880 non-closing vertices
from the checked-in NYC DCP borough source. The previous runtime registered 29
of these polygons. Small islands are retained, including Pralls, Hoffman and
Swinburne. The existing shared NYC world transform is used for every borough;
there are no independently shifted or rescaled boroughs.

The Build 71 survey loader first reads integrity-checked local data, then uses
its existing live survey path when a tile is not packaged. Explicit corrupt,
failed or empty records remain errors. A neutral land-only surface covers the
procedural street material where real surveys attach. Surveyed street ribbons
and measured building polygons remain in the original coordinate frame.

Offline named starts now participate immediately in neighboring tile streaming.
They use the same deterministic building ownership as continuously streamed
tiles, avoiding duplicate initial geometry and the former 450-metre loading gap.

The package contains 183 detailed geographic cells: Brooklyn 49, Queens 49,
Bronx 49 and Staten Island 36. Together these have 17,506 measured building
records and 6,090 clipped street polylines. These are four bounded survey areas,
not complete citywide building coverage. All 119,135 original citywide navigation
street records and the complete 1536-by-1536 baseline DEM are also included.

All 105 omitted zero-height source footprints were recovered with exact FID,
DOITT_ID and BIN matches. Their raw source geometry is preserved. Of these, 101
belong to packaged cells and appear as ground outlines; four belong to adjacent
cells outside the packaged clusters. No fabricated height or building volume is
assigned to these records.

## Reproduce the preview

Run from the repository root with Node 22+, Python 3, authenticated GitHub CLI
access to the pinned Actions artifacts, and a clean Three.js checkout at
`1d3772857eb8970ce24b3757980c5e9d46c0d6ff` in `../three-pinned`:

```sh
python3 world/tools/fetch-build71-preview-assets.py --output ../build71-assets
node world/tools/build-outer-borough-geodata.mjs --check
node --test world/tests/*.test.cjs world/tests/tools/geodata.test.mjs
BUILD71_ASSETS_ROOT=../build71-assets BUILD71_THREE_ROOT=../three-pinned node --test world/tests/ugn-build71-preview-assembly.test.mjs
node world/tools/build71-geography-preview.mjs --assets-root ../build71-assets --three-root ../three-pinned --output ../build71-preview/world --revision "$(git rev-parse HEAD)"
cp geography-preview.html ../build71-preview/index.html
python3 -m http.server 8765 --directory ../build71-preview
```

The assembler validates pinned source hashes, immutable Build 71 anchors, every
tile ID and geographic bound, compressed and decompressed integrity, polygon
ownership, source counts, street data and all DEM samples before writing. It
emits `world/preview-verification.json`, including coverage limitations and an
inventory of file hashes. It refuses to replace unrelated output directories.

The preview includes the exact pinned Three.js dependency files and their MIT
license. Its import map uses those local copies, removing the CDN requirement
without changing the engine version or the baseline renderer code.

The dedicated workflow publishes a downloadable bundle and a new immutable
`preview/build71-geography-<source revision>` branch. It does not update main,
the source development branch, the current Pages site or historical archives.
The preview URL is pinned to the generated commit and is recorded in
`preview-link.json`.

## Acceptance and remaining work

Data and source checks do not prove visual quality or gameplay. Open the preview
in a WebGPU-capable browser, inspect the four neighborhood starts, travel across
tile boundaries and compare the full map with the recorded city outlines.
Keep evidence of the actual rendered viewport, position changes and GPU errors.

Full-city architectural accuracy, bridges and elevated roads, the edges of the
survey terrain patches and detailed coverage outside the packaged areas remain
separate work. The preserved Build 71 is available for direct comparison.

Source references and checksums are in
`world/tools/data/build71-geography/sources.json`,
`world/tools/data/build71-geography/missing-height-footprints.metadata.json`,
and the generated `world/js/outer-borough-geodata.mjs` provenance header.
