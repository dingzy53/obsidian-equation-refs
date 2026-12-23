# PLAN: nested tags and inline code fences (equation-refs)

> Branch: `fix/tag-braces-and-inline-fences` (from `main`) · Date: 2026-12-23 · Status: Implemented. All local checks and the full `test:e2e` pass (Linux).
>
> The new E2E cases pass on desktop and emulated mobile. Not run on a real phone.
>
> The finished QA audit plan is preserved in git history.

## Summary

| # | Problem | Severity | Evidence |
|---|---|---|---|
| 1 | `\tag{\text{A}}` is ignored, and later equations get the wrong number | Medium | Reproduced |
| 2 | A line such as ` ```code``` ` hides later equations in Live Preview | Low | Reproduced (scanner only) |
| 3 | A failed E2E run is not retried | Low: CI only | Run history |

## Findings

### 1. A tag with braces inside is not recognized (`src/core/math-source.ts:125`, `:129-135`)

**Exists:** yes. `classifyEquation('x=1 \\tag{\\text{A}}')` returns `auto`; `\tag{A}` returns the tag. `numberEquations` then gives the tagged equation number 1 and the next one number 2 instead of 1.

**Cause:** `TAG_RE` is `/\\tag\*?\s*\{([^{}]*)\}/`. `[^{}]*` cannot cross a nested brace, so nothing matches and the equation counts as untagged.

**Effect, in every view:**

- MathJax draws `(A)` from the TeX, and the plugin adds its own `(1)`.
- References show `(1)` instead of `(A)`.
- The counter advances, so every later number in the note is one too high.

This breaks the README rule that `\tag{x}` is respected and does not use up a number.

### 2. Inline code with three backticks is read as an opening fence (`src/core/math-source.ts:29`, `:47-55`)

**Exists:** yes, in `scanMathBlocks`. After such a line it finds no block; without the line it finds one.

**Cause:** `FENCE_RE` checks only the start of the line. In CommonMark the info string of a backtick fence cannot contain a backtick, so this line is a paragraph with inline code, and Obsidian renders it that way. Tilde fences have no such rule. Native TikZ already handles this in `src/shared/scan.ts`.

**Effect, by caller:**

| Caller | Affected |
|---|---|
| Live Preview numbers (`render/live-preview/equation-numbers.ts:64`) | Yes: scans the whole note, so later equations lose their number |
| Live buffer fallback (`core/live-numbering.ts:18`) | Yes: briefly, until the metadata cache catches up |
| Vault-wide index (`index/equation-numbers.ts`) | No: uses Obsidian's own sections |
| Reading view (`render/reading-view.ts`) | No: starts scanning at the section's first line |

So references stay correct while the number beside the equation is missing in Live Preview.

### 3. A failed E2E run is not retried (`.github/workflows/check-new-obsidian.yml:23-39`)

**Exists:** yes, seen in run history. QMD's dispatched E2E run failed on 2026-12-03 and the next dispatch was on 2026-12-10, for a later version update. The workflow file is byte-identical in all seven plugin repos.

**Cause:** the daily job asks for the last successful run of `GITHUB_WORKFLOW_REF`, which is the check workflow itself. That run succeeds as soon as it dispatches E2E, whatever E2E then does. The next day it looks as if the new Obsidian version was already tested.

**Current state:** in the 2026-12-22 run only the macOS desktop job did not pass. GitHub cancelled it because no hosted macOS runner was available. That is not evidence of a macOS bug, but macOS is untested for that Obsidian update.

**Fix:** compare against E2E itself.

1. Fetch recent `e2e.yml` runs with `branch: 'main'`, and keep those created after `lastObsidianUpdateTime` (with the existing 15-minute margin).
2. Any run succeeded: log and stop.
3. Any run is queued or in progress: log and stop.
4. Three or more runs failed: log and stop, so a real incompatibility does not send a failure email every day forever.
5. Otherwise dispatch `e2e.yml` on `main`.

Keep `permissions: actions: write`; it already covers reading runs. Keep the timestamp validation.

**Not changed:** the `check` job in `e2e.yml` crashes with `KeyError: 'abandoned'` on such a run, inside the third-party `alls-green` action. The run is red either way, which is correct.

**Verify:** after merging, start the check by hand (it now has a `workflow_dispatch` trigger) and read its log. The workflow only runs from `main`, so it cannot be fully checked on this branch. Apply the same file to all seven repos so they stay identical.

## Fix design

### A. Read the tag with balanced braces

- Find `/\\tag\*?\s*\{/`, then walk forward counting braces and skipping escaped characters (`\{`, `\}`, `\\`). If the group never closes, treat the equation as untagged, as now.
- Keep using the source after `stripTexComments`.
- Keep taking the first tag in the block.

### B. Turn the tag into label text

References are plain text, so `\text{A}` must become `A`. Add a pure helper `tagLabel(raw)`:

1. Repeatedly unwrap `\text`, `\textrm`, `\textbf`, `\textit`, `\textsf`, `\texttt`, `\mathrm`, `\mathbf`, `\mathit`, `\mathsf`, `\mathtt` and `\operatorname`.
2. If no `$` and no backslash command is left, remove the remaining grouping braces. Otherwise keep them, so `$x_{12}$` is not damaged. Trim.
3. If nothing is left, use the raw text.

Other TeX, such as `\tag{$\ast$}`, stays as written, as today. Rendering math inside references is a separate feature.

### C. Reject backticks in a backtick fence's info string

```ts
const FENCE_RE = /^ {0,3}(`{3,}(?!.*`)|~{3,})/;
```

Closing fences have nothing after the backticks, so they still match. `isClosingFence` does not change.

## Order of work

1. `[x]` A and B, with tests. (E2E specs are written and type-checked, not run yet.)
2. `[x]` C, with tests. (Same for its E2E spec.)
3. `[x]` README: note under Numbering rules that text formatting inside `\tag{}` is dropped in references.
4. `[x]` CI workflow. Its decisions were tested against simulated runs; check its log after merging.

## Tests to add (`test/core.test.ts`)

- Tags: `\tag{\text{A}}`, `\tag*{\textbf{A}.1}`, `\tag{{A}}`, `\tag{\text{a \textbf{b}}}`, `\tag{$x_{12}$}` (unchanged), an escaped brace, an unclosed tag, and a tag after a `%` comment.
- `numberEquations`: a nested tag does not advance the counter.
- `scanMathBlocks`: ` ```code``` ` before a block; a real fence with a language; a longer fence around a shorter one; a tilde fence whose info string contains a backtick.
- E2E (`test/e2e/equation-refs.e2e.ts`): Live Preview shows the number after an inline-code line, and a nested tag shows no second number.

## Verification

- `npm run build`, `npm run check:mobile`, `npm run lint`, `npm run test:unit`
- `npm run test:e2e:fast` and `npm run test:e2e:mobile`

## Risks

- Notes that already contain nested tags will renumber. The new numbers are the documented ones; mention it in the release notes.
