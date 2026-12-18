# D1 evidence: Guaranteed Minimum Payout

Files for Deliverable 1, numbered in the order they are captured. Raw local test runs
(hosted CI is down); paths on the machine that ran them are replaced with `<path>`.

| File                                                             | What it shows                                                                                                                                                                                                                                                                                                    | Issue |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| [`01-swapper-contract-tests.txt`](01-swapper-contract-tests.txt) | Swapper unit tests: the protected entry point accepts output at the approved minimum and rejects below-minimum output (router and balance backstop), expired quotes, failed swaps, unauthorized callers (including another flow's trigger), wrong tokens and idle funds; the 18 existing swapper tests unchanged | #1277 |
