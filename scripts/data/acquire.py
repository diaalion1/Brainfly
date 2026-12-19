"""Development-only acquisition of pinned public 2024 FlyWire data.

No auth token, browser session, runtime fetch, or learned-state storage is used.
Python 3.12 stdlib only. The packer additionally needs numpy and pyarrow.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import json
from pathlib import Path
import shutil
import time
import urllib.request

RECORD = "https://zenodo.org/api/records/10676866"
ANNOTATION_COMMIT = "ebd66db2596fcc39c6950fb54ea3efa00f7fe8a0"
ANNOTATION_URL = f"https://raw.githubusercontent.com/flyconnectome/flywire_annotations/{ANNOTATION_COMMIT}/supplemental_files/Supplemental_file1_neuron_annotations.tsv"
ANNOTATION_NAME = "Supplemental_file1_neuron_annotations.v2.1.0.tsv"
ANNOTATION_SHA256 = "30be6c73975a70c56d930e27911f36455d3886e15abf383b78edd2a5d679e0b6"


def digest(path: Path, algorithm: str = "sha256") -> str:
    h = hashlib.new(algorithm)
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(8 * 1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def download_file(url: str, destination: Path, size: int, md5: str, workers: int) -> None:
    if destination.exists() and destination.stat().st_size == size:
        if digest(destination, "md5") == md5:
            print(f"Verified cached {destination.name}", flush=True)
            return
        raise RuntimeError(f"Existing complete file has wrong MD5: {destination}")
    chunk_size = 8 * 1024 * 1024
    parts = destination.with_suffix(destination.suffix + ".parts")
    parts.mkdir(exist_ok=True)
    # Retain any complete ranges from a previously interrupted sequential fetch.
    if destination.exists():
        with destination.open("rb") as stream:
            for index in range(destination.stat().st_size // chunk_size):
                part = parts / f"{index:04d}"
                block = stream.read(chunk_size)
                if not part.exists():
                    part.write_bytes(block)
    ranges = [(i, start, min(start + chunk_size, size) - 1)
              for i, start in enumerate(range(0, size, chunk_size))]

    def fetch_range(item: tuple[int, int, int]) -> None:
        index, start, end = item
        part = parts / f"{index:04d}"
        expected = end - start + 1
        if part.exists() and part.stat().st_size == expected:
            return
        for attempt in range(6):
            try:
                request = urllib.request.Request(url, headers={"Range": f"bytes={start}-{end}"})
                with urllib.request.urlopen(request, timeout=180) as response:
                    if response.status != 206 or response.headers.get("Content-Range") != f"bytes {start}-{end}/{size}":
                        raise RuntimeError("Server did not honor exact byte range")
                    with part.open("wb") as stream:
                        shutil.copyfileobj(response, stream, 1024 * 1024)
                if part.stat().st_size != expected:
                    raise RuntimeError("Truncated byte range")
                return
            except Exception:
                if attempt == 5:
                    raise
                time.sleep(min(5 * (attempt + 1), 30))
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = [pool.submit(fetch_range, item) for item in ranges]
        for completed, future in enumerate(as_completed(futures), 1):
            future.result()
            print(f"{destination.name}: {completed}/{len(ranges)} verified byte ranges", flush=True)
    temporary = destination.with_suffix(destination.suffix + ".assembling")
    with temporary.open("wb") as stream:
        for index, _, _ in ranges:
            with (parts / f"{index:04d}").open("rb") as part:
                shutil.copyfileobj(part, stream, 1024 * 1024)
    if temporary.stat().st_size != size or digest(temporary, "md5") != md5:
        raise RuntimeError(f"Download size/MD5 mismatch: {temporary}")
    temporary.replace(destination)
    print(f"Verified {destination.name}: {size:,} bytes, SHA256 {digest(destination)}", flush=True)


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--cache", type=Path, default=Path("../data-cache"))
    parser.add_argument("--workers", type=int, default=12)
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(args.cache).free < 3 * 1024**3:
        raise RuntimeError("At least 3GiB free required for raw graph, ranges, and packed output")
    with urllib.request.urlopen(RECORD) as response:
        record = json.load(response)
    if record["metadata"]["version"] != "783.0" or record["metadata"]["license"]["id"] != "cc-by-4.0":
        raise RuntimeError("Pinned dataset release/license metadata changed")
    (args.cache / "zenodo-record10676866.json").write_text(json.dumps(record, indent=2), encoding="utf-8")
    for source in record["files"]:
        if source["key"] in {"proofread_connections_783.feather", "proofread_root_ids_783.npy"}:
            download_file(source["links"]["self"], args.cache / source["key"], source["size"], source["checksum"].split(":")[1], args.workers)
    annotation = args.cache / ANNOTATION_NAME
    if not annotation.exists():
        urllib.request.urlretrieve(ANNOTATION_URL, annotation)
    if digest(annotation) != ANNOTATION_SHA256:
        raise RuntimeError("Pinned paper annotation SHA256 mismatch")
    print(f"Annotation v2.1.0: SHA256 {digest(annotation)}", flush=True)


if __name__ == "__main__":
    main()
