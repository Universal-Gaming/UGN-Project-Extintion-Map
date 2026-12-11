# NYC Geographic Reconstruction V2

This is an isolated geographic-data pipeline, NOT a playable Unreal Engine map. Build 71 and production deployment are out of scope.

## Citywide generation contract
- Process the five boroughs in bounded parallel batches with checkpointed artifacts and retries.
- Use official borough polygon boundaries, not rectangular extents as proof of borough coverage.
- Preserve source building footprints when HEIGHTROOF is null or nonpositive; do not fabricate height or drop footprints.
- Preserve stable FID, BIN, DOITT_ID, source provenance, geometry and coordinate reference.
- Reuse the established WGS84 grid and world transform. Validate tile ownership and clipped street continuity across seams.
- Keep source-query failures, empty water tiles, missing measurements, invalid geometry and coverage gaps as distinct report categories.
- Produce borough reports and a master city report with requested, generated, failed, empty, missing-height, duplicate and validation counts.
- Recover heights from independently matched official 3D geometry only after spatial and elevation verification.
- No geographic-data workflow may deploy, overwrite the stable game, or claim Unreal gameplay completion.

## Acceptance gates
1. Official boundary geometry fetched and validated for each borough.
2. Every intended grid tile assigned exactly once to a borough batch, with cross-border features explicitly handled.
3. Every batch emits an immutable manifest, checksums, errors and retry targets.
4. Missing-height footprints remain in source geometry and are explicitly flagged.
5. Borough and city reports reconcile counts and identify incomplete coverage.
6. Unreal Engine import, terrain, collision, streaming, performance and gameplay require separate tests.

## Existing evidence
- Queens nine-tile pilot and height-source lookup are historical validation references.
- NYC 3D archive intake run 48758111011 succeeded.
- Existing Queens 3D extraction and eastward GIS jobs are separate from V2.

## Manhattan-first alignment (mandatory)
- Manhattan is the initial anchor borough. Establish and freeze one citywide tile-grid origin, WGS84 bounds, world-space transform, and units before parallel borough generation.
- All boroughs use the exact same tileAt grid and toWorld projection as Manhattan. Never restart tile numbering at a borough boundary or independently offset a borough.
- A geographic tile is identified by its global grid ID, not its borough. Borough boundaries select coverage, not coordinate origins.
- Features intersecting borough borders use deterministic global ownership and may be referenced from multiple borough reports, but must not be duplicated in the master map.
- Validate Manhattan-to-Bronx and Manhattan-to-Queens geographic seams, bridges, roads, shorelines and cross-borough alignment. Validate the other borough interfaces with the same rules.
- Reject any batch whose projection, tile origin, bounds or units differ from the frozen Manhattan reference; publish a seam error report rather than silently shifting data.
- Generate Manhattan first as a coordinate-reference validation gate, then launch remaining borough batches in parallel using that frozen grid. Missing building heights must be reported, not used to block unrelated geometry generation.
