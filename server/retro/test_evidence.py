"""Deterministic, offline checks of the index, held-out votes and citation identity."""
from evidence import Index, DATA, fields, parse_molecule, patent_number, vote
import csv
import json
import random
import sys
import unittest


class EvidenceChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.index = Index()

    def test_stored_identity_and_exclusion(self):
        with DATA.open('rb') as data:
            for i in (0, 12, 101, 9955):
                data.seek(int(self.index.positions[i]))
                row = next(csv.reader([data.readline().decode('utf-8')]))
                a, b = map(parse_molecule, row[1].split('>>'))
                hits = self.index.query(a, b)
                self.assertTrue(hits)
                self.assertEqual(hits[0]['match'], 'exact')
                self.assertEqual(len(hits),len({p['id'] for p in hits}))
                self.assertTrue(all(p['match'] != 'exact' for p in self.index.query(a, b, heldout_id=patent_number(row[0]))))
                for hit in hits:
                    k = int(self.index.rows.searchsorted(hit['row']))
                    data.seek(int(self.index.positions[k]))
                    source = next(csv.reader([data.readline().decode('utf-8')]))
                    self.assertEqual(patent_number(source[0]), hit['id'])
                    self.assertEqual(fields(source), hit['conditions'])
                for prediction in vote(hits):
                    self.assertGreaterEqual(prediction['support'], 2)
                    for reference in prediction['sources']:
                        support=next(h for h in hits if h['id']==reference)
                        self.assertEqual(support['conditions'][prediction['role']], prediction['value'])

    def test_no_change_and_weak_match_abstain(self):
        molecule = parse_molecule('CCO')
        self.assertEqual(self.index.query(molecule,molecule),[])
        self.assertEqual(vote([{'similarity':.2}]*8),[])
        self.assertEqual(vote([]),[])

    def test_roles_are_not_joint_measurements(self):
        hits = [dict(id=str(i),similarity=.6,conditions={'solvent': 'A' if i<6 else 'B'}) for i in range(8)]
        prediction=vote(hits)
        self.assertEqual(len(prediction),1)
        self.assertEqual(prediction[0]['role'],'solvent')
        self.assertEqual(prediction[0]['support'],6)


def evaluate(n):
    index = Index()
    stats = {role:dict(labeled=0,emitted=0,matched=0) for role in ('solvent','reagent','catalyst')}
    selected=random.Random(1642).sample(range(len(index.rows)), n)
    with DATA.open('rb') as data:
        for i in selected:
            data.seek(int(index.positions[i]))
            row=next(csv.reader([data.readline().decode('utf-8')]))
            before,after=map(parse_molecule,row[1].split('>>'))
            actual=fields(row)
            hits=index.query(before,after,heldout_id=patent_number(row[0]))
            predicted={p['role']:p['value'] for p in vote(hits)}
            for role,value in actual.items():
                stats[role]['labeled']+=1
                if role in predicted:
                    stats[role]['emitted']+=1
                    stats[role]['matched']+=int(predicted[role]==value)
    print(json.dumps(dict(rows=n,seed=1642,excluding=['same patent','identical participant sets'],
                          scope='diagnostic sample of indexed data, not independent experimental validation',roles=stats),indent=2))


if __name__=='__main__':
    if '--evaluate' in sys.argv:
        evaluate(512)
    else:
        unittest.main(verbosity=2)
