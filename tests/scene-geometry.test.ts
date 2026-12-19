import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ensureSceneFly, ensureSceneObject } from '../src/scene-geometry.ts';
import type { FlyMesh } from '../src/world/fly-mesh.ts';
import { disposeFlyMesh } from '../src/world/fly-mesh.ts';

test('live and imported recordings with reused fly IDs display their actual sex and inherited structure', () => {
  const parent = new THREE.Scene(), cache = new Map<string, FlyMesh>();
  const live = { id: 'fly:1', sex: 'male' as const, structureSeed: 1 };
  const initial = ensureSceneFly(cache, parent, live);
  assert.equal(ensureSceneFly(cache, parent, { ...live }), initial, 'unchanged appearances retain their mesh');
  assert.equal(initial.getObjectByName('Pointed ovipositor region'), undefined);
  const imported = ensureSceneFly(cache, parent, { ...live, sex: 'female', structureSeed: 999 });
  assert.notEqual(imported, initial); assert.equal(initial.parent, null);
  assert.ok(imported.getObjectByName('Pointed ovipositor region'));
  assert.notEqual(imported.scale.x, initial.scale.x);
  assert.equal(imported.userData.flyId, live.id);
  const offspring = ensureSceneFly(cache, parent, { ...live, sex: 'female', structureSeed: 1000 });
  assert.notEqual(offspring, imported, 'same sex with different inherited structure replaces geometry');
  assert.notEqual(offspring.scale.x, imported.scale.x);
  const restored = ensureSceneFly(cache, parent, live);
  assert.equal(restored.userData.sex, 'male'); assert.equal(restored.scale.x, initial.scale.x);
  assert.equal(restored.getObjectByName('Pointed ovipositor region'), undefined);
  assert.deepEqual(parent.children, [restored]); assert.equal(cache.get(live.id), restored);
  disposeFlyMesh(restored);
});

test('recorded object extents replace stale geometry and returning live restores the original shape', () => {
  const parent = new THREE.Scene(), cache = new Map<string, THREE.Mesh>();
  const live = { id: 'barrier:1', halfExtents: { x: .001, y: .002, z: .003 } };
  const initial = ensureSceneObject(cache, parent, live);
  let geometryDisposed = false, materialDisposed = false;
  initial.geometry.addEventListener('dispose', () => { geometryDisposed = true; });
  (initial.material as THREE.Material).addEventListener('dispose', () => { materialDisposed = true; });
  assert.equal(ensureSceneObject(cache, parent, structuredClone(live)), initial);
  const imported = ensureSceneObject(cache, parent, { ...live, halfExtents: { x: .004, y: .005, z: .006 } });
  assert.equal(geometryDisposed, true); assert.equal(materialDisposed, true); assert.equal(initial.parent, null);
  assert.deepEqual((imported.geometry as THREE.BoxGeometry).parameters, { width: .008, height: .01, depth: .012, widthSegments: 1, heightSegments: 1, depthSegments: 1 });
  const restored = ensureSceneObject(cache, parent, live);
  assert.deepEqual((restored.geometry as THREE.BoxGeometry).parameters, (initial.geometry as THREE.BoxGeometry).parameters);
  assert.deepEqual(parent.children, [restored]); assert.equal(cache.get(live.id), restored);
  restored.geometry.dispose(); (restored.material as THREE.Material).dispose();
});
