import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

type Audit = { failures: string[]; inventory: { category: string }[] };
function audit(sources: Record<string, string>): Audit {
  const result = spawnSync(process.execPath, ['scripts/audit-neural-path.mjs', '--stdin'], { input: JSON.stringify(sources), encoding: 'utf8', timeout: 30000 });
  assert.ifError(result.error);
  assert.ok(result.stdout.trim().startsWith('{'), result.stderr);
  return JSON.parse(result.stdout) as Audit;
}
function rejected(file: string, source: string, pattern: RegExp): void {
  const result = audit({ [file]: source });
  assert.ok(result.failures.some(item => pattern.test(item)), JSON.stringify(result));
}

test('AST audit confines physical sockets to reviewed motor gates and replay to stored state', () => {
  rejected('app.ts', 'world.engine.addConstraint(socket);', /constraint outside reviewed/);
  rejected('mapping/world-sensors.ts', 'new PointToPointConstraint(a,b);', /constraint outside reviewed/);
  rejected('replay/player.ts', 'this.brain.step(1);', /replay must reconstruct stored states/);
  const result = audit({ 'world/physics.ts': 'class WorldPhysics { #syncMounts(){new PointToPointConstraint(a,b); this.engine.addConstraint(socket);} #releaseMount(){this.engine.removeConstraint(socket);} }' });
  assert.deepEqual(result.failures, []);
});

test('AST audit accepts motor-only force and spike decoder boundaries, ignores comments', () => {
  const result = audit({
    'world/physics.ts': 'class WorldPhysics { #force(record: any) { const {body,motors}=record; body.applyForce(motors); body.torque.y += motors.yaw; } }',
    'brain/backends.ts': 'class SparseLIFBackend { #groups:any; #motorRate:any; #motors:any; #updateMotor() { const motors:any={forward:0}; for(const group of this.#groups) { motors[group.channel]=Math.min(1,this.#motorRate[0]); } this.#motors=motors; } }',
    'comment.ts': '// body.applyImpulse(1); new AnimationMixer(); localStorage.setItem("weights", "x");\nexport const note="static documentation";',
  });
  assert.deepEqual(result.failures, []);
  assert.ok(result.inventory.some(item => item.category === 'active actuation'));
});

test('AST audit rejects new force calls, pose teleports, and aliases of physical state', () => {
  rejected('runtime/shortcut.ts', 'body["applyImpulse"](force);', /active actuation/);
  rejected('world/sensors.ts', 'body.position.x += scent;', /kinematic\/motor mutation/);
  rejected('world/sensors.ts', 'body["position"]["set"](1,2,3);', /kinematic\/motor mutation/);
  rejected('world/sensors.ts', 'const destination=body.position; destination.x=42;', /kinematic\/motor mutation/);
  rejected('world/physics.ts', 'class WorldPhysics { #force(record:any) { record.body.position.x=42; } }', /outside its responsibility/);
  rejected('world/sensors.ts', 'const command=body.applyForce;', /aliased actuator/);
  rejected('mapping/world-sensors.ts', 'world.apply(fly,channels,dt);', /sampler must not command/);
  rejected('world/shortcut.ts', 'world.step(dt,channels);', /physical motor API/);
});

test('AST audit rejects authored motor commands and sensory coupling inside the decoder', () => {
  rejected('app.ts', 'const shortcut={forward:1,yaw:scent};', /authored nonzero motor/);
  rejected('brain/backends.ts', 'class SparseLIFBackend { #external:any; #motors:any; #updateMotor() { this.#motors=this.#external; } }', /only motor groups/);
  rejected('brain/backends.ts', 'class SparseLIFBackend { #updateMotor() { forage(); } }', /policy\/helper/);
  rejected('brain/backends.ts', 'class SparseLIFBackend { #motorRate:any; #updateMotor() { this.#motorRate[0]=1; } }', /outside its responsibility/);
});

test('AST audit rejects worker motor fabrication and policy imports at physical/motor boundaries', () => {
  rejected('runtime/brain.worker.ts', 'function dispatch() { const motors:any={}; motors[flyId]=desiredBehavior; }', /forward acknowledged/);
  rejected('world/physics.ts', 'import {food} from "./scent.ts";', /physics must not import/);
  rejected('mapping/motor.ts', 'import {scent} from "../world/scent.ts";', /motor decoder\/map must not import/);
});

test('AST audit rejects dynamic code, animation primitives, remote fetch, and learned persistence', () => {
  rejected('extra.ts', 'new AnimationMixer(); globalThis["localStorage"].setItem("weights",state);', /forbidden persistence/);
  rejected('extra.ts', 'Function("return behavior")(); fetch("https://example.test");', /dynamic executable|runtime network/);
});
