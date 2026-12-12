import assert from 'node:assert/strict';
import test from 'node:test';
import { codeLines, functionsOf } from './quality/measure.ts';
import { compare, gotWorse, MODULE_CODE_LINES } from './quality/cli.ts';

test('quality: functions get qualified names that do not depend on lines', () => {
  const src = `
export function outer(xs: number[]) {
  const inner = () => xs.filter((x) => x > 1);
  return xs.map(function (x) { return x; });
}
class Boss {
  tick(dt: number) { return [dt].forEach(() => {}); }
  private onHit = () => 1;
}
ws.on('message', () => {});
ws.on('close', () => {});
xs.forEach(() => {}); xs.forEach(() => {});
`;
  const names = functionsOf('a.ts', src).map((f) => f.name);
  assert.deepEqual(names, [
    'outer',
    'outer › inner',
    'outer › inner › filter()',
    'outer › map()',
    'Boss › tick',
    'Boss › tick › forEach()',
    'Boss › onHit',
    "on('message')",
    "on('close')",
    'forEach()',
    'forEach() #2',
  ]);
  // A method's span starts at its name (where Biome points), not at its parameters.
  const tick = functionsOf('a.ts', src).find((f) => f.name === 'Boss › tick');
  assert.equal(src.slice(tick.start, tick.start + 4), 'tick');
});

test('quality: code lines skip blanks and comments', () => {
  assert.equal(codeLines('// a\n\nconst x = 1;\n/**\n * doc\n */\nfoo(); // trailing\n'), 2);
});

const metrics = (over = {}) => ({ commit: 'x', dead: [], complexity: [], longFunctions: [], manyParams: [], modules: [], ...over });
const fn = (key, value) => ({ key, file: 'a.ts', line: 1, name: key, value });

test('quality: comparing finds what got worse and what got better', () => {
  const base = metrics({
    dead: [{ key: 'a unused export x', file: 'a.ts', line: 1, kind: 'unused export', name: 'x' }],
    complexity: [fn('a.ts f', 20), fn('a.ts g', 30), fn('a.ts h', 40)],
    modules: [{ file: 'big.ts', lines: 900, code: MODULE_CODE_LINES + 10, functions: 9 }],
  });
  const head = metrics({
    dead: [{ key: 'a unused export y', file: 'a.ts', line: 1, kind: 'unused export', name: 'y' }],
    complexity: [fn('a.ts f', 25), fn('a.ts g', 18), fn('a.ts k', 16)],
    modules: [{ file: 'big.ts', lines: 800, code: MODULE_CODE_LINES - 5, functions: 9 }],
  });
  const c = compare(base, head);
  assert.deepEqual(c.deadAdded.map((d) => d.name), ['y']);
  assert.deepEqual(c.deadRemoved.map((d) => d.name), ['x']);
  assert.deepEqual(c.fns.complexity.worse.map((f) => [f.name, f.from, f.to]), [['a.ts k', null, 16], ['a.ts f', 20, 25]]);
  assert.deepEqual(c.fns.complexity.better.map((f) => [f.name, f.from, f.to]), [['a.ts h', 40, null], ['a.ts g', 30, 18]]);
  assert.deepEqual(c.modulesBetter.map((m) => m.file), ['big.ts']);
  assert.ok(gotWorse(c));
  assert.ok(!gotWorse(compare(head, head)));
});

test('quality: a function moved to another file, unchanged, is neither worse nor better', () => {
  const at = (file, value) => ({ key: `${file} pollPad`, file, line: 1, name: 'pollPad', value });
  const c = compare(metrics({ complexity: [at('src/gamepad.ts', 52)] }), metrics({ complexity: [at('src/input/gamepad.ts', 52)] }));
  assert.deepEqual(c.fns.complexity, { worse: [], better: [] });
  const d = compare(metrics({ complexity: [at('src/gamepad.ts', 52)] }), metrics({ complexity: [at('src/input/gamepad.ts', 60)] }));
  assert.equal(d.fns.complexity.worse.length, 1);
});
