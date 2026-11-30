# @footballos/qc-agent

Quality control and performance measurement for code and infrastructure. **Goal: improve overall performance and
surface possible improvements** in both the product (speed, load, reliability for coaches) and delivery (build, test,
ship). It measures the system every scan, finds vulnerabilities, deficiencies and inefficiencies, ranks improvement
opportunities by impact over effort, keeps a findings ledger, and provides a delivery gate. It finds, measures and
logs; it never edits code. A future execution agent reads the ledger and acts on it (see "Handoff contract").

Two layers:
1. **Scanners** (`src/checks/`): deterministic, zero dependencies, about 6 s. Pattern and config checks plus `npm audit`.
2. **Judgment agent** (`agent.md`): a read-only Claude Code subagent that runs the scanners, settles scanner hits by
   reading code, and logs what patterns cannot see (authorization, data flow, prompt injection). It writes only through `qc add`.

## Use

From the repo root:

```sh
npm run qc -- scan                 # secrets, code, deps, infra, efficiency (add --checks ...,ci for typecheck/test/build)
npm run qc -- metrics                # every performance metric, latest value and change since the previous measurement
npm run qc -- backlog                # open efficiency/improvement findings ranked by impact over effort
npm run qc -- list --status open --severity medium
npm run qc -- show QC-0007
npm run qc -- triage QC-0007 --status false_positive --reason "what you saw"
npm run qc -- report               # Markdown to .data/qc/REPORT.md
npm run qc -- gate --fail-on high  # exit 0 pass | 1 open findings | 2 unknown
```

Install the subagent (`.claude/` is gitignored here, so link it locally; it loads in the next session):

```sh
mkdir -p .claude/agents && ln -sf ../../tools/qc-agent/agent.md .claude/agents/qc-agent.md
```

## Where findings live

`.data/qc/` (gitignored): `findings.jsonl` (one finding per line, schema in `finding.schema.json`), `runs.jsonl`
(what each scan actually ran), `REPORT.md`. **Not committed on purpose:** this repo is public, and an unpatched
vulnerability should not be published before it is fixed. Override with `--data-dir` or `QC_DATA_DIR`. Evidence
excerpts redact secret values (`[REDACTED:n]`); the ledger never holds them.

## Measurement, budgets and the backlog

Each scan records numeric **metrics** in `runs.jsonl` (`qc metrics` shows the latest and the change since the previous
measurement; the report adds a trend table). A scan that runs only some checks leaves the other metrics at their last
measured value and labels which run it came from.

| Metrics | Source |
|---|---|
| `repo.src_loc`, `repo.test_loc`, `repo.test_to_src_loc`, `repo.largest_src_file_lines`, `repo.tracked_mb` | code, efficiency |
| `deps.direct`, `deps.installed`, `deps.audit_total`, `deps.audit_prod` | deps |
| `web.bundle_js_kb_total`, `web.bundle_js_kb_largest`, `web.bundle_js_files` (needs a built web app) | efficiency |
| `db.tables`, `db.indexed_leading_columns`, `db.where_clauses_checked` | efficiency (schema vs queries) |
| `ci.typecheck_s`, `ci.test_s`, `ci.build_s`, `ci.total_s`, `ci.test_s.<pkg>`, `ci.test_overhead_s`, `tests.<pkg>`, `tests.total` | ci (opt-in, about 5 min) |

**Budgets** (`budgets.json`, committed) are absolute ceilings. A metric over its max becomes an open
`perf/budget-exceeded` finding, so the gate sees performance regressions. A required budget with no measurement makes
the gate report unknown, never pass; timing budgets are optional because they only exist after a `ci` scan. Maxes were
set at the first baseline plus headroom: tighten them as numbers improve, raise them only with a written reason.
Timings are wall-clock on the machine that ran the scan; compare only against runs from the same machine.

**Backlog**: findings in the `efficiency` and `improvement` categories carry `impact` and `effort` (low, medium, high)
and optionally the `metric` they should move. `qc backlog` and the report rank them by impact divided by effort (a
heuristic: read the columns, not just the order). `improvement` is for a better way that is not a defect: tooling,
process, refactors, capability. Savings are stated as measured, computed or expected, never blurred.

## Finding lifecycle

`open` -> `fixed` (only by a later scan that covered the rule and no longer saw it) | `accepted` | `wontfix` |
`false_positive` (owner or reviewer decisions; reason required). A `fixed` finding that returns reopens. IDs
(`QC-0001`) are stable and never reused; identity is a fingerprint of rule + path + key, so edits that move a line
do not duplicate it. Scanner findings auto-close; judgment findings (`agent:*`) never do.

## Checks

| Check | Rules |
|---|---|
| secrets | credential formats, secret-like literals, committable `.env` |
| code | eval, shell/SQL string building, HTML sinks, TLS off, weak random/hash, CORS wildcard, cookie flags, empty catch, `.only`/skipped tests, TODO backlog, routes without auth guard, missing rate limiting |
| deps | `npm audit` (dev-only advisories lowered one level), floating specs, lockfile |
| infra | `.gitignore` gaps, systemd hardening/user, unverified unit, backup scheduling, env example secrets and bind address, GitHub workflow permissions/pinning/injection/`pull_request_target`/missing security scan |
| efficiency | large files, sync I/O in API, queries in loops, filters with no leading index (schema vs queries), bundle chunks over 600 KB, large tracked binaries |
| ci (opt-in) | `typecheck`, `test`, `build` pass; records timings and per-suite test breakdown |
| budgets | metrics over their ceiling in `budgets.json` |

Every scan records which checks ran and which rules were skipped (e.g. no network for `npm audit`, no built bundle).
Skipped means unknown, never clean.

## Not covered

Live hosts (running units, proxy, TLS, firewall, Ollama exposure); GitHub settings (branch protection, secret
scanning, Dependabot); secrets only in git history; per-route authorization correctness (scanner checks file-level
guard use only); live runtime performance. Nothing measures API latency, query plans, Ollama throughput or
web load time yet: those need running services and seeded data, and are the next measurements to add. The scanner does not scan its own rule tables (`tools/qc-agent/`); the judgment
agent reviews it.

## Handoff contract for the execution agent (not built yet)

The execution agent should use only these seams:
- **Input:** `qc backlog --json` (ranked opportunities) and `qc list --status open --json`. Per finding it acts on `id`,
  `path`, `line`, `recommendation`, and uses `verify` as its acceptance check.
- **Proof of improvement:** a performance change is done when the named `metric` moved, not when the code changed:
  run `qc scan` (with `--checks ci` for timings) and compare `qc metrics` before and after.
- **Gate:** `qc gate` is the delivery check. Exit 1 = open findings at or above the threshold; exit 2 = unknown
  (no scan, stale scan, check skipped). Treat 2 as a block. Use `--allow-skipped` only with the owner's say-so.
- **Closing:** the execution agent never sets a status. After a fix it requests a rescan; the scanner closes its own
  findings, and a QC review closes judgment findings. Dismissals (`accepted`, `wontfix`) belong to the owner.
- **Evidence:** record the gate result in the agent console as a verification
  (`leadctl verify --task <id> --kind manual --command "npm run qc -- gate" --summary "<output>" --passed <bool>`).
- **Workflow:** one worktree branch per fix (`wt/qc-<id>`), per `docs/team/WORKFLOW.md`; no push without approval.

## Next steps (not done)

- Add a CI job: `npm run qc -- scan --checks secrets,code,deps,infra && npm run qc -- gate` once the baseline is triaged.
- Schedule a nightly scan and surface `gate` status and metric trends in the agent console.
- Add live measurements: API p50/p95 on seeded data, `EXPLAIN QUERY PLAN` for the scanner's index candidates, label
  inference throughput on Ollama, web load on a throttled tablet profile.
- Per-test-file timing (`vitest --reporter=json`) so slow suites point at files, not just workspaces.
- Add the execution agent against the contract above.

## Add a rule

Add an entry to `RULES` and emit findings (`rule`, `category`, `severity`, `confidence`, `path`, `recommendation`,
`verify`, optional `line`/`excerpt`/`key`) in the check's `run`. Add a test in `test/checks.test.mjs`. Run `scan` on
the real repo and read every new hit before keeping the rule: a noisy rule trains people to ignore the ledger.
