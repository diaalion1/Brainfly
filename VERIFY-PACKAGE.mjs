import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const root=dirname(fileURLToPath(import.meta.url));
const manifest=JSON.parse(await readFile(resolve(root,'RELEASE-MANIFEST.json'),'utf8'));
let n=0,bytes=0;
for(const row of manifest.files){
 const p=resolve(root,row.path);
 if(!p.startsWith(root+sep)) throw new Error('Manifest path escape');
 const h=createHash('sha256');let size=0;
 for await (const b of createReadStream(p)){ h.update(b);size+=b.length; }
 if(size!==row.bytes||h.digest('hex')!==row.sha256) throw new Error(`Package mismatch: ${row.path}`);
 n++;bytes+=size;
}
console.log(`PASS: ${n} installed package files (${bytes} bytes); exact pinned morphology and code included.`);
