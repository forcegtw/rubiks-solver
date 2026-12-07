# Rubik's Cube Solver — two-phase (Node 22)

An original two-phase solver implementation: facelet↔cubie conversion, twist/flip/
UD-slice coordinates with move tables and BFS pruning tables (~4 MB, built at runtime),
phase-1 depth sweeps with phase-2 bound probing, deterministic node budget per cube.

Practice: 10/10 cubes solved, 18–21 moves each, 9.2 s of the 60 s wall; +13.4% over
the house two-phase 1.0.0 baseline.

## Badges

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/forcegtw/rubiks-solver/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/forcegtw/rubiks-solver/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
