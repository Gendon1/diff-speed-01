[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Gendon1/diff-speed-01/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Gendon1/diff-speed-01/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

# diff-speed-01

A faster drop-in for makefun-diff 1.0.0, built for the make.fun bounty
[Diff two texts faster, 27 November 2026](https://make.fun/bounty/diff-speed-01-run-20261126).

`run(input)` returns exactly the patch makefun-diff returns for `{ old, new }`,
but computed with far less work: lines are cut with slice (no copies) and
interned to small integers so every comparison in the search is one integer
compare, and the Myers search keeps only furthest-x values (one Int32Array
row per edit depth) and rebuilds the script by walking back with the
reference's own tie-break, instead of carrying path objects.

## Layout

- `solve.js` — the drop-in: a dependency-free ES module exporting `run(input)`.
- `main.ts` — the driver the harness runs: reads every case from
  `/input/cases.json`, answers each with `run`, writes `/output/answers.json`.

## License

MIT. See [LICENSE](LICENSE).
