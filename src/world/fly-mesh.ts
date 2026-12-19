import * as THREE from 'three';
import type { BodyPart, BodyState } from './physics.ts';
import { SeededRandom } from '../foundation.ts';

export type FlyMesh = THREE.Group & { userData: { parts: Record<string, THREE.Object3D>; sex: 'male' | 'female'; flyId?: string } };
const MM = .001;

/** Procedural educational morphology; no imported/anatomically validated body asset. Facing +X, SI metres. */
export function createFlyMesh(options: { sex: 'male' | 'female'; structureSeed?: number; flyId?: string }): FlyMesh {
  const group = new THREE.Group() as FlyMesh; group.name = 'Drosophila procedural body';
  group.userData = { parts: {}, sex: options.sex, flyId: options.flyId };
  const parts = group.userData.parts;
  const random = new SeededRandom(options.structureSeed ?? 1);
  const structure = .97 + random.next() * .06;
  const chitin = new THREE.MeshStandardMaterial({ color: options.sex === 'female' ? 0x806b48 : 0x70614a, roughness: .72, metalness: .05 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x302b26, roughness: .8 });
  const eye = new THREE.MeshStandardMaterial({ color: 0xa14636, roughness: .4 });
  const wingMaterial = new THREE.MeshPhysicalMaterial({ color: 0xd2ddd1, transparent: true, opacity: .32, roughness: .25, metalness: .1, side: THREE.DoubleSide, depthWrite: false });
  const veinMaterial = new THREE.LineBasicMaterial({ color: 0xb8c0a4, transparent: true, opacity: .62 });
  const sphere = new THREE.SphereGeometry(1, 18, 12);
  function ellipsoid(name: string, parent: THREE.Object3D, material: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number): THREE.Mesh {
    const mesh = new THREE.Mesh(sphere, material); mesh.name = name; mesh.position.set(x * MM, y * MM, z * MM); mesh.scale.set(sx * MM, sy * MM, sz * MM); mesh.castShadow = true; mesh.receiveShadow = true;
    parent.add(mesh); return mesh;
  }
  function pivot(name: string, x: number, y: number, z: number): THREE.Group {
    const result = new THREE.Group(); result.name = name; result.position.set(x * MM, y * MM, z * MM); parts[name] = result; group.add(result); return result;
  }
  const thorax = pivot('thorax', 0, .08, 0); ellipsoid('Thorax', thorax, chitin, 0, 0, 0, .58, .39, .39);
  const head = pivot('head', .72, .1, 0); ellipsoid('Head', head, chitin, 0, 0, 0, .36, .34, .38);
  ellipsoid('Left compound eye', head, eye, .025, .05, -.30, .24, .28, .16); ellipsoid('Right compound eye', head, eye, .025, .05, .30, .24, .28, .16);
  for (const side of [-1, 1]) for (let row = 0; row < 3; row++) ellipsoid(`Eye facet ${side} ${row}`, head, eye, .19, .05 + row * .06, side * .33, .035, .035, .025);
  const abdomen = pivot('abdomen', -.66, 0, 0);
  const female = options.sex === 'female';
  ellipsoid(female ? 'Longer pointed female abdomen' : 'Rounded dark male abdomen', abdomen, chitin, -.10, 0, 0, female ? .70 : .58, .32, female ? .34 : .32);
  for (let i = 0; i < 5; i++) {
    const x = -.58 + i * .22; const band = ellipsoid(`Abdominal tergite ${i}`, abdomen, i > 2 && !female ? dark : chitin, x, .015, 0, .08, .326 - Math.abs(x) * .18, .345 - Math.abs(x) * .16);
    band.rotation.z = -.08;
  }
  if (female) ellipsoid('Pointed ovipositor region', abdomen, dark, -.76, -.015, 0, .16, .10, .10);
  else ellipsoid('Male black terminal segments', abdomen, dark, -.48, -.01, 0, .30, .23, .24);
  function rod(name: string, parent: THREE.Object3D, start: THREE.Vector3, end: THREE.Vector3, radius: number, material = dark): void {
    const direction = end.clone().sub(start); const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius * MM, radius * MM, direction.length() * MM, 5), material);
    mesh.name = name; mesh.position.copy(start.clone().add(end).multiplyScalar(.5 * MM)); mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize()); mesh.castShadow = true; parent.add(mesh);
  }
  for (let i = 0; i < 6; i++) {
    const side = i % 2 === 0 ? -1 : 1; const segment = Math.floor(i / 2); const x = .36 - segment * .38;
    const leg = pivot(`leg${i}`, x, -.17, side * .24);
    const root = new THREE.Vector3(0, 0, 0); const knee = new THREE.Vector3((1 - segment) * .38, -.16, side * .43); const ankle = new THREE.Vector3((1 - segment) * .60, -.42, side * .73); const foot = new THREE.Vector3((1 - segment) * .78, -.43, side * .91);
    rod('Femur', leg, root, knee, .034); rod('Tibia', leg, knee, ankle, .024); rod('Tarsus', leg, ankle, foot, .016);
    if (!female && segment === 0) for (let comb = 0; comb < 4; comb++) rod('Male foreleg sex-comb illustration', leg, new THREE.Vector3(.50 + comb * .03, -.36, side * .67), new THREE.Vector3(.50 + comb * .03, -.40, side * .74), .009);
  }
  for (const [side, label] of [[-1, 'Left'], [1, 'Right']] as const) {
    const antenna = pivot(`antenna${label}`, .96, .14, side * .15);
    ellipsoid('Antenna funiculus', antenna, chitin, .13, -.01, 0, .11, .065, .055);
    rod('Arista', antenna, new THREE.Vector3(.11, .02, 0), new THREE.Vector3(.24, .24, side * .03), .009);
    const wing = pivot(`wing${label}`, -.04, .30, side * .20);
    const shape = new THREE.Shape(); shape.moveTo(0, 0); shape.bezierCurveTo(-.25, side * .3, -.7, side * .9, -1.45, side * .88); shape.bezierCurveTo(-1.80, side * .81, -1.76, side * .49, -1.40, side * .25); shape.bezierCurveTo(-.9, side * .03, -.3, 0, 0, 0);
    const geometry = new THREE.ShapeGeometry(shape, 18); geometry.scale(MM, MM, MM); geometry.rotateX(Math.PI / 2);
    const membrane = new THREE.Mesh(geometry, wingMaterial); membrane.name = `${label} wing membrane`; wing.add(membrane);
    for (const end of [[-1.47, side * .83], [-1.61, side * .55], [-1.3, side * .29]]) {
      const points = [new THREE.Vector3(0, .002 * MM, 0), new THREE.Vector3(end[0]! * MM, .002 * MM, end[1]! * MM)];
      wing.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), veinMaterial));
    }
    ellipsoid('Halteres', thorax, chitin, -.48, .03, side * .37, .05, .05, .05);
  }
  const proboscis = pivot('proboscis', 1, -.14, 0); rod('Proboscis', proboscis, new THREE.Vector3(0, 0, 0), new THREE.Vector3(.15, -.20, 0), .045, chitin);
  for (let i = 0; i < 12; i++) {
    const x = random.next() * .7 - .35, z = random.next() * .55 - .275;
    rod('Thoracic bristle', thorax, new THREE.Vector3(x, .25, z), new THREE.Vector3(x - .08, .44, z * 1.15), .005);
  }
  group.scale.setScalar(structure);
  group.traverse(object => { object.userData.flyId = options.flyId; if (object.parent?.name && parts[object.parent.name]) object.userData.bodyPart = object.parent.name; });
  return group;
}

/** Every moving joint is a direct mechanical response to a motor channel. No time argument. */
export function updateFlyMesh(mesh: FlyMesh, state: BodyState): void {
  mesh.position.set(state.position.x, state.position.y, state.position.z); mesh.quaternion.set(state.quaternion.x, state.quaternion.y, state.quaternion.z, state.quaternion.w);
  const parts = mesh.userData.parts;
  for (let i = 0; i < 6; i++) { const leg = parts[`leg${i}`]; if (leg) leg.rotation.y = state.joints[i] ?? 0; }
  if (parts.wingLeft) parts.wingLeft.rotation.x = (state.joints[9] ?? 0) * 1.1;
  if (parts.wingRight) parts.wingRight.rotation.x = -(state.joints[10] ?? 0) * 1.1;
  if (parts.proboscis) parts.proboscis.rotation.z = (state.joints[11] ?? 0) * .8;
  if (parts.abdomen) parts.abdomen.rotation.z = (state.joints[12] ?? 0) * .45;
  for (const [name, part] of Object.entries(parts)) {
    const injury = state.damage[name as BodyPart] ?? 0;
    // Deformation is derived from stored damage, so scrubbing a recording in
    // either direction restores the exact geometry without cumulative scaling.
    // Keep a crumpled remnant at full injury rather than hiding the part.
    part.visible = true;
    if (name.startsWith('leg')) {
      part.scale.set(1 - .75 * injury, 1 - .85 * injury, 1 - .65 * injury);
      part.rotation.x = injury * (Number(name.slice(3)) % 2 ? .9 : -.9); part.rotation.z = injury * .7;
    } else if (name.startsWith('antenna')) {
      part.scale.set(1 - .82 * injury, 1 - .7 * injury, 1 - .55 * injury); part.rotation.z = injury * 1.3;
    } else if (name.startsWith('wing')) {
      part.scale.set(1 - .62 * injury, 1 - .8 * injury, 1 - .88 * injury);
      part.rotation.z = injury * (name === 'wingLeft' ? -.9 : .9);
    } else {
      part.scale.set(1 - .25 * injury, 1 - .65 * injury, 1 - .15 * injury);
    }
  }
}

export function disposeFlyMesh(mesh: FlyMesh): void {
  const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>();
  mesh.traverse(object => { if (object instanceof THREE.Mesh || object instanceof THREE.Line) { geometries.add(object.geometry); for (const material of Array.isArray(object.material) ? object.material : [object.material]) materials.add(material); } });
  for (const geometry of geometries) geometry.dispose(); for (const material of materials) material.dispose(); mesh.removeFromParent();
}
