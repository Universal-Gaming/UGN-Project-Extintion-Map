# Project: Extinction — UGN

A WebGPU New York City world explorer developed by Universal Gaming Network, based on the MIT-licensed Slop New York engine. The geographical scope is all five NYC boroughs; detailed street-level coverage is still under development.

## Release channels — do not replace the working edition

| Edition | Source revision | Status | Launch |
| --- | --- | --- | --- |
| **Build #71 — Working Edition** | `95436037cf12d5327dd29a950e94295f36bd29e7` | User-confirmed playable on Firefox / RTX 4060 | [Play Build 71](https://universal-gaming.github.io/UGN-Project-Extintion-Map/baseline-71/) |
| **Build #72 — Debug Edition** | `7fe8d03a6cd51e24fed8d9335b5e76ca143d5221` | Diagnostic baseline; reliable gameplay not confirmed | [Build 72](https://universal-gaming.github.io/UGN-Project-Extintion-Map/baseline-72/) |
| Build #71 — Clean backup | Same source as #71 | Unmodified runtime and HTML | [Clean backup](https://universal-gaming.github.io/UGN-Project-Extintion-Map/baseline-71-clean/) |
| Development preview | Latest main | Experimental; not a stable release | [Preview](https://universal-gaming.github.io/UGN-Project-Extintion-Map/preview/) |

The normal [Play link](https://universal-gaming.github.io/UGN-Project-Extintion-Map/world/) remains pinned to Build #71. Edition numbers identify the source snapshots, not the latest GitHub Actions deployment run number.

## Verified Build #71 baseline

User-provided diagnostic report, December 9, 2026: Firefox 162 on Windows, NVIDIA RTX 4060 Laptop GPU, WebGPU core features available, viewport 3399 × 1307. The report records all 619 shader batches completed at 19.895 seconds, first-frame GPU wait beginning at 20.275 seconds, and the original loading overlay dismissed at 20.756 seconds. The user confirmed gameplay; this is not a universal hardware benchmark.

The passive DEBUG button on Build #71 reads loading progress and captures browser errors without modifying the game renderer. Use it to copy or download diagnostic JSON. No automatic upload of reports is performed.

## Build #132 — Firefox-validated development checkpoint

Source revision: `47668fc68fa7453d52cc3d3cad27f27f67222e4c`. [Launch archived checkpoint](https://universal-gaming.github.io/UGN-Project-Extintion-Map/preview-47668fc68fa7453d52cc3d3cad27f27f67222e4c/?graphics=high&debug=1). User report: Firefox 162 / Windows, RTX 4060 Laptop GPU, 3399 × 1307, high graphics; executing revision matched release. Renderer ready at 14.077 s, 165 shader builders, 51,692 concrete float literals, zero reported GPU errors through the report at 263.763 s. First synchronous render was 8.087 s; heartbeat gap was 8.203 s. This confirms successful startup diagnostics on that hardware, not controlled gameplay/FPS or universal compatibility. Hosted Chromium and WebKit failed with device-instance/popErrorScope errors; Windows Firefox and Edge runners had no usable GPU adapter. Build #71 remains the Working Edition. Keep the concrete-float workaround and revision-specific module paths. Build #132's deployed directory is preserved from its Pages artifact (run 48493530402); the archive must remain available for future deployments. 

## Build #133 — Firefox startup-validated checkpoint

Revision `68fa514639bfcbca1c208bff773b576357ffe89f`, [archived preview](https://universal-gaming.github.io/UGN-Project-Extintion-Map/preview-68fa514639bfcbca1c208bff773b576357ffe89f/?graphics=high&debug=1), Pages artifact run 48494676527. Both user reports match the executing revision, high graphics, Firefox 162 / Windows, 3399 × 1307. Default: 20.587 s startup, 12.798 s heartbeat stall, 165 builders and 51,692 corrected literals. Staged: 19.751 s startup, 9.303 s heartbeat stall, 159 builders and 49,674 corrected literals, 96 jobs in 4.854 s. Both reported zero GPU errors. Individual observations, not controlled benchmarks or proof of sustained gameplay; staged remains optional. 45 geographic tiles generated successfully (9 per borough), 3,300 building records and 1,671 street records including overlaps. 257/257 unit tests passed; hosted gameplay tests failed (device instance errors / unavailable adapters). Build #71 remains the Working Edition. Preserve #132 and #133 exact deployed preview directories.

## Build #134 — Firefox performance and GIS-streaming checkpoint

Revision `0ffa1e5aab81e36af71d99ffb7c361254934f310`, [archived preview](https://universal-gaming.github.io/UGN-Project-Extintion-Map/preview-0ffa1e5aab81e36af71d99ffb7c361254934f310/?graphics=high&debug=1), Pages artifact run 48498433582. Three user reports on Firefox 162 / Windows / RTX 4060 Laptop GPU, viewport 3399 × 1307, high graphics, matching executing revision, zero reported GPU errors. Measurements are individual sessions, not controlled comparisons.

| Session | Startup | Heartbeat stall | FPS (600 submitted intervals) | Frame p50/p95/p99 | CPU render p50/p95/p99 | Draws / triangles (last frame) | Renderer tracked bytes |
|---|---:|---:|---:|---|---|---|---:|
| Manhattan lazy | 12.702 s | 7.177 s | 36.562 | 30/40/49.98 ms | 24/28/30 ms | 887 / 3,668,785 | 602930340 |
| Manhattan staged | 20.840 s | 10.796 s | 36.832 | 30/40/50 ms | 22/26/28 ms | 1192 / 4,647,734 | 609323234 |
| Brooklyn lazy | 13.104 s | 7.503 s | 56.390 | 10/40/40 ms | 7/17/18 ms | 210 / 1,001,989 | 630292389 |

Manhattan reports had zero active survey tiles by design. Brooklyn had nine resident prebuilt tiles, 25 successful attachments, 16 evictions, zero failed/deferred/discarded requests, 32,693,736 estimated resident tile bytes against a 201,326,592-byte budget, latest tile 64 ms. Terrain ready; report position y=0.25 m while sampled terrain was 17.599 m, exposing the sea-level helicopter floor bug. CPU render metrics are main-thread render submission duration, not GPU execution time; resource bytes are renderer estimates, not VRAM. The rolling frame window and cumulative skipped-callback counters have different scopes. All three reports retain the WGSL workaround: 150/48,289, 170/51,702 and 95/30,420 builders/literals respectively.

118 populated tiles and seven empty cells generated; 10,712 building records and 4,495 street records including overlaps. 259/259 regression tests passed; hosted browser gameplay jobs failed. User evidence validates startup, foreground rendering and Brooklyn tile lifecycle on this machine; not universal compatibility. Keep lazy default, preserve the exact #134 archive along with #132/#133, and do not promote over #71.

## Engineering reference

Read [WebGPU engineering reference](docs/WEBGPU-ENGINEERING.md) before changing rendering, loading, GIS streaming, or graphics budgets. It records the official standards, pinned engine and upstream techniques, verified baseline evidence, known failures, and required release gates.

## Development and release policy

- Keep Build #71's renderer, lighting, loading sequence, game data and physics pinned. Preserve the clean backup.
- Use Build #72 for diagnostics and the separate preview for experimental rendering and geographical improvements.
- Preserve the full five-borough map extent and WebGPU as the primary renderer.
- Compare cold and warm startup, visible gameplay, input/movement, frame rate, GPU errors, and geographical streaming against #71 before proposing a release.
- Never treat a successful website deployment or unit test suite as proof of playable rendering.
- Do not promote a new edition to the working channel without successful gameplay verification and user confirmation.

## Attribution

Original engine: [Slop New York](https://github.com/mrdoob/slop-newyork), MIT license. See [engine README](world/README.md), [license](world/LICENSE), and [upstream attribution](world/UGN-UPSTREAM.txt). Geographic sources include NYC Open Data, OpenStreetMap contributors, and USGS 3DEP; their respective data terms apply.
