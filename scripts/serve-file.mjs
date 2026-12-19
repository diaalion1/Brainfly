import { open } from 'node:fs/promises';
import { extname } from 'node:path';
import { pipeline } from 'node:stream/promises';

const TYPES = Object.freeze({ '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.wasm': 'application/wasm' });

/** Strict one-range interpretation. null is no range; false is unsatisfiable. */
export function byteRange(header, size) {
  if (header === undefined) return null;
  if (typeof header !== 'string' || !Number.isSafeInteger(size) || size <= 0) return false;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) return false;
  const first = match[1] ? Number(match[1]) : null, last = match[2] ? Number(match[2]) : null;
  if ((first !== null && !Number.isSafeInteger(first)) || (last !== null && !Number.isSafeInteger(last))) return false;
  if (first === null) return last > 0 ? { start: Math.max(0, size - last), end: size - 1 } : false;
  if (first >= size || last !== null && last < first) return false;
  return { start: first, end: Math.min(last ?? size - 1, size - 1) };
}

export function httpError(request, response, status, message, extraHeaders = {}) {
  const body = Buffer.from(message);
  response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': body.length, 'Cache-Control': 'no-store', ...extraHeaders });
  response.end(request.method === 'HEAD' ? undefined : body);
}

/** Reads only the requested byte window from an opened descriptor, even for GB assets. */
export async function serveFile(request, response, filePath, options = {}) {
  let file;
  try {
    file = await open(filePath, 'r');
    const info = await file.stat();
    if (!info.isFile()) { httpError(request, response, 404, 'Not found'); return; }
    if (!Number.isSafeInteger(info.size) || options.expectedBytes !== undefined && info.size !== options.expectedBytes) {
      httpError(request, response, 503, 'Installed asset size does not match its manifest.'); return;
    }
    const headers = { 'Content-Type': TYPES[extname(filePath).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' };
    const range = byteRange(request.headers.range, info.size);
    if (range === false) { httpError(request, response, 416, 'Requested byte range is not satisfiable.', { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes */${info.size}` }); return; }
    const start = range?.start ?? 0, end = range?.end ?? info.size - 1;
    headers['Content-Length'] = Math.max(0, end - start + 1);
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`;
    response.writeHead(range ? 206 : 200, headers);
    if (request.method === 'HEAD' || info.size === 0) { response.end(); return; }
    await pipeline(file.createReadStream({ start, end, autoClose: false, highWaterMark: 64 * 1024 }), response);
  } catch (error) {
    if (!response.headersSent) httpError(request, response, error?.code === 'ENOENT' || error?.code === 'ENOTDIR' ? 404 : 500, 'File unavailable.');
    else if (!response.destroyed) response.destroy(error);
  } finally { await file?.close().catch(() => {}); }
}
