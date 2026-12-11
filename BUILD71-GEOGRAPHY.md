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

### Street and atlas correction after the phone-confirmed preview

NYC's [official Centerline schema](https://data.cityofnewyork.us/api/views/exjm-f27b/files/cba8af99-6cd5-49fd-9019-b4a6c2d9dff7?download=true&filename=Centerline.pdf)
defines endpoint grade code **13 as at grade**. The survey renderer previously
expected zero, so none of the 6,090 packaged street records passed its elevation
filter. The corrected filter accepts documented surface-road types with two
explicit at-grade endpoints and valid widths. It restores **4,886 clipped road
records representing 3,799 distinct source IDs** to
the eligible 3D survey-road set. Clipped records can share a source ID across
tiles; 4,886 is not a count of unique streets. Elevated, underground, unknown
grade, and non-road features are not flattened into ground roads. Signal
placement uses the same eligibility rule.

The full-map atlas now fits the measured extents of all five boroughs and the
retained small islands instead of the larger helicopter travel rectangle.
View All, wheel zoom, zoom buttons, and street search share a viewport-aware
zoom floor so short phone displays can contain the entire city. The atlas no
longer fills coastal water with the 3D horizon's rectangular Nassau and
Westchester scenery. The horizon in the 3D world is unchanged.

CSCL road type 14 denotes a ferry route. The atlas excludes the source's 421
ferry-route records from road strokes, labels, and street search, leaving
118,714 displayed records from the unchanged 119,135-record navigation source.
Actual streets named Ferry St remain eligible; bridges and tunnels remain in
the atlas. This atlas filter is separate from the stricter 3D surface-road
filter.

At that checkpoint these corrections applied to the atlas and the original
streamed survey tiles. The measured street source was prepared but had not yet
been connected beyond those detailed areas. The following stage extends that
coverage while retaining the phone-confirmed entry, renderer, controls and
Manhattan geometry.

### Streamed measured streets beyond the four detailed areas

The new package adds **6,565 street-only cells**, alongside all **183 detailed
building cells**, for **6,748 available cells**. The unchanged nearby streamer
keeps at most nine active cells and one load in flight. It draws this extension
only on the existing eligible outer-borough and upper-Manhattan survey land;
the protected central Manhattan world and runtime anchors remain unchanged.

The source is the previously prepared, checksum-verified CSCL snapshot. It
contains 96,678 eligible street records with recorded widths and two documented
at-grade endpoints. Partitioning retains all 196,431 nonzero source segments in
6,715 centerline cells, with 3,458 zero-length consecutive duplicate segments
accounted separately. Thirty-two additional cells preserve road width across
tile edges, making 6,747 source candidates. Existing detailed cells take precedence in 182 overlapping
cells; another detailed cell has no eligible citywide road candidate. The
additional cells retain 130,395 canonical centerline pieces and 136,582
width-support line records representing 93,390 distinct source IDs. Clipped
records are not a count of unique streets or new buildings.

Every output cell has compressed and decoded size limits and a pinned SHA256,
and is read through the existing integrity-checking offline reader. Explicit
empty/error outcomes of the original detailed dataset remain authoritative.
Source integrity failure cannot silently select a different live dataset.

Street-only cells contain **no building survey**. They cover the generated
street material and hide generic building instances within their attached
outer-borough area, restoring those instances on disposal. They supply the
recorded pavement widths, sidewalks and markings, without generated sign
textures/furniture or an external signal request. The status badge explicitly
says building surveys are pending. The original detailed cells keep their
measured buildings and decorations.

Road surfaces and ground queries share the actual retained ground triangles,
including the renderer's Float32 coordinates. Clipping road ribbons to those
triangles prevents the independently sampled DEM from putting pavement beneath
the displayed ground on hills. A pinned E 175 Street fixture reproduces the
earlier greater-than-one-metre burial and verifies the corrected production
geometry.

Canonical centerlines remain the audit geometry. Separate `surfaceStreets`
retain source geometry inside a measured half-width plus 1.8-metre sidewalk
buffer, allowing neighboring cells to draw the full width at a shared edge.
They never extend a real source endpoint. Exact terrain-triangle clipping owns
the displayed area; regression tests cover diagonal crossings and roads parallel
to a tile border without missing or duplicated paved area. Coastline exclusion
still uses the existing land mask and sampled ground grid, so this does not
certify every narrow inlet against exact polygon intersections.

The terrain and coastline checks do not establish finished architecture or
complete street engineering. Bridge/tunnel geometry, construction status,
continuous surveyed road elevations and realistic building facades remain
unfinished. Generated distant scenery remains beyond the nearby streaming
window. Street-only cells take priority over live building queries in this
stage; future building enrichment is separate work.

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

The user confirmed that the corrected preview starts successfully on the phone.
The active work is geographic accuracy: inspect the four neighborhood starts,
travel across tile boundaries and compare the full map with the recorded city
outlines. The startup report does not establish frame rate, camera-movement
results, or complete citywide geographic accuracy.

Full-city architectural accuracy, bridges and elevated roads, the edges of the
survey terrain patches and detailed coverage outside the packaged areas remain
separate work. The preserved Build 71 is available for direct comparison.

Source references and checksums are in
`world/tools/data/build71-geography/sources.json`,
`world/tools/data/build71-geography/missing-height-footprints.metadata.json`,
and the generated `world/js/outer-borough-geodata.mjs` provenance header.

## Verification recorded on December 11, 2026

### Street-only extension validation

The final local gate passes **308 source/behavior tests and four complete-asset
assembly tests: 312 total, zero failures and zero skips**. The complete-asset
test reads every one of the 6,748 assembled cells through the actual offline
reader, checks detailed-building preservation and street-only identities, and
repeats assembly to compare deterministic output hashes. The DCP outline source
check and diff/whitespace check pass.

Actual browser evidence is recorded in
[`road-validation/evidence-summary.json`](world/tools/data/build71-geography/road-validation/evidence-summary.json).
The production road geometry, actual coastline mask and actual DEM rendered in
the pinned Three.js WebGPU engine in two nine-cell areas: E 175 Street in the
Bronx (340 canonical street records) and Flushing in Queens (194). Each produced
two different camera views with zero device-loss events, GPU errors, page errors
or external requests. Same-camera images show the demonstrated hill burial and
tile-boundary wedges corrected. The report contains screenshots, source hashes
and the scope of this visual review.

This is **component rendering**, using an offscreen GPU target and pixel
readback. A single bounded full-game attempt reached shader preparation, then
headless Chromium failed to allocate its WebGPU swapchain backing and reported
device loss. Its protected entry and engine match the final package, but it ran
before the last road-only fixes. No full-game frame, movement result, mobile FPS
or phone acceptance is claimed for this new revision. The user's earlier working
preview remains the device-confirmed checkpoint below.

`world/tools/verify-road-preview.mjs` reproduces the browser probes with the
assembled world supplied through `PREVIEW_ROOT`, a separate output directory
through `PREVIEW_EVIDENCE`, and installed Playwright/Chromium modules supplied
through `PREVIEW_PLAYWRIGHT_MODULE` and `PREVIEW_CHROMIUM_MODULE` when they are not
on the normal module path. Use `component <label> <longitude> <latitude>` to
inspect geometry, or `smoke <label>` for one bounded full-game attempt. These
optional browser dependencies are separate from the game and its pinned engine.

### User-confirmed street and atlas revision

The user tested preview `fa361484b59ee83ad7abd85fc142a863085ae96a`, generated
from source `9edca6901ebd61b9be55d14f8b35ee7683fe8259`, and reported:
"Okay, tested it. It seems to be working fine." The subsequently supplied phone
screenshot shows the full-city navigation map. This confirmation applies to that
published checkpoint. It does not establish measured frame rate or acceptance
of the newer street-only extension above. The working preview remains available
at its immutable commit.

### User-confirmed corrected startup

On December 11, 2026, the user explicitly confirmed that the **new corrected
preview `f44398d14157463d639b6d64c8e1912d3e3bd526` works on the phone**: "I tested it, it works."
Its source commit is `838eb2afae1ea85a6b31c5dd89a34bc7aee0cf17`.
This records user-confirmed startup success for the new preview. It does not
claim measured frame rate, verified camera movement, or correct citywide map
geometry.

The device-loss report applied to the earlier packaged preview
`aaee7a5a02952ad0d1024a93872f04f16be7fcd0`, including its reduced-graphics mode.
The original Build 71 worked on that same phone throughout. The new successful
phone test supersedes the earlier pending-startup status; geographic correction
remains the current task.

The local software-GPU results below have a separate scope and do not overturn
the user's successful test of the corrected preview.

### Phone-confirmed startup revision and checks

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

Validation of the phone-confirmed startup revision passed **277 source/behavior tests and 4 complete-asset
assembly tests**, for **281 passes, zero failures, and zero skipped tests**.
Outline-generation and diff checks also passed. The assembly suite verifies all
183 tiles through the actual offline reader, startup provenance and tamper
rejection, the packaged helper/preload, exact engine dependencies, and source
preservation.

The recorded lighting measurements reduced representative storefront shader
source from **524,895 to 42,077 bytes**, and physical-material shader source from
**948,430 to 71,662 bytes**. These measurements show smaller generated shader
source. They are compilation-size measurements; the user's subsequent phone test
separately confirms that the corrected preview starts successfully.

The latest bounded normal-profile comparison encountered the same native
`SharedImageBackingFactory` swapchain-allocation error before the first city
frame in both exact Build 71 and the candidate, at approximately 10 and 11
seconds. No explicit application destroy or WGSL error was recorded in that
comparison. That local graphics environment could not evaluate the user's phone;
the subsequent phone test confirmed successful startup of the corrected preview.

### Atlas validation for the subsequent geography correction

The complete geography-correction validation passes **287 source/behavior tests
and 4 complete-asset assembly tests: 291 passes, zero failures, and zero skipped
tests**. Outline generation and diff checks also pass. These checks include the
road-eligibility regression and preserve the phone-confirmed startup hashes.

The existing and new atlas tests pass **20 of 20**, with no failures or skipped
tests. They check every retained coastline vertex after View All at 320 × 180,
360 × 640, and 844 × 210 CSS pixels; consistent outward zoom; the measured
extents of Hylan Boulevard in street search; retained islands; water previously
covered by horizon scenery; and ferry-route exclusion without removing Ferry St.

A real browser rendered the production Canvas2D atlas with the full packaged
citywide street source before and after the correction at 320 × 180 and
360 × 640. The capture recorded no page errors. The captured corrected source
SHA256, `2ee960fafe93c7e69a46e36432cbc6ccfc60e62521ac62091f28398f02e61383`,
matches the reviewed `world/js/nyc-map.js` exactly. The corrected images show the
complete city within those viewports. The portrait overview is included at
`world/css/geography-overview.png` and linked from the preview landing page.
This is actual atlas-rendering evidence;
it does not verify the 3D city, vehicle movement, or the subsequent road change
on the user's phone. The user's earlier successful phone test applies to the
published startup revision identified above.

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
attempt. Those earlier local 3D attempts did not produce a valid city frame or
camera-movement confirmation. The later Canvas2D atlas evidence has the separate
scope described above. Continue geography acceptance using the actual preserved foundation;
do not count canvas existence, exported image files or a green packaging job as
successful visual/gameplay verification.
