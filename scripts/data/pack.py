"""Pack the complete 2024 proofread graph into lossless local BFG1 CSR arrays.

Run from repository root. Raw files remain in a development-only cache outside
the repository. Dependencies: numpy and pyarrow (development only).
"""
from __future__ import annotations

import argparse
from collections import Counter
import csv
import json
from pathlib import Path
import struct
import sys
import time

try:
    import pyarrow.feather as feather
except ImportError:
    sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "data-cache" / "python-packages"))
    import pyarrow.feather as feather
import numpy as np

from acquire import ANNOTATION_COMMIT, ANNOTATION_NAME, ANNOTATION_URL, ANNOTATION_SHA256, digest

RELEASE = "FlyWire FAFB 783 (2024), Zenodo 10676866 / 783.0"
SCOPE = "full-proofread-fafb-783"
NT_CODES = {"acetylcholine": 1, "gaba": 2, "glutamate": 3,
            "dopamine": 4, "octopamine": 5, "serotonin": 6}
ROLE_CODES = {"sensory": 1, "descending": 2, "motor": 3}
EXPECTED_MD5 = {
    "proofread_connections_783.feather": "f48f972d262323a102aed49af1396b8a",
    "proofread_root_ids_783.npy": "e0e6c19732fd8c7a4e39a2d170105421",
}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--cache", type=Path, default=Path("../data-cache"))
    parser.add_argument("--output", type=Path, default=Path("public/data/fafb-783"))
    args = parser.parse_args()
    started = time.time()
    args.output.mkdir(parents=True, exist_ok=True)
    sources = []
    for name, md5 in EXPECTED_MD5.items():
        path = args.cache / name
        if digest(path, "md5") != md5:
            raise RuntimeError(f"Official source MD5 mismatch: {name}")
        sources.append({"file": name, "url": f"https://zenodo.org/records/10676866/files/{name}?download=1",
                        "bytes": path.stat().st_size, "md5": md5, "sha256": digest(path),
                        "license": "CC-BY-4.0"})
    roots = np.sort(np.load(args.cache / "proofread_root_ids_783.npy").astype("<u8"))
    n = len(roots)
    if n != 139255 or len(np.unique(roots)) != n:
        raise RuntimeError("Release neuron count or ID uniqueness mismatch")
    annotation_path = args.cache / ANNOTATION_NAME
    with annotation_path.open(encoding="utf-8", newline="") as stream:
        annotation_rows = list(csv.DictReader(stream, delimiter="\t"))
    annotations = {int(row["root_id"]): row for row in annotation_rows}
    if len(annotations) != n or set(annotations) != set(roots.tolist()):
        raise RuntimeError("2024 annotation IDs do not exactly match official release roots")
    source_annotation_sha = digest(annotation_path)
    if source_annotation_sha != ANNOTATION_SHA256:
        raise RuntimeError("Pinned publication annotation SHA256 mismatch")
    sources.append({"file": ANNOTATION_NAME, "url": ANNOTATION_URL,
                    "bytes": annotation_path.stat().st_size, "sha256": source_annotation_sha,
                    "release": "v2.1.0 (2024-07-30; publication annotations)", "commit": ANNOTATION_COMMIT,
                    "license": "CC-BY-4.0 (Nature paper Supplementary Data 1; repository file verified identical)",
                    "paperSupplement": "https://media.springernature.com/original/springer-static/esm/art%3A10.1038%2Fs41586-024-07686-5/MediaObjects/41586_2024_7686_MOESM5_ESM.tsv"})
    print("Reading official unthresholded proofread connectivity", flush=True)
    table = feather.read_table(args.cache / "proofread_connections_783.feather",
                               columns=["pre_pt_root_id", "post_pt_root_id", "syn_count"], memory_map=True)
    source_rows = table.num_rows
    pre = table.column("pre_pt_root_id").combine_chunks().to_numpy().astype(np.uint64)
    post = table.column("post_pt_root_id").combine_chunks().to_numpy().astype(np.uint64)
    counts = table.column("syn_count").combine_chunks().to_numpy().astype(np.uint64)
    del table
    if counts.min() < 1:
        raise RuntimeError("Source contains zero or negative site counts")
    source_sites = int(counts.sum(dtype=np.uint64))
    pre_index = np.searchsorted(roots, pre)
    post_index = np.searchsorted(roots, post)
    if (pre_index >= n).any() or (post_index >= n).any() or not np.array_equal(roots[pre_index], pre) or not np.array_equal(roots[post_index], post):
        raise RuntimeError("Source endpoint is not in complete proofread root set")
    del pre, post
    # Combining neuropil rows is lossless for point-neuron simulation: each
    # directed pair's integer chemical site count is exactly preserved.
    keys = pre_index.astype(np.uint64) * n + post_index.astype(np.uint64)
    del pre_index, post_index
    order = np.argsort(keys, kind="stable")
    keys = keys[order]
    counts = counts[order]
    starts = np.concatenate(([0], np.flatnonzero(keys[1:] != keys[:-1]) + 1))
    packed_counts = np.add.reduceat(counts, starts)
    unique_keys = keys[starts]
    del keys, counts, order, starts
    e = len(unique_keys)
    if e >= 2**32 or packed_counts.max() >= 2**32:
        raise RuntimeError("u32 format limit exceeded; version format before packing")
    if int(packed_counts.sum(dtype=np.uint64)) != source_sites:
        raise RuntimeError("Site total changed during neuropil aggregation")
    src = (unique_keys // n).astype(np.uint32)
    targets = (unique_keys % n).astype("<u4")
    del unique_keys
    row_offsets = np.concatenate(([0], np.cumsum(np.bincount(src, minlength=n), dtype=np.uint64))).astype("<u4")
    packed_counts = packed_counts.astype("<u4")
    transmitter = np.array([NT_CODES.get(annotations[int(root)]["top_nt"], 0) for root in roots], dtype="u1")
    roles = np.array([ROLE_CODES.get(annotations[int(root)]["super_class"], 0) for root in roots], dtype="u1")
    arrays = [("neuronIds", "u64", roots), ("rowOffsets", "u32", row_offsets),
              ("targets", "u32", targets), ("synapseCounts", "u32", packed_counts),
              ("transmitter", "u8", transmitter), ("roles", "u8", roles)]
    byte_offset = 16384
    sections = []
    for name, dtype, array in arrays:
        byte_offset = (byte_offset + 7) // 8 * 8
        sections.append({"name": name, "dtype": dtype, "byteOffset": byte_offset, "length": len(array)})
        byte_offset += array.nbytes
    header = {"schema": 1, "release": RELEASE, "scope": SCOPE, "neuronCount": n,
              "edgeCount": e, "synapseSites": source_sites, "sourceRows": source_rows,
              "sections": sections, "dataStart": 16384,
              "transmitterCodes": {"unknown": 0, **NT_CODES}, "roleCodes": {"unknownOrOther": 0, **ROLE_CODES},
              "edgePolicy": "All >=1-site proofread directed pairs; neuropil rows summed; self edges retained; no >=5-site pruning",
              "sourceDoi": "10.5281/zenodo.10676866", "sourceLicense": "CC-BY-4.0",
              "annotationCommit": ANNOTATION_COMMIT}
    encoded = json.dumps(header, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    if len(encoded) + 8 > 16384:
        raise RuntimeError("Header exceeds reserved data start")
    graph = args.output / "graph.bin"
    with graph.open("wb") as stream:
        stream.write(b"BFG1" + struct.pack("<I", len(encoded)) + encoded)
        for section, (_, _, array) in zip(sections, arrays):
            stream.write(bytes(section["byteOffset"] - stream.tell()))
            array.tofile(stream)
    fields = ["rootId", "cellType", "hemibrainType", "superClass", "cellClass", "cellSubClass", "side", "topNt", "topNtConfidence", "anchorNm"]
    metadata_rows = []
    for root in roots:
        row = annotations[int(root)]
        confidence = float(row["top_nt_conf"]) if row["top_nt_conf"] else None
        position = [int(row["pos_x"]) * 4, int(row["pos_y"]) * 4, int(row["pos_z"]) * 40]
        metadata_rows.append([str(root), row["cell_type"], row["hemibrain_type"], row["super_class"], row["cell_class"], row["cell_sub_class"], row["side"], row["top_nt"], confidence, position])
    annotation_output = args.output / "annotations.json"
    annotation_output.write_text(json.dumps({"schema": 1, "release": "Schlegel et al. 2024 v2.1.0", "ordering": "same sorted root IDs as graph.bin neuronIds", "fields": fields, "neurons": metadata_rows,
          "positionNote": "One representative anchor, not neuron morphology; source4x4x40nm coordinates converted to nanometres"}, separators=(",", ":")), encoding="utf-8")
    stats = {"sourceRows": source_rows, "mergedNeuropilRows": source_rows - e,
             "isolatedOutgoingNeuronsRetained": int(np.count_nonzero(row_offsets[1:] == row_offsets[:-1])),
             "isolatedIncomingNeuronsRetained": int(np.count_nonzero(np.bincount(targets, minlength=n) == 0)),
             "selfConnectionsRetained": int(np.count_nonzero(src == targets)),
             "minimumPairSites": int(packed_counts.min()), "maximumPairSites": int(packed_counts.max()),
             "oneSitePairsRetained": int(np.count_nonzero(packed_counts == 1)),
             "transmitterCounts": dict(Counter(annotations[int(root)]["top_nt"] or "unknown" for root in roots)),
             "superClassCounts": dict(Counter(annotations[int(root)]["super_class"] for root in roots)),
             "rolesCounts": {str(code): int(np.count_nonzero(roles == code)) for code in range(4)}}
    manifest = {"schema": 1, "release": RELEASE, "scope": SCOPE, "graphFile": "graph.bin",
                "sha256": digest(graph), "bytes": graph.stat().st_size, "neuronCount": n,
                "edgeCount": e, "synapseSites": source_sites, "annotationsFile": "annotations.json",
                "annotationsSha256": digest(annotation_output), "annotationsBytes": annotation_output.stat().st_size,
                "annotationNeuronCount": len(metadata_rows), "license": "CC-BY-4.0", "sources": sources,
                "aggregation": "Sum syn_count over all neuropil rows for each directed pre/post pair; retain every proofread root, all >=1 site connections and self edges",
                "upstreamDetectionThreshold": "Published release cleft_score>=50; not all EM synapses or physiology are recovered",
                "statistics": stats,
                "morphology": {"bundled": False, "status": "pending separate 5.36GB all-neuron skeleton acquisition; anchors are not morphology", "url": "https://zenodo.org/records/10877326", "file": "sk_lod1_783_healed_ds2.parquet", "bytes": 5355543468, "md5": "a4c104776f33ec539ef859064c4de3df", "license": "CC-BY-4.0"},
                "limitations": ["Adult female brain only; not whole CNS, full peripheral sensors/motors or male reconstruction", "EM graph plus predicted transmitter is not validated live dynamics", "Representative annotation anchors do not reconstruct morphology", "No pair-count threshold beyond the published >=1-site proofread graph"],
                "packedUtc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "packingSeconds": round(time.time() - started, 3)}
    (args.output / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps({"graph": {key: manifest[key] for key in ["bytes", "sha256", "neuronCount", "edgeCount", "synapseSites"]}, "statistics": stats, "packingSeconds": manifest["packingSeconds"]}, indent=2), flush=True)


if __name__ == "__main__":
    main()
