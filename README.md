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
