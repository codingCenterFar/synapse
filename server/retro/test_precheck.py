import unittest
from precheck import run_precheck


class PrecheckTest(unittest.TestCase):
    def test_flags_invalid_smiles_and_blacklist(self):
        res = run_precheck({
            "molecules": [
                {"id": "bad", "name": "坏结构", "smiles": "C(C(C"},
                {"id": "blk", "name": "黑名单分子", "smiles": "CC(=O)OC(=O)C"},
            ],
            "reactions": [],
            "blacklist": ["CC(=O)OC(=O)C"],
        })
        self.assertTrue(res["ok"])
        cats = {i["category"] for i in res["issues"]}
        self.assertIn("invalid-smiles", cats)
        self.assertIn("blacklist", cats)

    def test_detects_hazards_fg_conflicts_and_protecting_group_delta(self):
        res = run_precheck({
            "molecules": [
                {"id": "amine", "name": "苯胺", "smiles": "Nc1ccccc1"},
                {"id": "boc", "name": "Boc-苯胺", "smiles": "CC(C)(C)OC(=O)Nc1ccccc1"},
                {"id": "azide", "name": "叠氮物", "smiles": "c1ccccc1N=[N+]=[N-]"},
            ],
            "reactions": [
                {
                    "id": "r_pg",
                    "name": "Boc 保护",
                    "inputIds": ["amine"],
                    "outputId": "boc",
                    "status": "valid",
                    "conditions": {"reagents": "TFA HCl"},
                },
                {
                    "id": "r_manual",
                    "name": "人工经验步",
                    "inputIds": ["amine"],
                    "outputId": "azide",
                    "status": "manual",
                    "conditions": {"reagents": "n-BuLi"},
                },
            ],
            "blacklist": [],
        })
        self.assertTrue(res["ok"])
        self.assertIn("r_pg", res["pgReactionIds"])
        self.assertTrue(any(i["category"] == "hazard" and i.get("nodeId") == "azide" for i in res["issues"]))
        self.assertTrue(any(i["category"] == "fg-conflict" and i.get("reactionId") == "r_pg" for i in res["issues"]))
        # Manual step must skip reaction precheck
        self.assertFalse(any(i.get("reactionId") == "r_manual" for i in res["issues"]))

    def test_distinguishes_benzyl_ether_pg_from_benzylic_alcohol_substrate(self):
        res = run_precheck({
            "molecules": [
                {"id": "alc", "name": "1-(4-异丁基苯基)乙醇", "smiles": "CC(O)c1ccc(CC(C)C)cc1"},
                {"id": "co", "name": "一氧化碳", "smiles": "[C-]#[O+]"},
                {"id": "ibu", "name": "布洛芬", "smiles": "CC(C(=O)O)c1ccc(CC(C)C)cc1"},
                {"id": "bno", "name": "苄基苯酚醚", "smiles": "c1ccccc1COc2ccccc2"},
                {"id": "ph", "name": "苯酚", "smiles": "Oc1ccccc1"},
            ],
            "reactions": [
                {
                    "id": "r_carb",
                    "name": "羰基化",
                    "inputIds": ["alc", "co"],
                    "outputId": "ibu",
                    "status": "valid",
                    "conditions": {},
                },
                {
                    "id": "r_debn",
                    "name": "脱苄基保护",
                    "inputIds": ["bno"],
                    "outputId": "ph",
                    "status": "valid",
                    "conditions": {},
                },
            ],
            "blacklist": [],
        })
        self.assertTrue(res["ok"])
        self.assertNotIn("r_carb", res["pgReactionIds"])
        self.assertIn("r_debn", res["pgReactionIds"])

    def test_detects_intrinsic_mechanism_scale_risks_and_paroutes_stock_hits(self):
        res = run_precheck({
            "molecules": [
                {"id": "alc", "name": "1-(4-异丁基苯基)乙醇", "smiles": "CC(O)c1ccc(CC(C)C)cc1"},
                {"id": "co", "name": "一氧化碳", "smiles": "[C-]#[O+]"},
                {"id": "ibu", "name": "布洛芬", "smiles": "CC(C(=O)O)c1ccc(CC(C)C)cc1"},
                {"id": "ph", "name": "苯酚", "smiles": "Oc1ccccc1"},
                {"id": "nit", "name": "对硝基苯酚", "smiles": "O=[N+]([O-])c1ccc(O)cc1"},
                {"id": "cyh", "name": "环己烷", "smiles": "C1CCCCC1"},
                {"id": "bz", "name": "苯", "smiles": "c1ccccc1"},
                {"id": "unusual", "name": "罕见长链硅醚", "smiles": "CCCCCCCCCCCCCCCO[Si](C)(C)C(C)(C)C"},
            ],
            "reactions": [
                {"id": "r_co", "name": "羰基化", "inputIds": ["alc", "co"], "outputId": "ibu", "status": "valid"},
                {"id": "r_nit", "name": "芳环硝化", "inputIds": ["ph"], "outputId": "nit", "status": "valid"},
                {"id": "r_ar", "name": "脱氢芳构化", "inputIds": ["cyh"], "outputId": "bz", "status": "valid"},
            ],
            "blacklist": [],
        })
        self.assertTrue(res["ok"])
        rules = {r["rule"] for r in res["mechanismRisks"]}
        self.assertIn("toxic-gas-co", rules)
        self.assertIn("exotherm-nitration", rules)
        self.assertIn("extreme-temp-dehydrogenation", rules)
        if res["stockCatalogSize"] > 0:
            self.assertIn("ph", res["stockMoleculeIds"])
            self.assertNotIn("unusual", res["stockMoleculeIds"])


if __name__ == "__main__":
    unittest.main()
