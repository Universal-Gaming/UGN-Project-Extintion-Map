#!/usr/bin/env python3
"""Retrieve only the pinned public GIS artifacts and baseline generated assets."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import urllib.request
import zipfile


def verify(path, spec):
    data = path.read_bytes()
    if len(data) != spec['bytes'] or hashlib.sha256(data).hexdigest() != spec['sha256']:
        raise ValueError(f'Pinned asset mismatch: {path.name}')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    root = Path(args.output).resolve()
    root.mkdir(parents=True, exist_ok=True)
    source = json.loads((Path(__file__).parent / 'data/build71-geography/sources.json').read_text())
    for borough in source['boroughs']:
        spec = borough['archive']
        archive = root / f"nyc-v2-{borough['borough']}.zip"
        if not archive.exists():
            with archive.open('wb') as output:
                subprocess.run(['gh', 'api', f"repos/{source['repository']}/actions/artifacts/{spec['artifactId']}/zip"], stdout=output, check=True)
        verify(archive, spec)
        destination = root / 'nyc-v2-artifacts' / f"nyc-v2-{borough['borough']}"
        destination.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(archive) as bundle:
            for item in bundle.infolist():
                relative = Path(item.filename)
                if relative.is_absolute() or '..' in relative.parts or item.is_dir():
                    raise ValueError(f'Unexpected artifact entry: {item.filename}')
                if len(relative.parts) != 1 or item.file_size > 30_000_000:
                    raise ValueError(f'Unexpected artifact layout: {item.filename}')
                (destination / relative).write_bytes(bundle.read(item))
        manifest = destination / 'manifest.json'
        if hashlib.sha256(manifest.read_bytes()).hexdigest() != borough['manifestSHA256']:
            raise ValueError(f"Manifest mismatch: {borough['borough']}")
        print(f"Verified {borough['borough']}: {borough['generated']} tiles", flush=True)
    for spec in source['generatedAssets']:
        destination = root / 'baseline-71-clean' / spec['path']
        destination.parent.mkdir(parents=True, exist_ok=True)
        if not destination.exists():
            request = urllib.request.Request(spec['source'], headers={'User-Agent': 'UGN-Build71-Geography'})
            with urllib.request.urlopen(request, timeout=90) as response:
                data = response.read(spec['bytes'] + 1)
            destination.write_bytes(data)
        verify(destination, spec)
        print(f"Verified baseline asset: {spec['path']}", flush=True)


if __name__ == '__main__':
    main()
