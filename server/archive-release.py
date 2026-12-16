"""Create portable release archives. Only include the verified package manifest entries."""
from pathlib import Path
import hashlib
import json
import sys
from zipfile import ZipFile, ZIP_STORED, ZIP_DEFLATED


def sha(stream):
    return hashlib.file_digest(stream,'sha256').hexdigest()


def archive(root):
    code = root / "SHA256SUMS"
    if code.exists():
        listing = {line[66:]:line[:64] for line in code.read_text().splitlines()}
        listing[code.name]=hashlib.sha256(code.read_bytes()).hexdigest()
    else:
        data = root / "synapse-data.json"
        listing = {item['path']:item['sha256'] for item in json.loads(data.read_text())['files']}
        listing[data.name]=hashlib.sha256(data.read_bytes()).hexdigest()
    output = root.with_suffix('.zip')
    partial = Path(str(output)+'.part')
    if output.exists() or partial.exists():
        raise ValueError('Use a new archive name: '+str(output))
    with ZipFile(partial,'x',compression=ZIP_DEFLATED,compresslevel=3,allowZip64=True) as z:
        for key in sorted(listing):
            path = root/key
            if not path.is_file() or path.is_symlink() or not path.resolve().is_relative_to(root.resolve()):
                raise ValueError('Unexpected path')
            compressed=ZIP_STORED if path.suffix in ('.gguf','.onnx','.zip') else ZIP_DEFLATED
            z.write(path,root.name+'/'+key,compress_type=compressed)
    with ZipFile(partial) as z:
        if len(z.namelist())!=len(listing):
            raise ValueError('Bad ZIP file count')
        for key,expected in listing.items():
            with z.open(root.name+'/'+key) as src:
                if sha(src)!=expected:
                    raise ValueError('Content mismatch: '+key)
    partial.replace(output)
    with output.open('rb') as src:
        checksum=sha(src)
    output.with_name(output.name+'.sha256').write_text(checksum+'  '+output.name+'\n')
    print(output.name,output.stat().st_size,len(listing),checksum,flush=True)


if __name__=='__main__':
    for name in sys.argv[1:]:
        archive(Path(name))
