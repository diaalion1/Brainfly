"""Derive a disclosed dominant-neuropil partition from pinned local FAFB rows.

No downloads. Each chemical site contributes its count once to the presynaptic
and once to the postsynaptic cell's neuropil score. A cell is assigned to its
highest-scoring neuropil, with lexical ties; zero-score cells are unassigned.
This is an engineering partition for reporting, not universal neuron location.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import struct
import sys
import time

try:
    import pyarrow as pa
    import pyarrow.compute as pc
    import pyarrow.feather as feather
except ImportError:
    sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "data-cache" / "python-packages"))
    import pyarrow as pa
    import pyarrow.compute as pc
    import pyarrow.feather as feather
import numpy as np

METHOD = "dominant-pre-post-synaptic-neuropil-v1"
LABEL = "Dominant pre+post synaptic neuropil (engineering partition; not universal neuron location)"


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(8 * 1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=Path("../data-cache"))
    parser.add_argument("--output", type=Path, default=Path("public/data/fafb-783"))
    args = parser.parse_args()
    started = time.monotonic()
    manifest = json.loads((args.output / "manifest.json").read_text(encoding="utf-8-sig"))
    graph_path = args.output / manifest["graphFile"]
    graph_hash = digest(graph_path)
    if graph_hash != manifest["sha256"] or manifest["scope"] != "full-proofread-fafb-783":
        raise RuntimeError("Pinned complete graph hash/scope mismatch")
    raw_path = args.cache / "proofread_connections_783.feather"
    source = next(entry for entry in manifest["sources"] if entry["file"] == raw_path.name)
    if digest(raw_path) != source["sha256"]:
        raise RuntimeError("Pinned local neuropil connection source hash mismatch")

    # Read exact packed graph IDs, not a separately inferred or truncated set.
    with graph_path.open("rb") as stream:
        if stream.read(4) != b"BFG1":
            raise RuntimeError("Invalid BFG1 graph magic")
        header_length = struct.unpack("<I", stream.read(4))[0]
        header = json.loads(stream.read(header_length))
        section = next(entry for entry in header["sections"] if entry["name"] == "neuronIds")
        if section["dtype"] != "u64":
            raise RuntimeError("Unexpected graph ID representation")
        stream.seek(section["byteOffset"])
        roots = np.fromfile(stream, dtype="<u8", count=section["length"])
    n = len(roots)
    if n != manifest["neuronCount"] or n != 139255 or np.any(roots == 0) or np.any(roots[1:] <= roots[:-1]):
        raise RuntimeError("Complete sorted graph IDs required")
    table = feather.read_table(raw_path, columns=["pre_pt_root_id", "post_pt_root_id", "neuropil", "syn_count"], memory_map=True)
    names = table.column("neuropil").unique().to_pylist()
    if any(not isinstance(name, str) or not name for name in names) or "unassigned" in names:
        raise RuntimeError("Invalid source neuropil label")
    names = sorted(names)
    scores = np.zeros((n, len(names)), dtype=np.uint64)
    value_set = pa.array(names)
    total_sites = 0
    print("Scoring pinned local neuropil rows for every release neuron", flush=True)
    for batch in table.to_batches(max_chunksize=1_000_000):
        pre = batch.column(0).to_numpy().astype(np.uint64)
        post = batch.column(1).to_numpy().astype(np.uint64)
        raw_counts = batch.column(3).to_numpy()
        if not np.issubdtype(raw_counts.dtype, np.integer) or np.any(raw_counts <= 0):
            raise RuntimeError("Synapse counts must be positive integers")
        counts = raw_counts.astype(np.uint64)
        regions = pc.index_in(batch.column(2), value_set=value_set).to_numpy()
        if np.any(regions < 0):
            raise RuntimeError("Unmapped source neuropil")
        pre_index = np.searchsorted(roots, pre)
        post_index = np.searchsorted(roots, post)
        if np.any(pre_index >= n) or np.any(post_index >= n):
            raise RuntimeError("Source endpoint missing from graph")
        if not np.array_equal(roots[pre_index], pre) or not np.array_equal(roots[post_index], post):
            raise RuntimeError("Source endpoint ID mismatch")
        np.add.at(scores, (pre_index, regions), counts)
        np.add.at(scores, (post_index, regions), counts)
        total_sites += int(counts.sum(dtype=np.uint64))
    if table.num_rows != manifest["statistics"]["sourceRows"] or total_sites != manifest["synapseSites"]:
        raise RuntimeError("Source row/site total differs from complete graph")
    if int(scores.sum(dtype=np.uint64)) != 2 * total_sites:
        raise RuntimeError("Endpoint score conservation failed")
    # np.argmax chooses the first (lexically smallest) equal maximum.
    membership = np.argmax(scores, axis=1).astype(np.uint16) + 1
    membership[scores.max(axis=1) == 0] = 0
    region_names = ["unassigned", *names]
    region_counts = np.bincount(membership, minlength=len(region_names)).tolist()
    if sum(region_counts) != n:
        raise RuntimeError("Partition omits or duplicates neurons")
    payload = {
        "schema": 1, "method": METHOD, "label": LABEL,
        "graphSha256": graph_hash, "release": manifest["release"],
        "ordering": "same sorted root IDs as complete graph.bin neuronIds",
        "rootIds": [str(int(root)) for root in roots],
        "regionNames": region_names, "membership": membership.tolist(),
        "regionNeuronCounts": region_counts,
        "sourceSynapseSites": total_sites, "endpointSynapseSites": 2 * total_sites,
        "interpretation": "Each neuron belongs to exactly one maximum pre+post site-count neuropil; lexical ties. Not soma location, exclusive arborization, or full anatomical membership. UNASGD is a published source neuropil label; lowercase unassigned means no incident published sites.",
    }
    output_path = args.output / "regions.json"
    output_path.write_text(json.dumps(payload, separators=(",", ":"), ensure_ascii=True), encoding="utf-8")
    derived_manifest = {
        "schema": 1, "file": "regions.json", "sha256": digest(output_path),
        "bytes": output_path.stat().st_size, "graphSha256": graph_hash,
        "neuronCount": n, "regionCount": len(region_names),
        "method": METHOD, "label": LABEL, "license": "CC-BY-4.0",
        "source": source,
        "sourceRows": table.num_rows, "sourceSynapseSites": total_sites,
        "endpointSynapseSites": 2 * total_sites,
        "selection": "For each graph root, sum syn_count over all incident pre and post rows by neuropil; choose maximum, lexical ties; zero total => unassigned. No graph, edge, neuron or synaptic weight changed.",
        "createdUtc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "preparationSeconds": round(time.monotonic() - started, 3),
    }
    (args.output / "regions-manifest.json").write_text(json.dumps(derived_manifest, indent=2), encoding="utf-8")
    print(json.dumps({"bytes": derived_manifest["bytes"], "sha256": derived_manifest["sha256"], "neurons": n, "regions": len(region_names), "isolatedUnassigned": region_counts[0], "seconds": derived_manifest["preparationSeconds"]}, indent=2), flush=True)


if __name__ == "__main__":
    main()
