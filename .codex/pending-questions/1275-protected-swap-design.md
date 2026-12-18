# Pending questions: #1275 protected swap design

## 1. Swapper backstop measures the balance increase (added by the design, not in #1277)

**Question:** On the protected path, should the swapper check `min_out` against the
increase in its own `asset_out` balance (and forward exactly that increase), rather than
the router's reported output as `do_swap` does?

**Assumption used:** yes. The guarantee then rests on tokens actually received, not on
the router's return value, and idle `asset_out` already held by the swapper can never be
forwarded. `execute_step` and `receive_and_forward` keep the router-reported value.
Cost: two balance reads.

## 2. Error codes

**Question:** Are the codes in the design acceptable: trigger reuses `ExecutionError`
(`Unsupported` 106 for policy-configured or not exactly one next step); swapper adds one
new code, `Expired = 9`, and uses `Unauthorized` (2) for a wrong `asset_out`?

**Assumption used:** yes.
