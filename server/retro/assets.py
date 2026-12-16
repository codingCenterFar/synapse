"""Public USPTO expansion + filter checkpoints, PaRoutes v2 benchmark stocks."""
from pathlib import Path
import hashlib
import sys
import subprocess

ROOT = Path(__file__).resolve().parents[1] / 'models' / 'retro'
REVISION = '32e8d70f9496d36a57c8b504fc19887aaadd8219'
CHECKPOINT = 'checkpoints/aizynthfinder/uspto_model_onnx/'
FILES = {
    'model.onnx': (CHECKPOINT + 'model.onnx', 'bd0a3cb74cd7068de474c8fb789a00a66bc42c75636d66510ccac585ebe928f8'),
    'uspto_filter_model.onnx': (CHECKPOINT + 'aux/uspto_filter_model.onnx', 'ad29aa32bdfcbe37065045546493806cf04899c55386c438905d83fb14bb6320'),
    'uspto_templates.csv.gz': (CHECKPOINT + 'aux/uspto_templates.csv.gz', 'a4f1945e90cfa195538320833d68aed38f14e2fcc2f8afb5d958bc920edcafbe'),
    'n1-stock.txt': ('paroutes2/route_benchmarks/n1/stock.txt', 'b8641e2028846d995953b30f7acd36e7521d0301159518d172497340a0bfb115'),
    'n5-stock.txt': ('paroutes2/route_benchmarks/n5/stock.txt', '199ec2d9fad0638c3ae53f2ea091dcd6bf9207a938b12ae1aa9429c37dd097af'),
}

def digest(file):
    with file.open('rb') as stream:
        return hashlib.file_digest(stream,'sha256').hexdigest()

def verify(download=False):
    for name,(item,expected) in FILES.items():
        path=ROOT/name
        if path.exists() and digest(path)==expected:
            continue
        if not download:
            raise ValueError('校验失败或缺失 '+name)
        ROOT.mkdir(exist_ok=True,parents=True)
        temp=ROOT/(name+'.part')
        for host in ('huggingface.co','hf-mirror.com'):
            url=f'https://{host}/datasets/Ian-L/syntheseus-runtime/resolve/{REVISION}/{item}'
            result=subprocess.run(['curl','-fLsS','--connect-timeout','12','--max-time','400','--retry','1',
                                   '--proto','=https','--proto-redir','=https',url,'-o',str(temp)])
            if result.returncode==0 and digest(temp)==expected:
                temp.replace(path)
                break
        else:
            raise ValueError('未能取得已校验的模型文件 '+name)

def compile_stock():
    from rdkit import Chem, RDLogger
    RDLogger.DisableLog('rdApp.*')
    canonical=set()
    for filename in ('n1-stock.txt','n5-stock.txt'):
        for raw in (ROOT/filename).read_text().splitlines():
            mol=Chem.MolFromSmiles(raw.strip())
            if mol:
                canonical.add(Chem.MolToSmiles(mol))
    if len(canonical)<13000:
        raise ValueError('参考库解析失败')
    index=ROOT/'stock.smi'
    index.write_text('\n'.join(sorted(canonical))+'\n')
    print('PaRoutes reference structures:',len(canonical),digest(index))

if __name__=='__main__':
    check='--verify' in sys.argv
    verify(not check)
    print('SHA-256 OK:',', '.join(FILES))
    if not check:
        compile_stock()
