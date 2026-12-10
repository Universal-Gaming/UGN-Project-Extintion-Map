# Project: Extinction — WebGPU engineering reference

Research date: 2026-12-09 (user local date). This is a development decision record, not a claim that the entire city is already implemented or every browser has passed.

## Non-negotiable release contract

- Working Edition #71: source 95436037cf12d5327dd29a950e94295f36bd29e7, /world/ and /baseline-71/. Preserve its game files and clean /baseline-71-clean/ backup. Do not promote another build without visible gameplay evidence and user confirmation.
- Debug Edition #72: source 7fe8d03a6cd51e24fed8d9335b5e76ca143d5221, /baseline-72/. Diagnostic experiments only. Latest development preview is /preview/. Do not equate Actions run numbers with edition numbers.
- Maintain all five boroughs, real geography at 1:1 metre scale, WebGPU as primary rendering API, and existing movement modes. Reduce resident detail, not geographical extent. Do not claim WebGL fallback gameplay exists; it requires a separately implemented and tested renderer path.

## Evidence and what went wrong

User's Build 71 passive report: Firefox 162, Windows, RTX 4060 Laptop GPU, 3399 x 1307 viewport, DPR 1, 619/619 shader batches at 19.895 s, GPU wait at 20.275 s, ready event at 20.756 s. Earlier screenshots report 72–76 FPS, not a controlled benchmark. Adapter reports about 2 GiB buffer/storage binding maxima and 16384 texture dimension; these are adapter values, not guaranteed requested-device limits or VRAM. No startup errors in retained report; the 120-entry ring truncates earlier events.

Build 71 defaults to high-quality rendering with clustered lighting, shadow proxies, TSL postprocessing and bounded shader precompilation. The alternate reduced path bypasses clustered lighting, which can expand local-light uniforms. Build 115 logged 245 local lights (191 spot, 54 point); disabling them removed one suspected workload but Chromium still lost its device. WebKit had previously reported >1023 struct members. Build 115 WebKit cold screenshot pixel test passed (99.76% lit, 239 quantized colors), Brooklyn terrain and movement passed, but warm startup hit RangeError offset/length and device loss. Windows hosted Firefox/Edge had no usable adapter. These are distinct failures, not proof of one universal cause. Do not change renderer architecture based solely on software GPU runners. A readiness flag or successful queue promise cannot prove an image is correct.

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

## Standards and actual limits

W3C WebGPU Candidate Recommendation Draft 2026-11-16, sections 3.6.2, 4.2, 5–15 and 25: https://www.w3.org/TR/2026/CRD-webgpu-20261116/ (living URL https://www.w3.org/TR/webgpu/).
MDN overview: https://developer.mozilla.org/en-US/docs/Web/API/WebGPU_API
WebGPU resource hub: https://webgpu.org/
WGSL: https://www.w3.org/TR/WGSL/

Core defaults (not hardware maxima): buffer 256 MiB; storage buffer binding 128 MiB; uniform binding 64 KiB (compatibility 16 KiB); 2D texture 8192 (compatibility 4096); 3D texture 2048; texture array layers 256; color attachments 8 (compatibility 4); color bytes per sample 32; vertex attributes 16; compute workgroup invocations 256 (compatibility 128). Compatibility has zero default vertex-stage storage buffers and storage textures; GPU-driven animation/culling paths cannot be assumed portable. Check the current spec table for each individual resource. No standardized maximum world area or total resident VRAM.

Before allocation, require HTTPS/secure context, navigator.gpu, successful adapter and device creation, and actual GPUDevice limits/features. Optional feature flags include timestamp-query, shader-f16, compression families, indirect-first-instance. Request only necessary features and limits; adapter maximum is not automatically enabled on device. Check texture view dimensions and formats, color attachment totals, buffer sizes and binding ranges, row/offset alignment and usage flags. Buffer offsets and write sizes must obey API rules. Check WGSL compilation info and validation scopes; distinguish validation, OOM and internal errors. Never use invalid resources or hide GPU errors to pass tests.

Pinned Three.js revision: 1d3772857eb8970ce24b3757980c5e9d46c0d6ff (r188dev). Its WebGPUBackend requests compatibility feature level, enables supported known features, and accepts a supplied device. Inspect actual device features, not browser name; compatibility flag follows core-features-and-limits. No uncontrolled CDN/version updates. TSL/node materials and RenderPipeline are the supported rendering path; GLSL ShaderMaterial/onBeforeCompile and classic EffectComposer are not drop-in substitutes. Use the pinned renderer's own APIs, do not bypass its resource management.

## Reuse the upstream strengths

Reviewed mrdoob/slop-newyork README, PORTING.md and pinned source c6426ce6d943a8309edc36e78bcecfc77fe35495:
- PORTING.md: metre frame rotated 29.02 degrees, origin 5th Ave/42nd St, shared projection; compact building/tree binary gzip data with half-metre quantization; data-driven building footprints, heights, construction decade and courtyard holes. Manhattan road layout is specialized, and expanding road graph/traffic/sidewalks requires actual new geographic input.
- js/main.js: original clustered lighting, static world matrices, 0.75 internal scene resolution, lower-resolution AO, controlled shader precompilation (16 workers/tasks; not Web Workers), TSL reflections and shadow warm-up. Preserve the high-quality reference; profile isolated changes to precompile concurrency and warm-up.
- js/scene-culling.js: split oversized instanced meshes into spatial batches, smaller prop distance culling, position-only shadow stand-ins grouped into cells, frustum cull large meshes. Avoid giant bounding spheres that keep all instances visible. Use consistent pipeline sharing and explicit bounding sphere updates after changes.
- js/buildings.js: quadtree nearby details, 560 m architectural-detail radius, instanced roof equipment, fire escapes, cornices and storefronts. Reuse shared materials and geometry. Age-dependent façade classes rather than uniform blocks. Verify the projection and landmark reservations before replacing any geography.
- js/batching.js: static merge by material, not every unique asset as an independent draw. Keep spatial boundaries so merged geometry can be culled.
- js/lighting.js and js/tsl-materials.js: cascade shadows, TSL procedural surfaces, shared atlases. Preserve physical scale, readable windows, road widths and environmental identity. Use nearby detailed lighting and distant approximations; do not blindly replace clustered lighting with hundreds of ordinary point/spot lights.

zz85/slop-cities is a curated catalog, not a common rendering engine. README links examples such as Slop Shenzhen (geographic skyline, elevated transport), Slop Guangzhou (estimated heights explicitly disclosed), Slop Singapore and London Loop. These are references for further source audits, not measured evidence of performance. Verify license and actual implementation for each borrowed technique; never assume a screenshot establishes a transferable optimization.

## Architecture for full city

Offline content pipeline: acquire authoritative NYC footprints/roof heights, road graph, water boundaries, DEM, trees and landmarks in reproducible geographic batches; validate identifiers and coverage; record coordinate system, units, provenance, version/hash, missing/estimated values and attribution. Produce immutable compressed tiles and manifest with bounds, byte lengths, geometric error, LOD variants and checksums. Keep current runtime GIS requests as fallback during migration, not a requirement for first frame. Cache successful data, retry with backoff, and keep local scenery if service fails. Do not hide surveyed buildings until replacement tile is complete. Use neighbor ownership and clipping tests for seams, grade separation and terrain/bridge approaches.

Runtime: city overview and low-detail skyline always available; load high-detail local chunks by camera/player location, altitude, projected error and movement direction. Use hysteresis for LOD, retain neighbors and prefetch ahead; cap number of in-flight preparations and resident tiles. Tile lifecycle: requested -> decoded -> CPU ready -> budget admitted -> GPU attached -> active -> retiring -> disposed. Generation/version token discards obsolete results after teleport. Workers fetch/decompress/normalize and prepare transferable typed arrays, keep DOM/canvas texture generation and Three.js GPU attachment on owning thread unless validated worker renderer migration. Avoid copying large raw JSON twice. Time-slice remaining CPU geometry creation and large uploads; measure main-thread stalls, not just average FPS.

Rendering: use existing frustum/spatial/distance culling before optional GPU culling; instance repeated lamps, windows, trees and vehicles; merge static geometry by material *and spatial cell*. Near geometry uses exact surveyed footprint and height, details/decals and collision; middle distance uses simplified meshes, atlases and façade shading; far distance uses silhouette/terrain. Do not remove geographical features to meet FPS. Start with 150/500/1500/5000 m bands as tunable targets, not API constraints. Use screen-space error and altitude to refine.

Maintain small shared material library, texture atlas/array within limits, texture compression feature detection (e.g. BC/ETC2/ASTC as supported), mipmaps, sensible anisotropy and texture sizes; avoid per-building shader variants or textures. Measure shadow map allocation, transparent overdraw, MSAA, MRT attachment formats, AO/SSR and water separately. Preserve full-detail quality as an option, but adapt internal resolution independently from map size. A 3399 x 1307 render target is 4.44 million pixels; 24 bytes/sample at 4x MSAA is about 407 MiB before resolve buffers, depth or other effects, if rendered at native resolution. At 0.75 scale this estimate is about 229 MiB. These are illustrative attachment calculations, not measured VRAM.

Future GPU-driven work: benchmark Three.js BundleGroup against current CPU batching for static draw lists. Reuse recorded resources and update existing data; recreate bundles when topology, resource identity or pass format changes. Compute visibility/indirect draws only on supported device paths; avoid GPU readback every frame. CPU fallback for visibility and animation remains necessary for restricted devices. Do not introduce custom native WebGPU commands into Three.js passes without validating ownership and synchronization.

## Resource budget and recovery

Initial engineering budgets, not spec limits: 32 MiB per geometry buffer, 24 MiB estimated per detailed tile, 96–192 MiB estimated resident surveyed tile data, 6–9 active detailed tiles, one preparation at a time, 4–8 ms CPU work slice. Separate budgets for static base city, textures, render targets, shadow maps, staging and tile resources; current preview accounting estimates only tile-owned payloads, not total GPU memory. For dense tiles subdivide or lower optional detail rather than indefinitely reject geometry. Account for shared resources by identity and references, dispose exactly once when last owner retires. Remove scene objects, dispose geometries, textures, materials and render targets, release worker and event listeners. Verify cancellation and stale result disposal.

Queue fences: use startup milestone and heavy upload throttling; do not force GPU idle after every draw or rely on arbitrary promise ordering. Measure whether bounded in-flight frames help or harm throughput. On device loss stop submitting, capture reason and stage, create a fresh device and rebuild all GPU resources, or use a single bounded reload recovery. No infinite reload loops. A browser without WebGPU requires a separate compatibility path or clear unsupported message; never silently present a blank canvas as success.

## Validation gates and next work

1. Freeze Build 71, improve diagnostics only in #72/preview. Add aggregate stage timings, shader errors, actual device limits, geometry/texture counts, draw calls, triangles, render target estimates, frame-time percentiles and tile lifecycle; keep local reports opt-in and bounded. Avoid per-frame DOM/console spam and synchronous localStorage writes per shader batch.
2. Reproduce current preview failures with hardware browser evidence. Test controlled high-quality baseline vs one optimization at a time. Prioritize warm reload RangeError with stack, device errors, and precise buffer offset/length/usage evidence before guessing. Keep CI no-adapter state distinct from tested pass.
3. Offline GIS tiles and worker decoding; validate all borough coverage, seam ownership, no fake coordinates. Benchmark startup and repeated tile transitions before replacing legacy path.
4. Improve existing culling, instanced architecture and texture/shadow budgets. Keep user-confirmed graphics intact until measured replacement works. Then benchmark optional GPU culling/bundles.
5. Expand realism: construction-age/material data, street intersections and crossings, signs, terrain-conforming sidewalks, bridges and waterfronts, foliage, abandoned-world layers. Label inferred facades/props. Preserve gameplay and collision.
6. Require cold and warm startup (at least 3 each), sustained exploration, teleport between every borough, input and collision, atlas, device loss/recovery, resize, cache failure and repeated reload. Record screenshots of actual visible geometry, frame time p50/p95/p99, memory estimates and failures. Target 60 FPS balanced (16.7 ms), 30 FPS minimum tier (33.3 ms) as goals, not promises. Test real hardware Firefox/Chrome/Edge/Safari and integrated GPU/mobile. Software GPU or WebKit automation is useful but not equivalent to real Safari/Firefox on a player's GPU.
7. Release promotion only after evidence and explicit user confirmation; never auto-promote from CI HTTP/unit checks.

## References

- MDN WebGPU overview and limits: https://developer.mozilla.org/en-US/docs/Web/API/WebGPU_API ; https://developer.mozilla.org/en-US/docs/Web/API/GPUSupportedLimits
- W3C WebGPU & WGSL specifications: https://www.w3.org/TR/webgpu/ ; https://www.w3.org/TR/WGSL/
- WebGPU working group resource directory: https://webgpu.org/
- Device loss, errors, queue: https://developer.mozilla.org/en-US/docs/Web/API/GPUDevice/lost ; https://developer.mozilla.org/en-US/docs/Web/API/GPUDevice/pushErrorScope ; https://developer.mozilla.org/en-US/docs/Web/API/GPUQueue/onSubmittedWorkDone
- Chrome large scene guide: https://developer.chrome.com/docs/modern-web-guidance/guides/performance/large-scene-rendering
- Three.js WebGPURenderer and cleanup: https://threejs.org/manual/pages/webgpurenderer.html ; https://threejs.org/manual/pages/cleanup.html
- Slop New York pinned source: https://github.com/mrdoob/slop-newyork/tree/c6426ce6d943a8309edc36e78bcecfc77fe35495
- Porting: https://github.com/mrdoob/slop-newyork/blob/main/PORTING.md
- Slop Cities catalog: https://github.com/zz85/slop-cities
- Pinned Three.js backend: https://github.com/mrdoob/three.js/blob/1d3772857eb8970ce24b3757980c5e9d46c0d6ff/src/renderers/webgpu/WebGPUBackend.js
- WebGPU examples/tutorials indexed by webgpu.org: https://webgpu.github.io/webgpu-samples/ ; https://webgpufundamentals.org/
