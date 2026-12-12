// Source code quality report (docs/quality.md): dead code, complex, long and many-parameter functions, bloated modules.
//
//   npm run quality                             this tree: the worst offenders of each kind, as Markdown
//   npm run quality -- --base origin/main       ...and what this tree changed since it left another commit (their
//                                               merge base, in a temporary git worktree, measured with this
//                                               tree's knip.json and biome.json)
//   --top n            rows per table (default 15; 0 for every one)
//   --md file          also write the report there
//   --json file        write every finding as JSON
//   --strict           exit 1 when, against --base, anything got worse (new dead code; a function newly over a
//                      limit, or more complex, longer or with more parameters; a module newly bloated or 20+ lines bigger)

import { copyFileSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { COMPLEXITY_CAP, measure, type DeadFinding, type FnFinding, type Metrics, type Module } from './measure.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
/** A module with more code lines than this is bloated. The function limits live in biome.json. */
export const MODULE_CODE_LINES = 500;
/** Biome's cognitive complexity limit (biome.json), for the excess sum. */
export const COMPLEXITY_LIMIT = 15;

// ---- Comparing two measurements -------------------------------------------------------------------------------

export type FnChange = { key: string; name: string; file: string; line: number; from: number | null; to: number | null };
export type Comparison = {
  deadAdded: DeadFinding[];
  deadRemoved: DeadFinding[];
  /** Per function list: what's new over the limit or worse, and what's better or gone under it. */
  fns: Record<FnKind, { worse: FnChange[]; better: FnChange[] }>;
  modulesWorse: { file: string; from: number; to: number }[];
  modulesBetter: { file: string; from: number; to: number }[];
};
type FnKind = 'complexity' | 'longFunctions' | 'manyParams';
const FN_KINDS: FnKind[] = ['complexity', 'longFunctions', 'manyParams'];

export function compare(base: Metrics, head: Metrics): Comparison {
  const baseDead = new Set(base.dead.map((d) => d.key));
  const headDead = new Set(head.dead.map((d) => d.key));
  const fns = {} as Comparison['fns'];
  for (const kind of FN_KINDS) fns[kind] = compareFns(base[kind], head[kind]);
  return {
    deadAdded: head.dead.filter((d) => !baseDead.has(d.key)),
    deadRemoved: base.dead.filter((d) => !headDead.has(d.key)),
    fns,
    modulesWorse: grown(base.modules, head.modules),
    modulesBetter: grown(head.modules, base.modules).map(({ file, from, to }) => ({ file, from: to, to: from })),
  };
}

function compareFns(base: FnFinding[], head: FnFinding[]): { worse: FnChange[]; better: FnChange[] } {
  const was = new Map(base.map((f) => [f.key, f]));
  const now = new Set(head.map((f) => f.key));
  const worse: FnChange[] = [];
  const better: FnChange[] = [];
  for (const f of head) {
    const b = was.get(f.key);
    if (!b || f.value > b.value) worse.push({ ...f, from: b?.value ?? null, to: f.value });
    else if (f.value < b.value) better.push({ ...f, from: b.value, to: f.value });
  }
  for (const b of base) if (!now.has(b.key)) better.push({ ...b, from: b.value, to: null });
  dropMoves(worse, better);
  return { worse: worse.sort(byDelta), better: better.sort(byDelta) };
}

/** A function that left one file and turned up in another, as it was, moved: neither worse nor better. */
function dropMoves(worse: FnChange[], better: FnChange[]): void {
  const sig = (c: FnChange, v: number | null) => `${c.name}\0${v}`;
  const gone = new Map<string, number>();
  better.forEach((c, i) => c.to === null && gone.set(sig(c, c.from), i));
  const drop = new Set<number>();
  for (let i = worse.length - 1; i >= 0; i--) {
    const j = worse[i].from === null ? gone.get(sig(worse[i], worse[i].to)) : undefined;
    if (j === undefined || drop.has(j)) continue;
    drop.add(j);
    worse.splice(i, 1);
  }
  [...drop].sort((a, b) => b - a).forEach((j) => better.splice(j, 1));
}

/** Code lines a bloated module must grow or shrink by to be reported (crossing the limit always is). */
const MODULE_STEP = 20;

/** Modules bloated in `to` that crossed the limit or grew by a step since `from`. */
function grown(from: Module[], to: Module[]): { file: string; from: number; to: number }[] {
  const was = new Map(from.map((m) => [m.file, m.code]));
  return to
    .map((m) => ({ file: m.file, from: was.get(m.file) ?? 0, to: m.code }))
    .filter((m) => m.to > MODULE_CODE_LINES && (m.from <= MODULE_CODE_LINES || m.to - m.from >= MODULE_STEP));
}

/** Biggest change first; one that appeared or vanished counts its whole score. */
function byDelta(a: FnChange, b: FnChange): number {
  const d = (c: FnChange) => Math.abs((c.to ?? 0) - (c.from ?? 0));
  return d(b) - d(a);
}

export function gotWorse(c: Comparison): boolean {
  return c.deadAdded.length > 0 || c.modulesWorse.length > 0 || FN_KINDS.some((k) => c.fns[k].worse.length > 0);
}

// ---- Summary numbers ------------------------------------------------------------------------------------------

type Summary = Record<string, number>;

export function summarize(m: Metrics): Summary {
  const bloated = m.modules.filter((x) => x.code > MODULE_CODE_LINES);
  const s: Summary = {
    'dead code findings': m.dead.length,
    [`functions over cognitive complexity ${COMPLEXITY_LIMIT}`]: m.complexity.length,
    'complexity over the limit, summed': m.complexity.reduce((a, f) => a + f.value - COMPLEXITY_LIMIT, 0),
    'long functions': m.longFunctions.length,
    'functions with many parameters': m.manyParams.length,
    [`modules over ${MODULE_CODE_LINES} code lines`]: bloated.length,
    'code lines': m.modules.reduce((a, x) => a + x.code, 0),
  };
  return s;
}

// ---- Markdown -------------------------------------------------------------------------------------------------

const link = (file: string, line: number) => `\`${file}:${line}\``;
const capped = (v: number) => (v >= COMPLEXITY_CAP ? `≥${v}` : String(v));
const take = <T,>(xs: T[], top: number) => (top > 0 ? xs.slice(0, top) : xs);
const more = (xs: unknown[], top: number) => (top > 0 && xs.length > top ? `\n…and ${xs.length - top} more (\`--top 0\` lists all)\n` : '');

function table(head: string[], rows: string[][]): string {
  if (!rows.length) return '_none_\n';
  const esc = (c: string) => c.replace(/\|/g, '\\|');
  return [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(esc).join(' | ')} |`)].join('\n') + '\n';
}

function fnTable(fs: FnFinding[], top: number, what: string, fmt: (v: number) => string = String): string {
  const rows = take([...fs].sort((a, b) => b.value - a.value), top).map((f) => [fmt(f.value), f.name, link(f.file, f.line)]);
  return table([what, 'function', 'where'], rows) + more(fs, top);
}

function changeTable(cs: FnChange[], top: number, fmt: (v: number) => string = String): string {
  const v = (x: number | null) => (x === null ? '–' : fmt(x));
  return table(['was', 'now', 'function', 'where'], take(cs, top).map((c) => [v(c.from), v(c.to), c.name, link(c.file, c.line)])) + more(cs, top);
}

const FN_TITLES: Record<FnKind, [string, string, (v: number) => string]> = {
  complexity: ['Cognitive complexity', 'score', capped],
  longFunctions: ['Long functions', 'lines', String],
  manyParams: ['Many parameters', 'params', String],
};

export function report(head: Metrics, base: Metrics | null, top: number): string {
  const title = `# Code quality — ${base ? `${head.commit} vs ${base.commit}` : head.commit}\n`;
  if (!base) return [title, summaryTable(head, null), ...standing(head, top)].join('\n');
  return [title, summaryTable(head, base), '## What changed\n', ...changes(compare(base, head), top), '## Where it stands\n', ...standing(head, top)].join('\n');
}

function summaryTable(head: Metrics, base: Metrics | null): string {
  const s = summarize(head);
  if (!base) return table(['', 'now'], Object.entries(s).map(([k, v]) => [k, String(v)]));
  const b = summarize(base);
  const delta = (d: number) => (d === 0 ? '·' : `${d > 0 ? '🔺 +' : '🟢 '}${d}`);
  return table(['', base.commit, head.commit, 'change'], Object.keys(s).map((k) => [k, String(b[k]), String(s[k]), delta(s[k] - b[k])]));
}

function changes(c: Comparison, top: number): string[] {
  const out: string[] = [];
  if (c.deadAdded.length || c.deadRemoved.length) {
    out.push('### Dead code\n', table(['', 'kind', 'name', 'where'], [
      ...c.deadAdded.map((d) => ['🔺 new', d.kind, d.name, link(d.file, d.line)]),
      ...c.deadRemoved.map((d) => ['🟢 gone', d.kind, d.name, d.file]),
    ]));
  }
  for (const kind of FN_KINDS) {
    const { worse, better } = c.fns[kind];
    const [title, , fmt] = FN_TITLES[kind];
    if (worse.length) out.push(`### ${title}: worse 🔺\n`, changeTable(worse, top, fmt));
    if (better.length) out.push(`### ${title}: better 🟢\n`, changeTable(better, top, fmt));
  }
  if (c.modulesWorse.length || c.modulesBetter.length) {
    out.push('### Bloated modules (code lines)\n', table(['', 'was', 'now', 'module'], [
      ...c.modulesWorse.map((m) => ['🔺', String(m.from), String(m.to), m.file]),
      ...c.modulesBetter.map((m) => ['🟢', String(m.from), String(m.to), m.file]),
    ]));
  }
  return out.length ? out : ['_No change._\n'];
}

function standing(m: Metrics, top: number): string[] {
  const out = ['### Dead code\n', table(['kind', 'name', 'where'], take(m.dead, top).map((d) => [d.kind, d.name, link(d.file, d.line)])) + more(m.dead, top)];
  for (const kind of FN_KINDS) {
    const [title, what, fmt] = FN_TITLES[kind];
    out.push(`### ${title}\n`, fnTable(m[kind], top, what, fmt));
  }
  out.push('### Bloated modules\n', moduleTable(m, top));
  return out;
}

function moduleTable(m: Metrics, top: number): string {
  const bloated = m.modules.filter((x) => x.code > MODULE_CODE_LINES).sort((a, b) => b.code - a.code);
  const per = (list: FnFinding[], file: string) => list.filter((f) => f.file === file);
  const rows = take(bloated, top).map((x: Module) => {
    const cx = per(m.complexity, x.file);
    return [String(x.code), String(x.functions), String(cx.length), cx.length ? capped(Math.max(...cx.map((f) => f.value))) : '–', x.file];
  });
  return table(['code lines', 'functions', 'complex', 'worst', 'module'], rows) + more(bloated, top);
}

// ---- Running it -----------------------------------------------------------------------------------------------

/** Measures a commit in a temporary worktree of it. */
function measureAt(commit: string): Metrics {
  const dir = mkdtempSync(join(tmpdir(), 'quality-base-'));
  execFileSync('git', ['worktree', 'add', '--detach', dir, commit], { cwd: ROOT, stdio: 'ignore' });
  try {
    // The same yardstick on both sides: this tree's configs and packages.
    for (const f of ['knip.json', 'biome.json']) copyFileSync(join(ROOT, f), join(dir, f));
    symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
    return measure(dir);
  } finally {
    execFileSync('git', ['worktree', 'remove', '--force', dir], { cwd: ROOT, stdio: 'ignore' });
    rmSync(dir, { recursive: true, force: true });
  }
}

function main(): void {
  const args = process.argv.slice(2);
  const opt = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i < 0 ? null : (args[i + 1] ?? null);
  };
  const top = Number(opt('top') ?? 15);
  const ref = opt('base');
  process.stderr.write('quality: measuring this tree…\n');
  const head = measure(ROOT);
  let base: Metrics | null = null;
  if (ref) {
    // What this branch changed: against where it left the ref, not against whatever landed there since.
    const fork = execFileSync('git', ['merge-base', 'HEAD', ref], { cwd: ROOT, encoding: 'utf8' }).trim();
    process.stderr.write(`quality: measuring ${ref} (where this branch left it, ${fork.slice(0, 7)})…\n`);
    base = measureAt(fork);
  }
  const md = report(head, base, top);
  process.stdout.write(md);
  const mdOut = opt('md');
  if (mdOut) writeFileSync(mdOut, md);
  const jsonOut = opt('json');
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ head, base }, null, 1));
  if (args.includes('--strict') && base && gotWorse(compare(base, head))) {
    process.stderr.write('quality: worse than the base (--strict)\n');
    process.exitCode = 1;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
