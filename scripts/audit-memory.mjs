import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { API } from 'typescript/unstable/sync';
import { createVirtualFileSystem } from 'typescript/unstable/fs';
import { SyntaxKind as K } from 'typescript/unstable/ast';

const FORBIDDEN = new Set(['localStorage', 'sessionStorage', 'indexedDB', 'cookieStore', 'showSaveFilePicker', 'showDirectoryPicker', 'FileSystemWritableFileStream', 'OPFS', 'importWeights', 'restoreWeights', 'restoreLearnedState']);
const MUTATORS = new Set(['set', 'fill', 'copyWithin', 'reverse', 'sort']);
const VIEW_CONSTRUCTORS = new Set(['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array', 'DataView']);
const SCOPES = new Set([K.SourceFile, K.Block, K.FunctionDeclaration, K.MethodDeclaration, K.FunctionExpression, K.ArrowFunction, K.Constructor, K.GetAccessor, K.SetAccessor]);
function unwrap(node) {
  while (node && [K.ParenthesizedExpression, K.AsExpression, K.NonNullExpression, K.TypeAssertionExpression, K.SatisfiesExpression].includes(node.kind)) node = node.expression;
  return node;
}
function parts(node, stringValue = node => node?.text) {
  node = unwrap(node);
  if (!node) return [];
  if ([K.Identifier, K.PrivateIdentifier, K.StringLiteral, K.NoSubstitutionTemplateLiteral].includes(node.kind)) return [node.text];
  if (node.kind === K.ThisKeyword) return ['this'];
  if (node.kind === K.PropertyAccessExpression) return [...parts(node.expression, stringValue), ...parts(node.name, stringValue)];
  if (node.kind === K.ElementAccessExpression) return [...parts(node.expression, stringValue), stringValue(node.argumentExpression) ?? '[]'];
  return [];
}
function owner(node) {
  for (let parent = node.parent; parent; parent = parent.parent) if ([K.MethodDeclaration, K.FunctionDeclaration, K.FunctionExpression, K.ArrowFunction, K.GetAccessor, K.SetAccessor].includes(parent.kind)) return parent.name?.getText() ?? '<closure>';
  return '';
}
function walk(node, fn) { fn(node); node.forEachChild(child => { walk(child, fn); }); }
function assignment(node) { return node.kind === K.BinaryExpression && node.operatorToken.kind >= K.FirstAssignment && node.operatorToken.kind <= K.LastAssignment; }

/** Local, conservative alias analysis. Only recognized copying/view operations are
 * classified; this is not interprocedural data-flow or a JavaScript security sandbox.
 * Bind by lexical scope so an unrelated local named `alias` is not weight storage.
 */
function localOwnership(source) {
  const scopes = new Map(), bindings = [], writes = [];
  const enclosing = node => { for (let at = node.parent; at; at = at.parent) if (SCOPES.has(at.kind)) return at; return source; };
  walk(source, node => {
    if (node.kind === K.VariableDeclaration && node.name.kind === K.Identifier || node.kind === K.Parameter && node.name.kind === K.Identifier) {
      const scope = enclosing(node), names = scopes.get(scope) ?? new Map(); scopes.set(scope, names);
      const binding = { name: node.name.text, initializer: node.initializer, shared: new Map(), data: new Set(), path: [] };
      names.set(binding.name, binding); bindings.push(binding); if (node.initializer) writes.push({ binding, value: node.initializer });
    }
  });
  const bindingOf = node => {
    if (node?.kind !== K.Identifier) return null;
    for (let at = node.parent; at; at = at.parent) { const binding = scopes.get(at)?.get(node.text); if (binding) return binding; }
    return null;
  };
  const stringValue = (node, seen = new Set()) => {
    node = unwrap(node); if (!node) return undefined;
    if ([K.StringLiteral, K.NoSubstitutionTemplateLiteral].includes(node.kind)) return node.text;
    if (node.kind === K.BinaryExpression && node.operatorToken.kind === K.PlusToken) {
      const left = stringValue(node.left, seen), right = stringValue(node.right, seen);
      return left === undefined || right === undefined ? undefined : left + right;
    }
    if (node.kind === K.Identifier) {
      const binding = bindingOf(node);
      if (binding?.initializer && !seen.has(binding)) return stringValue(binding.initializer, new Set([...seen, binding]));
    }
    return undefined;
  };
  const pathOf = node => {
    node = unwrap(node); if (!node) return [];
    if (node.kind === K.Identifier) return bindingOf(node)?.path.length ? bindingOf(node).path : [node.text];
    if (node.kind === K.PropertyAccessExpression) return [...pathOf(node.expression), node.name.text];
    if (node.kind === K.ElementAccessExpression) return [...pathOf(node.expression), stringValue(node.argumentExpression) ?? '[]'];
    return parts(node, stringValue);
  };
  const combine = (...maps) => {
    const result = new Map();
    for (const map of maps) for (const [buffer, form] of map) if (!result.has(buffer) || form === 'buffer') result.set(buffer, form);
    return result;
  };
  const shared = node => {
    node = unwrap(node); if (!node) return new Map();
    if (node.kind === K.Identifier) return bindingOf(node)?.shared ?? new Map();
    if (node.kind === K.PropertyAccessExpression || node.kind === K.ElementAccessExpression) {
      const name = node.kind === K.PropertyAccessExpression ? node.name.text : stringValue(node.argumentExpression);
      if (node.expression.kind === K.ThisKeyword && ['#baseline', '#working'].includes(name)) return new Map([[name.slice(1), 'view']]);
      if (name === 'buffer') return new Map([...shared(node.expression)].map(([buffer]) => [buffer, 'buffer']));
      return new Map(); // A numeric element, length, etc. is a value, not an alias.
    }
    if (node.kind === K.CallExpression) {
      const method = pathOf(node.expression).at(-1);
      if (method === 'subarray') return shared(node.expression.expression);
      if (MUTATORS.has(method)) return method === 'set' ? new Map() : shared(node.expression.expression);
      if (pathOf(node.expression).join('.') === 'Object.freeze') return shared(node.arguments[0]);
      return new Map(); // slice/from create copies; scalar methods expose no shared storage.
    }
    if (node.kind === K.NewExpression && VIEW_CONSTRUCTORS.has(pathOf(node.expression).at(-1))) {
      // new TypedArray(typedArray) copies. new TypedArray(arrayBuffer) aliases.
      return new Map([...shared(node.arguments?.[0])].filter(([, form]) => form === 'buffer').map(([buffer]) => [buffer, 'view']));
    }
    if (node.kind === K.ConditionalExpression) return combine(shared(node.whenTrue), shared(node.whenFalse));
    if (node.kind === K.BinaryExpression && [K.BarBarToken, K.AmpersandAmpersandToken, K.QuestionQuestionToken, K.CommaToken, K.EqualsToken].includes(node.operatorToken.kind)) return combine(shared(node.left), shared(node.right));
    return new Map();
  };
  const data = node => {
    const origins = new Set();
    walk(node, child => {
      if (child.kind === K.PrivateIdentifier && ['#baseline', '#working'].includes(child.text)) origins.add(child.text.slice(1));
      if (child.kind === K.Identifier) for (const origin of bindingOf(child)?.data ?? []) origins.add(origin);
    });
    return origins;
  };
  walk(source, node => { if (assignment(node) && node.operatorToken.kind === K.EqualsToken && node.left.kind === K.Identifier) { const binding = bindingOf(node.left); if (binding) writes.push({ binding, value: node.right }); } });
  for (let pass = 0; pass <= bindings.length; pass++) {
    let changed = false;
    for (const { binding, value } of writes) {
      for (const [buffer, form] of shared(value)) if (!binding.shared.has(buffer) || form === 'buffer' && binding.shared.get(buffer) !== 'buffer') { binding.shared.set(buffer, form); changed = true; }
      for (const origin of data(value)) if (!binding.data.has(origin)) { binding.data.add(origin); changed = true; }
      const path = pathOf(value);
      if (!binding.path.length && path.length) { binding.path = path; changed = true; }
    }
    if (!changed) break;
  }
  const targetStorage = node => {
    node = unwrap(node);
    return shared(node).size ? shared(node) : node?.kind === K.ElementAccessExpression ? shared(node.expression) : new Map();
  };
  return { bindingOf, stringValue, pathOf, shared, data, targetStorage };
}

/** Additional ownership/storage audit; deliberately bounded, not arbitrary-program proof. */
export function scanMemorySources(sources) {
  const base = resolve('.memory-audit-virtual').replaceAll('\\', '/'), virtual = {}, names = new Map();
  for (const [name, text] of Object.entries(sources)) {
    const normalized = name.replaceAll('\\', '/'), absolute = `${base}/src/${normalized}`;
    virtual[absolute] = text; names.set(absolute, normalized);
  }
  const config = `${base}/tsconfig.json`;
  virtual[config] = JSON.stringify({ compilerOptions: { noLib: true, noResolve: true, target: 'ESNext' }, files: [...names.keys()] });
  const api = new API({ cwd: process.cwd(), fs: createVirtualFileSystem(virtual) });
  let snapshot; const failures = [], ownership = [];
  try {
    snapshot = api.updateSnapshot({ openProjects: [config] }); const project = snapshot.getProjects()[0];
    if (!project) throw new Error('Memory ownership AST unavailable');
    for (const [absolute, file] of names) {
      const source = project.program.getSourceFile(absolute);
      if (!source || project.program.getSyntacticDiagnostics(absolute).length) { failures.push(`${file}: unavailable/invalid source AST`); continue; }
      const report = (node, message) => failures.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${message}`);
      const { bindingOf, stringValue, pathOf, shared, data, targetStorage } = localOwnership(source);
      walk(source, node => {
        if ([K.Identifier, K.StringLiteral, K.NoSubstitutionTemplateLiteral].includes(node.kind)) {
          if (FORBIDDEN.has(node.text)) report(node, `forbidden persistence/live-memory import primitive ${node.text}`);
          if (node.kind !== K.Identifier && /chatgpt vault|[A-Z]:[\\/]/i.test(node.text)) report(node, 'runtime filesystem/vault reference');
        }
        const folded = stringValue(node);
        if (FORBIDDEN.has(folded)) report(node, `forbidden persistence/live-memory import primitive ${folded}`);
        if (node.kind === K.ImportDeclaration && /^(?:node:)?(?:fs|fs\/promises)$/.test(node.moduleSpecifier.text)) report(node, 'runtime filesystem import');
        if (node.kind === K.CallExpression || node.kind === K.NewExpression) {
          const path = pathOf(node.expression), method = path.at(-1), joined = path.join('.');
          if (['eval', 'Function'].includes(method)) report(node, 'dynamic code escapes static memory audit');
          if (['document.cookie', 'caches.open', 'navigator.storage.getDirectory', 'navigator.serviceWorker.register'].includes(joined)) report(node, 'persistent browser storage');
          if (['writeFile', 'writeFileSync', 'createWriteStream', 'createWritable', 'getFileHandle'].includes(method)) report(node, 'runtime persistent file write');
          if (['fetch', 'XMLHttpRequest', 'WebSocket', 'sendBeacon'].includes(method) && file !== 'runtime/local-assets.ts') report(node, 'runtime network path outside immutable installed-asset reader');
          const receiver = node.expression.expression;
          const copying = VIEW_CONSTRUCTORS.has(method) || method === 'from' && VIEW_CONSTRUCTORS.has(path.at(-2)) || method === 'set' && shared(receiver).size > 0 || joined === 'Object.freeze';
          if (!copying && node.arguments?.some(argument => shared(argument).size > 0)) report(node, 'private weight buffer must not escape through an unreviewed call');
        }
        let target = null;
        if (assignment(node)) target = node.left;
        if ([K.PostfixUnaryExpression, K.PrefixUnaryExpression].includes(node.kind) && [K.PlusPlusToken, K.MinusMinusToken].includes(node.operator)) target = node.operand;
        if (node.kind === K.CallExpression && (MUTATORS.has(pathOf(node.expression).at(-1)) || /^set(?:Int|Uint|Float|BigInt|BigUint)\d+$/.test(pathOf(node.expression).at(-1)))) target = node.expression.expression;
        if (target) {
          const path = parts(target, stringValue), methodOwner = owner(node), buffers = targetStorage(target), isBaseline = buffers.has('baseline');
          const isWorking = buffers.has('working');
          if (isBaseline || isWorking) {
            ownership.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, owner: methodOwner, buffer: isBaseline ? 'baseline' : 'working', expression: node.getText() });
            if (isBaseline) {
              const allowedOwner = file === 'brain/backends.ts' && ['initialize', 'dispose'].includes(methodOwner);
              const direct = path[0] === 'this' && path[1] === '#baseline' && path.length <= 3;
              if (!allowedOwner || !direct) report(node, 'immutable baseline write outside construction/disposal ownership');
              if (assignment(node) && node.left.kind === K.PropertyAccessExpression && path.at(-1) === '#baseline' && (!(node.right.kind === K.NewExpression && parts(node.right.expression).at(-1) === 'Float32Array') || shared(node.right).size)) report(node, 'baseline allocation must be a new owned buffer, never learned data');
              if (assignment(node) && data(node.right).has('working')) report(node, 'working learned values cannot become baseline');
              if (methodOwner === 'dispose' && (!assignment(node) || node.right.getText() !== 'new Float32Array(0)')) report(node, 'disposal may only discard baseline with an empty buffer');
            } else if (file !== 'brain/backends.ts' || !['initialize', 'applyPlasticity', 'resetToBaseline', 'dispose'].includes(methodOwner)) report(node, 'working-weight mutation outside private neural ownership');
          }
          if (assignment(node)) {
            const exposed = shared(node.right);
            const privateTarget = path.length === 2 && path[0] === 'this' && ['#baseline', '#working'].includes(path[1]);
            if (privateTarget && path[1] === '#working' && exposed.has('baseline')) report(node, 'working weights must not share immutable baseline storage');
            if (exposed.size && !privateTarget && !(target.kind === K.Identifier && bindingOf(target))) report(node, 'private weight buffer must not escape through an assignment');
            const canonical = pathOf(target).filter(part => !['window', 'globalThis', 'self'].includes(part));
            if (canonical.join('.') === 'document.cookie') report(node, 'persistent browser cookie assignment');
          }
        }
        if (node.kind === K.ReturnStatement && node.expression) {
          if (shared(node.expression).size) report(node, 'private weight buffer must not escape to caller');
        }
        if (node.kind === K.ArrowFunction && node.body.kind !== K.Block && shared(node.body).size) report(node, 'private weight buffer must not escape through a closure return');
        if (node.kind === K.PropertyAssignment && shared(node.initializer).size || node.kind === K.ShorthandPropertyAssignment && shared(node.name).size) report(node, 'private weight buffer exposure in public object');
      });
    }
  } finally { snapshot?.dispose(); api.close(); }
  return { failures: [...new Set(failures)], ownership, runtimeFiles: names.size, limitations: 'Bounded lexical alias/view ownership and known storage/API scan, including static string concatenation and cookie aliases. No interprocedural, arbitrary property/destructuring flow or arbitrary-program information-flow proof. Installed graph SHA-256 and real-mode baseline/reset tests supply separate runtime evidence.' };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  let result;
  if (process.argv.includes('--stdin')) {
    let input = ''; for await (const chunk of process.stdin) input += chunk;
    result = scanMemorySources(JSON.parse(input)); console.log(JSON.stringify(result));
  } else {
    const files = (await readdir('src', { recursive: true })).filter(name => name.endsWith('.ts'));
    const sources = Object.fromEntries(await Promise.all(files.map(async file => [file, await readFile(resolve('src', file), 'utf8')])));
    result = scanMemorySources(sources);
    if (process.argv.includes('--json')) console.log(JSON.stringify(result, null, 2));
    else if (result.failures.length) console.error(result.failures.join('\n'));
    else console.log(`PASS: ${result.runtimeFiles} runtime ASTs; ${result.ownership.length} private weight-buffer mutations reviewed; no persistence/file writes/live-memory imports; baseline writes limited to initialization and empty-buffer disposal. ${result.limitations}`);
  }
  if (result.failures.length) process.exitCode = 1;
}
