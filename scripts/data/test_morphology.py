"""Development validator fixtures; run with bundled Python and existing pyarrow."""
import unittest
import numpy as np
from morphology import validate_neuron, iter_neurons
import pyarrow as pa


def nodes(ids=(0, 1, 2), parents=(-1, 0, 1)):
    return {"node_id": np.array(ids, dtype=np.int32), "parent_id": np.array(parents, dtype=np.int64),
            "x": np.array([1., 2., 3.], dtype=np.float32), "y": np.array([4., 5., 6.], dtype=np.float32),
            "z": np.array([7., 8., 9.], dtype=np.float32), "radius": np.array([1, 2, 3], dtype=np.int32)}


class ValidationTests(unittest.TestCase):
    def test_exact_valid_tree_bounds_and_disconnected_roots(self):
        self.assertEqual(validate_neuron(nodes()), {"nodeCount": 3, "rootCount": 1, "boundsNm": [1., 4., 7., 3., 6., 9.]})
        self.assertEqual(validate_neuron(nodes(parents=(-1, -1, 1)))["rootCount"], 2)
        self.assertEqual(validate_neuron(nodes(ids=(2, 0, 1), parents=(1, -1, 0)))["rootCount"], 1)

    def test_reject_missing_self_duplicate_negative_and_disconnected_cycle(self):
        for value in [nodes(parents=(-1, 4, 1)), nodes(parents=(-1, 1, 0)), nodes(ids=(0, 0, 2)),
                      nodes(ids=(-1, 0, 1)), nodes(parents=(-1, -2, 0)), nodes(parents=(-1, 2, 1)), nodes(parents=(2, 0, 1))]:
            with self.assertRaises(ValueError):
                validate_neuron(value)

    def test_reject_nonfinite_and_negative_radius(self):
        for key, bad in [("x", float("nan")), ("y", float("inf")), ("radius", -1)]:
            value = nodes()
            value[key][1] = bad
            with self.assertRaises(ValueError):
                validate_neuron(value)

    def test_stream_preserves_boundaries_and_rejects_repeated_neuron_groups(self):
        class File:
            def __init__(self, ids): self.ids = ids
            def iter_batches(self, **_kwargs):
                for ids in self.ids:
                    n = len(ids)
                    yield pa.RecordBatch.from_pydict({"node_id": list(range(n)), "parent_id": [-1]*n, "radius": [1]*n,
                                                     "x": [1.]*n, "y": [2.]*n, "z": [3.]*n, "neuron": ids})
        rows = list(iter_neurons(File([[7, 7, 8], [8, 8, 9]])))
        self.assertEqual([(identity, start, len(columns["node_id"])) for identity, start, columns in rows], [(7, 0, 2), (8, 2, 3), (9, 5, 1)])
        with self.assertRaises(ValueError):
            list(iter_neurons(File([[7, 8], [7]])))


if __name__ == "__main__":
    unittest.main()
