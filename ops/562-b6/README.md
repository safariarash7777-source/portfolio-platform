# 562-B.6 market verification

This branch holds review artifacts. No startup hooks, provider calls, migrations or releases are part of the test suite.

Run `node --test ops/562-b6/receipt.test.cjs ops/562-b6/watch.test.cjs` with Node 22 or later. These tests run offline. The observer reads two stored public routes only when invoked explicitly. It keeps missing samples, stale inputs, invalid payloads, transport failures and valid receipts separate. A prior value or a rendered number with no receipt cannot establish freshness.

Pass a reconciled monthly point and its original versions to receipt.cjs after the application's authoritative selector. The issuer ID must come from the caller's frozen universe. Symbol spelling alone does not establish longitudinal issuer identity. This is a replay of a captured snapshot, not reconstruction of what was published at an earlier time. Retain the selector version, roster fingerprint and capture cut-off with the result. Missing publication times remain null. Reporting two compatible accepted months does not override the eligibility policy.
