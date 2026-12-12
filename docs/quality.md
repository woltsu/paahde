# Code quality (`tools/quality`)

`npm run quality` measures the source for dead code, complex, long and many-parameter functions, and bloated
modules, and prints a Markdown report of the worst offenders. With `--base` it says what a change made better or
worse, finding by finding. It only reports: nothing runs it in CI and it never blocks a push.

## Running it

- `npm run quality`: this tree, the 15 worst of each kind (`--top n`, `--top 0` for all). ~10 s.
- `npm run quality -- --base origin/main`: also what this tree changed since it left `origin/main` (their merge
  base, so what landed there since isn't counted as yours), in a temporary git worktree measured with this tree's
  `knip.json` and `biome.json` and `node_modules`. ~20 s. A dirty tree shows as `<sha>+`.
- `--md file` writes the report, `--json file` every finding; `--strict` exits 1 when, against `--base`, anything
  got worse (for a CI step or a pre-push hook, if we ever want one).

Use the tools on their own while fixing: `npx knip` (dead code, readable output), `npx biome lint <path>` (the
function rules, with the code shown), `npx biome lint --only=correctness/noUnusedImports --write --unsafe` (drops
unused imports; check the result typechecks).

## What's measured, by what

- **Dead code: [knip](https://knip.dev)** (`knip.json`). Files nothing imports, exports nothing imports (an export
  used only inside its own file isn't dead, so it isn't reported), unused exported types, the same thing exported
  under two names, unused or unlisted dependencies, unresolved imports. Entries: the two HTML pages, the server and
  its forked world process, every script in `tools/`, the desktop app (`desktop/`, its own workspace). A script or
  page that's started some other way (by path, from a shell, CI) must be an entry, or all it imports reads as dead.
- **Functions: [Biome](https://biomejs.dev)** (`biome.json`, the linter only, no formatting):
  - cognitive complexity over **15** (`noExcessiveCognitiveComplexity`, SonarSource's measure: nesting and
    breaks in the straight flow cost, not size; Biome stops counting at 255, shown as `≥255`);
  - over **80** lines, blank lines not counted (`noExcessiveLinesPerFunction`);
  - over **6** parameters (`useMaxParams`);
  - unused variables, imports, parameters and private members (the dead code inside a file that knip can't see).
- **Modules: counted here** (`tools/quality/measure.ts`): code lines (not blank, not only comment) and functions
  per module in `src/`, `shared/`, `server/` and `tools/`. Over **500** code lines is bloated (`MODULE_CODE_LINES`
  in `cli.ts`).

Limits are change-detectors, not rules: most of the game's per-frame and per-tick functions are far over them, and
that's a known debt (`todo-issues.md`). What matters is the `--base` diff: don't make it worse where you work.

Why these tools: the repo is on TypeScript 7 (the native compiler), whose package has no JavaScript compiler API, so
anything built on it (typescript-eslint, eslint-plugin-sonarjs) would need a second TypeScript. knip parses with
oxc, Biome is self-contained; both are fast (Biome lints everything in well under a second).

## Comparing two commits

Every finding has a key that survives edits elsewhere in the file: the file plus the function's qualified name,
never a line number. Names come from the code's shape (oxc-parser, `functionsOf` in `measure.ts`): `step`,
`ViewModel › update`, `huntLings › filter()` for a callback passed to `filter`, `on('connection') › on('message')`,
`λ` for anything anonymous otherwise, `#2` for repeats in a file. A function that moved to another file unchanged
counts as neither worse nor better. A renamed one shows as one gone and one new.

The report says, per kind: new or worse findings (🔺) and better or gone ones (🟢), and for modules any that newly
crossed the limit or, already over it, grew or shrank by 20+ code lines.

Tests: `tools/quality.test.mjs` (names, code lines, the comparison).
