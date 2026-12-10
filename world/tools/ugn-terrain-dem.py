"""Acquire real bare-earth elevation samples, preserving CRS and raster transform.
This is a terrain-data preparation step, not yet a rendered terrain mesh.
"""
import json
import pathlib
import urllib.parse
import urllib.request
import tempfile
import gzip
import numpy as np
import rasterio
from rasterio.warp import transform_bounds

SOURCE = "https://elevation.its.ny.gov/arcgis/rest/services/Latest_DEM/ImageServer/exportImage"
PARAMS = {
    "bbox": "-74.27,40.49,-73.69,40.92", "bboxSR": "4326",
    "imageSR": "4326", "size": "1536,1536", "format": "tiff",
    "pixelType": "F32", "interpolation": "RSP_BilinearInterpolation",
    "adjustAspectRatio": "false", "f": "image"
}
out = pathlib.Path("terrain-survey")
out.mkdir(exist_ok=True)
with tempfile.TemporaryDirectory() as tmp:
    path = pathlib.Path(tmp) / "nyc.tif"
    request = urllib.request.Request(SOURCE+"?"+urllib.parse.urlencode(PARAMS),headers={"User-Agent":"UGN-Extinction-DEM/1.0"})
    with urllib.request.urlopen(request,timeout=120) as response:
        data=response.read(64*1024*1024+1)
        if len(data)>64*1024*1024:
            raise ValueError("DEM response too large")
        path.write_bytes(data)
    with rasterio.open(path) as ds:
        if ds.count!=1 or ds.crs is None or ds.width<1000 or ds.height<1000:
            raise ValueError("Unexpected DEM dimensions, bands or CRS")
        a=ds.read(1,masked=True).astype("float32")
        valid=a.compressed()
        valid=valid[np.isfinite(valid)]
        if valid.size<10000 or float(valid.max())<=0 or float(valid.max())>1000 or float(valid.min())< -500:
            raise ValueError("Unexpected elevation range")
        bounds=transform_bounds(ds.crs,"EPSG:4326",*ds.bounds)
        meta={"source":SOURCE,"attribution":"NYS ITS Geospatial Services, USGS, FEMA",
            "crs":ds.crs.to_string(),"transform":list(ds.transform)[:6],"boundsWGS84":list(bounds),
            "width":ds.width,"height":ds.height,"nodata":"NaN",
            "storage":"little-endian float32 row-major gzip","units":"meters",
            "validSamples":int(valid.size),"min":float(valid.min()),"max":float(valid.max()),
            "note":"Resampled bare-earth DEM; not an exact 1-meter reproduction."}
        (out/"nyc-dem.json").write_text(json.dumps(meta,indent=2))
        with gzip.open(out/"nyc-dem.f32.gz","wb") as f:
            f.write(a.filled(np.nan).astype("<f4").tobytes())
        print(json.dumps(meta))
