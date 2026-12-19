import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { decodeGraph } from '../src/brain/graph.ts';

const folder = new URL('../public/data/fafb-783/', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('manifest.json', folder), 'utf8')) as {
  schema: number; scope: string; sha256: string; bytes: number;
  neuronCount: number; edgeCount: number; synapseSites: number;
  annotationsSha256: string; annotationNeuronCount: number;
  sources: { file: string; sha256: string }[];
};
const bytes = await readFile(new URL('graph.bin', folder));
const graph = decodeGraph(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

test('bundled scientific baseline is the complete pinned 2024 proofread release', () => {
  assert.equal(manifest.schema, 1);
  assert.equal(manifest.scope, 'full-proofread-fafb-783');
  assert.equal(graph.header.scope, manifest.scope);
  assert.equal(graph.header.neuronCount, 139255);
  assert.equal(graph.header.edgeCount, 15091983);
  assert.equal(graph.header.synapseSites, 54492922);
  assert.equal(manifest.neuronCount, graph.header.neuronCount);
  assert.equal(manifest.edgeCount, graph.header.edgeCount);
  assert.equal(manifest.synapseSites, graph.header.synapseSites);
  assert.equal(bytes.byteLength, 122701831);
  assert.equal(bytes.byteLength, manifest.bytes);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  assert.equal(sha256, 'bb272f802b6226c35d394683439dc3bb9919e7318f9446ac61ea67fb7b0b266c');
  assert.equal(sha256, manifest.sha256);
  assert.equal(manifest.sources.find(source => source.file === 'proofread_connections_783.feather')?.sha256,
    '24f960ae3e7d4f8cd30db3b62e99fb5179cc3d1e76d8c155bfb441e9737d3faf');
});

test('every edge, low-count connection, and isolated release neuron is retained', () => {
  let sites = 0, oneSite = 0, noOutgoing = 0;
  const incoming = new Uint32Array(graph.header.neuronCount);
  for (let neuron = 0; neuron < graph.header.neuronCount; neuron++) {
    const start = graph.rowOffsets[neuron], end = graph.rowOffsets[neuron + 1];
    if (start === end) noOutgoing++;
    let previous = -1;
    for (let edge = start; edge < end; edge++) {
      // Strictly sorted targets establish no uncombined duplicate pairs.
      assert.ok(graph.targets[edge] > previous);
      previous = graph.targets[edge];
      incoming[previous]++;
      sites += graph.synapseCounts[edge];
      if (graph.synapseCounts[edge] === 1) oneSite++;
    }
  }
  assert.equal(sites, 54492922);
  assert.equal(oneSite, 7496016);
  assert.equal(noOutgoing, 1250);
  assert.equal(incoming.reduce((sum, count) => sum + Number(count === 0), 0), 2165);
  assert.ok(graph.neuronIds[0] > BigInt(Number.MAX_SAFE_INTEGER));
  for (let index = 1; index < graph.neuronIds.length; index++) assert.ok(graph.neuronIds[index] > graph.neuronIds[index - 1]);
});

test('all 139255 annotation IDs align exactly and preserve published roles/predicted transmitters', async () => {
  const annotationBytes = await readFile(new URL('annotations.json', folder));
  assert.equal(createHash('sha256').update(annotationBytes).digest('hex'), manifest.annotationsSha256);
  const annotations = JSON.parse(annotationBytes.toString('utf8')) as {
    schema: number; fields: string[]; neurons: unknown[][];
  };
  assert.equal(annotations.schema, 1);
  assert.equal(annotations.neurons.length, 139255);
  assert.equal(manifest.annotationNeuronCount, annotations.neurons.length);
  assert.deepEqual(annotations.fields, ['rootId', 'cellType', 'hemibrainType', 'superClass', 'cellClass', 'cellSubClass', 'side', 'topNt', 'topNtConfidence', 'anchorNm']);
  const roleCounts = [0, 0, 0, 0], ntCounts = [0, 0, 0, 0, 0, 0, 0];
  for (let index = 0; index < annotations.neurons.length; index++) {
    const row = annotations.neurons[index];
    assert.equal(typeof row[0], 'string');
    assert.equal(row[0], graph.neuronIds[index].toString());
    const superclass = row[3];
    const role = superclass === 'sensory' ? 1 : superclass === 'descending' ? 2 : superclass === 'motor' ? 3 : 0;
    assert.equal(graph.roles[index], role);
    roleCounts[role]++;
    ntCounts[graph.transmitter[index]]++;
  }
  assert.deepEqual(roleCounts, [120943, 16903, 1303, 106]);
  assert.deepEqual(ntCounts, [601, 86194, 19174, 24880, 5909, 216, 2281]);
});
