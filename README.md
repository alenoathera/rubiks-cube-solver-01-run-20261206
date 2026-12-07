[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/alenoathera/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/alenoathera/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

# Rubik's Cube solver

A from-scratch implementation of Kociemba's two-phase algorithm in a single
`main.ts` (Node stdlib only). The cubie model follows the kit's facelet
convention; every coordinate and pruning table is derived at startup by
simulation and breadth-first search — nothing is shipped as a lookup table.

For each cube the solver first secures any solution of at most 22 moves,
then spends a fixed node budget (counted in search nodes only, never wall
time) trying to shorten it. No clock, environment, or randomness is read,
so two runs write byte-identical solutions.

Run: `node main.ts`, reading `/input/<id>/cube.txt` (or
`$MAKEFUN_INPUT_DIR`) and writing `/output/<id>/solution.txt` (or
`$MAKEFUN_OUTPUT_DIR`) for each cube.
