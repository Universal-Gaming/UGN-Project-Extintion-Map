# Repeatable preview comparisons

Use the same revision-specific preview, Firefox version, viewport, high graphics and lazy warmup. For all Midtown comparisons use `?graphics=high&debug=1&benchmark=midtown`. This initializes the same pedestrian spawn and chase camera, skips the previous saved player position and does not write benchmark positions to the save. Stand still, leave the tab foreground, and collect the report after 45–60 seconds. Repeat three times and compare the median of session FPS/p95; do not compare only a single frame's draw calls. Traffic is still dynamic and not seeded, so this controls spawn and camera rather than guaranteeing identical scene content.

- Control: above query only (1000 m static cell, 500 m proxy cell).
- Wide static batches: add `&batching=wide` (1500 m static cell, unchanged proxy cell). May reduce draw calls or increase offscreen triangles; compare both.
- Compact shadow proxies: add `&shadowcells=compact` (250 m shadow cell, unchanged static cell). May reduce offscreen shadow triangles at the cost of additional draws. Shadow resolution and distance remain unchanged.
- Do not combine the two changes until each is measured. No quality or map extent reduction; geometry remains intact. No automatic promotion.
- Brooklyn streaming: `?graphics=high&debug=1&survey=brooklyn`. Fly/land and check terrain height, active IDs, 9-tile maximum, failed/deferred counts, FPS and frame percentiles. Ground clearance fix applies in preview; verify the helicopter cannot sink into loaded terrain.
- Report startup, p50/p95/p99 frame time, CPU render duration, draw calls, triangles, tracked memory, position, stream counts, device errors. Target 60 FPS, not guaranteed. Actual gameplay and visible geometry must be verified separately.

Next candidate locks the initial Midtown camera transform and blocks movement, mode changes and teleports in benchmark mode; report includes exact fixed camera position/look. Traffic remains dynamic. Exit via URL without benchmark=midtown. Empty-cell cache separates source-confirmed empty cells from failures. 405 candidate cells, unchanged resident tile budget. Static placeholder index is built once in time slices; stall improvement must be measured. Glazing variation is inferred, not surveyed.
