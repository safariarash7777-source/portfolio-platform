# Codal B.7 readiness and recovery

This is a review candidate. Keep startup and write access disabled until the owner approves a tested cutover. Use synthetic fixtures or authorized public disclosures only. Keep host inventory, backups, exact operational evidence, queue entries and configuration outside Git.

## Check the candidate

1. Confirm the exact tree, dependencies and independent clocks. Run the headline, reader, worker and operator dashboard tests. Check a current source, a missing time, a three-hour replay, a backward device-clock jump, a failed refresh, HTTP 503 with and without Retry-After, and explicit market closure. Measure source time, receipt time, read time, response time and elapsed display time independently.
2. Run the offline receiver fixtures on both platforms. Compare source hashes, issuer, publication, correction, month, period scope, unit, total and cumulative amount. Quarantine discrepancies and unsupported data. A challenge or publisher hold stops further retrieval. Preserve null and never calculate growth against zero.
3. Exercise SQL on an isolated clone with a restricted login, no access to member data and no privilege inheritance from the production service. Exercise two concurrent claims and a lost acknowledgement. Record intent before dispatch and reconcile from storage before considering any retry. Verify all competing writers participate in the same fence. Check retained queue, recovery and rollback after restart. Never load a candidate migration during a read-only test.
4. Verify the destination can retrieve an actual permitted document with a direct route and valid TLS. Capture per-stage latency and hashes. Complete the private dashboard test using only aggregate metrics. Record a separate alert for missing observations.

## Switch and roll back

Back up both scheduler definitions, verified hidden launcher, receipts and the current state privately. Validate recovery. On explicit authorization, block new launches including resume, let the current work drain, take a final snapshot and reconcile pending writes, retries, holds and cursors. Acquire the shared barrier and assign a single writer. Activate the destination timer only after proving the old writer cannot start. Check the first real receipt and the served company point. Do not equate retries and backfills with new filings or increased coverage.

On failure, stop new destination claims, drain the active claim and reconcile every pending intent. Compare the durable queue against the last authoritative receipts, then return ownership through the same barrier. Restore the verified hidden launcher and confirm only one schedule owns the queue. Do not overwrite any financial records or clear publisher holds.

Acceptance requires a disclosure published after laptop shutdown, a verified receipt on the primary database, matching public data and chart, no duplicate in subsequent cycles, a complete trading day, then a separate 72-hour follow-up.