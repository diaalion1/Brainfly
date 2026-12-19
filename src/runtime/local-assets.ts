import { ContractError } from '../foundation.ts';

export const GRAPH_MANIFEST_PATH = 'data/fafb-783/manifest.json';
export const PINNED_FULL_GRAPH_HASH = 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c';
export const PINNED_REGION_HASH = 'c290737a3c6256f6230253c928b72dfb74d5bfd032453d36429e11a8411a3ade';
export const PINNED_ANNOTATION_HASH = '14e21c70300113e26d68f0a8c7269d6572f97bfba614276a832e01e120db5a37';
const ALLOWED = new Set([GRAPH_MANIFEST_PATH, 'data/fafb-783/graph.bin', 'data/fafb-783/annotations.json', 'data/fafb-783/regions-manifest.json', 'data/fafb-783/regions.json']);
/** Local installation asset reads only. No external data service or learned-state import. */
export function resolveLocalAsset(path: string, base: string): URL {
  if (!ALLOWED.has(path)) throw new ContractError('ASSET_PATH', 'Asset path is not a bundled baseline allowlist entry');
  const root = new URL(base);
  if (!['http:', 'https:'].includes(root.protocol)) throw new ContractError('ASSET_ORIGIN', 'Use the local HTTP server for installed assets');
  const url = new URL(path, root);
  if (url.origin !== root.origin || url.username || url.password || url.search || url.hash) throw new ContractError('ASSET_ORIGIN', 'Baseline must be an ordinary same-origin local asset');
  return url;
}
export async function readLocalAsset(path: string, base: string): Promise<ArrayBuffer> {
  const url = resolveLocalAsset(path, base);
  const response = await fetch(url, { credentials: 'omit', redirect: 'error', cache: 'no-store' });
  if (!response.ok) throw new ContractError('ASSET_MISSING', `Bundled asset unavailable (${response.status}): ${path}. Run local data acquisition before enabling SCIENTIFIC.`);
  return response.arrayBuffer();
}
export async function readVerifiedGraph(base: string): Promise<ArrayBuffer> {
  const raw = await readLocalAsset(GRAPH_MANIFEST_PATH, base);
  const manifest: Record<string, unknown> = JSON.parse(new TextDecoder().decode(raw));
  if (manifest.schema !== 1 || manifest.graphFile !== 'graph.bin' || typeof manifest.sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(manifest.sha256)) throw new ContractError('ASSET_MANIFEST', 'Invalid local graph manifest');
  if (manifest.sha256 !== PINNED_FULL_GRAPH_HASH) throw new ContractError('ASSET_RELEASE', 'Manifest does not identify the pinned full FAFB release');
  const buffer = await readLocalAsset('data/fafb-783/graph.bin', base);
  const actual = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))].map(value => value.toString(16).padStart(2, '0')).join('');
  if (actual.toLowerCase() !== manifest.sha256.toLowerCase()) throw new ContractError('ASSET_HASH', 'Full-connectome SHA-256 mismatch; file will not run');
  return buffer;
}
export async function readVerifiedRegions(base: string, graphSha256: string): Promise<unknown> {
  const manifest = JSON.parse(new TextDecoder().decode(await readLocalAsset('data/fafb-783/regions-manifest.json', base))) as Record<string, unknown>;
  if (manifest.schema !== 1 || manifest.file !== 'regions.json' || manifest.graphSha256 !== graphSha256 || typeof manifest.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(manifest.sha256)) throw new ContractError('ASSET_MANIFEST', 'Regional reporting asset does not match the full graph');
  if (graphSha256 !== PINNED_FULL_GRAPH_HASH || manifest.sha256 !== PINNED_REGION_HASH) throw new ContractError('ASSET_RELEASE', 'Regional manifest is not the pinned reporting partition');
  const buffer = await readLocalAsset('data/fafb-783/regions.json', base);
  const actual = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))].map(value => value.toString(16).padStart(2, '0')).join('');
  if (actual !== manifest.sha256 || buffer.byteLength !== manifest.bytes) throw new ContractError('ASSET_HASH', 'Regional partition SHA-256/size mismatch');
  return JSON.parse(new TextDecoder().decode(buffer));
}
/** Annotation identity is fixed independently of a replaceable local manifest. */
export async function readVerifiedAnnotations(base: string): Promise<unknown> {
  const buffer = await readLocalAsset('data/fafb-783/annotations.json', base);
  const actual = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))].map(value => value.toString(16).padStart(2, '0')).join('');
  if (actual !== PINNED_ANNOTATION_HASH || buffer.byteLength !== 16387047) throw new ContractError('ASSET_HASH', 'Pinned annotation SHA-256/size mismatch');
  return JSON.parse(new TextDecoder().decode(buffer));
}
