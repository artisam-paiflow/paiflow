# Pending questions: #1275 protected swap design

## 2. Error codes

**Question:** Are the codes in the design acceptable: trigger reuses `ExecutionError`
(`Unsupported` 106 for policy-configured or not exactly one next step); swapper adds one
new code, `Expired = 9`, and uses `Unauthorized` (2) for a wrong `asset_out`?

**Assumption used:** yes.
