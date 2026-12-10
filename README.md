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

## Build #136 — Firefox hardware checkpoint

Revision `21ffaee746e508d10adcfeab7a1a5b45a7d76e1d`, [archived preview](https://universal-gaming.github.io/UGN-Project-Extintion-Map/preview-21ffaee746e508d10adcfeab7a1a5b45a7d76e1d/?graphics=high&debug=1), workflow 48501068811. All four user diagnostics match the executing revision: Firefox 162 / Windows / RTX 4060 Laptop GPU, 3399 × 1307, high graphics, lazy warmup, zero reported GPU errors. All FPS values are 600-frame rolling averages.

| Session | Startup s | Stall s | FPS | Frame p50/p95/p99 ms | CPU p50/p95/p99 ms | Last-frame draws / triangles | Renderer bytes |
|---|---:|---:|---:|---|---|---|---:|
| Control helicopter | 19.581 | 13.250 | 71.598 | 10/20/20.02 | 5/7/10 | 121 / 685363 | 598415352 |
| Wide batching car | 13.656 | 8.559 | 37.593 | 30/40/40.02 | 17/19/20 | 1214 / 4965122 | 596217384 |
| Compact shadows car | 18.670 | 13.904 | 33.333 | 30/40.02/50 | 21/24/27 | 1674 / 5028640 | 588694648 |
| Brooklyn helicopter | 10.362 | 5.019 | 50.504 | 10/40/60 | 5/21/34 | 97 / 232570 | 621644373 |

Control ended at (-3870.813, 0.25, -1593.553), wide at (-0.522, 0, 1024.726), compact at (615.025, 0, 474.984), Brooklyn at (4305.076, 40.398656, 9788.467). Different locations/modes invalidate a batching or shadow winner. Highest measured session average 71.60 FPS, not instantaneous peak. Brooklyn ground 40.148599 m, clearance 0.250057 m validates terrain correction in that sample. Streaming: 77 requests, 74 attachments, 71 evictions, 2 empty-cell failures, 1 in flight, 3 active live tiles, 3251592 estimated bytes, latest preparation 29 ms, maximum submitted-frame interval 570 ms. WGSL builders/literals 161/48927 for first three, 95/30420 for Brooklyn. 226 populated tiles and 19 empty cells; 21579 building and 7748 street records (overlap possible). 262/262 regression tests; hosted Chromium/WebKit failed with device errors; Windows runners had no adapters. No universal gameplay verification or release promotion.

## Build #138 — Fixed-camera and Brooklyn checkpoint

Revision `ddafa7d1e47f5751aa80c3e4019f82b29cd7c6f1`, [archived preview](https://universal-gaming.github.io/UGN-Project-Extintion-Map/preview-ddafa7d1e47f5751aa80c3e4019f82b29cd7c6f1/?graphics=high&debug=1), workflow 48519774490. Four matching revision reports on Firefox 162 / Windows / RTX 4060 Laptop GPU, 3399 × 1307, high graphics, lazy warmup. All have zero reported GPU errors. Midtown camera position (-11.02, 2.4985060973187303, 186.4325967519516), look (-11.02, 3.32, 176.95), person at (-11.02, 0.22, 182.15) identical across first three reports; traffic remains dynamic. FPS values are rolling 600-frame averages, not universal results.

| Session | Startup s | Heartbeat gap s | FPS | Frame p50/p95/p99/max ms | CPU p50/p95/p99 ms | Last-frame draws / triangles | Renderer bytes |
|---|---:|---:|---:|---|---|---|---:|
| Control 1000/500 | 20.329 | 14.030 | 42.164 | 30/40/40.02/50 | 16/18/23 | 1408 / 5067969 | 510827032 |
| Wide 1500/500 | 19.708 | 14.736 | 45.214 | 30/30.02/40/50 | 16/17/22 | 1328 / 5084304 | 510885832 |
| Compact 1000/250 | 20.616 | 14.507 | 34.601 | 30/40/170/210.02 | 19/21/25 | 1507 / 4947425 | 510095752 |
| Brooklyn helicopter | 10.014 | 4.174 | 66.665 | 10/20/50/219.98 | 5/6/10 | 87 / 195772 | 584188729 |

Wide batching improved this one fixed-camera FPS comparison by 7.23%, with 5.68% fewer last-frame draws, but needs repeat and moving tests. Keep default 1000 m static batches, 500 m shadow cells; wide remains opt-in. Brooklyn ended at (5116.953421, 252.724159, 9106.809973), sampled ground 49.766727 m. 70 requests and attachments, 61 evictions, 9 resident live tiles, zero failed/deferred/discarded/empty requests, 22935912 estimated bytes against 201326592 budget, last preparation 580 ms. Known-empty cache not exercised. Compared to #136 Brooklyn, observed max interval 220 vs 570 ms and FPS 66.67 vs 50.50, but flight paths and altitude differ. WGSL builders/literals 173/52960 Midtown, 95/30420 Brooklyn. 356 populated, 42 empty, 1 unrenderable cell; 34923 building and 11020 street records including overlaps; 264/264 unit tests. Deployment and archive checks passed; hosted gameplay jobs failed. Preserve exact #138 archive and all earlier checkpoints. Do not promote over #71.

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
