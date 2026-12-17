# Codal health snapshot

Generate the Persian dashboard as a local HTML file with Node.js. The command reads one snapshot and atomically replaces the previous HTML. It opens no listener, calls no remote service, and writes no worker state. The file is for an operator with access to the private output directory. Opening the HTML in a browser requires no scripts or external assets.

```sh
node codal-health.mjs --windows-state "$STATE_FILE" --out "$PRIVATE_DIR/health.html"
node codal-health.mjs --linux-snapshot "$AGGREGATE_FILE" --out "$PRIVATE_DIR/health.html"
node --test codal-health.test.mjs
```

On Linux, use a service-owned output directory with mode 0700, outside any web root. The CLI enforces ownership and directory permissions on POSIX and creates a 0600 output file. Use the already-authorized administrative access path to view it. On Windows, select an operator-only directory and use NTFS ACLs to restrict access. Windows inherits those ACLs and the generator cannot verify them. Keep inputs, generated HTML, and screenshots out of Git. The command logs a fixed error on invalid input and leaves the previous HTML intact. The observation and generation times stay visible so an operator can distinguish an old file from a new observation.

## Windows evidence

The Windows input is the existing local `state.json` and the observation time is its modification time. The dashboard reads current local retry/review records, the publisher hold known to that snapshot, the last matching storage receipt, and retained completed cycle timestamps. The cycle card includes only retained closed cycles that started in the preceding 24 hours as measured from the snapshot. Its receipt counts and latency describe attempts in those retained cycles. Old event traces rotate out, and hourly rollups are separate and exclude a newly closed cycle until the following start. A last matching receipt can be a newly accepted report or a receipt recovered during ambiguous-write reconciliation.

The old worker polls queue candidates from PostgreSQL in capped batches. Its local retry map, manual review map, and issuer anchors do not establish true backlog, oldest backlog age, successful downloads, or an active service/timer. The generator shows unavailable for these measurements, resource usage, download/extraction/storage rates, distinct newly processed reports, and coverage. It displays known exception categories only. Manual reviews lacking a category are counted separately.

## Linux exporter contract v1

The future service exporter writes an aggregate file atomically and supplies fixed scope across a declared half-open range [rangeStart, rangeEnd). Send numbers or `null` for missing metrics. Do not send symbols, report identities, URLs, payloads, commands, environment variables, or DSNs. Integers and UTC ISO-8601 timestamps (or positive epoch milliseconds) are supported. The renderer accepts only fixed fields and labels. It does not derive authoritative metrics from logs.

```json
{
  "schemaVersion": 1,
  "observedAt": "2026-01-01T11:00:00Z",
  "freshUntil": null,
  "rangeStart": null,
  "rangeEnd": null,
  "service": { "state": "unknown" },
  "publisher": { "state": "unknown", "until": null },
  "metrics": {
    "lastSuccessfulCycle": null, "lastDownloadValidated": null, "lastStoreVerified": null,
    "queueSize": null, "oldestQueuedAt": null, "unknownWrites": null,
    "newNotices": null, "downloaded": null, "processed": null, "stored": null,
    "reprocessed": null, "uniqueDocuments": null, "amendments": null, "netCoverageGain": null,
    "failures": {
      "connection": null, "download": null, "access": null, "extraction": null,
      "validation": null, "storage": null, "unknown": null
    },
    "rates": {
      "download": { "success": null, "attempts": null },
      "extract": { "success": null, "attempts": null },
      "store": { "success": null, "attempts": null }
    },
    "meanProcessingMs": null,
    "resources": { "cpuPct": null, "rssBytes": null, "freeDiskBytes": null }
  }
}
```

- **Runtime.** Supply service state from the service manager or an equivalent local supervisor. Allowed values are `active`, `inactive`, `failed`, and `unknown`. Set `freshUntil` using the exporter's production cadence. State displays as unverified when the freshness deadline is absent, expired, or the input clock is ahead. Timestamp and count cards still describe the dated snapshot. Publisher state is `active`, `clear`, or `unknown`. Active requires a future deadline at observation time. After that deadline the dashboard prompts for a fresh observation.
- **Receipt and queue.** `lastDownloadValidated` requires a validated complete publisher document. `lastStoreVerified` requires authoritative receipt comparison. `queueSize` and `oldestQueuedAt` describe the same population of outstanding dispatchable work and include delayed retry and publisher-held work. Report unresolved writes separately. Exclude terminal rows. Oldest age is computed at observation time and remains unavailable for an empty queue.
- **Report counters.** Count by official announcement/report identity rather than scheduler runs or network retries. Use distinct announcements first discovered in the window for `newNotices`, distinct validated documents downloaded for `downloaded`, distinct report revisions passing processing for `processed`, and distinct reports with successful, newly committed and independently matched receipts for `stored`. Use stable announcement plus revision identity, with document hash when available, for `uniqueDocuments`. Count verified official corrections separately in `amendments` and recognized reprocessing on older reports in `reprocessed`. These metrics can overlap. `netCoverageGain` is the signed change in comparable company coverage over the same cohort and definition at both endpoints. Keep it null when coverage has not been reconciled.
- **Rates and latency.** Each numerator and denominator uses the corresponding stage's attempt population and the same window. Storage success requires a matching receipt. A zero denominator renders unavailable. Latency uses completed processing observations and is in milliseconds. Errors use one bounded category per failed attempt. Return 0 only for a measured zero in the declared window.
- **Resources.** CPU is the worker's most recent measured process usage as a percentage of one logical CPU. RSS and free bytes for the volume holding durable state are gauges. Separate host and database telemetry are outside this snapshot.
- **Operator alerts.** The page highlights expired snapshot deadlines, failed or inactive supervisor state, publisher holds, and unresolved write outcomes. Alerts stay in the local dashboard. The implementation uses no external notification integrations. A future Linux timer/exporter has to refresh the snapshot and invoke this renderer for continuing independent monitoring.

No Linux exporter, timer, administrator web route, or notification settings are installed by this directory.

