import { createServer } from 'node:http';
import { readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { httpError, serveFile } from './serve-file.mjs';

const MORPHOLOGY_ROUTE = '/data/fafb-783/morphology/swc-783-full.bin';
const GEOMETRY_FILE = 'swc-783-full.bin';

function inside(directory, file) {
  const child = relative(directory, file);
  return child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child);
}

/** Origin-form paths are decoded before dot-segment checks; no URL normalization hides traversal. */
function requestPath(url) {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//')) throw new Error('Invalid local path');
  const path = decodeURIComponent(url.split('?')[0]);
  if (/[\\\0]/.test(path) || path.split('/').some(part => part === '..' || part === '.')) throw new Error('Invalid local path');
  return path;
}

/** The external mount is a single fixed immutable morphology asset, never a file browser. */
async function morphologyFile(root, installationFile, override) {
  const manifest = JSON.parse(await readFile(resolve(root, 'data/fafb-783/morphology/manifest.json'), 'utf8'));
  if (manifest?.geometry?.packed !== true || manifest.geometry.binaryFile !== GEOMETRY_FILE || !Number.isSafeInteger(manifest.geometry.bytes) || manifest.geometry.bytes <= 0) throw new Error('Invalid installed morphology manifest');
  const setting = override || JSON.parse(await readFile(installationFile, 'utf8')).directory;
  if (typeof setting !== 'string' || !isAbsolute(setting)) throw new Error('Morphology installation requires an absolute local directory');
  const directory = await realpath(setting), path = await realpath(resolve(directory, GEOMETRY_FILE));
  if (!inside(directory, path)) throw new Error('Morphology file is outside the installed asset directory');
  return { path, bytes: manifest.geometry.bytes };
}

export function createOfflineServer(options = {}) {
  const root = resolve(options.root ?? 'dist');
  const installationFile = resolve(options.installationFile ?? 'work/morphology-installation.json');
  const morphologyDirectory = options.morphologyDirectory ?? process.env.BRAINFLY_MORPHOLOGY_DIR;
  return createServer(async (request, response) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') { httpError(request, response, 405, 'Only GET and HEAD are supported.', { Allow: 'GET, HEAD' }); return; }
    let pathname;
    try { pathname = requestPath(request.url); }
    catch { httpError(request, response, 403, 'Invalid local path.'); return; }
    if (pathname === MORPHOLOGY_ROUTE) {
      try {
        const file = await morphologyFile(root, installationFile, morphologyDirectory);
        await serveFile(request, response, file.path, { expectedBytes: file.bytes });
      } catch (error) { httpError(request, response, error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? 404 : 503, 'Installed morphology is unavailable. Check its local installation mapping and manifest.'); }
      return;
    }
    try {
      const directory = await realpath(root), path = resolve(root, `.${pathname}`, pathname.endsWith('/') ? 'index.html' : '');
      if (!inside(directory, path)) { httpError(request, response, 403, 'Invalid local path.'); return; }
      const actual = await realpath(path);
      if (!inside(directory, actual)) { httpError(request, response, 403, 'Invalid local path.'); return; }
      await serveFile(request, response, actual);
    } catch { httpError(request, response, 404, 'Not found'); }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createOfflineServer();
  server.listen(4173, '127.0.0.1', () => console.log('Local offline build: http://127.0.0.1:4173'));
  server.on('error', error => { console.error(error.message); process.exitCode = 1; });
}
