"""Offline integration checks. These load the two real ONNX graphs."""
import unittest
from unittest.mock import patch

from predict import Predictor, InvalidInput, canonical


class TestPredictor(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.predictor = Predictor()

    def submit(self, smiles, routes=5, steps=8):
        return self.predictor.predict({
            "input": {"mode": "molecule", "smiles": smiles},
            "options": {"maxRoutes": routes, "maxSteps": steps, "strategy": "balanced"},
        })

    def test_graph_identity_and_evidence(self):
        smiles = "CCOC(=O)c1ccc(OC)c(OC)c1"
        result = self.submit(smiles)
        self.assertEqual(result["source"], "api")
        self.assertEqual(result["model"]["dataset"], "USPTO")
        self.assertTrue(any(route["steps"] >= 2 for route in result["routes"]))
        for route in result["routes"]:
            self.assertEqual(len(route["reactions"]), route["steps"])
            self.assertEqual(
                {node["smiles"] for node in route["nodes"] if node["kind"] == "target"},
                {smiles},
            )
            starts = [node for node in route["nodes"] if node["kind"] == "starting"]
            matched = sum(canonical(node["smiles"]) in self.predictor.stock for node in starts)
            self.assertEqual(route["model"], {
                "total": len(starts), "matched": matched, "solved": matched == len(starts),
            })
            available = {node["id"] for node in starts}
            for rx in route["reactions"]:
                self.assertTrue(set(rx["inputs"]).issubset(available))
                self.assertNotIn(rx["output"], available)
                available.add(rx["output"])
                self.assertIn(rx["prediction"]["template"], range(42554))
                self.assertGreaterEqual(rx["prediction"]["filter"], .05)
                self.assertGreater(rx["prediction"]["prior"], 0)
            self.assertIn("target", available)

    def test_no_exact_stock_is_not_a_solved_route(self):
        with patch.object(self.predictor, "stock", set()):
            result = self.submit("CCOC(=O)C", routes=2, steps=1)
        self.assertTrue(result["routes"])
        self.assertLessEqual(len(result["routes"]), 2)
        for route in result["routes"]:
            self.assertEqual(route["steps"], 1)
            self.assertFalse(route["model"]["solved"])
            self.assertEqual(route["availability"], 0)

    def test_unmatched_and_invalid_inputs(self):
        self.assertEqual(self.submit("C")["routes"], [])
        for smiles in ["CCO.C", "CCO>>C", "*", "C1CC", "not a structure"]:
            with self.subTest(smiles=smiles), self.assertRaises(InvalidInput):
                self.submit(smiles)

    def test_equivalent_smiles_keep_order_without_persisting_target(self):
        first = self.submit("CCOC(=O)C", steps=1)
        second = self.submit("CC(=O)OCC", steps=1)
        self.assertNotEqual(first["id"], second["id"])
        self.assertEqual([r["id"] for r in first["routes"]], [r["id"] for r in second["routes"]])

    def test_bridge_exact_blacklist_and_tanimoto_fallback(self):
        # Exact 1-step bridge from aspirin to salicylic acid
        exact = self.predictor.bridge({
            "downstream": "CC(=O)Oc1ccccc1C(=O)O",
            "upstreams": ["O=C(O)c1ccccc1O"],
            "maxDepth": 2,
            "exclude": [],
        })
        self.assertTrue(exact["ok"])
        self.assertEqual(exact["mode"], "exact")
        self.assertTrue(len(exact["paths"]) >= 1)
        self.assertIn(canonical("O=C(O)c1ccccc1O"), exact["paths"][0]["matchedUpstreams"])

        # Excluding acetic anhydride must never return it in bridge paths or fallback
        ac2o = canonical("CC(=O)OC(=O)C")
        fallback = self.predictor.bridge({
            "downstream": "CC(=O)Oc1ccccc1C(=O)O",
            "upstreams": ["c1ccc2ccccc2c1"],
            "maxDepth": 1,
            "exclude": [ac2o],
        })
        self.assertTrue(fallback["ok"])
        self.assertEqual(fallback["mode"], "fallback")
        self.assertTrue(1 <= len(fallback["fallbackPrecursors"]) <= 3)
        for cand in fallback["fallbackPrecursors"]:
            self.assertGreaterEqual(cand["tanimoto"], 0.0)
            for step in cand["stepsFromDownstream"]:
                self.assertNotIn(ac2o, step["inputs"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
