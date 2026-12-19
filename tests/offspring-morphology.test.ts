import test from 'node:test';
import assert from 'node:assert/strict';
import type { Fly } from '../src/contracts.ts';
import { inheritStructure } from '../src/reproduction/offspring.ts';
import { createFlyMesh, disposeFlyMesh } from '../src/world/fly-mesh.ts';
import type { FlyMesh } from '../src/world/fly-mesh.ts';
import { WorldPhysics } from '../src/world/physics.ts';

function bristlePositions(mesh: FlyMesh): readonly number[][] {
  const positions: number[][] = [];
  mesh.traverse(part => { if (part.name === 'Thoracic bristle') positions.push(part.position.toArray()); });
  return positions;
}

test('recombined offspring seeds produce reproducible visual morphology in both modes while collider geometry stays explicit', () => {
  const inherited = inheritStructure(0x55555555, 0xaaaaaaaa, 20261023, .01);
  const sibling = inheritStructure(0x55555555, 0xaaaaaaaa, 20261024, .01);
  assert.notEqual(inherited, sibling);
  const meshes: FlyMesh[] = [], world = new WorldPhysics();
  try {
    for (const birthMode of ['SANDBOX', 'SCIENTIFIC'] as const) {
      const child: Fly = { id: `offspring:${birthMode}`, sex: 'female', birthMode, structureSeed: inherited, position: { x: birthMode === 'SANDBOX' ? -.004 : .004, y: .0007, z: 0 } };
      const mesh = createFlyMesh({ sex: child.sex, structureSeed: child.structureSeed, flyId: child.id });
      const repeat = createFlyMesh({ sex: child.sex, structureSeed: inherited, flyId: 'repeat' });
      const differentSibling = createFlyMesh({ sex: child.sex, structureSeed: sibling, flyId: 'sibling' });
      meshes.push(mesh, repeat, differentSibling);
      assert.deepEqual(mesh.scale.toArray(), repeat.scale.toArray(), 'birth identity and repeated rendering do not alter inherited size');
      assert.deepEqual(bristlePositions(mesh), bristlePositions(repeat), 'inherited seed reproduces the actual procedural bristle positions');
      assert.notDeepEqual(mesh.scale.toArray(), differentSibling.scale.toArray(), 'a different recombined seed has a realized size phenotype');
      assert.notDeepEqual(bristlePositions(mesh), bristlePositions(differentSibling), 'a different recombined seed changes realized bristle morphology');
      assert.equal(bristlePositions(mesh).length, 12);
      assert.ok(mesh.scale.x >= .97 && mesh.scale.x <= 1.03);
      assert.equal(mesh.scale.x, mesh.scale.y); assert.equal(mesh.scale.y, mesh.scale.z);
      world.spawn(child);
    }
    assert.deepEqual(meshes[0].scale.toArray(), meshes[3].scale.toArray(), 'rendered inheritance works identically across backend modes');
    assert.deepEqual(bristlePositions(meshes[0]), bristlePositions(meshes[3]));
    world.spawn({ id: 'offspring:sibling', sex: 'female', birthMode: 'SANDBOX', structureSeed: sibling, position: { x: 0, y: .0007, z: 0 } });
    const bodies = world.engine.bodies.filter(body => body.mass > 0);
    assert.equal(bodies.length, 3);
    const collider = (index: number) => ({ mass: bodies[index].mass, shapes: bodies[index].shapes.map(shape => ({ type: shape.type, volume: shape.volume(), radius: shape.boundingSphereRadius })), offsets: bodies[index].shapeOffsets.map(offset => offset.toArray()) });
    assert.deepEqual(collider(0), collider(1), 'the physical body remains the disclosed fixed sex-specific collision template');
    assert.deepEqual(collider(0), collider(2), 'rendered sibling variation does not silently change physics geometry');
  } finally { for (const mesh of meshes) disposeFlyMesh(mesh); }
});
