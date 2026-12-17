# Week 1 — dates to be confirmed

**Window:** to be confirmed (week 1 of 30 calendar days) · **Focus:** D1 — Guaranteed Minimum Payout

**Deliverable:** [D1 — Guaranteed Minimum Payout](deliverables/d1.md) · **Evidence:** [evidence index](evidence/README.md)

_Not started. This report is filled in during the week and closed with its final figures._

## Summary

_Pending._

## Changelog

_Pending: generated from the public repository when the week closes._

| Date | Change | Issues | Commit |
| ---- | ------ | ------ | ------ |

## Statement of Work progress

The week's planned work from SOW §5.1. The full table lives on the
[D1 page](deliverables/d1.md#traceability).

| SOW clause (§5.1 week 1)                                                                                                                                                                                                                                             | Deliverable              | Status      | Evidence |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ | ----------- | -------- |
| Design the payer-signed swap entry point and swapper interface for the approved minimum and expiry, carried in the payer’s signed call and passed to the swapper through the parent-authorized call, reusing execution-v1’s authorization, nonce and expiry pattern. | [D1](deliverables/d1.md) | Not started | Pending  |
| Implement on-chain enforcement in the swapper, and apply the reused nonce replay protection to the new entry point.                                                                                                                                                  | [D1](deliverables/d1.md) | Not started | Pending  |
| Write contract tests: success, below minimum, expired quote, failed swap, replay, unauthorized caller.                                                                                                                                                               | [D1](deliverables/d1.md) | Not started | Pending  |
| Add end-to-end trigger → swapper → payer tests.                                                                                                                                                                                                                      | [D1](deliverables/d1.md) | Not started | Pending  |
| Deploy the new versions on testnet through the factory and template registry.                                                                                                                                                                                        | [D1](deliverables/d1.md) | Not started | Pending  |
| Check XLM/USDC liquidity on testnet Soroswap.                                                                                                                                                                                                                        | [D1](deliverables/d1.md) | Not started | Pending  |

Status values: Not started · In progress · Done · **Evidenced** (done _and_ proven by a public
link).

Expected output (SOW §5.1): New contract versions deployed on testnet (contract IDs and wasm hashes). Contract test results.

## Evidence added

_Screenshots, recordings, transaction hashes and test results added this week, linked from the_
_[evidence index](evidence/README.md)._

| Item | Type | Link |
| ---- | ---- | ---- |

## Metrics

_Pending._ The targets are in SOW §6.3 and on the [handoff page](handoff.md#success-metrics).

## Decisions

_None yet._

## Issues found and fixed

_None yet._

## Next week

[Week 2](week-2.md): D2.
