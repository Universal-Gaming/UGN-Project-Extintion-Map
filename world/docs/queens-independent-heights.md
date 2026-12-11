# Queens pilot — independent roof-height recovery

Status: **source identified; no recovered heights verified**.

The current NYC Building Footprints ArcGIS source reports HEIGHTROOF=0 for 10 distinct pilot buildings. Zero is missing measurement, not a real roof height. Do not substitute an arbitrary height or silently include these buildings in renderable geometry.

## Official independent candidates
- NYC OTI 3-D Building Model (historical CityGML/Multipatch): https://data.cityofnewyork.us/d/tnru-abg2 ; download https://s-media.nyc.gov/agencies/oti/DA_WISE_GML.zip
- NYC DCP 3D Model by Community District (2014 aerial survey; historical .3dm): https://data.cityofnewyork.us/d/u5j4-zxpn
- Newer NYC Building Footprints (cross-check only, NOT independent height evidence): https://data.cityofnewyork.us/d/5zhs-2jue

## Unresolved source features (FID / DOITT_ID / BIN)
| FID | DOITT_ID | BIN |
|---:|---:|---:|
|63674|1276099|4539161|
|942482|1282489|4617740|
|952993|1292711|4622985|
|1076920|1300765|4620870|
|60854|1280944|4005129|
|1079410|1301361|4620885|
|56858|1286115|4618849|
|947391|1281868|4615211|
|983927|1302206|4623859|
|1078046|1302376|4624843|

## Acceptance criteria
1. Match independent 3-D roof geometry to a current footprint using actual spatial overlap, not matching IDs alone.
2. Establish compatible horizontal and vertical coordinate reference systems and roof/ground elevations; roof elevation minus ground elevation must be positive.
3. Record capture date, source URL, match quality, height in metres, and uncertainty. Historical 2014 geometry may be obsolete.
4. If no defensible measurement exists, keep the building flagged unresolved and excluded. Do not claim all heights fixed.
5. Test geometry and tile boundaries separately from gameplay. Keep stable Build 71 unchanged.

This document records research candidates only; the 3-D archives have not yet been downloaded or matched to these buildings.
