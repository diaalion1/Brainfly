# Third-party notices

Runtime libraries are bundled locally; no CDN is used. Installed package license files remain authoritative.

## Three.js 0.186.1

Includes OrbitControls. Source: [three.js](https://threejs.org/) and [repository](https://github.com/mrdoob/three.js).

The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.

## Cannon-es 0.20.0

Rigid-body physics. Source: [pmndrs/cannon-es](https://github.com/pmndrs/cannon-es).
The notice below is retained from the installed package LICENSE:

Copyright (c) 2015 cannon.js Authors

Permission is hereby granted, free of charge, to any person
obtaining a copy of this software and associated documentation
files (the "Software"), to deal in the Software without
restriction, including without limitation the rights to use, copy,
modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be
included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE
LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION
OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION
WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## FlyWire FAFB 783 connectivity and annotations — CC BY 4.0

The local installation redistributes transformed scientific **data**, not copied neural simulator source code.

- FlyWire Consortium, *FlyWire Whole-brain Connectome Connectivity Data*, release **783.0**, 2 June 2024, [Zenodo 10676866](https://zenodo.org/records/10676866); DOI [10.5281/zenodo.10676866](https://doi.org/10.5281/zenodo.10676866). Official proofread_connections_783.feather and proofread_root_ids_783.npy. Cite Dorkenwald et al. (2024), *Neuronal wiring diagram of an adult brain*, Nature 634, 124–138, [doi:10.1038/s41586-024-07558-y](https://doi.org/10.1038/s41586-024-07558-y).
- Schlegel et al. (2024), *Whole-brain annotation and multi-connectome cell typing of Drosophila*, Nature 634, 139–152, [doi:10.1038/s41586-024-07686-5](https://doi.org/10.1038/s41586-024-07686-5). [Publication annotation mirror](https://github.com/flyconnectome/flywire_annotations), **v2.1.0**, commit ebd66db2596fcc39c6950fb54ea3efa00f7fe8a0; mirrored TSV independently verified identical to Supplementary Data 1.
- Source synapse detection: Buhmann et al. (2021), [doi:10.1038/s41592-021-01183-7](https://doi.org/10.1038/s41592-021-01183-7). Source transmitter predictions: Eckstein, Bates et al. (2024), [Cell paper](https://www.cell.com/cell/fulltext/S0092-8674(24)00307-6). These are inherited dataset predictions, not app measurements.

These datasets are licensed under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/) ([legal code](https://creativecommons.org/licenses/by/4.0/legalcode)). Retain attribution and indicate transformations when redistributing. No endorsement by the original authors is implied.

Changes made by Brainfly's development-only packer: sum neuropil-specific synapse rows into directed point-neuron pairs, sort exact 64-bit root IDs and preserve all release roots and >=1-site connections, encode a compact CSR graph, compact annotations, and convert one representative spatial anchor from source voxels to nm. No connections are invented. The transformed graph and annotation hashes, source hashes, release pin and limitations are recorded in [the manifest](public/data/fafb-783/manifest.json) and [preparation documentation](scripts/data/README.md).

This is the full published **proofread adult female brain** release, not whole CNS, male reconstruction, complete physiology or all biological synapses. Morphology is a separate archive and is not included. Procedural fly body meshes are generated by this project and are not redistributed anatomical assets.

## Development-only tools

Not needed to run dist/: TypeScript **7.0.2**, Apache-2.0; Vite **8.3.5**, MIT; @types/three **0.186.0**, MIT; @types/node **26.6.5**, MIT. Full development dependency graph and exact versions are in package-lock.json.

Python, NumPy and PyArrow are used only for dataset preparation and are not bundled as a browser runtime. The neural LIF reference is independently implemented using cited scientific models; Brian2, GeNN, NEST and author simulator source code are not runtime dependencies or redistributed implementations.
