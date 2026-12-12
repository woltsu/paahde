// Measures one checkout's source code quality (docs/quality.md): dead code by knip (knip.json), function
// complexity, length, parameters and unused locals by Biome (biome.json), module sizes counted here. Every
// finding gets a key that survives edits elsewhere in its file (file + the qualified name of its function,
// never a line number), so two checkouts can be compared finding by finding (cli.ts --base).

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseSync } from 'oxc-parser';

/** Where modules are counted: the game's code and the tools. */
const SOURCE_DIRS = ['src', 'shared', 'server', 'tools'];
const SOURCE_EXT = /\.(ts|mjs|js)$/;
/** Biome reports cognitive complexity in a byte: 255 means "255 or more". */
export const COMPLEXITY_CAP = 255;

/** One finding in a function: its score (complexity, lines, parameters) and where it is today. */
export type FnFinding = { key: string; file: string; line: number; name: string; value: number };
/** One dead or unused thing: a file, an export, an unused local. */
export type DeadFinding = { key: string; file: string; line: number; kind: string; name: string };
export type Module = { file: string; lines: number; code: number; functions: number };
export type Metrics = {
  commit: string;
  dead: DeadFinding[];
  complexity: FnFinding[];
  longFunctions: FnFinding[];
  manyParams: FnFinding[];
  modules: Module[];
};

const BIN = (dir: string, name: string) => join(dir, 'node_modules', '.bin', name);

function run(dir: string, cmd: string, args: string[]): string {
  const r = spawnSync(cmd, args, { cwd: dir, encoding: 'utf8', maxBuffer: 256 << 20 });
  if (r.error) throw r.error;
  // knip and biome exit 1 when they find something; only a missing report is a failure.
  if (!r.stdout.trim()) throw new Error(`${cmd} ${args.join(' ')} printed nothing (exit ${r.status}):\n${r.stderr}`);
  return r.stdout;
}

// ---- Function names -------------------------------------------------------------------------------------------

type Fn = { start: number; end: number; name: string };
type AnyNode = { type?: string; start?: number; end?: number; [k: string]: unknown };

const FN_TYPES = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

function keyName(k: unknown): string | null {
  const n = k as AnyNode | null;
  if (!n) return null;
  if (n.type === 'Identifier' || n.type === 'PrivateIdentifier') return String(n.name);
  if (n.type === 'Literal') return String(n.value);
  return null;
}

/** A callee's last name: `this.bosses.filter` → `filter`. */
function calleeName(c: AnyNode): string {
  if (c.type === 'Identifier') return String(c.name);
  if (c.type === 'MemberExpression') return keyName(c.property) ?? '?';
  return '?';
}

/**
 * Every function in a module with a qualified name: `Class › method`, `outer › inner`, `outer › filter()` for a
 * callback passed to `filter`, `outer › λ` for any other anonymous one. Repeats get `#2`, `#3`, ... in order.
 */
export function functionsOf(file: string, src: string): Fn[] {
  const names = new FunctionNames();
  names.walk(parseSync(file, src).program, '', null);
  return names.out;
}

class FunctionNames {
  out: Fn[] = [];
  private seen = new Map<string, number>();

  walk(node: unknown, scope: string, label: Label | null): void {
    if (Array.isArray(node)) {
      for (const n of node) this.walk(n, scope, label);
      return;
    }
    if (!node || typeof node !== 'object') return;
    const n = node as AnyNode;
    const inner = n.type && FN_TYPES.has(n.type) ? this.add(n, scope, label) : scope;
    const childScope = CLASS_TYPES.has(n.type ?? '') ? nest(inner, keyName(n.id) ?? 'class') : inner;
    for (const [k, v] of Object.entries(n)) {
      if (v && typeof v === 'object') this.walk(v, childScope, labelFor(n, k, v as AnyNode));
    }
  }

  /** Records a function; returns its name, the scope of what's inside it. */
  private add(n: AnyNode, scope: string, label: Label | null): string {
    let name = nest(scope, keyName(n.id) ?? label?.name ?? 'λ');
    const count = (this.seen.get(name) ?? 0) + 1;
    this.seen.set(name, count);
    if (count > 1) name += ` #${count}`;
    // A method's function starts at its parameters; Biome points at its name.
    this.out.push({ start: Math.min(n.start!, label?.start ?? Infinity), end: n.end!, name });
    return name;
  }
}

const CLASS_TYPES = new Set(['ClassDeclaration', 'ClassExpression']);
const nest = (scope: string, name: string) => (scope ? `${scope} › ${name}` : name);

type Label = { name: string; start?: number };
const named = (name: string | null, start?: number): Label | null => (name ? { name, start } : null);

/**
 * The name a function gets from where it stands: `const f = () =>`, `m() {}`, `{ f: () => }`, `xs.map(() =>`
 * (`map()`), `ws.on('message', () =>` (`on('message')`).
 */
function labelFor(parent: AnyNode, key: string, child: AnyNode): Label | null {
  switch (parent.type) {
    case 'VariableDeclarator':
      return key === 'init' ? named(keyName(parent.id)) : null;
    case 'MethodDefinition':
    case 'PropertyDefinition':
    case 'Property':
      return key === 'value' ? named(keyName(parent.key), parent.start) : null;
    case 'AssignmentExpression':
      return key === 'right' ? named(assignedName(parent.left as AnyNode)) : null;
    case 'CallExpression':
    case 'NewExpression':
      return key === 'arguments' && Array.isArray(child) ? callbackLabel(parent, child as AnyNode[]) : null;
    default:
      return null;
  }
}

const assignedName = (l: AnyNode) => (l.type === 'MemberExpression' ? keyName(l.property) : keyName(l));

function callbackLabel(call: AnyNode, args: AnyNode[]): Label {
  const first = args[0];
  const tag = first?.type === 'Literal' && typeof first.value === 'string' ? `'${first.value}'` : '';
  return { name: `${calleeName(call.callee as AnyNode)}(${tag})` };
}

/** The innermost function holding a position, or the module itself. */
function fnAt(fns: Fn[], offset: number): string {
  let best: Fn | null = null;
  for (const f of fns) if (f.start <= offset && offset < f.end && (!best || f.start >= best.start)) best = f;
  return best?.name ?? '(module)';
}

/** Line starts, to turn Biome's line:column into an offset. */
function lineStarts(src: string): number[] {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

type Source = { src: string; fns: Fn[]; starts: number[] };

function sourceCache(dir: string): (file: string) => Source {
  const cache = new Map<string, Source>();
  return (file) => {
    let s = cache.get(file);
    if (!s) {
      const src = readFileSync(join(dir, file), 'utf8');
      s = { src, fns: functionsOf(file, src), starts: lineStarts(src) };
      cache.set(file, s);
    }
    return s;
  };
}

// ---- Biome ----------------------------------------------------------------------------------------------------

type BiomeDiagnostic = {
  category: string;
  message: string;
  location: { path?: string; start?: { line: number; column: number }; end?: { line: number; column: number } };
};

const UNUSED: Record<string, string> = {
  'lint/correctness/noUnusedVariables': 'unused variable',
  'lint/correctness/noUnusedImports': 'unused import',
  'lint/correctness/noUnusedFunctionParameters': 'unused parameter',
  'lint/correctness/noUnusedPrivateClassMembers': 'unused private member',
};

function biome(dir: string, source: (file: string) => Source, m: Metrics): void {
  const report = JSON.parse(run(dir, BIN(dir, 'biome'), ['lint', '--reporter=json', '--max-diagnostics=none'])) as {
    diagnostics: BiomeDiagnostic[];
  };
  for (const d of report.diagnostics) {
    const { path: file, start, end } = d.location;
    if (!file || !start || !end) continue;
    const s = source(file);
    const offset = s.starts[start.line - 1] + start.column - 1;
    const fn = fnAt(s.fns, offset);
    const number = (re: RegExp) => Number(d.message.match(re)?.[1] ?? NaN);
    const at = { file, line: start.line, name: fn, key: `${file} ${fn}` };
    switch (d.category) {
      case 'lint/complexity/noExcessiveCognitiveComplexity':
        m.complexity.push({ ...at, value: number(/complexity of (\d+)/) });
        break;
      case 'lint/complexity/noExcessiveLinesPerFunction':
        m.longFunctions.push({ ...at, value: number(/too many lines \((\d+)\)/) });
        break;
      case 'lint/complexity/useMaxParams':
        m.manyParams.push({ ...at, value: number(/has (\d+) parameters/) });
        break;
      default: {
        const kind = UNUSED[d.category];
        if (!kind) break;
        const startOff = offset;
        const endOff = s.starts[end.line - 1] + end.column - 1;
        const name = s.src.slice(startOff, Math.min(endOff, startOff + 60)).replace(/\s+/g, ' ');
        m.dead.push({ key: `${file} ${kind} ${fn} ${name}`, file, line: start.line, kind, name: fn === '(module)' ? name : `${name} (in ${fn})` });
      }
    }
  }
}

// ---- knip -----------------------------------------------------------------------------------------------------

type KnipItem = { name: string; line?: number };
type KnipIssue = { file: string } & Record<string, unknown>;

const KNIP_KINDS: Record<string, string> = {
  files: 'unused file',
  exports: 'unused export',
  types: 'unused exported type',
  enumMembers: 'unused enum member',
  namespaceMembers: 'unused namespace member',
  duplicates: 'duplicate export',
  dependencies: 'unused dependency',
  devDependencies: 'unused devDependency',
  optionalPeerDependencies: 'unused peer dependency',
  unlisted: 'unlisted dependency',
  binaries: 'unlisted binary',
  unresolved: 'unresolved import',
};

function knip(dir: string, m: Metrics): void {
  const report = JSON.parse(run(dir, BIN(dir, 'knip'), ['--reporter', 'json', '--no-progress'])) as { issues: KnipIssue[] };
  for (const issue of report.issues) {
    for (const [field, kind] of Object.entries(KNIP_KINDS)) {
      for (const group of knipGroups(issue[field])) {
        const name = field === 'files' ? issue.file : group.map((g) => g.name).join(' = ');
        m.dead.push({ key: `${issue.file} ${kind} ${name}`, file: issue.file, line: group[0]?.line ?? 1, kind, name });
      }
    }
  }
}

/**
 * One finding per group: most fields are lists of items; duplicates a list of lists (the names one thing is
 * exported as); enum and namespace members are keyed by their parent.
 */
function knipGroups(value: unknown): KnipItem[][] {
  if (Array.isArray(value)) return value.map((v) => (Array.isArray(v) ? v : [v]));
  if (!value || typeof value !== 'object') return [];
  return Object.values(value as Record<string, Record<string, KnipItem>>).flatMap((g) => Object.values(g).map((v) => [v]));
}

// ---- Modules --------------------------------------------------------------------------------------------------

function* sourceFiles(dir: string, sub: string): Generator<string> {
  const abs = join(dir, sub);
  for (const e of readdirSync(abs)) {
    if (e === 'node_modules' || e.startsWith('.')) continue;
    const p = join(abs, e);
    if (statSync(p).isDirectory()) yield* sourceFiles(dir, join(sub, e));
    else if (SOURCE_EXT.test(e) && !e.endsWith('.d.ts')) yield join(sub, e);
  }
}

/** Lines that hold code: not blank, not only a comment (a rough count: block comments' inner lines count as comment when they start with `*`). */
export function codeLines(src: string): number {
  let n = 0;
  for (const line of src.split('\n')) {
    const t = line.trim();
    if (t && !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*')) n++;
  }
  return n;
}

function modules(dir: string, source: (file: string) => Source, m: Metrics): void {
  for (const sub of SOURCE_DIRS) {
    for (const file of sourceFiles(dir, sub)) {
      const s = source(relative(dir, join(dir, file)));
      m.modules.push({ file, lines: s.starts.length, code: codeLines(s.src), functions: s.fns.length });
    }
  }
}

// ---- All of it ------------------------------------------------------------------------------------------------

export function measure(dir: string): Metrics {
  const git = (...args: string[]) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' }).stdout.trim();
  // A tree with uncommitted changes is its commit and then some.
  const commit = git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain', '--untracked-files=no') ? '+' : '');
  const m: Metrics = { commit, dead: [], complexity: [], longFunctions: [], manyParams: [], modules: [] };
  const source = sourceCache(dir);
  knip(dir, m);
  biome(dir, source, m);
  modules(dir, source, m);
  // Two findings under one key (two unused imports on one line) stay apart by order.
  for (const list of [m.dead, m.complexity, m.longFunctions, m.manyParams]) {
    const seen = new Map<string, number>();
    for (const f of list) {
      const c = (seen.get(f.key) ?? 0) + 1;
      seen.set(f.key, c);
      if (c > 1) f.key += ` #${c}`;
    }
  }
  return m;
}
