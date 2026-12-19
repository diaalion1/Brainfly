# Brainfly

**A 3D fruit-fly simulator driven by a real connectome.** Each fly's behaviour comes from a spiking neural network. Simulated senses (smell, touch, wind, light) feed the neurons, and motor-neuron spikes move a physics-based body. Nothing is scripted.

![Brainfly demo](docs/media/demo.gif)

## What it does

- **Two brain modes**
  - **Sandbox:** a fast synthetic 4,096-neuron circuit.
  - **Scientific:** the complete [FlyWire](https://flywire.ai/) adult *Drosophila* brain, with 139,255 neurons and 15.1 million connections (54.5 million synapses), running as a leaky integrate-and-fire network in a Web Worker.
- **Closed sensory → neural → motor loop:** moving scent plumes, wind, food, water, predators and crushing forces become receptor currents. Motor spikes drive rigid-body flies (Three.js + cannon-es).
- **Learning in the session:** spike-timing plasticity during light/odour–sugar and shock conditioning, shown as live learning curves. Learning lives in RAM only, so a reset restores the exact original brain.
- **Social behaviour:** courtship, mating, eggs and naive offspring. Chemical, song, visual and airflow communication can be analysed in a study panel.
- **Recording and replay:** lossless recording of all brains with seeking, integrity checks and JSON/CSV export.
- **Tested:** 396 automated tests, strict TypeScript, source/memory/neural-path audits and two 20-minute stress runs with 4 brains each.

> [!NOTE]
> Brainfly is an engineering/research sandbox, not a validated model of fly biology. Some sensory and motor mappings in Scientific mode are disclosed proxies. See [`design/ASSUMPTIONS.md`](design/ASSUMPTIONS.md) for the documented limits.

## Run it

Requires Node.js 24+ and a WebGL2 browser.

```bash
npm install
npm run dev        # development server
npm run check      # typecheck, tests, audits and production build
```

**Connectome data is not stored in this repo.** The FlyWire graph, annotations and neuron skeletons are several GB. Download and pack them from the official FlyWire releases with the scripts in [`scripts/data/`](scripts/data/README.md) (Python 3.12, NumPy, PyArrow):

```bash
python scripts/data/acquire.py --cache ../data-cache
python scripts/data/pack.py --cache ../data-cache
```

The packed files are checked against the SHA-256 hashes pinned in [`public/data/fafb-783/manifest.json`](public/data/fafb-783/manifest.json). Scientific mode and `npm run check` need these files.

## Data credits: FlyWire

Brainfly's Scientific mode is built on the **FlyWire whole-brain connectome** (FAFB, materialization 783), created by the [FlyWire Consortium](https://flywire.ai/). Explore the connectome in [FlyWire Codex](https://codex.flywire.ai/).

| Dataset | Source | License |
| --- | --- | --- |
| Connectivity, release 783 | [Zenodo 10676866](https://zenodo.org/records/10676866) | CC BY 4.0 |
| Cell-type annotations v2.1.0 | [flyconnectome/flywire_annotations](https://github.com/flyconnectome/flywire_annotations) | CC BY 4.0 |
| Neuron skeletons | [Zenodo 10877326](https://zenodo.org/records/10877326) | CC BY 4.0 |

Please cite the original work:

- Dorkenwald, S. et al. *Neuronal wiring diagram of an adult brain.* Nature 634, 124–138 (2024). [doi:10.1038/s41586-024-07558-y](https://doi.org/10.1038/s41586-024-07558-y)
- Schlegel, P. et al. *Whole-brain annotation and multi-connectome cell typing of Drosophila.* Nature 634, 139–152 (2024). [doi:10.1038/s41586-024-07686-5](https://doi.org/10.1038/s41586-024-07686-5)
- Zheng, Z. et al. *A complete electron microscopy volume of the brain of adult Drosophila melanogaster.* Cell 174, 730–743 (2018). [doi:10.1016/j.cell.2018.06.019](https://doi.org/10.1016/j.cell.2018.06.019)
- Synapse detection: Buhmann, J. et al. Nature Methods 18, 771–774 (2021). Neurotransmitter predictions: Eckstein, N., Bates, A. S. et al. Cell 187, 2574–2594 (2024).

Brainfly transforms these datasets: it sums synapses into neuron pairs, compacts annotations and packs skeleton geometry. No connections are invented. The original authors have not endorsed this project. Full attribution and the list of changes are in [`THIRD_PARTY.md`](THIRD_PARTY.md).

## More documentation

- [`TECHNICAL.md`](TECHNICAL.md): full engineering notes and verification results
- [`docs/`](docs): training, replay, extension APIs and feature guides
- [`design/`](design): acceptance criteria, assumptions and progress log
