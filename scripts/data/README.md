# Full 2024 FAFB 783 data preparation

These scripts run during development only. The browser reads bundled local
baseline assets through the application asset adapter; it never reads the raw
cache, accesses the public services, or loads learned state.

From the repository root, with Python 3.12, NumPy and PyArrow installed:

```powershell
python scripts/data/acquire.py --cache ../data-cache
python scripts/data/pack.py --cache ../data-cache
node --experimental-strip-types --test tests/data-integrity.test.ts
```

`acquire.py` supports resumable exact byte-range downloads and verifies the
official Zenodo MD5 values. `pack.py` verifies the sources again, requires an
exact 139,255-neuron ID match, packs 64-bit IDs without converting them to
JavaScript numbers, and emits SHA-256 manifests. Raw downloads and temporary
ranges live outside this repository. NumPy/PyArrow are development tools, not
runtime dependencies. The observed preparation used PyArrow 26.0.0.

## Provenance and attribution

- FlyWire Consortium, *FlyWire Whole-brain Connectome Connectivity Data*,
  release **783.0**, 2 June 2024,
  [Zenodo 10676866](https://zenodo.org/records/10676866).
  Dataset license from the record API: **CC BY 4.0**.
  Cite Dorkenwald et al., *Neuronal wiring diagram of an adult brain*,
  Nature 634, 124–138 (2024),
  [doi:10.1038/s41586-024-07558-y](https://doi.org/10.1038/s41586-024-07558-y).
- Schlegel et al., *Whole-brain annotation and multi-connectome cell typing
  of Drosophila*, Nature 634, 139–152 (2024),
  [doi:10.1038/s41586-024-07686-5](https://doi.org/10.1038/s41586-024-07686-5).
  Annotations pinned to author repository **v2.1.0**, commit
  `ebd66db2596fcc39c6950fb54ea3efa00f7fe8a0`, 30 July 2024. The repository release
  explicitly identifies this as the version reported in both 2024 papers.
  Its 27,015,208-byte TSV was independently downloaded from the Nature paper's
  Supplementary Data 1 and has **identical SHA-256**
  `30be6c73975a70c56d930e27911f36455d3886e15abf383b78edd2a5d679e0b6`.
  That supplement is covered by the paper's **CC BY 4.0** license.
- Synapse detection: Buhmann et al. (2021),
  [doi:10.1038/s41592-021-01183-7](https://doi.org/10.1038/s41592-021-01183-7).
  Transmitter predictions: Eckstein, Bates et al. (2024),
  [Cell paper](https://www.cell.com/cell/fulltext/S0092-8674(24)00307-6).
  See the Zenodo description for the combined pipeline and cleft-detection
  credit (Heinrich et al. 2018).

License: [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/).
Changes: neuropil-specific rows are aggregated into a directed point-neuron
graph; root IDs are sorted and represented by exact index mappings; annotations
are compacted, and one representative spatial anchor is converted from
4×4×40 nm voxel coordinates to nm. This transformation adds no connections.

Codex required sign-in when examined. The official paper-linked Zenodo archive
was the public fallback, with no credentials used and no dataset substitution.

## Verified graph

The official `proofread_connections_783.feather` is unthresholded by pair count:
one row per directed neuron pair and neuropil with at least one published site.
It contains **16,847,997 rows** representing **54,492,922 chemical sites**.
Summing neuropil rows yields **15,091,983 directed pairs**. No >=5-site cutoff
is applied; **7,496,016 one-site pairs** remain. Every one of **139,255** official
proofread roots remains, including **1,250** without outgoing edges and
**2,165** without incoming edges. The source contains no self edges; the packer
would retain any if present. The raw archive's existing cleft-score threshold
is part of the published reconstruction, not evidence that every biological
synapse was recovered.

`graph.bin` is **122,701,831 bytes**, SHA-256
`bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c`.
`annotations.json` is **16,387,047 bytes**, SHA-256
`14e21c70300113e26d68f0a8c7269d6572f97bfba614276a832e01e120db5a37`.

The graph is the full **published proofread adult female brain** release.
The larger ~130M-site archive additionally contains unproofread fragments and
is not the 139,255-neuron brain baseline. Female brain does not mean whole
CNS, male reconstruction, complete peripheral physiology, or validated LIF
parameters. Published roles include 16,903 sensory neurons, 1,303 descending
neurons and 106 motor neurons; this classification does not establish a
validated body kinematics mapping.

Predicted transmitter counts: ACh 86,194; GABA 19,174; glutamate 24,880;
dopamine 5,909; octopamine 216; serotonin 2,281; unknown 601. These are the
published `top_nt` predictions, not measurements made by the application.
No transmitter is invented for the unknown neurons.

## BFG1 file format, schema 1

- Bytes 0–3: ASCII `BFG1`.
- Bytes 4–7: little-endian unsigned 32-bit JSON header byte length.
- Bytes 8 onward: UTF-8 JSON header, then zero padding.
- `header.schema=1`, `scope='full-proofread-fafb-783'`, release/count/site totals.
- `header.sections[]`: `name`, `dtype` (`u64`, `u32`, `u8`), absolute
  `byteOffset`, element `length`. Each section starts on an 8-byte boundary.
- `neuronIds`: sorted exact u64 roots; `rowOffsets`: u32 N+1 CSR offsets;
  `targets`: u32 E target indices; `synapseCounts`: u32 E chemical site counts.
- `transmitter`: u8 N, codes 0 unknown, 1 ACh, 2 GABA, 3 glutamate,
  4 dopamine, 5 octopamine, 6 serotonin.
- `roles`: u8 N, codes 0 other/unknown, 1 sensory, 2 descending, 3 motor.

All arrays are little endian. The packer checks endpoints, site totals,
duplicate aggregation and u32 format limits. The runtime parser separately
validates section bounds, IDs, indices and weighted site totals. The manifest
pins the entire packed graph and compact annotations.

`annotations.json` uses a `fields` list plus `neurons` rows in exactly the
same sorted ID order as `neuronIds`. Root IDs are decimal strings. An
`anchorNm` entry is one spatial point, never a neuron skeleton or mesh.

## Morphology acquisition and validation

The official all-neuron skeleton archive is publicly available at
[Zenodo 10877326](https://zenodo.org/records/10877326):
`sk_lod1_783_healed_ds2.parquet`, **5,355,543,468 bytes**,
MD5 `a4c104776f33ec539ef859064c4de3df`, CC BY 4.0. The archive describes healed,
2× downsampled skeletons generated from LOD1 meshes, in nm. Its availability
is now verified by a complete local byte/hash and all-node validation pass.
`morphology.py` produces the installed per-neuron index and provenance manifest;
all 139,255 graph roots are covered. The original archive and the complete
6.44 GB lossless node binary stay in the explicit F: asset installation. See
`docs/TRAINING-AND-STUDIES.md` for paths, the byte-range server mount and the
reproducible validator command options. Current point-neuron dynamics and the
anchor viewer do not use skeleton geometry; acquisition is not a morphology
viewer or compartmental electrical model.
