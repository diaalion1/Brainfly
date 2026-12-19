import * as THREE from 'three';
import type { Fly, Vec3 } from './contracts.ts';
import { createFlyMesh, disposeFlyMesh } from './world/fly-mesh.ts';
import type { FlyMesh } from './world/fly-mesh.ts';

/** IDs are reused across recordings; geometry must follow the displayed state. */
export function ensureSceneFly(cache: Map<string, FlyMesh>, parent: THREE.Object3D, fly: Pick<Fly, 'id' | 'sex' | 'structureSeed'>): FlyMesh {
  let mesh = cache.get(fly.id);
  if (mesh && (mesh.userData.sex !== fly.sex || mesh.userData.structureSeed !== fly.structureSeed)) {
    parent.remove(mesh); disposeFlyMesh(mesh); cache.delete(fly.id); mesh = undefined;
  }
  if (!mesh) {
    mesh = createFlyMesh({ sex: fly.sex, structureSeed: fly.structureSeed, flyId: fly.id });
    mesh.userData.structureSeed = fly.structureSeed;
    cache.set(fly.id, mesh); parent.add(mesh);
  }
  return mesh;
}

export function ensureSceneObject(cache: Map<string, THREE.Mesh>, parent: THREE.Object3D, object: { id: string; halfExtents: Vec3; crush?: Readonly<{ x: number; y: number; z: number }> }): THREE.Mesh {
  let mesh = cache.get(object.id);
  const previous = mesh?.userData.halfExtents as Vec3 | undefined;
  if (mesh && (!previous || previous.x !== object.halfExtents.x || previous.y !== object.halfExtents.y || previous.z !== object.halfExtents.z)) {
    parent.remove(mesh); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); cache.delete(object.id); mesh = undefined;
  }
  if (!mesh) {
    mesh = new THREE.Mesh(new THREE.BoxGeometry(object.halfExtents.x * 2, object.halfExtents.y * 2, object.halfExtents.z * 2), new THREE.MeshStandardMaterial({ color: 0x71816a, roughness: .9 }));
    mesh.userData.halfExtents = { ...object.halfExtents };
    mesh.castShadow = true; mesh.receiveShadow = true; cache.set(object.id, mesh); parent.add(mesh);
  }
  // Extents are the actual deformed solver box, also present in recordings.
  // Tint is an explanatory material cue; no extra display-only shape is used.
  const injury = object.crush ? Math.max(object.crush.x, object.crush.y, object.crush.z) : 0;
  (mesh.material as THREE.MeshStandardMaterial).color.setHex(injury > 0 ? 0x94735f : 0x71816a);
  mesh.userData.objectId = object.id;
  return mesh;
}
