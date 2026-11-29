# make-fun-diff-speed-01

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/syarifuddin14okt-svg/make-fun-diff-speed-01/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/syarifuddin14okt-svg/make-fun-diff-speed-01/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0, make.fun's own line diff, built for the
["Diff two texts faster" bounty](https://make.fun/bounty/diff-speed-01-run-20261126).
`run(input)` returns exactly makefun-diff 1.0.0's patch for every `{ old, new }` —
same lines, same edit script, same patch text — just faster. `main.ts` is the
harness driver (unchanged from the house baseline); `solve.js` is the entry.

## Technique

- **Line interning:** each distinct line is interned once to an integer id (the
  id carries the trailing-newline bit, so interning never builds a string),
  turning every line comparison into an integer comparison.
- **Faithful Myers:** the same greedy search the reference runs — common
  prefix, then common suffix of what is left, then Myers's greedy search with
  the deletion tie-break, no edge-diagonal pruning, first path to both ends —
  on one flat `Int32Array` V table (row `d` at offset `d*d`, reused across
  cases as scratch), with no per-cell allocation. Only the finishing diagonal
  (`k = N - M`) can reach both ends, so the end check is one comparison.
- **Backtrack:** the path is rebuilt from the stored V rows, reproducing the
  reference's run list exactly, and the patch is rendered with the same hunk
  rules (3 kept lines of context, runs at most 6 kept lines apart sharing a
  hunk, `%` after a line with no trailing newline).

## Local results (practice set, kit's own scorer)

- Practice set: **4/4 cases byte-identical** to the reference (`passed: 1`).
- 3,000 small random cases + 2,000 run-level fuzz cases + 24 edge cases
  (empty/identical/one-line/CRLF/no-trailing-newline/huge common
  prefix-suffix): all identical to the reference.
- Median `run()` time per case, same machine: **~107–135 ms** vs the house
  baseline's ~394–558 ms — about **3.9× faster** over the 4-case set
  (~490 ms vs ~1,910 ms).

## Run it

```sh
MAKEFUN_INPUT_DIR=<cases dir> MAKEFUN_OUTPUT_DIR=<out dir> node main.ts
```
