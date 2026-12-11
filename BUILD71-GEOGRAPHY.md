# Build 71 NYC geography preview

This development branch starts at the exact user-tested Build 71 source,
`95436037cf12d5327dd29a950e94295f36bd29e7`.
Controls, vehicle physics, Manhattan geometry and baseline building data retain
their original protected hashes. The preview's main entry has an explicit
startup compatibility delta and one pinned WGSL helper; its original Build 71
source is preserved separately and the complete delta must reconstruct the
corrected main exactly. No production Pages deployment is part of this workflow.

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

The assembler validates pinned source hashes, original Build 71 anchors, the
explicit startup compatibility delta, every
tile ID and geographic bound, compressed and decompressed integrity, polygon
ownership, source counts, street data and all DEM samples before writing. It
emits `world/preview-verification.json`, including coverage limitations and an
inventory of file hashes. It refuses to replace unrelated output directories.

The preview includes the exact pinned Three.js dependency files and their MIT
license. Its import map uses those local copies, removing the CDN requirement
without changing the engine version or vendored engine bytes. Startup behavior
changes are identified separately in
`world/tools/data/build71-geography/startup-compatibility.json`; they are not
represented as an unchanged main entry. The output preserves the original main
at `world/provenance/build71-main.js` and its reconstruction record at
`world/provenance/startup-compatibility.json`.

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

## Verification recorded on December 11, 2026

### Latest user-device comparison

The user reports that the original Build 71 works on the same phone where the
published isolated preview loses its graphics device while preparing the first
frame. Reduced graphics did not resolve the preview failure. This is a reported
regression in the preview on that device, and the preserved Build 71 remains the
working comparison. A corrected startup package still requires acceptance on
that phone.

The software-GPU results below have a separate scope. A SwiftShader stall in both
local test pages does not establish the cause of the phone's preview failure.

### Current startup correction and checks

The corrected main entry installs the existing concrete-WGSL-float helper and
keeps the existing clustered-lighting implementation enabled in both graphics
profiles. Loading completes only after the first GPU completion fence. The
reduced-profile first frame uses scene culling, and graphics failure stops the
render loop and remaining compile/startup work. The failure message offers
reduced graphics only when the current
profile is not already reduced. Normal-profile precompile, rendering, materials,
and the pinned Three engine version are retained.

All five landing-page starts now use the normal graphics profile, as the working
Build 71 does. Reduced graphics is an explicitly optional Manhattan link.

The original main entry remains 44,104 bytes with SHA256
`dbef4558c824d66b80236d0cf8027f3ca29abf9f81353d38b5043733ca748cd3`.
Nine recorded unique-context edits reconstruct the 45,489-byte corrected entry,
SHA256 `e3eaca8084da0f432c47bc1a869dd6a463658236929a757b1cc81751fa9c34a7`.
The 1,042-byte WGSL helper has SHA256
`39670b37a109123017fabc36f7eaa1726c2378694aa1b3a98d23f69fe515fa36`.
The other five original runtime anchors remain exact.

Current local validation passed **277 source/behavior tests and 4 complete-asset
assembly tests**, for **281 passes, zero failures, and zero skipped tests**.
Outline-generation and diff checks also passed. The assembly suite verifies all
183 tiles through the actual offline reader, startup provenance and tamper
rejection, the packaged helper/preload, exact engine dependencies, and source
preservation.

The recorded lighting measurements reduced representative storefront shader
source from **524,895 to 42,077 bytes**, and physical-material shader source from
**948,430 to 71,662 bytes**. These measurements show smaller generated shader
source; they do not establish a rendered frame, resolve the phone's device-loss
cause by themselves, or prove that the corrected preview works on the phone.

The latest bounded normal-profile comparison encountered the same native
`SharedImageBackingFactory` swapchain-allocation error before the first city
frame in both exact Build 71 and the candidate, at approximately 10 and 11
seconds. No explicit application destroy or WGSL error was recorded in that
comparison. This local graphics environment cannot establish phone acceptance;
the user's working original Build 71 on that phone remains the relevant baseline.

### Previously published package and local comparison

Runtime source commit: `bfeb56f6ff810304ab7e83a6a015390effc45d49`.
Packaged preview commit: `aaee7a5a02952ad0d1024a93872f04f16be7fcd0`.
Workflow run `48774898179` passed 268 source/behavior tests and 3 complete-asset
assembly tests, with no skipped tests. The workflow published only its separate
preview branch. Main remained `93f00533055fd78065d04f9bcad18b43373ce799`.

The live preview selection page was opened and its Brooklyn link verified. The
cloud browser reported unavailable WebGPU and could not render the world.
A separate Chromium 158.0.8127.0 environment provided WebGPU through SwiftShader.
Both the corrected preview and exact unchanged Build 71 reached the original
"Preparing shadows and the first frame..." stage and then became unresponsive.
The corrected preview reached that stage in 13 seconds, the unchanged baseline
in 10 seconds. Neither completed its first frame within the bounded attempt.
The baseline had no survey pilot enabled, demonstrating that the added geography
is not required to reproduce this local first-frame symptom. This does not prove
that the exact underlying graphics cause is known or that either map renders
correctly on other hardware.

The corrected preview completed borough, building, DEM, survey, traffic,
controller, culling and UI initialization before the graphics stall. No
application exception or GPU-device-loss event was recorded in either local
attempt. A valid rendered-map screenshot and camera-movement confirmation remain
unverified. Continue geography acceptance using the actual preserved foundation;
do not count canvas existence, exported image files or a green packaging job as
successful visual/gameplay verification.
