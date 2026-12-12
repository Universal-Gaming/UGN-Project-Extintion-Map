# NYC V2 startup checkpoint — December 12, 2026

Scope: `development/nyc-geography-v2` only. The working edition, main branch, archived builds, WebGPU renderer and WGSL float workaround remain intact. No production deployment is authorized by this checkpoint.

## Implemented and verified

- [9abc4c9](https://github.com/Universal-Gaming/UGN-Project-Extintion-Map/commit/9abc4c9f1cac7cd5727a46b8f465c1739a618325) keeps the existing clustered-light strategy active at reduced graphics quality. Previously that path expanded the scene's point/spot lights into individual material shaders.
- In comparable Chromium 145 startup diagnostics, generated float constants fell from **513,847 to 40,350** after the change. This is a shader-workload measurement, not an FPS or compatibility claim.
- Four regression tests execute production renderer initialization for default, low, high and compatibility profiles. Three reject the pre-fix source; all four pass the patch. The complete suite has **269 passing tests**.
- Assembly still validates and includes **183 bounded geographic tiles**: 49 Queens, 49 Brooklyn, 49 Bronx and 36 Staten Island. Thirteen requested Staten Island cells were empty. Complete borough coverage, terrain/road seams and missing-height buildings are still outside this verified scope.
- Preview assembly now stamps the exact source revision, and browser validation checks it. Runtime diagnostics no longer report the unresolved revision placeholder.
- Real-city validation still requires renderer readiness, attached offline tiles, nonblack/nonuniform viewport pixels, changed viewport output, zero uncaught browser errors and actual controlled-entity movement after keyboard input.

## Current rendering blocker

[Run 48969922794](https://github.com/Universal-Gaming/UGN-Project-Extintion-Map/actions/runs/48969922794), source [231aff0](https://github.com/Universal-Gaming/UGN-Project-Extintion-Map/commit/231aff06d1d8af93f1a02e5d7dd3a65f85921c11), passes regression, assembly and HTTP checks but fails native WebGPU presentation before the city is loaded.

The independent preflight uses a 64×64 canvas and a continuously submitted GPU clear. It contains no Three.js code, city assets or material shaders. SwANGLE loses its device while Chromium reports that no shared-image backing can satisfy the WebGPU swapchain request. The SwiftShader/Vulkan and Mesa/Vulkan configurations submit GPU work but do not show the expected color in a screenshot of the displayed canvas; Mesa also reports failure to initialize a Skia surface.

The same limitation was tested with old headless-shell, full Chromium 145 and the currently pinned **Playwright 1.66.0 / Chromium 160.0.8195.19**. This evidence identifies a hosted presentation problem; it does not establish that the patched city is playable on a user's hardware or exclude additional city defects.

No browser gate has been bypassed. Failed runs keep the verified-preview artifact blocked and retain structured native-presentation evidence. They may also publish a separately labeled **UNVERIFIED hardware-test bundle**, containing the exact source/data and an explicit validation-status file. Such a bundle is for real-hardware diagnosis; it is not a release or a successful gameplay result.

## Required next evidence

Run the exact candidate on a WebGPU-capable GPU/browser, preserving the original screenshot, offline-tile, input and error assertions. Confirm visible real geography and controlled movement, then repeat cold and warm startup and tile transitions. The user's previously validated RTX 4060/Firefox setup is a relevant hardware reference; its earlier results do not validate this revision automatically. Production and Build 71 must remain unchanged until the normal gameplay and release gates pass.
