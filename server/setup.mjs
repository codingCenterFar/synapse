import {createHash} from 'node:crypto';
import {createReadStream,existsSync} from 'node:fs';
import {mkdir,rename} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

// Pinned Qwen weights are kept outside Vite's asset graph.
const folder=fileURLToPath(new URL('./models/',import.meta.url));
const sha='061b54daade076b5d3362dac252678d17da8c68f07560be70818cace6590cb1a';
const filename='Qwen3-1.7B-Q8_0.gguf';
const final=folder+filename;
const temp=folder+'qwen.partial';
const revision='dc80e1956e7551cd4aa5309c914e767b69188639';
await mkdir(folder,{recursive:true});
if(!existsSync(final)&&!process.argv.includes('--verify')){
  const args=['-fL','--proto','=https','--proto-redir','=https','--connect-timeout','20','--retry','2','-o',temp];
  execFileSync('curl',[...args,'https://modelscope.cn/models/Qwen/Qwen3-1.7B-GGUF/resolve/'+revision+'/'+filename],{stdio:'inherit'});
}
const hash=createHash('sha256');
for await(const part of createReadStream(existsSync(final)?final:temp))hash.update(part);
if(hash.digest('hex')!==sha)throw new Error('模型文件校验失败，未启用此文件。');
if(!existsSync(final))await rename(temp,final);
console.log(filename+' · SHA-256 校验通过');
