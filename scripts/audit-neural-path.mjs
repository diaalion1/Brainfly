import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { API } from 'typescript/unstable/sync';
import { createVirtualFileSystem } from 'typescript/unstable/fs';
import { SyntaxKind as K } from 'typescript/unstable/ast';

const ACTUATORS = new Set(['applyForce', 'applyLocalForce', 'applyImpulse', 'applyLocalImpulse', 'applyTorque', 'addForce', 'addTorque', 'setLinvel', 'setAngvel', 'setTranslation', 'setNextKinematicTranslation', 'setRotation', 'setNextKinematicRotation', 'setVelocity', 'setAngularVelocity', 'configureMotorPosition', 'configureMotorVelocity', 'setMotorSpeed', 'setMotorTarget']);
const KINEMATICS = new Set(['position', 'quaternion', 'rotation', 'scale', 'force', 'torque', 'velocity', 'angularVelocity', 'angularFactor', 'linearFactor', 'inertia', 'invInertia', 'joints', 'motors', '#motors', '#motorRate']);
const MUTATORS = new Set(['set', 'copy', 'add', 'sub', 'addScaledVector', 'multiply', 'multiplyScalar', 'setScalar', 'setFromEuler', 'setFromAxisAngle', 'setFromUnitVectors', 'fill', 'splice', 'push']);
const CHANNELS = new Set(['forward', 'lateral', 'yaw', 'lift', 'wingLeft', 'wingRight', 'proboscis', 'reproductive']);
const FORBIDDEN = new Set(['localStorage', 'sessionStorage', 'indexedDB', 'AnimationMixer', 'AnimationClip', 'BehaviorStateMachine', 'CourtshipStateMachine', 'LocomotionStateMachine', 'ForagingStateMachine', 'importWeights', 'restoreWeights', 'restoreLearnedState']);

// These are reviewed ownership boundaries, not a claim of arbitrary-program proof.
const reviewed = {
  'world/physics.ts:WorldPhysics.constructor': 'initial static arena geometry',
  'world/physics.ts:WorldPhysics.spawn': 'operator spawn pose and upright-body constraint',
  'world/physics.ts:WorldPhysics.addObject': 'operator object spawn pose',
  'world/physics.ts:WorldPhysics.apply': 'validated motor targets and passive joint relaxation',
  'world/physics.ts:WorldPhysics.#force': 'motor-only active force and torque',
  'world/fly-mesh.ts:createFlyMesh': 'static procedural morphology',
  'world/fly-mesh.ts:createFlyMesh.ellipsoid': 'static procedural morphology',
  'world/fly-mesh.ts:createFlyMesh.pivot': 'static procedural morphology',
  'world/fly-mesh.ts:createFlyMesh.rod': 'static procedural morphology',
  'world/fly-mesh.ts:updateFlyMesh': 'copy current body/joints and operator damage deformation',
  'scene.ts:createWorldScene': 'render/camera/selection/source transforms only',
  'scene.ts:createWorldScene.focus': 'operator camera focus',
  'scene.ts:createWorldScene.setCueMarker': 'operator field-source display marker',
  'scene.ts:createWorldScene.render': 'copy physical object/selection/source poses',
  'world/scent.ts:ParticleScentField.#transport': 'passive scent parcel transport',
  'world/scent.ts:ParticleScentField.#insert': 'scent mass-conserving parcel aggregation',
  'brain/backends.ts:SparseLIFBackend.initialize': 'neural rate buffers initialized at zero',
  'brain/backends.ts:SparseLIFBackend.step': 'neural spike counter/rate update',
  'brain/backends.ts:SparseLIFBackend.#updateMotor': 'actual motor-spike rate decoder',
  'brain/backends.ts:SparseLIFBackend.resetToBaseline': 'clear motor/rate state on explicit reset',
  'brain/backends.ts:SparseLIFBackend.dispose': 'discard motor/rate arrays',
  'runtime/brain.worker.ts:dispatch': 'forward brain.step motor output into per-tick frame',
};

function propertyName(node) {
  if (!node) return '';
  if (node.kind === K.Identifier || node.kind === K.PrivateIdentifier || node.kind === K.StringLiteral || node.kind === K.NoSubstitutionTemplateLiteral) return node.text;
  return '';
}
function parts(node) {
  if (!node) return [];
  if (node.kind === K.ParenthesizedExpression || node.kind === K.AsExpression || node.kind === K.NonNullExpression || node.kind === K.TypeAssertionExpression) return parts(node.expression);
  if (node.kind === K.PropertyAccessExpression) return [...parts(node.expression), propertyName(node.name)];
  if (node.kind === K.ElementAccessExpression) return [...parts(node.expression), propertyName(node.argumentExpression) || '[]'];
  if (node.kind === K.ThisKeyword) return ['this'];
  return [propertyName(node)].filter(Boolean);
}
function owner(node) {
  const names = [];
  for (let at = node.parent; at; at = at.parent) {
    if ([K.ClassDeclaration, K.FunctionDeclaration, K.MethodDeclaration, K.GetAccessor, K.SetAccessor].includes(at.kind) && at.name) names.unshift(at.name.getText());
    if (at.kind === K.Constructor) names.unshift('constructor');
  }
  return names.join('.') || '<module>';
}
function walk(node, fn) { fn(node); node.forEachChild(child => { walk(child, fn); }); }
function isAssignment(node) { return node.kind === K.BinaryExpression && node.operatorToken.kind >= K.FirstAssignment && node.operatorToken.kind <= K.LastAssignment; }
function syntaxMutation(node) {
  if (isAssignment(node)) return node.left;
  if ([K.PostfixUnaryExpression, K.PrefixUnaryExpression].includes(node.kind) && [K.PlusPlusToken, K.MinusMinusToken].includes(node.operator)) return node.operand;
  if (node.kind === K.CallExpression && [K.PropertyAccessExpression, K.ElementAccessExpression].includes(node.expression.kind) && MUTATORS.has(parts(node.expression).at(-1))) return node.expression.expression;
  return null;
}
function permittedTarget(key, path) {
  if (key === 'world/physics.ts:WorldPhysics.#force') return path.join('.') === 'body.torque.y' || path[0] === 'force' && ['x', 'y', 'z'].includes(path[1]);
  if (key === 'world/physics.ts:WorldPhysics.apply') return path[0] === 'record' && ['motors', 'joints'].includes(path[1]);
  if (key === 'world/physics.ts:WorldPhysics.spawn') return path[0] === 'body' && ['position', 'angularFactor', 'inertia', 'invInertia'].includes(path[1]);
  if (key === 'world/physics.ts:WorldPhysics.addObject') return path.join('.') === 'body.position';
  if (key === 'scene.ts:createWorldScene.setCueMarker') return path.join('.') === 'marker.position';
  if (key.startsWith('scene.ts:')) return ['camera', 'light', 'floor', 'grid', 'ring', 'mesh'].includes(path[0]);
  if (key === 'world/fly-mesh.ts:updateFlyMesh') return ['mesh', 'leg', 'parts', 'part'].includes(path[0]);
  if (key === 'brain/backends.ts:SparseLIFBackend.#updateMotor') return path.join('.') === 'this.#motors' || path[0] === 'motors';
  if (key === 'brain/backends.ts:SparseLIFBackend.step') return path[0] === 'this' && path[1] === '#motorRate';
  return true;
}

/** Parse actual TypeScript, including computed property strings; comments do not count. */
export function scanSources(sources) {
  const base = resolve('.neural-path-audit-virtual').replaceAll('\\', '/');
  const virtual = {}, relative = new Map();
  for (const [name, text] of Object.entries(sources)) {
    const file = `${base}/src/${name.replaceAll('\\', '/')}`; virtual[file] = text; relative.set(file, name.replaceAll('\\', '/'));
  }
  const config = `${base}/tsconfig.json`;
  virtual[config] = JSON.stringify({ compilerOptions: { noLib: true, noResolve: true, target: 'ESNext' }, files: [...relative.keys()] });
  const api = new API({ cwd: process.cwd(), fs: createVirtualFileSystem(virtual) });
  const failures = [], inventory = [];
  let snapshot;
  try {
    snapshot = api.updateSnapshot({ openProjects: [config] });
    const project = snapshot.getProjects()[0];
    if (!project) throw new Error('TypeScript audit project could not be parsed');
    for (const [absolute, file] of relative) {
      const source = project.program.getSourceFile(absolute);
      if (!source) throw new Error(`AST unavailable for ${file}`);
      const diagnostics = project.program.getSyntacticDiagnostics(absolute);
      if (diagnostics.length) { failures.push(`${file}: TypeScript syntax errors prevent complete audit`); continue; }
      const alias = new Set();
      // Track straightforward aliases of a physical state object/property as well.
      for (let pass = 0; pass < 3; pass++) walk(source, node => {
        if (node.kind !== K.VariableDeclaration || !node.initializer) return;
        const path = parts(node.initializer);
        if (!path.some(part => KINEMATICS.has(part) || alias.has(part))) return;
        if (node.name.kind === K.Identifier) alias.add(node.name.text);
      });
      const report = (node, reason) => failures.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${reason}`);
      walk(source, node => {
        const context = owner(node), key = `${file}:${context}`;
        if (node.kind === K.Identifier || node.kind === K.PrivateIdentifier || node.kind === K.StringLiteral) {
          if (FORBIDDEN.has(node.text)) report(node, `forbidden persistence/import/animation primitive ${node.text}`);
          if (node.kind === K.StringLiteral && /(?:[A-Z]:[\\/]|chatgpt vault)/i.test(node.text)) report(node, 'runtime filesystem/vault path');
        }
        if ((node.kind === K.PropertyAccessExpression || node.kind === K.ElementAccessExpression) && ['document.cookie', 'caches.open', 'navigator.serviceWorker'].includes(parts(node).join('.'))) report(node, 'forbidden browser persistence primitive');
        if (node.kind === K.ImportDeclaration && typeof node.moduleSpecifier.text === 'string') {
          const imported = node.moduleSpecifier.text;
          if (file === 'world/physics.ts' && /(?:brain|mapping|runtime|app|scene|scent)/i.test(imported)) report(node, 'physics must not import sensory/brain/runtime policy');
          if ((file === 'brain/backends.ts' || file.startsWith('mapping/motor')) && /(?:world|runtime|app|scene|sensory)/i.test(imported)) report(node, 'motor decoder/map must not import world or sensory policy');
        }
        if (node.kind === K.CallExpression || node.kind === K.NewExpression) {
          const path = parts(node.expression), method = path.at(-1);
          if (['addConstraint', 'removeConstraint', 'PointToPointConstraint', 'LockConstraint', 'HingeConstraint'].includes(method)) {
            inventory.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, owner: context, expression: node.getText(), category: 'motor-gated physical attachment' });
            const mountCreate = key === 'world/physics.ts:WorldPhysics.#syncMounts' && ['addConstraint', 'PointToPointConstraint'].includes(method);
            const mountRelease = key === 'world/physics.ts:WorldPhysics.#releaseMount' && method === 'removeConstraint';
            if (!mountCreate && !mountRelease) report(node, 'physical constraint outside reviewed spike-gated attachment boundary');
          }
          if (file.startsWith('replay/') && ['step', 'stimulate', 'applyPlasticity', 'resetToBaseline', 'setModulators', 'spawn', 'setReproductiveActivity'].includes(method)) report(node, 'replay must reconstruct stored states without live neural/physics APIs');
          if (file === 'mapping/world-sensors.ts' && ['apply', 'step', 'spawn', 'damage', 'remove', 'emit', 'deposit', 'paint', 'setModulators', 'perturb', 'stimulate'].includes(method)) report(node, 'world sampler must not command physical/neural state');
          if (['eval', 'Function'].includes(method)) report(node, 'dynamic executable code is not reviewable');
          if (['fetch', 'XMLHttpRequest', 'WebSocket', 'sendBeacon'].includes(method) && file !== 'runtime/local-assets.ts') report(node, 'runtime network API outside installed asset adapter');
          if (ACTUATORS.has(method)) {
            inventory.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, owner: context, expression: node.getText(), category: 'active actuation' });
            if (key !== 'world/physics.ts:WorldPhysics.#force' || method !== 'applyForce') report(node, 'active actuation outside reviewed motor-force boundary');
          }
          if (['apply', 'step'].includes(method) && ['world', 'body'].includes(path[0])) {
            const forwarding = key === 'module-stubs.ts:MotorStub.apply' && node.getText() === 'body.apply(fly, motors, dtSeconds)';
            const committedWorld = file === 'app.ts' && node.getText() === 'world.step(dt, motors)';
            if (!forwarding && !committedWorld) report(node, 'physical motor API outside acknowledged-frame forwarding');
          }
          if ((method === 'assign' && path[0] === 'Object') || (method === 'set' && path[0] === 'Reflect')) {
            if (parts(node.arguments?.[0]).some(part => KINEMATICS.has(part) || alias.has(part) || part === 'body')) report(node, 'indirect physical state mutation requires explicit review');
          }
        }
        if ((node.kind === K.PropertyAccessExpression || node.kind === K.ElementAccessExpression) && ACTUATORS.has(parts(node).at(-1)) && !(node.parent.kind === K.CallExpression && node.parent.expression === node)) report(node, 'aliased actuator reference requires explicit review');
        const mutation = syntaxMutation(node);
        if (mutation && parts(mutation).some(part => KINEMATICS.has(part) || alias.has(part))) {
          const item = { file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, owner: context, expression: node.getText(), category: reviewed[key] ?? 'unreviewed kinematic write' };
          inventory.push(item);
          if (!reviewed[key]) report(node, 'kinematic/motor mutation outside reviewed owner');
          else if (!permittedTarget(key, parts(mutation))) report(node, 'reviewed owner mutates a physical/motor target outside its responsibility');
          // A forwarding worker may not synthesize output; it copies BrainBackend.step().motors.
          if (key === 'runtime/brain.worker.ts:dispatch' && isAssignment(node) && !/^(?:result|frame)\.motors$/.test(node.right.getText())) report(node, 'worker must forward acknowledged neural motor values');
        }
        if (node.kind === K.PropertyAssignment && CHANNELS.has(propertyName(node.name))) {
          const value = node.initializer;
          if (value.kind !== K.NumericLiteral || Number(value.text) !== 0) report(node, 'authored nonzero motor-channel literal outside spike decoder');
        }
        if (key === 'brain/backends.ts:SparseLIFBackend.#updateMotor' && node.kind === K.PropertyAccessExpression && node.expression.kind === K.ThisKeyword && !['#groups', '#motorRate', '#motors'].includes(propertyName(node.name))) report(node, 'motor decoder may read only motor groups and actual spike-rate state');
        if (key === 'brain/backends.ts:SparseLIFBackend.#updateMotor' && node.kind === K.CallExpression && !['Math.max', 'Math.min'].includes(node.expression.getText())) report(node, 'motor decoder contains a policy/helper call');
        if (key === 'world/physics.ts:WorldPhysics.#force' && node.kind === K.CallExpression) {
          const callee = node.expression.getText();
          const allowed = ['Array.from', 'Math.max', 'Math.min', 'this.#supported', 'body.quaternion.vmult', 'force.lengthSquared', 'body.wakeUp', 'body.applyForce'];
          if (!allowed.includes(callee) && !callee.endsWith('.reduce')) report(node, 'active force boundary contains an unreviewed policy/helper call');
        }
        if (key === 'world/physics.ts:WorldPhysics.#supported' && node.kind === K.CallExpression && !['this.#contacts.get', '(this.#contacts.get(id) ?? []).some'].includes(node.expression.getText())) report(node, 'support observation may only inspect solver contact normals');
      });
    }
  } finally { snapshot?.dispose(); api.close(); }
  return { files: Object.keys(sources).length, failures: [...new Set(failures)], inventory, limitation: 'AST ownership and dependency audit plus reviewed causal tests; not a proof of arbitrary dynamic code or biological validity.' };
}

export async function readSources(root = 'src') {
  const names = (await readdir(root, { recursive: true })).filter(name => /\.ts$/.test(name));
  return Object.fromEntries(await Promise.all(names.map(async name => [name.replaceAll('\\', '/'), await readFile(resolve(root, name), 'utf8')])));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const stdin = process.argv.includes('--stdin');
  let input = '';
  if (stdin) for await (const chunk of process.stdin) input += chunk;
  const sources = stdin ? JSON.parse(input) : await readSources();
  const result = scanSources(sources);
  if (stdin || process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
  else if (result.failures.length) console.error(result.failures.join('\n'));
  else console.log(`PASS: ${result.files} TypeScript ASTs, ${result.inventory.length} reviewed physical/motor mutations; motor-only force/decoder dependency fences. ${result.limitation}`);
  if (result.failures.length) process.exitCode = 1;
}
