"""Generate an artificial text-layer PDF for the browser import test."""
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.colors import HexColor
from pathlib import Path
path=Path('tmp/pdfs/frontier.pdf')
path.parent.mkdir(parents=True, exist_ok=True)
c=Canvas(str(path),pagesize=(500,328))
c.setTitle('Synapse import fixture')
c.setFillColor(HexColor('#0b2032'))
c.rect(0,0,500,328,stroke=0,fill=1)
c.setFillColor(HexColor('#64e3d5'))
c.setFont('Helvetica-Bold',10)
c.drawString(28,293,'SYNAPSE   /   TEST FIXTURE     01')
c.setFillColor(HexColor('#f4f9ff'))
c.setFont('Helvetica-Bold',17)
c.drawString(28,255,'Title: Waterborne coating resins')
c.setFont('Helvetica',13)
for i,t in enumerate(['Type: paper','Reference: TEST-RESIN-101','Keywords: Waterborne coatings, film durability','SMILES: OCc1ccc(CO)cc1','Abstract: Comparison of polymer film materials.']):
 c.drawString(28,210-i*29,t)
c.setFont('Helvetica',10)
c.drawString(28,30,'Synthetic record for a local software check. No experimental claims.')
c.save()
