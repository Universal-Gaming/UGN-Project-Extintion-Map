# Queens artifact validation

Queens GIS generation is a bounded data pipeline on
`development/queens-geography-audit`. Its reports do not establish a completed
borough, independently surveyed accuracy, terrain, collision behavior, or a
playable preview. The workflow writes downloadable artifacts and does not deploy
the map or replace Build 71.

## Required gates

Run the shared runtime-format and Queens regression checks before downloading:

```sh
node --test world/tests/ugn-queens-validation.test.mjs world/tests/ugn-survey.test.cjs world/tests/ugn-survey-offline.test.cjs
node world/tools/ugn-queens-coverage-audit.mjs
```

Then generate a bounded pilot or east batch and validate the exact output:

```sh
node world/tools/ugn-queens-pilot-gis.mjs queens-pilot-tiles
node world/tools/ugn-queens-validate-gis.mjs queens-pilot-tiles

node world/tools/ugn-queens-east-gis.mjs queens-east-tiles
node world/tools/ugn-queens-validate-gis.mjs queens-east-tiles
```

Both GIS workflows run the regressions before generating data. The east workflow
also reacts to validator and shared GIS-format changes so a validator fix cannot
silently leave the east batch checks on an older result.

The validator checks:

- Complete requested tile counts and the presence of the center tile.
- Canonical grid IDs/bounds, payload bounds/center, and the runtime payload format.
- Content-addressed filenames, compressed length, SHA-256, bounded decompression,
  and exact decoded length.
- Building/road counts and original source identities.
- Polygon ownership under the existing first-vertex grid ownership rule.
  A building footprint may legitimately extend across a tile boundary.
- Nonzero polygon area and road length; every clipped road point must remain
  within its tile, including shared boundary endpoints.
- Consistent source identities and measured heights across multipart buildings.
  Different owned parts of the same building may occur in adjacent cells.
- Missing-height evidence agrees between payload and manifest. The same source
  cannot appear both unresolved and renderable in one batch.

Invalid input produces a failed report and a nonzero exit code. Missing heights
remain explicit limitations: no height is guessed and no missing-height record
is admitted as renderable geometry.

## Reading counts

`missingSourceHeights` preserves the existing sum of missing-height records from
each intersecting tile query. That number can include the same source building
more than once. `uniqueMissingHeightBuildings` is the distinct count by official
source ID and is the count used in the warning text.

`buildingRecords` counts owned building records; `uniqueBuildingIds` counts their
distinct building IDs. A genuine multipart building can contribute one record
per owning cell without being a conflicting duplicate. Consumers still need to
preserve all owned polygon parts.

A successful result remains `passed-with-limitations`. Grid consistency and
data integrity do not independently prove geographic truth or gameplay quality.

## Separate height-recovery gap

The current CityGML index script reads optional target IDs from
`target-ids.json`. The archive-intake workflow does not create that file.
Consequently, its prior scan's zero target matches cannot show that the missing
buildings are absent from the source: that execution did not supply a target
list. Do not repeat the full archive scan as evidence of recovered heights.

A future recovery pass needs an explicit target set, documented source identity
mapping, geographic overlap checks, compatible coordinate systems, and measured
roof/ground evidence. The validator work does not supply or infer those heights.
