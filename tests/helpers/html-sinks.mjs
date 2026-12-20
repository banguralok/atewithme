// A static check that finds every place a page script puts a value into HTML and says whether that value is
// provably safe (audit item 7.7: "a missed escape could run one person's code in another's session").
//
// All the page scripts are analysed together, because in the browser they share one global scope (a label table in
// labels.js is visible to every page script). The analysis parses them with acorn and looks at two kinds of place:
//   * every template literal that builds markup (it contains <tag ...>), one finding per ${value} in it; and
//   * every assignment to .innerHTML / .outerHTML and every insertAdjacentHTML(...) argument.
// A value is SAFE when it is one of:
//   - a literal, or a number/boolean (arithmetic, comparison, .length, Math.*, Number(), .toFixed() ...);
//   - the result of an escaper: escapeHtml(), esc(), escapeUrl(), encodeURIComponent();
//   - a string built only from safe parts (templates, +, ?:, ||, &&, .join() of safe items, .map() whose callback
//     returns safe markup);
//   - a variable whose every assignment is safe, a parameter of a function whose every call passes a safe argument,
//     the index parameter of an array callback, an element of a table of literals, or the result of a function
//     (in any file) whose every return is safe;
//   - a lookup in a table of literals (LABELS[key]);
//   - a call to one of SAFE_CALLS: methods on shared objects that return fixed markup or numbers formatted as text.
// Everything else is reported. A report is fixed by escaping the value (preferred), or, where the value is safe for
// a reason the analysis cannot see, by listing it in tests/html-sinks-reviewed.json with the reason. A review is
// pinned to a fingerprint of the function it sits in: change that function and the review no longer counts, so a
// later edit cannot quietly make a reviewed value unsafe.
import { createHash } from 'node:crypto';
import * as acorn from '../vendor/acorn.mjs';

export const ESCAPERS = new Set(['escapeHtml', 'esc', 'escapeUrl', 'encodeURIComponent', 'encodeURI']);

// Methods on shared objects that return fixed markup or text built only from numbers; each was read when added.
export const SAFE_CALLS = new Set([
  'AteWithMeIcons.svg',
  'AteWithMeIcons.inner',
  // js/graph.js: plural(n, 'meal') is "3 meals" built from a number and the literal words the caller passes;
  // round1(x) is a number rounded to one decimal. The graph page reaches them through the alias G.
  'G.plural', 'G.round1', 'AteWithMeGraph.plural', 'AteWithMeGraph.round1',
]);

// Constant tables on shared objects (js/graph.js), reached through the alias G.
export const SAFE_TABLES = new Set(['G.TYPES', 'G.TYPE_PLURAL', 'G.TYPE_LABEL', 'AteWithMeGraph.TYPES', 'AteWithMeGraph.TYPE_PLURAL', 'AteWithMeGraph.TYPE_LABEL']);

const NUMBERISH_METHODS = new Set([
  'toFixed', 'toLocaleString', 'toLocaleDateString', 'toLocaleTimeString', 'toISOString', 'toDateString', 'toTimeString',
  'getTime', 'getFullYear', 'getMonth', 'getDate', 'getDay', 'getHours', 'getMinutes', 'getSeconds', 'indexOf', 'lastIndexOf',
  'findIndex', 'some', 'every', 'includes', 'has', 'startsWith', 'endsWith', 'test',
]);
const PASS_THROUGH_STRING = new Set(['trim', 'trimStart', 'trimEnd', 'toLowerCase', 'toUpperCase', 'slice', 'substring', 'substr', 'padStart', 'padEnd', 'repeat', 'toString', 'normalize', 'concat']);
const PASS_THROUGH_ARRAY = new Set(['filter', 'slice', 'sort', 'reverse', 'concat', 'flat']);
const ITERATORS = new Set(['map', 'flatMap', 'forEach', 'filter', 'some', 'every', 'find', 'findIndex', 'sort']);

const isFunction = (n) => n && (n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression');

function calleeName(callee) {
  if (callee.type === 'Identifier') return callee.name;
  if (callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier') {
    const base = calleeName(callee.object);
    return base ? `${base}.${callee.property.name}` : null;
  }
  return null;
}

// reviewed: Map(key -> { hashes: [fingerprint of each function the value was reviewed in], reason }) where key is `${file}#${function}#${expression}` (see reviewKey).
export function scanProject(sources, reviewed = new Map()) {
  const modules = Object.entries(sources).map(([file, src]) => buildModule(file, src));
  const globalDecls = new Map();     // name -> { mod, info } for top-level declarations in any file
  const globalCalls = new Map();     // function name -> [{ mod, call }]
  for (const mod of modules) {
    const top = mod.scopes.get(mod.ast);
    if (top) for (const [name, info] of top.decls) if (!globalDecls.has(name)) globalDecls.set(name, { mod, info });
    for (const [name, list] of mod.calls) {
      if (!globalCalls.has(name)) globalCalls.set(name, []);
      list.forEach((call) => globalCalls.get(name).push({ mod, call }));
    }
  }

  const memo = new Map();
  const usedReviews = new Set();
  const staleReviews = new Set();
  const inProgress = new Set();
  const nodeKey = (mod, n) => `${mod.file}:${n.start}:${n.end}`;

  function safe(mod, n, depth = 0) {
    if (!n) return true;
    const k = nodeKey(mod, n);
    if (memo.has(k)) return memo.get(k);
    if (reviewed.size) {
      const rk = reviewKey(mod, n);
      const rv = reviewed.get(rk);
      if (rv && rv.hashes.includes(mod.fnHash(n))) { usedReviews.add(rk); memo.set(k, true); return true; }
      if (rv) staleReviews.add(rk);
    }
    if (inProgress.has(k) || depth > 18) return true;     // a cycle adds no new unsafe source
    inProgress.add(k);
    let r;
    try { r = classify(mod, n, depth + 1); } finally { inProgress.delete(k); }
    memo.set(k, r);
    return r;
  }

  function returnsSafe(mod, fn, depth) {
    if (fn.type === 'ArrowFunctionExpression' && fn.body.type !== 'BlockStatement') return safe(mod, fn.body, depth);
    let ok = true;
    (function walk(node) {
      if (!ok) return;
      if (node !== fn && isFunction(node)) return;
      if (node.type === 'ReturnStatement' && node.argument && !safe(mod, node.argument, depth)) { ok = false; return; }
      for (const k of Object.keys(node)) {
        if (k === 'loc') continue;
        const v = node[k];
        if (Array.isArray(v)) v.forEach((c) => c && typeof c.type === 'string' && walk(c));
        else if (v && typeof v.type === 'string') walk(v);
      }
    })(fn.body);
    return ok;
  }

  // A value that is a table of safe literals: { a: 'x', b: 'y' } or ['x', 'y'].
  function isSafeTable(mod, node, depth) {
    if (!node) return false;
    if (node.type === 'ObjectExpression') return node.properties.every((p) => p.type === 'Property' && !p.computed && safe(mod, p.value, depth) || p.type === 'Property' && p.computed && safe(mod, p.key, depth) && safe(mod, p.value, depth));
    if (node.type === 'ArrayExpression') return node.elements.every((e) => !e || safe(mod, e, depth) || isSafeTable(mod, e, depth));
    return false;
  }

  function lookup(mod, name, fromNode) {
    const local = mod.resolve(name, fromNode);
    if (local) return { mod, ...local };
    const g = globalDecls.get(name);
    return g ? { mod: g.mod, info: g.info, scopeNode: g.mod.ast } : null;
  }

  function tableOf(mod, node, depth) {
    // the literal table an expression refers to, if any (through a variable or Object.keys/values/entries of one)
    if (!node) return null;
    if (node.type === 'ObjectExpression' || node.type === 'ArrayExpression') return isSafeTable(mod, node, depth) ? node : null;
    if (node.type === 'Identifier') {
      const r = lookup(mod, node.name, node);
      if (r && r.info.kind === 'var' && r.info.init) return tableOf(r.mod, r.info.init, depth);
      return null;
    }
    if (node.type === 'CallExpression') {
      const nm = calleeName(node.callee);
      if (nm && /^Object\.(keys|values|entries)$/.test(nm)) return tableOf(mod, node.arguments[0], depth);
    }
    if (node.type === 'MemberExpression' && !node.computed) { const nm = calleeName(node); if (nm && SAFE_TABLES.has(nm)) return node; }
    return null;
  }

  function paramSafe(mod, info, fn, depth) {
    // a callback to an array method: the index is a number, and the item is safe when the array is a table of literals
    const parent = mod.parents.get(fn);
    if (parent && parent.type === 'CallExpression' && parent.arguments.includes(fn) && parent.callee.type === 'MemberExpression'
        && !parent.callee.computed && ITERATORS.has(parent.callee.property.name)) {
      if (info.index === 1 && parent.callee.property.name !== 'sort') return true;
      if (info.index === 0 || info.pattern) {
        return !!tableOf(mod, parent.callee.object, depth);
      }
    }
    if (parent && parent.type === 'CallExpression' && parent.callee.type === 'MemberExpression' && ['reduce'].includes(parent.callee.property.name)) return false;
    let name = fn.id ? fn.id.name : null;
    if (!name) {
      const p = mod.parents.get(fn);
      if (p && p.type === 'VariableDeclarator' && p.id.type === 'Identifier') name = p.id.name;
    }
    if (!name || info.pattern) return false;
    const sites = globalCalls.get(name) || [];
    if (!sites.length) return false;
    return sites.every(({ mod: m, call }) => { const a = call.arguments[info.index]; return !a || safe(m, a, depth); });
  }

  // The assignments (= and +=) to one particular variable: the ones in the same scope, and for a variable shared by
  // all the page scripts (declared at the top of a file) the ones in any file.
  function assignmentsFor(found, name) {
    const isGlobal = found.scopeNode === found.mod.ast;
    const out = [];
    for (const m of (isGlobal ? modules : [found.mod])) {
      for (const a of (m.assignments.get(name) || [])) {
        const r = m.resolve(name, a.node);
        const scope = r ? r.scopeNode : m.ast;
        if (scope === found.scopeNode || (isGlobal && scope === m.ast)) out.push({ mod: m, rhs: a.rhs });
      }
    }
    return out;
  }

  function identifierSafe(mod, n, depth) {
    if (['undefined', 'NaN', 'Infinity', 'Boolean', 'Number', 'String'].includes(n.name)) return true;
    const found = lookup(mod, n.name, n);
    if (!found) return false;
    const { info } = found;
    if (info.kind === 'var') {
      return (info.init ? safe(found.mod, info.init, depth) : true) && assignmentsFor(found, n.name).every((a) => safe(a.mod, a.rhs, depth));
    }
    if (info.kind === 'param' || (info.kind === 'destructured' && info.fn)) return paramSafe(found.mod, info, info.fn, depth);
    return false;                                            // a function value, catch parameter ...
  }

  function classify(mod, n, depth) {
    switch (n.type) {
      case 'Literal': return true;
      case 'TemplateLiteral': return n.expressions.every((e) => safe(mod, e, depth));
      case 'Identifier': return identifierSafe(mod, n, depth);
      case 'UnaryExpression': case 'UpdateExpression': return true;
      case 'BinaryExpression': return n.operator === '+' ? safe(mod, n.left, depth) && safe(mod, n.right, depth) : true;
      case 'LogicalExpression':
        return n.operator === '&&' ? safe(mod, n.right, depth) : safe(mod, n.left, depth) && safe(mod, n.right, depth);
      case 'ConditionalExpression': return safe(mod, n.consequent, depth) && safe(mod, n.alternate, depth);
      case 'SequenceExpression': return safe(mod, n.expressions[n.expressions.length - 1], depth);
      case 'AwaitExpression': return safe(mod, n.argument, depth);
      case 'NewExpression': return n.callee.type === 'Identifier' && n.callee.name === 'Date';
      case 'ArrayExpression': return n.elements.every((e) => !e || safe(mod, e, depth));
      case 'ObjectExpression': return false;
      case 'MemberExpression': {
        if (!n.computed && n.property.type === 'Identifier' && ['length', 'size'].includes(n.property.name)) return true;
        // TABLE[key] / TABLE.key where TABLE is a table of safe literals
        if (tableOf(mod, n.object, depth)) return true;
        // item.key where item is an element of such a table (a callback parameter over a table of literals)
        if (n.object.type === 'Identifier' && identifierSafe(mod, n.object, depth)) return true;
        return false;
      }
      case 'CallExpression': return callSafe(mod, n, depth);
      default: return false;
    }
  }

  function callSafe(mod, n, depth) {
    const name = calleeName(n.callee);
    if (name && (ESCAPERS.has(name) || ESCAPERS.has(name.split('.').pop()))) return true;
    if (name && SAFE_CALLS.has(name)) return true;
    if (name && /^(Number|parseInt|parseFloat|Boolean|isFinite|isNaN)$/.test(name)) return true;
    if (name && /^Math\./.test(name)) return true;
    if (name === 'Date.now' || name === 'Date.UTC') return true;
    if (name === 'String') return n.arguments.every((a) => safe(mod, a, depth));
    if (n.callee.type === 'MemberExpression' && !n.callee.computed && n.callee.property.type === 'Identifier') {
      const m = n.callee.property.name;
      if (NUMBERISH_METHODS.has(m)) return true;
      if (m === 'join') return safe(mod, n.callee.object, depth) && n.arguments.every((a) => safe(mod, a, depth));
      if (m === 'map' || m === 'flatMap') {
        const fn = n.arguments[0];
        if (!fn) return false;
        if (isFunction(fn)) return returnsSafe(mod, fn, depth);
        if (fn.type === 'Identifier') {
          const r = lookup(mod, fn.name, fn);
          const f = r && (r.info.kind === 'function' ? r.info.fn : (r.info.kind === 'var' && isFunction(r.info.init) ? r.info.init : null));
          return !!(f && returnsSafe(r.mod, f, depth));
        }
        return false;
      }
      if (PASS_THROUGH_ARRAY.has(m)) return safe(mod, n.callee.object, depth) && n.arguments.every((a) => isFunction(a) || safe(mod, a, depth));
      if (PASS_THROUGH_STRING.has(m)) return safe(mod, n.callee.object, depth) && n.arguments.every((a) => safe(mod, a, depth));
      if (m === 'replace' || m === 'replaceAll') return safe(mod, n.callee.object, depth) && n.arguments.every((a) => isFunction(a) ? returnsSafe(mod, a, depth) : (safe(mod, a, depth) || a.type === 'Literal'));
    }
    if (n.callee.type === 'Identifier') {
      const r = lookup(mod, n.callee.name, n.callee);
      if (r && r.info.kind === 'function') return returnsSafe(r.mod, r.info.fn, depth);
      if (r && r.info.kind === 'var' && isFunction(r.info.init)) return returnsSafe(r.mod, r.info.init, depth);
    }
    if (isFunction(n.callee)) return returnsSafe(mod, n.callee, depth);
    return false;
  }

  function returnArguments(fn) {
    if (fn.type === 'ArrowFunctionExpression' && fn.body.type !== 'BlockStatement') return [fn.body];
    const out = [];
    (function walk(node) {
      if (node !== fn && isFunction(node)) return;
      if (node.type === 'ReturnStatement' && node.argument) out.push(node.argument);
      for (const k of Object.keys(node)) {
        if (k === 'loc') continue;
        const v = node[k];
        if (Array.isArray(v)) v.forEach((c) => c && typeof c.type === 'string' && walk(c));
        else if (v && typeof v.type === 'string') walk(v);
      }
    })(fn.body);
    return out;
  }

  // The unproven pieces of an unsafe value: look through templates, ?:, ||, +, .join(), .map() and variables.
  function leaves(mod, n, out, seen) {
    if (!n || safe(mod, n)) return;
    const k = nodeKey(mod, n);
    if (seen.has(k)) { seen.hits = (seen.hits || 0) + 1; return; }    // already reported through another path
    seen.add(k);
    const before = out.length;
    const hitsBefore = seen.hits || 0;
    const into = (m, x) => leaves(m, x, out, seen);
    switch (n.type) {
      case 'TemplateLiteral': n.expressions.forEach((e) => into(mod, e)); break;
      case 'ConditionalExpression': into(mod, n.consequent); into(mod, n.alternate); break;
      case 'LogicalExpression': if (n.operator !== '&&') into(mod, n.left); into(mod, n.right); break;
      case 'BinaryExpression': if (n.operator === '+') { into(mod, n.left); into(mod, n.right); } break;
      case 'Identifier': {
        const f = lookup(mod, n.name, n);
        if (f && f.info.kind === 'var') {
          into(f.mod, f.info.init);
          assignmentsFor(f, n.name).forEach((a) => into(a.mod, a.rhs));
        }
        break;
      }
      case 'ArrayExpression': n.elements.forEach((e) => e && into(mod, e)); break;
      case 'AwaitExpression': into(mod, n.argument); break;
      case 'CallExpression': {
        const c = n.callee;
        if (c.type === 'Identifier') {
          const r = lookup(mod, c.name, c);
          const fn = r && (r.info.kind === 'function' ? r.info.fn : (r.info.kind === 'var' && isFunction(r.info.init) ? r.info.init : null));
          if (fn) returnArguments(fn).forEach((x) => into(r.mod, x));
        } else if (isFunction(c)) returnArguments(c).forEach((x) => into(mod, x));
        if (c.type === 'MemberExpression' && !c.computed && c.property.type === 'Identifier') {
          const m = c.property.name;
          if (m === 'join' || PASS_THROUGH_STRING.has(m) || PASS_THROUGH_ARRAY.has(m)) into(mod, c.object);
          if (m === 'map' || m === 'flatMap') {
            const cb = n.arguments[0];
            if (cb && isFunction(cb)) returnArguments(cb).forEach((r) => into(mod, r));
            else if (cb && cb.type === 'Identifier') {
              const r = lookup(mod, cb.name, cb);
              const f = r && (r.info.kind === 'function' ? r.info.fn : (r.info.kind === 'var' && isFunction(r.info.init) ? r.info.init : null));
              if (f) returnArguments(f).forEach((x) => into(r.mod, x));
            }
          }
        }
        break;
      }
      default: break;
    }
    if (out.length === before && (seen.hits || 0) === hitsBefore) out.push({ mod, n });
  }

  // ---- uses of the escaper functions: each must be defined where the script runs ----
  const ESCAPER_NAMES = new Set(['esc', 'escapeHtml', 'escapeUrl']);
  const topLevelProviders = (name) => modules.filter((m) => { const top = m.scopes.get(m.ast); return top && top.decls.has(name); }).map((m) => m.file);
  const escaperUses = [];
  for (const mod of modules) {
    for (const n of mod.allNodes) {
      if (n.type !== 'Identifier' || !ESCAPER_NAMES.has(n.name)) continue;
      const p = mod.parents.get(n);
      const isUse = p && ((p.type === 'CallExpression' && (p.callee === n || p.arguments.includes(n))) || (p.type === 'ArrayExpression') || (p.type === 'VariableDeclarator' && p.init === n));
      if (!isUse) continue;
      const local = mod.resolve(n.name, n);
      // declared inside the file: a local function or variable, or at its top level
      if (local) continue;
      escaperUses.push({ file: mod.file, line: n.loc.start.line, name: n.name, providers: topLevelProviders(n.name) });
    }
  }

  // ---- find the places that build HTML ----
  const findings = [];
  let templates = 0;
  let values = 0;
  for (const mod of modules) {
    const { file } = mod;
    // Report the smallest unproven parts of a value, not the whole expression around them: that is where the fix
    // (or the review) belongs.
    const report = (n, kind) => {
      const out = [];
      leaves(mod, n, out, new Set());
      for (const { mod: m, n: leaf } of out.length ? out : [{ mod, n }]) {
        const key = reviewKey(m, leaf);
        if (!findings.some((f) => f.key === key && f.line === leaf.loc.start.line && f.file === m.file)) {
          findings.push({ file: m.file, line: leaf.loc.start.line, fn: m.fnName(leaf), expr: m.text(leaf), kind, key, hash: m.fnHash(leaf) });
        }
      }
    };

    for (const n of mod.allNodes) {
      if (n.type === 'TemplateLiteral' && n.expressions.length) {
        const cooked = n.quasis.map((q) => q.value.cooked || '').join('\u0000');
        if (/<[a-zA-Z/!]/.test(cooked)) {
          templates += 1;
          for (const e of n.expressions) { values += 1; if (!safe(mod, e)) report(e, 'template'); }
        }
      }
      if (n.type === 'AssignmentExpression' && n.left.type === 'MemberExpression' && !n.left.computed
          && ['innerHTML', 'outerHTML'].includes(n.left.property.name)) {
        values += 1;
        if (!safe(mod, n.right)) report(n.right, 'innerHTML');
      }
      if (n.type === 'CallExpression' && n.callee.type === 'MemberExpression' && !n.callee.computed
          && n.callee.property.name === 'insertAdjacentHTML' && n.arguments[1]) {
        values += 1;
        if (!safe(mod, n.arguments[1])) report(n.arguments[1], 'insertAdjacentHTML');
      }
    }
  }
  return { findings, templates, values, usedReviews, staleReviews, escaperUses };
}

function buildModule(file, src) {
  const ast = acorn.parse(src, { ecmaVersion: 'latest', locations: true, sourceType: 'script' });
  const parents = new Map();
  const scopes = new Map();               // function/program node -> { decls: Map(name -> info) }
  const assignments = new Map();          // name -> [{ op, rhs }]   (= and +=)
  const calls = new Map();                // function name -> [CallExpression]
  const allNodes = [];
  (function walk(node, parent) {
    parents.set(node, parent);
    allNodes.push(node);
    for (const k of Object.keys(node)) {
      if (k === 'loc') continue;
      const v = node[k];
      if (Array.isArray(v)) v.forEach((c) => c && typeof c.type === 'string' && walk(c, node));
      else if (v && typeof v.type === 'string') walk(v, node);
    }
  })(ast, null);

  const enclosingFunction = (node) => { let p = parents.get(node); while (p && !isFunction(p) && p.type !== 'Program') p = parents.get(p); return p; };
  const scopeOf = (fn) => { if (!scopes.has(fn)) scopes.set(fn, { decls: new Map() }); return scopes.get(fn); };
  const addDecl = (scopeNode, name, info) => { const s = scopeOf(scopeNode); if (!s.decls.has(name) || info.kind === 'var') s.decls.set(name, info); };

  function collectPattern(p, scopeNode, fn, index) {
    if (p.type === 'Identifier') addDecl(scopeNode, p.name, { kind: 'destructured', fn, index, pattern: true });
    else if (p.type === 'ObjectPattern') p.properties.forEach((x) => collectPattern(x.value || x.argument || x, scopeNode, fn, index));
    else if (p.type === 'ArrayPattern') p.elements.forEach((x) => x && collectPattern(x, scopeNode, fn, index));
    else if (p.type === 'AssignmentPattern') collectPattern(p.left, scopeNode, fn, index);
    else if (p.type === 'RestElement') collectPattern(p.argument, scopeNode, fn, index);
  }

  for (const n of allNodes) {
    if (isFunction(n)) {
      n.params.forEach((p, i) => {
        if (p.type === 'Identifier') addDecl(n, p.name, { kind: 'param', fn: n, index: i });
        else collectPattern(p, n, n, i);
      });
      if (n.type === 'FunctionDeclaration' && n.id) addDecl(enclosingFunction(n) || ast, n.id.name, { kind: 'function', fn: n });
    }
    if (n.type === 'VariableDeclarator') {
      const scopeNode = enclosingFunction(n) || ast;
      if (n.id.type === 'Identifier') addDecl(scopeNode, n.id.name, { kind: 'var', init: n.init, node: n });
      else collectPattern(n.id, scopeNode, null, 0);
    }
    if (n.type === 'CatchClause' && n.param) collectPattern(n.param, enclosingFunction(n) || ast, null, 0);
    if (n.type === 'AssignmentExpression' && n.left.type === 'Identifier') {
      if (!assignments.has(n.left.name)) assignments.set(n.left.name, []);
      assignments.get(n.left.name).push({ op: n.operator, rhs: n.right, node: n });
    }
    if (n.type === 'CallExpression' && n.callee.type === 'Identifier') {
      if (!calls.has(n.callee.name)) calls.set(n.callee.name, []);
      calls.get(n.callee.name).push(n);
    }
  }

  function resolve(name, fromNode) {
    let scopeNode = enclosingFunction(fromNode) || ast;
    while (scopeNode) {
      const s = scopes.get(scopeNode);
      if (s && s.decls.has(name)) return { info: s.decls.get(name), scopeNode };
      if (scopeNode === ast) break;
      scopeNode = enclosingFunction(scopeNode) || ast;
    }
    return null;
  }

  const fnName = (node) => {
    const f = enclosingFunction(node);
    if (!f || f.type === 'Program') return '(top)';
    if (f.id) return f.id.name;
    const p = parents.get(f);
    if (p && p.type === 'VariableDeclarator' && p.id.type === 'Identifier') return p.id.name;
    if (p && p.type === 'Property' && p.key) return p.key.name || '(callback)';
    return '(callback)';
  };
  const text = (n) => src.slice(n.start, n.end).replace(/\s+/g, ' ').slice(0, 120);
  // A fingerprint of the code a value sits in: the whole function, or for top-level code the statement.
  const fnHash = (node) => {
    let scope = enclosingFunction(node);
    if (!scope || scope.type === 'Program') {
      scope = node;
      while (parents.get(scope) && parents.get(scope).type !== 'Program') scope = parents.get(scope);
    }
    return createHash('sha1').update(src.slice(scope.start, scope.end).replace(/\s+/g, ' ')).digest('hex').slice(0, 12);
  };
  return { file, src, ast, parents, scopes, assignments, calls, allNodes, enclosingFunction, resolve, fnName, text, fnHash };
}

// The identity of a value in the reviewed list: the file, the function it sits in, and its text.
function reviewKey(mod, n) { return `${mod.file}#${mod.fnName(n)}#${mod.text(n)}`; }

// Convenience for a single script (used by the unit tests of the scanner itself).
export function scanSource(src, file = 'script') {
  return scanProject({ [file]: src });
}

// Reads tests/html-sinks-reviewed.json: { "<file>#<function>#<expression>": { "reason": "...", "hashes": ["..."] } }
export function loadReviewed(text) {
  const raw = JSON.parse(text);
  return new Map(Object.entries(raw).map(([k, v]) => [k, { reason: v.reason, hashes: v.hashes || [] }]));
}
