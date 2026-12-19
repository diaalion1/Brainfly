"""Validate the pinned public FlyWire skeleton archive and install a small index.

Development tool only. No weights, learned state or runtime storage are read.
The 5.36 GB original stays at --source; --output contains a coverage index and
manifest. Optional --binary writes lossless 24-byte SWC nodes to an explicitly
chosen location (about 6.44 GB for the official file), never implicitly to C:.
Requires the existing development numpy/pyarrow environment; no NAVis code is
copied or executed. Source: https://zenodo.org/records/10877326 (CC BY 4.0).
"""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import struct
import sys
import time

try:
    import pyarrow.parquet as pq
except ImportError:
    sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "data-cache" / "python-packages"))
    import pyarrow.parquet as pq
import numpy as np

SOURCE_BYTES = 5_355_543_468
SOURCE_MD5 = "a4c104776f33ec539ef859064c4de3df"
GRAPH_SHA256 = "bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c"
SOURCE_URL = "https://zenodo.org/records/10877326/files/sk_lod1_783_healed_ds2.parquet?download=1"
COLUMNS = ("node_id", "parent_id", "radius", "x", "y", "z", "neuron")
NODE_DTYPE = np.dtype([("node_id", "<i4"), ("parent_id", "<i4"), ("x", "<f4"), ("y", "<f4"), ("z", "<f4"), ("radius", "<i4")])


def digests(path: Path) -> tuple[str, str]:
    md5, sha = hashlib.md5(), hashlib.sha256()
    with path.open("rb") as stream:
        while block := stream.read(16 * 1024 * 1024):
            md5.update(block)
            sha.update(block)
    return md5.hexdigest(), sha.hexdigest()


def graph_ids(path: Path) -> np.ndarray:
    if digests(path)[1] != GRAPH_SHA256:
        raise ValueError("Installed full graph SHA-256 does not match the fixed source graph")
    with path.open("rb") as stream:
        magic, header_length = struct.unpack("<4sI", stream.read(8))
        if magic != b"BFG1":
            raise ValueError("Invalid BFG1 graph")
        header = json.loads(stream.read(header_length))
        if (header["scope"], header["neuronCount"], header["edgeCount"]) != ("full-proofread-fafb-783", 139255, 15091983):
            raise ValueError("Morphology coverage requires the full pinned graph, not a subgraph or fixture")
        ids = next(section for section in header["sections"] if section["name"] == "neuronIds")
        if ids["dtype"] != "u64" or ids["length"] != 139255:
            raise ValueError("Invalid full-graph neuron ID section")
        stream.seek(ids["byteOffset"])
        values = np.frombuffer(stream.read(ids["length"] * 8), dtype="<u8").copy()
    if len(values) != 139255 or np.any(values[1:] <= values[:-1]):
        raise ValueError("Full-graph IDs are not complete, unique and sorted")
    return values


def validate_neuron(columns: dict[str, np.ndarray]) -> dict:
    """Check every node, every parent and every component; never heal source data."""
    ids, parents = columns["node_id"], columns["parent_id"]
    n = len(ids)
    if not n or any(len(column) != n for column in columns.values()):
        raise ValueError("Empty or uneven skeleton columns")
    if ids.dtype.kind not in "iu" or parents.dtype.kind not in "iu" or np.any(ids < 0):
        raise ValueError("Skeleton node IDs must be nonnegative integers")
    if np.any(parents < -1) or np.any(parents == ids):
        raise ValueError("Invalid negative parent or self-parent")
    if any(not np.all(np.isfinite(columns[name])) for name in ("x", "y", "z", "radius")) or np.any(columns["radius"] < 0):
        raise ValueError("Skeleton coordinates/radii must be finite and radius nonnegative")
    order = np.argsort(ids)
    sorted_ids = ids[order]
    if np.any(sorted_ids[1:] == sorted_ids[:-1]):
        raise ValueError("Duplicate skeleton node ID within neuron")
    roots = parents == -1
    root_count = int(np.count_nonzero(roots))
    if root_count == 0:
        raise ValueError("Skeleton has no root")
    nonroots = np.flatnonzero(~roots)
    positions = np.searchsorted(sorted_ids, parents[nonroots])
    if np.any(positions >= n) or np.any(sorted_ids[np.minimum(positions, n - 1)] != parents[nonroots]):
        raise ValueError("Skeleton parent references a missing node")
    parent_positions = np.full(n, -1, dtype=np.int64)
    parent_positions[nonroots] = order[positions]
    # A strict decrease of source node ID proves acyclicity directly. Otherwise
    # pointer doubling checks every component in at most ceil(log2(nodes))+1
    # vector passes. Any surviving pointer then belongs to/reaches a cycle;
    # this also catches disconnected cycles beside an otherwise valid root.
    if not np.all(parents[nonroots] < ids[nonroots]):
        ancestors = parent_positions
        for _ in range(n.bit_length() + 1):
            active = np.flatnonzero(ancestors >= 0)
            if not len(active):
                break
            next_ancestors = ancestors.copy()
            next_ancestors[active] = ancestors[ancestors[active]]
            ancestors = next_ancestors
        if np.any(ancestors >= 0):
            raise ValueError("Skeleton contains a directed parent cycle")
    return {"nodeCount": n, "rootCount": root_count,
            "boundsNm": [float(np.min(columns[name])) for name in ("x", "y", "z")] + [float(np.max(columns[name])) for name in ("x", "y", "z")]}


def iter_neurons(parquet, batch_rows: int = 262144):
    """Bounded Arrow batches plus one neuron; reject noncontiguous source groups."""
    current_id, chunks, row_start, next_row = None, [], 0, 0
    seen = set()
    for batch in parquet.iter_batches(batch_size=batch_rows, columns=list(COLUMNS), use_threads=False):
        if any(column.null_count for column in batch.columns):
            raise ValueError("Null skeleton data is not a complete SWC node")
        values = {name: batch.column(index).to_numpy(zero_copy_only=False) for index, name in enumerate(COLUMNS)}
        neurons = values["neuron"]
        if neurons.dtype.kind not in "iu" or np.any(neurons <= 0):
            raise ValueError("Invalid source neuron IDs")
        boundaries = np.r_[0, np.flatnonzero(neurons[1:] != neurons[:-1]) + 1, len(neurons)]
        for first, last in zip(boundaries[:-1], boundaries[1:]):
            neuron_id = int(neurons[first])
            if current_id is not None and neuron_id != current_id:
                if current_id in seen:
                    raise ValueError("Source skeleton rows repeat a noncontiguous neuron; grouping must be revised before claiming validation")
                seen.add(current_id)
                yield current_id, row_start, {name: np.concatenate([chunk[name] for chunk in chunks]) for name in COLUMNS[:-1]}
                chunks, row_start = [], next_row + int(first)
            if current_id is None:
                row_start = next_row + int(first)
            current_id = neuron_id
            # Copies keep a small last neuron from retaining a whole Arrow batch.
            chunks.append({name: values[name][first:last].copy() for name in COLUMNS[:-1]})
        next_row += len(neurons)
    if current_id is not None:
        if current_id in seen:
            raise ValueError("Source skeleton rows repeat a noncontiguous neuron")
        yield current_id, row_start, {name: np.concatenate([chunk[name] for chunk in chunks]) for name in COLUMNS[:-1]}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", required=True, type=Path)
    parser.add_argument("--graph", type=Path, default=Path("public/data/fafb-783/graph.bin"))
    parser.add_argument("--output", type=Path, default=Path("public/data/fafb-783/morphology"))
    parser.add_argument("--binary", type=Path, help="Optional explicit 24-byte/node binary destination; official archive needs about6.44GB")
    parser.add_argument("--max-binary-bytes", type=int, default=1024 * 1024 * 1024, help="Explicit expansion cap; default1GiB rejects the official all-node binary")
    args = parser.parse_args()
    began = time.monotonic()
    if args.source.stat().st_size != SOURCE_BYTES:
        raise ValueError(f"Official skeleton archive is incomplete: expected{SOURCE_BYTES}bytes")
    print("Hashing complete original skeleton archive", flush=True)
    md5, sha256 = digests(args.source)
    if md5 != SOURCE_MD5:
        raise ValueError("Official skeleton archive MD5 mismatch; no installed manifest will be written")
    ids = graph_ids(args.graph)
    expected = set(map(int, ids))
    parquet = pq.ParquetFile(args.source)
    if set(parquet.schema_arrow.names) != set(COLUMNS):
        raise ValueError(f"Unsupported source SWC columns: {parquet.schema_arrow.names}")
    if parquet.metadata.num_rows != 268281651:
        raise ValueError("Pinned morphology row count drift")
    binary_bytes = parquet.metadata.num_rows * NODE_DTYPE.itemsize
    if args.binary and binary_bytes > args.max_binary_bytes:
        raise ValueError(f"Full binary needs{binary_bytes}bytes, above explicit expansion budget{args.max_binary_bytes}; use index-only or explicitly raise --max-binary-bytes")
    print(f"Validating{parquet.metadata.num_rows:,}nodes against{len(ids):,}pinned graph IDs; no repairs or downsampling", flush=True)
    entries, extras, source_ids = {}, [], set()
    total_nodes, multiple_roots, offset = 0, 0, 0
    binary_stream = None
    binary_partial = args.binary.with_suffix(args.binary.suffix + ".partial") if args.binary else None
    if binary_partial:
        if args.binary.exists() or binary_partial.exists():
            raise ValueError("Binary destination or partial already exists; choose a new explicit path")
        binary_partial.parent.mkdir(parents=True, exist_ok=True)
        binary_stream = binary_partial.open("xb")
    try:
        for neuron_id, row_start, columns in iter_neurons(parquet):
            try:
                result = validate_neuron(columns)
            except ValueError as error:
                raise ValueError(f"Neuron{neuron_id}at source row{row_start}:{error}") from error
            source_ids.add(neuron_id)
            total_nodes += result["nodeCount"]
            multiple_roots += int(result["rootCount"] > 1)
            result["rowStart"] = row_start
            if binary_stream:
                packed = np.empty(result["nodeCount"], dtype=NODE_DTYPE)
                if np.any(columns["parent_id"] > np.iinfo(np.int32).max):
                    raise ValueError("Parent index cannot be represented losslessly in compact binary")
                for name in NODE_DTYPE.names:
                    packed[name] = columns[name]
                result["binaryOffset"] = offset
                raw = packed.tobytes()
                binary_stream.write(raw)
                offset += len(raw)
            if neuron_id in expected:
                entries[neuron_id] = {"id": str(neuron_id), "available": True, **result}
            else:
                extras.append(str(neuron_id))
            if len(source_ids) % 5000 == 0:
                print(f"Validated{len(source_ids):,}neurons/{total_nodes:,}nodes", flush=True)
        if total_nodes != parquet.metadata.num_rows:
            raise ValueError("Complete skeleton scan row count mismatch")
    finally:
        if binary_stream:
            binary_stream.close()
    missing = expected - source_ids
    if args.binary:
        binary_partial.rename(args.binary)
    args.output.mkdir(parents=True, exist_ok=True)
    index = {"schema": "brainfly-source-morphology-index-v1", "graphSha256": GRAPH_SHA256, "sourceSha256": sha256,
             "units": "nm", "nodeCoordinateEncoding": "sourcefloat32, no scaling or simplification",
             "neurons": [entries.get(int(neuron_id), {"id": str(neuron_id), "available": False, "nodeCount": 0, "rootCount": 0, "rowStart": None, "boundsNm": None}) for neuron_id in ids]}
    index_path = args.output / "index.json"
    index_partial = index_path.with_suffix(".json.partial")
    index_partial.write_text(json.dumps(index, separators=(",", ":")), encoding="utf-8")
    index_partial.replace(index_path)
    manifest = {"schema": 1, "status": "validated full original archive; explicit per-graph-neuron coverage",
                "validatedAt": datetime.now(timezone.utc).isoformat(), "durationSeconds": time.monotonic() - began,
                "source": {"url": SOURCE_URL, "doi": "10.5281/zenodo.10877326", "license": "CC-BY-4.0", "file": args.source.name,
                           "bytes": SOURCE_BYTES, "md5": md5, "sha256": sha256, "description": "Published healed LOD1-mesh skeletons,2xdownsampled; nm; not raw meshes or reconstructed physiology"},
                "graphSha256": GRAPH_SHA256, "sourceNeuronCount": len(source_ids), "sourceNodeRows": total_nodes,
                "graphNeuronCount": len(ids), "coveredGraphNeurons": len(expected & source_ids), "missingGraphNeuronIds": sorted(map(str, missing)),
                "extraSourceNeuronIds": extras, "neuronsWithMultipleRoots": multiple_roots,
                "checks": ["complete original byte size/MD5/SHA256", "all source rows decoded", "every coordinate/radius finite, radius nonnegative", "node IDs unique per neuron", "every nonroot parent exists in the same neuron", "all components acyclic", "source row contiguity", "exact graph-ID intersection; absent IDs explicitly false"],
                "index": {"file": index_path.name, "bytes": index_path.stat().st_size, "sha256": digests(index_path)[1]},
                "geometry": {"packed": bool(args.binary), "binaryFile": args.binary.name if args.binary else None, "nodeBytes": NODE_DTYPE.itemsize,
                             "bytes": offset if args.binary else None, "sha256": digests(args.binary)[1] if args.binary else None,
                             "layout": ["node_id:i32", "parent_id:i32(-1root)", "x:f32nm", "y:f32nm", "z:f32nm", "radius:i32nm"]},
                "limitations": ["Index-only installation is not browser geometry loading or a morphology viewer.", "Point-neuron LIF dynamics remain unchanged; morphology is not used for electrical simulation.", "Missing graph-neuron skeletons are missing source coverage, never fabricated geometry.", "Source downsampling/healing is retained and not presented as original full-resolution anatomy."]}
    manifest_path = args.output / "manifest.json"
    manifest_partial = manifest_path.with_suffix(".json.partial")
    manifest_partial.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    manifest_partial.replace(manifest_path)
    print(json.dumps(manifest, indent=2), flush=True)


if __name__ == "__main__":
    main()
