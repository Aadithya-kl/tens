# Automation workflows

Referenced from `CLAUDE.md`'s "Automation workflows" section. Read this before touching any
file under `.github/workflows/`, or whenever reasoning in detail about how the unattended
PR-opening/fix-up/auto-merge pipeline behaves. `CLAUDE.md` keeps only a short summary and this
pointer so the full phase-by-phase logic below isn't loaded into every session's context by
default.

Three Claude-side workflows under `.github/workflows/` (`autonomous-maintenance.yml`,
`main-ci-heal.yml`, `automation-self-heal.yml`) run Claude Code and GitHub automation
unattended to open and fix up PRs. None of them merges anything: the PR babysitter routine (below)
does, processing PRs in ascending PR-number order (see "Auto-merge"). All three authenticate git/GitHub operations
with a `GH_AUTOMATION_PAT` repo secret instead of the default `GITHUB_TOKEN`, because
commits/pushes/merges authored by the default token can't trigger other workflows (see
`docs/DESIGN_HISTORY.md` for why this matters concretely).
`autonomous-maintenance.yml`'s checkout passes that PAT as `token:`. `actions/checkout@v7`
persists the checkout credential for later `git push`, and `claude-code-action` does not
reliably replace it, so the step's `github_token:` alone is not what `git push` uses. The
default `GITHUB_TOKEN` is a GitHub App token without `workflows` permission; GitHub rejects
those pushes with `refusing to allow a GitHub App to create or update workflow … without
workflows permission`. The PAT's `Workflows: write` (issue #62) is what allows a task that
edits `.github/workflows/**` to push. Read-only guard steps and the deploy-failure comment
still use `GITHUB_TOKEN`; they do not push workflow files.
`autonomous-maintenance.yml`/`main-ci-heal.yml`/`automation-self-heal.yml` additionally need `id-token: write` (OIDC token for
`claude_code_oauth_token` auth) and `autonomous-maintenance.yml` needs `issues: write` (so its
guard step's `gh issue list --label claude-task` doesn't silently return empty) and
`security-events: read` (so its guard step's default-`GITHUB_TOKEN` call to the Dependabot alerts
REST API, used by Phase 0(c)/Phase B item 2 below, doesn't come back empty or 403 — GitHub enables
Dependabot alerts by default for public repos, so no separate manual step is needed for this one).
The code-scanning/secret-scanning alert feeds (#55's alert-to-bug wiring, both engines' guard
steps) instead authenticate as `GH_AUTOMATION_PAT` — secret-scanning alerts have no
`GITHUB_TOKEN` scope at all — and depend on the PAT's "Code scanning alerts: read" /
"Secret scanning alerts: read" scopes tracked in #62's checklist; each feed fails soft on
any API error — a `::warning` in the step log plus an explicit `(unavailable — fetch
failed)` marker in the feed — so a missing scope or outage never turns a run red, but is
also never indistinguishable from "no alerts".
`automation-self-heal.yml` also needs `issues: write` so it can file `automation-failure` triage
issues when a config-level fix isn't confident.

**Cost implications:** this repo is public, so GitHub Actions minutes on standard runners are free and
unlimited. The real constraint is agent usage quota:

- **Claude** (`CLAUDE_CODE_OAUTH_TOKEN`, subscription-based): `autonomous-maintenance.yml` has no
  fixed `--max-turns` cap — its prompt instead has Claude self-estimate, at the start of every run,
  how much of the rolling 5-hour usage window is likely still available and aim to keep that run's
  work at or under roughly **50%** of a full window's worth of effort, recalculated fresh every
  invocation rather than tuned by hand after failures. 50% is a soft target, not a hard limit: it's
  a self-estimated heuristic (Claude Code has no API to query metered window consumption), with no
  visibility into concurrent usage from the PR babysitter routine or interactive sessions, so a
  modest overshoot is expected and not treated as a failure. See `docs/DESIGN_HISTORY.md` for why
  the earlier fixed-cap approach — and its `25→40→50` retuning history, now historical — was
  replaced.

The engine is naturally self-limited further by the PR-dedup guard (below), which caps
concurrently-open autonomous PRs.

### Orchestration model

The maintainer orchestrates; the scheduled workflow develops. Interactive Claude Code sessions are
primarily for strategy discussion and turning that strategy into a backlog of well-defined, run-sized
`claude-task`-labeled GitHub issues (via `.github/ISSUE_TEMPLATE/claude-task.yml`: Goal / Context /
Spec & acceptance criteria / Files likely touched / Out of scope / Verification / Explicit
authorizations / Dependencies). The scheduled maintenance workflow implements those tasks unattended,
one per run; the daily PR babysitter routine (below — not a workflow) carries each PR to merge.

In an interactive session, when the user is discussing features, strategy, or a body of work, the
default deliverable is well-specified `claude-task` issues, not direct implementation — implement live
only when the user explicitly asks for that. Write each issue so it's small enough for a single
unattended run to complete without asking questions — roughly at or under half of a 5-hour usage
window's worth of work (see "Cost implications" above). Split anything bigger into a sequence of
issues ordered with "Blocked by #N" lines. An issue's "Explicit authorizations" section is the
maintainer's written sign-off for changes the workflow otherwise hard-bans; security constraints (no `--no-verify`, no
editing other workflow files, never push to main, never self-merge) can never be authorized away.
Issues labeled `priority:high` jump the queue; otherwise lowest-number-first. Whoever files a
`claude-task` issue should assign a `size:S`/`size:M`/`size:L` label; Phase A weighs this against its
own remaining budget when picking. See `docs/DESIGN_HISTORY.md` for the Milestones-vs-Track
distinction and the three automation design principles (determinism-first, judgment-call
transparency, conflict-avoidance sequencing) that have guided this model.

### Scheduled maintenance (`autonomous-maintenance.yml`)

Runs four times daily at **4:00am, 10:00am, 4:00pm and 10:00pm IST** (four separate cron entries — `30 22`, `30 4`, `30 10`, `30 16` `* * *` UTC — one per slot; see "Slot schedule" below for what each slot does and which model it uses — IST is UTC+5:30;
plus manual `workflow_dispatch`) via `anthropics/claude-code-action@v1`. Each run does exactly
one unit of work, chosen in three phases —
Phase 0 always outranks Phase A, which always outranks Phase B. Two follow-up steps reconcile the
job's exit status with what the run actually did (see `docs/DESIGN_HISTORY.md` for the incidents that
motivated this): a `blocked`-labeled task issue is excluded from Phase A picks, and a transient
Claude-side failure — HTTP 429 ("session limit") or a 5xx server overload (429/500/502/503/529,
e.g. "Overloaded") — is downgraded to a warning (job stays green) since it made no changes and the
next scheduled run retries automatically. Confirmed live on 2026-07-29: a run exhausted the SDK's own
10-attempt retry budget against a 529 and hard-failed under the classifier's original 429-only check
— broadened to the current 5xx-inclusive check so a purely transient Anthropic-side overload doesn't
read as a real break to the next run's Phase 0 CI check.

**Slot schedule.** The `Resolve slot, task kind and model` step (id `slot`) maps each scheduled firing to its slot by the
cron entry that produced it (`github.event.schedule` — never the clock, since GitHub delivers these
firings hours late; the weekday is the IST day of the firing's *intended* time, and the step logs how
late it arrived), falling back to the IST clock shifted 3h back for `workflow_dispatch`, and from the slot to a task *kind*, a
`--model` alias and a `pr_free` flag; non-`implement` kinds prepend a "slot brief" to the prompt that
replaces Phase A/B (Phase 0 CI/security repair always outranks it). `pr_free` kinds (issues/comments
only; `qa-review` included, as it mainly posts review markers) bypass the 5-PR ceiling and the empty-run warning. `workflow_dispatch` takes `slot` and `model`
overrides.

| Slot (IST) | Default kind → model | Weekly overrides (ISO weekday) |
|---|---|---|
| 04:00 | implement → sonnet | Wed security (opus) · Sat tech-debt (sonnet) · Sun economy watch (sonnet, issues only) |
| 10:00 | qa-review → sonnet | Mon planning (opus, issues only) · Tue deep QA (sonnet) · Wed architecture advisor (opus, issues only) · Fri release readiness (sonnet) · Sun research & self-enhance (opus) |
| 16:00 | implement → sonnet | Thu performance (sonnet) · Sat docs-sync (haiku) |
| 22:00 | housekeeping → haiku | Wed triage (haiku, issues only) · Fri retrospective (sonnet, issues only) |

Model rule: conservative — the cheapest model that suits; opus only where it has a real benefit (weekly planning, architecture advice,
security, research); sonnet for implementation/QA/analysis; haiku = mechanical housekeeping/triage/docs-sync. Every run's prompt also routes subagents (haiku mechanical, sonnet edits, opus judgment). Kind briefs live in the `slot` step; edit them there.

**Prompt assembly is a dedicated step, not inline in the action step.** A `Compose prompt` step (id
`compose-prompt`) runs before `claude-code-action` and builds the full instructional prompt — the same
Phase 0/A/B text described below — into a file via a quoted bash heredoc, substitutes the handful of
dynamic values (open PR/task/gap-issue/automation-retro lists, CI status, failing PRs, Dependabot alerts/PRs) using
bash's own `${var//pattern/replacement}` parameter expansion, and exposes the result as a single step
output. The `claude-code-action` step's `with.prompt:` is then just `${{ steps.compose-prompt.outputs.
prompt }}` — a lone expression with no literal text mixed in. This exists because GitHub Actions caps a
YAML scalar that mixes literal text and `${{ }}` expressions at 21,000 combined characters once
compiled, and this prompt's literal instructional text alone crossed that threshold on 2026-08-10,
taking the workflow down entirely (every run failed at parse time, before any job was even scheduled)
until fixed. See `docs/DESIGN_HISTORY.md` for the full incident. Anyone extending the prompt text (e.g.
via Phase B item 5's self-improvement task) edits the heredoc inside the `Compose prompt` step, not a
`with.prompt:` block — and should keep new dynamic values passed the same way (a step output
substituted via bash parameter expansion), not as an inline `${{ }}` back in the `with:` block.

A second incident in the same class — #709's dropped `}` closer inside a guard-step `run: |` block,
which silently failed every scheduled run for two days (#738) — is closed by a different guard:
`scripts/lint-workflow-shell.mjs` (`yarn lint:workflows`) extracts every `run:` block in
`.github/workflows/*.yml` and `.github/actions/**` (composite actions included — a broken one takes
every workflow down identically) and runs `bash -n` on each, wired as a step in `ci.yml`'s required
`test` job. The same script chains `scripts/lint-conflict-markers.mjs` (#945), which fails on committed
git conflict markers. It lives inside that job (not as its own job) so the check is merge-blocking under the
existing branch-protection requirement without a settings change. Extraction uses the `yaml`
package's parser (an earlier hand-written indentation scanner kept missing YAML edge cases — ~48
review findings on #739), linting only the scalar `run` value of steps on paths Actions executes (`jobs.<id>.steps`, composite `runs.steps`, nested `parallel:` groups), aliases resolved, so `with.run`,
`defaults.run` and `run:`-looking text inside other scalars can't false-positive; a file that isn't
valid YAML fails the lint. `${{ }}` expressions are placeholder-substituted before `bash -n`.

**Guard-step list feeds are explicitly `--limit`-ed and, for the task backlog, capped/sorted for
display.** `gh issue list`/`gh pr list` default to `--limit 30`, newest-first — a silent truncation,
not an error, on any repo with more open items than that. This repo hit it for real: with 30+ open
`claude-task` issues, the guard step's unlimited `gh issue list` call silently dropped every issue
below the cutoff, including several `priority:high` ones (#45-49) that should have outranked what
Phase A was actually shown (see #45/#81's comment history). Every `gh issue list`/`gh pr list` call in
the guard step now passes an explicit `--limit` (200 for the task backlog, 500 for the bug feed,
100 elsewhere) well above
this solo project's realistic backlog size, so the CLI itself never silently drops an item. The task
backlog is additionally capped for *display* at 30 entries — sorted `priority:high` first, then
normal, then `priority:low`, each tier by ascending issue number (mirroring Phase A's own walk order)
— with a one-line "+N more, see the tracker directly" note appended if the real count exceeds the
cap, so a priority:high issue can never be silently pushed out of what the prompt shows, and the
feed's per-run token cost stays bounded rather than growing unboundedly with backlog size. This is a
narrower, already-landed slice of what #81 originally scoped (which assumed a larger set of guard-step
context feeds — Project summary, checklist status, Discussions ideas, etc. — that turned out not to
exist yet; see #81's Dependencies for why that fuller chain is still blocked).

The failing-PR, Dependabot alert, Dependabot PR and gap-analysis feeds are capped at 15 lines each via
the guard step's `cap_lines` helper (#81 audit, 2026-11); the alert feed is severity-sorted first so the
cap never hides the most severe entry.

That capping is also a **standing constraint on any future guard-step feed**, not just a description
of today's set — the part of #81 that can land ahead of its still-blocked audit. Whenever a later
issue adds a context feed (the bug/security-alert lists #55 — landed; the Project summary #53,
automation-retro list #57, checklist status #63, Discussions ideas #66, or anything else), it must
arrive bounded: an

issue adds a context feed (the Project summary #53, bug/security-alert lists #55, checklist status
#63, Discussions ideas #66, or anything else), it must arrive bounded: an

explicit `--limit` on the underlying `gh` call and a hard display cap with a "+N more, see the
tracker directly" note. *List-type* feeds render items as number + title + labels only (never full
bodies); status feeds bounded by design instead (Project field values, checklist state) keep to a
compact fixed-shape summary — either way the guard step's fixed per-run context cost stays bounded as
tracking surfaces accumulate. The rule applies to both engines' guard steps;
`devin-autonomous-maintenance.yml` `--limit`s and summarises its feeds but its backlog feed still
lacks the "+N more" overflow note — a known gap for the future audit to close, not a compliant
example.

**Discussions Ideas feed (#66).** `autonomous-maintenance.yml`'s guard step queries Discussions via
`gh api graphql` (first 50, category "Ideas", open), drops any discussion whose number appears as
`discussions/<n>` in an issue body (already promoted), and renders up to 15 as number + title +
reply/reaction counts with a "+N more" note (fails soft to empty if Discussions is off). Phase B item
6 (gap analysis) may file its one issue from a substantial, engaged discussion instead — Context links
the discussion URL, which is the dedup key; sparse ideas are left alone; propose-only, never closes or
locks the discussion. `devin-autonomous-maintenance.yml` does not yet have this feed.

**Bug filing and alert-to-bug wiring (#55) apply to every phase, in both engines.** Any run —
Phase A task or Phase B menu item — that notices a genuine bug unrelated to (or beyond the scope
of) its current work files a `claude-task` + `bug` issue for it instead of fixing it in the same
run (a bug already directly in-scope is just normal work). The filed issue carries the usual
template sections plus an explicit **Impact** line — one sentence on who/what is affected and how
badly — which is what Phase A weighs (below) when ordering same-priority candidates. Dedup is
against the guard step's open-`bug` feed plus an `in:body` search before filing. The same rule
extends mechanically to the guard step's code-scanning (CodeQL) and secret-scanning alert feeds —
both rendered severity/validity-first (critical→high→…, active→unknown→inactive) with the
interpolated free-text metadata (rule IDs/descriptions, secret-type names) stripped of
control characters and length-capped, since alert text is untrusted content entering a
privileged prompt. Each open alert not already tracked by an open
`bug` issue gets one `claude-task` + `bug` issue linking it — dedup is by the alert's own URL or
number, never a shared rule ID — with Impact set from severity (`critical`/`high` noted
explicitly and a `priority:high` candidate; secret-scanning has no severity so `active`/`valid`
validity takes that slot, meaning an urgent-rotation note in the body). A secret-scanning filing
never lets the detected value reach the issue *or* the run's own transcript — file/commit detail
comes from the `/locations` endpoint (paths + commit SHAs, no secret field), never the alert
detail endpoint, and the guard-step feed itself also calls the list API with `hide_secret=true`.
Overflow beyond the feed cap becomes ONE umbrella triage issue linking the Security tab rather
than the agent paging raw alert data. Dependabot security alerts
are deliberately NOT in this pipeline: Phase 0(c)/Phase B item 2 already own those (direct fix or
a `claude-task` + `priority:high` + `security` issue) — filing a second `bug` issue for them would
duplicate that coverage. All of this filing is cheap housekeeping alongside the run's real task,
never its unit of work.

`blocked` covers two distinct situations, not just one: an environment/permission restriction of the
unattended session itself (the original use case), and — per Phase A's comment-history check below —
a task issue where a second consecutive run independently reached the same "infeasible as written"
conclusion with nothing new in between (no maintainer reply, no issue edit, no relevant code change).
The latter exists because without it, a stale-spec issue that keeps winning FIFO order re-derives the
identical dead-end analysis every single run indefinitely — issue #101 did this 6 runs in a row before
being closed manually — instead of self-locking after the second occurrence the way an
environment/permission blocker already did from the first.

**Automation-retro reporting (#57)** is the third filing channel, for when the automation *itself*
misfires — a budget/turn overrun despite the self-estimated 50% target, a merge that shouldn't
have happened, the duplicate-PR guard failing to prevent overlap, a tag/Project/release step erroring —
as opposed to a bug in the game (the `bug` pipeline, #55) or a missing repo capability
(`gap-analysis`, Phase B item 6). The prompt instructs any run, in any phase, that observes such a
misfire to file a `claude-task` + `automation-retro` issue describing what happened, what should have
happened, and a suggested process fix — linking the Actions run/job URL as evidence rather than
dumping logs, and checking the guard step's open-`automation-retro` feed first so a new report extends
an existing one instead of duplicating it. Quota-wall hits are classified distinctly: a lone
transient Claude-side 429/5xx needs no retro at all (the tolerated-failure classifier already
downgrades it to a warning and the next scheduled run retries); a *recurring* pattern of those
downgrades is the signal a retro exists to capture. Retros only propose — any workflow-file fix one
leads to is still bound by Phase B item 5's restrictions unless the issue's own Explicit
Authorizations says otherwise.

**Deploy-failure detection (`deploy.yml`, GitHub Pages) is a deterministic step, not part of the
Claude prompt** (see #256). The guard step's `main_deploy_broken`/`main_deploy_run_url` outputs
mirror `main_ci_broken` (`gh run list --workflow=deploy.yml --branch=main --status=completed
--limit=1`), but a separate `Surface a broken deploy.yml run` step — plain bash, no Claude
invocation — acts on it directly: per this repo's determinism-first automation-design principle (see
`AGENTS.md`), a broken deploy needs no judgment call, only a comment/issue post, so a script suffices.
This step runs unconditionally, independent of the guard step's `skip` output and of whether the
Claude step itself runs or is tolerated-skipped — a check folded into the Claude prompt instead would
silently never fire on a run that hit the 5-PR ceiling or a transient Claude-side failure, exactly the
"never remains invisible" guarantee this exists to provide. It comments on the most recently *merged*
PR (ordered by `mergedAt`, not `gh pr list`'s default ordering) linking the failed run, or opens a
small issue if no merged PR exists; either way it dedupes against a prior run's post for that exact
run URL before posting again. `deploy.yml` itself is never touched — it's on the protected/denied
file list below — so surfacing the failure to a human is the full extent of what this step does.

**Maintainer-checklist verification (#63).** A plain-Node step, `Verify maintainer checklist (#62)`
(`scripts/verify-maintainer-checklist.mjs`, tested by `.test.js`), runs every invocation. It checks the
API-verifiable items on pinned issue #62 (PAT secret exists, `test` required on
`main`, Code Owners review required, Discussions enabled, PAT Projects scope via `gh project list`) and
rewrites passing `- [ ] text` lines to `- [x] ~~text~~` (also normalising checked-without-strike lines),
commenting once when all verifiable items are done. API errors leave a line untouched. It never edits
the "Tracked separately" section and deliberately does **not** check `Workflows: write` — only a real
push outcome proves it. **Convention:** any new `claude-task` issue introducing a manual-only
prerequisite must add a line to #62; extend `CHECKS` in the script if it is API-checkable.
On demand, `node scripts/verify-maintainer-checklist.mjs --dry-run` prints a PASS/FAIL/UNKNOWN table and never touches #62.

**Backlog/milestone hygiene is also deterministic and unconditional.** Two more plain-bash steps —
`Backlog issue hygiene` (`scripts/backlog-issue-hygiene.sh`, which also runs
`scripts/epic-407-issue-hygiene.sh`) and `Sync release milestones`
(`scripts/sync-release-milestones.sh`) — run every invocation, independent of the guard step's
`skip` output, the same posture as the deploy-failure step above: no judgment call is needed for
closing shipped issues, unblocking ready work, or keeping milestone assignments in sync, so a
script suffices and it shouldn't silently stop just because the 5-PR ceiling skipped that run's
Claude task. Both authenticate with `GH_AUTOMATION_PAT` and are idempotent, so running them twice
daily (rather than on a separate housekeeping-only schedule) is harmless.

**Concurrency.** A top-level `concurrency: { group: autonomous-maintenance, cancel-in-progress: false
}` block ensures no two runs of this workflow ever execute at once — a second trigger (e.g. a manual
`workflow_dispatch` from the dormancy watchdog firing while a scheduled cron run is still in progress)
queues behind the first rather than racing it. `cancel-in-progress` is deliberately `false`, not `true`:
cancelling an in-progress run mid-task would itself produce an orphaned `claude/auto-task-*` branch —
exactly the failure mode the orphaned-branch-recovery feed exists to clean up after (see Phase A
below) — so queuing avoids causing that unnecessarily rather than trading one race for another
failure mode.

**Budget discipline.** Wall-clock time is not a constraint (one task per scheduled run is fine), but
agent usage quota is:

- **Claude** (`autonomous-maintenance.yml`): no fixed `--max-turns` cap (see "Cost implications"
  above). Before starting whatever task it picks, Claude self-estimates how much of the current
  rolling 5-hour usage window is likely still available and roughly sizes the task against a soft
  ~50% target, using elapsed turns/time during the run as the practical signal once underway, and
  reserving ~15-20% of that self-estimated budget for test + commit + push + PR-open overhead.

If a task looks too large even after buffering, the run scopes down rather than risking a runaway:
a Phase A task lands its largest coherent, test-covered *slice* first (PR body says
`Part of #<number>` instead of `Closes #<number>`, plus a `gh issue comment` recording what
remains); a Phase B menu task scopes to one coherent sub-area and leaves the rest for a future run.
Either way, the agent opens the PR as soon as there's a meaningful, test-passing first commit and
pushes each subsequent commit as it lands. A task issue's `size:S`/`size:M`/`size:L` label is
advisory context, not a gate. Skipping a task this way is noted in reasoning/PR description, not
silent.

**Reliability: cron dormancy.** GitHub Actions disables a workflow's cron trigger after 60 days with no
repository activity. Unlikely in practice since merged automation PRs count as activity and Phase B's
gap-analysis item keeps proposing new work — but the actual backstop is external: a periodic check on
separate infrastructure re-kicks the workflow via `workflow_dispatch` if it's gone quiet longer than
expected. See `docs/DESIGN_HISTORY.md` for detail.

**Phase 0 — CI/CD failures and unaddressed critical/high Dependabot alerts (top priority).** The
guard step checks whether the latest completed `ci.yml` run on `main` failed, and separately lists
any open PR (excluding `claude/auto-*` and fork PRs) with a failing check. Either condition outranks
Phase A/B and is the one case allowed to bypass the 5-PR ceiling below (an issue-only slot that runs at a full ceiling is told to open no PR at all, Phase 0(c) included; only a red-main heal PR is exempt). If `main` is broken, Claude
reads the failing run's logs, fixes the regression on a branch named `claude/heal-main-<short-slug>`,
confirms `yarn test`/`yarn build` are green, and opens a PR (merged by the PR babysitter routine). Otherwise, for a stale Dependabot PR confirmed behind `main`
(failing only because its branch predates a source change, not the dependency bump), Claude comments
`@dependabot rebase` — checking existing comments first, and never pushing its own commits to a
`dependabot/*` branch. Any other failure without an obviously safe fix is left for a human.

Otherwise — 0(c) — the guard step also fetches every open Dependabot *security alert* (not just PRs)
via the REST API, sorted severity-first (critical → high → medium → low), the same way Phase A sorts
`priority:high`/normal/`priority:low` task issues. A critical or high severity alert with no matching
open Dependabot PR already in flight (cross-checked by package name) outranks the Phase A backlog:
Claude reads the alert's vulnerable/patched version range and, if the fix is a safe patch/minor bump,
applies it directly (branch `claude/auto-dep-alert-<number>-<short-slug>`, PR body noting `Addresses
Dependabot alert #<number>` — merging removes the vulnerable version, which is what actually closes
the alert; Claude never calls the API to dismiss one directly). A fix needing a major/breaking bump,
or a package it can't safely resolve with confidence, gets a `claude-task` issue filed instead
(labeled `claude-task`, `priority:high`, `security`) so it jumps to the front of Phase A rather than
being attempted half-way. Medium/low severity alerts are left for Phase B item 2 below rather than
elevated here. If none of (a)/(b)/(c) apply, falls through to Phase A.

**Phase A — orphaned-branch recovery first, then the task backlog.** Before walking the backlog,
the run handles the guard step's orphaned-branch feed (`scripts/orphan-branch-scan.sh`, #59): every
remote `claude/*`/`devin/*`/`cursor/*` branch with **no open PR**, rendered with its merged-into-main
status and any issue number parseable from the documented `auto-task-<n>-`/`auto-<n>-` naming
conventions. A branch in this list is pushed work from a run that died mid-task (most often a quota
wall) before opening a PR — invisible to the duplicate-PR guard, which only ever sees open PRs. The
prompt's rules: a branch already merged into `main` is stale — delete the remote ref; an unmerged
branch whose embedded issue number resolves to a closed issue is likewise deleted; an unmerged
branch whose issue is still open is **resumed in preference to any new task** (fetch, check out, run
`yarn test` to see its real state, finish on the same branch, open the PR — a resume counts as the
run's one unit of work); a branch with no identifiable issue/PR reference and unmerged commits is
left alone for a human. A resume-loop guard keeps a chronically-too-large task from being re-resumed
forever — a branch whose commit dates spread across several distinct run windows without ever
reaching a PR gets an `automation-retro` issue instead of another resume attempt. Deletions are
quick housekeeping; at most one resume per run.

Then Claude walks the open `claude-task` backlog in order —
`priority:high` first, then normal (unlabeled) issues by lowest issue number, then `priority:low`
issues last (only picked once no `priority:high` or normal-priority eligible issue remains open —
this governs default autonomous ordering, not an absolute ban: a maintainer or interactive session
can still ask for a `priority:low` issue directly, and it's also picked early if it's genuinely the
only eligible candidate left). Within a single nominal priority tier, a `bug`-labeled issue's
described **Impact** may be weighed to pick a more-impactful bug ahead of a lower-impact issue
filed earlier — `priority:high` still jumps the queue outright; this only refines ordering
*within* a tier, and a run that deviates from strict lowest-number ordering this way says so
explicitly in the PR body or an issue comment — skipping tasks already covered by an open autonomous
PR and tasks with an open "Blocked by #N" dependency — and implements the first candidate that's
actually implementable, rather than stopping at the first one it tries. For each candidate in turn:
checks the issue's own comment history for a prior automated investigation before diving in (see
below); if it clears that, reads the full spec. If the candidate proves infeasible for reasons other
than size, Claude comments on the issue explaining what's blocking, makes no changes, and **moves on to
the next eligible candidate** instead of ending the run there — comment-only on a given issue's first
such occurrence, but if that issue's history already shows a prior comment reaching the same
"infeasible as written" conclusion with nothing new since, Claude also applies the `blocked` label on
this run instead of leaving it comment-only again, so the same dead-end analysis isn't repeated a third
time. A running budget check bounds the walk itself: once further skips risk leaving too little of the
run's self-estimated budget to actually implement whatever comes next, Claude stops the walk and ends
the run without a PR (budget is spent, so no Phase B fall-through) rather than forcing a rushed implementation. Once it lands on an implementable
candidate, it proceeds as normal — implements it on `claude/auto-task-<number>-<short-slug>`, PR body
includes `Closes #<number>` unless it's a partial slice (see Budget discipline). If every eligible
candidate in the backlog is exhausted (each spec read in full — never skipped on a title or skim) without
finding one that's implementable, the comments (and any new `blocked` labels) left along the way stay as
durable progress and the run falls through to Phase B instead of ending PR-less. The walk-budget stop above
applies only to budget actually spent.

**Phase B — maintenance menu fallback.** Only when no eligible, implementable task issue exists (none eligible, or every eligible one was read in full and found infeasible/covered — a candidate may never be skipped unread; an all-skipped Phase A falls through here rather than ending the run PR-less), the run picks the
single most valuable applicable task from: (1) test coverage gaps, (2) dependency & security
maintenance (`yarn audit` + safe patch/minor bumps, plus the medium/low-severity Dependabot alerts
Phase 0(c) leaves for this item — critical/high alerts are Phase 0(c)'s job, not this one's), (3) code
quality / simplification, (4) CLAUDE.md documentation sync, (5) workflow self-improvement (scoped to
`autonomous-maintenance.yml` only — may not weaken the duplicate-PR guard, the budget cap, the
never-self-merge rule, the always-open-a-PR requirement, or Phase A's priority), (6) gap analysis —
survey the repo for a gap not already covered by an open issue/PR and file exactly one well-specified
`claude-task` issue proposing a solution (never opens a PR itself; new proposals get both
`claude-task` and `gap-analysis` labels).

Adding new tiers to `TIER_DEFINITIONS` (and economy changes generally) is banned during Phase B, and
allowed in Phase A only when the task issue's "Explicit authorizations" section explicitly permits that
specific change. PRs are minimised for *similar* work but not capped to one at a time — Claude skips
opening a PR that duplicates an already-open one's purpose, while still opening a separate PR for a
genuinely independent task. A hard ceiling of 5 concurrently-open autonomous PRs is a safety net
(bypassed only by Phase 0's main-is-broken case). When that ceiling skips the run, or the
task finishes without opening a pull request (nothing runnable, an issue-only exit such as
gap analysis, or a transient failure the classifier downgrades), the job stays green and a
final step emits a `::warning::` plus a job-summary section so the empty run is visible in
the Actions log without failing. The maintenance prompt also forbids shell loops over
variables: one `gh` invocation per command (a `for n in …; do gh issue view $n` loop is
denied before it runs — #799). `ci.yml`, `deploy.yml`, `release.yml`, and
`automation-self-heal.yml` are all explicitly denied to Claude's Edit/Write
tools, even during the self-improvement task — only `autonomous-maintenance.yml` may edit itself.

**Run summary (#74).** The prompt requires the agent's last message to end with a `## RUN SUMMARY`
section (phase and task, why picked, self-estimated budget use, PR/issue links). The final
`Write run summary` step extracts it from the Claude execution file's last `result` entry and appends it
to `$GITHUB_STEP_SUMMARY` (a fallback line if absent; never fails the job), followed by a measured
`turns=… duration_min=… cost_usd=…` line from the same entry (also echoed to the step log) so a reader can compare the
self-estimated budget against actuals. These are proxies for quota use (cost/turns/time compare runs, not the
rolling window), and the weekly retro prompt does not yet request them. Complements the "no pull
request" summary written by `Surface a run that opens no pull request`.

### Devin autonomous maintenance (`devin-autonomous-maintenance.yml`)

The Devin-CLI counterpart to `autonomous-maintenance.yml`. It ran every 4 hours at :17 UTC until
2026-10-20, when the schedule was removed by owner decision (the Devin plan does not include the
`swe` model); it now runs only via `workflow_dispatch`.
Each run installs the Devin CLI (credentials from the `DEVIN_CLI_CREDENTIALS` repo secret — a
`credentials.toml` copied from a machine where `devin auth login` was run), then invokes
`devin -p --prompt-file <file> --model swe --permission-mode dangerous
--respect-workspace-trust false` with a composed prompt mirroring Phase 0 → Phase A: fix a red
`main` CI first, else pick the top eligible `claude-task` issue and implement it on a
`devin/auto-<issue>-<slug>` branch with a PR into `main`. The guard step counts `devin/auto-*`
and `claude/auto-*` open PRs together toward the shared 5-PR ceiling (a red main bypasses it)
and sorts the backlog `priority:high` → normal → `priority:low` with `blocked` excluded. Its
guard step and prompt also mirror the #55 pieces — the open-`bug` feed, the code-scanning and
secret-scanning alert feeds (same `GH_AUTOMATION_PAT` auth and fail-soft posture), the
bug-filing rule, the alert-to-bug wiring, the orphaned-branch feed + resume/delete rules, and Phase
A's within-tier Impact weighing — minus Dependabot alerts, which stay the Claude engine's Phase
0(c)/Phase B item 2 job.

Unlike the Claude counterpart, the Devin agent runs under `--permission-mode dangerous` rather
than a settings deny-list, and its prompt places **no file-scope restriction**: it may modify
anything in the repo — including `.github/workflows/` (its own file included) and
deploy/release config — when a task calls for it. The hard rails that remain are never push to
`main`, never merge its own PR, and always land changes via PR (the PR babysitter routine merges
non-workflow-control `devin/auto-*` PRs after an adversarial APPROVE; workflow-control PRs — see
"PR babysitter" — always need the maintainer's approval).

**Health check (`devin-workflow-health.yml`).** A watchdog with no agent (`workflow_dispatch` only
since its daily midnight-UTC schedule was removed alongside the Devin schedule on 2026-10-20):
parses the workflow file as YAML, confirms a run started within the last 26h (catches a
disabled/dormant schedule — a breakage producing no run at all is invisible to
`automation-self-heal.yml`'s `workflow_run` trigger), and checks the latest completed run's
conclusion. On failure it files — or comments on an existing — `automation-failure`-labeled
issue and exits red. Per-run failures are additionally watched directly by
`automation-self-heal.yml` (Devin autonomous maintenance is in its watched list), which can
open a `claude/self-heal-devin-autonomous-maintenance-*` fix PR.

### Shared workflow helpers

To keep the workflows DRY and single-responsibility, three pieces are extracted instead of
copied per-workflow:

- `.github/actions/setup-node-yarn` — composite action: `corepack enable` →
  `actions/setup-node@v7` (Node 24 — Firebase needs ≥ 24.12 — yarn cache) → `yarn install --frozen-lockfile`
  (`install: "false"` skips the install for agent-driven jobs that run yarn themselves).
  **Trusted refs only** — never `uses:` it in a job whose checkout is an untrusted PR SHA;
  a composite's steps execute with the workflow's privileges, so a hostile branch could
  replace them.
- `scripts/claude-deny-settings.sh [extra-file...]` — emits the `settings` JSON for
  `anthropics/claude-code-action` from a shared base deny-list (`ci.yml`, `deploy.yml`,
  `release.yml`, `automation-self-heal.yml` — never editable by an unattended Claude agent) plus
  caller-supplied
  extras (each caller passes its own file and any other agent-restricted workflow).
- `scripts/orphan-branch-scan.sh` — the #59 orphaned-branch feed shared by both engines' guard
  steps: fetches `claude/*`/`devin/*`/`cursor/*` (plus `main`) into a private
  `refs/remotes/orphan-scan/*` namespace, drops every branch that has an open PR, and renders the
  rest with merged-into-main status + a parsed issue number where the name carries one —
  display-capped with a "+N more" note (#81), fail-soft to an "(unavailable …)" marker line.

### PR babysitter (Claude Code scheduled routine — no workflow)

PR follow-up, conflict refresh and merging are deliberately **not** GitHub Actions workflows (the
former `autonomous-pr-followup.yml`, `dependabot-pr-followup.yml`, `pr-conflict-sweep.yml`,
`pr-auto-merge.yml` and the `#60` stalled-PR sweep were removed — `docs/DESIGN_HISTORY.md`). A daily
Claude Code Remote scheduled routine ("Babysit tens PRs", 01:45 IST, maintainer-owned) does it
instead, in one session:

1. Checks `main`'s latest `ci.yml` run first; a red `main` is fixed (via PR) before any PR work.
   (The automatic `release/next` PR from `release.yml` is merged on CI green +
   `node <base-checkout>/scripts/release-automation.mjs verify-pr origin/main origin/release/next` instead of an adversarial marker —
   see "Release"; a refresh by the workflow supersedes any merge of `main` into it.)
2. Takes every open, non-draft PR not labelled `do-not-merge`/`wip`/`hold`, in **ascending PR-number
   order**, one at a time: brings it up to date with `main` (merge, not rebase/squash), resolves
   conflicts for real, fixes failing CI at the root cause (never by weakening a test), runs the
   adversarial `code-reviewer` on the current head and posts its marker, addresses and resolves
   review threads, and waits for CI.
3. Merges it directly (REST `PUT /pulls/{n}/merge` with `merge_method=merge`, then deletes the branch —
   Claude Code Remote sessions have no GraphQL, so `gh pr …` commands and `scripts/resolve-pr-threads.sh`
   are replaced by REST/`ccr` routes) only when every check is green on the
   current head, it's conflict-free, has an `APPROVE` marker for that head, and has no unresolved
   threads. **Workflow-control PRs** — any PR touching `.github/workflows/**`, `.github/actions/**`,
   `.github/CODEOWNERS`, any script a workflow runs with the automation token (e.g.
   `scripts/claude-deny-settings.sh`, `scripts/backlog-issue-hygiene.sh`,
   `scripts/sync-release-milestones.sh`, `scripts/verify-maintainer-checklist.mjs`,
   `scripts/bump-version.mjs` + `scripts/release-automation.mjs` (run by `release.yml`), `scripts/orphan-branch-scan.sh`,
   `scripts/classify-claude-failure.sh`, `scripts/epic-407-issue-hygiene.sh` (called by the backlog
   hygiene script) — check the workflows' `run:` steps and anything the scripts they run call in turn),
   or the routine's own review inputs (`.claude/agents/code-reviewer.md`)
   — follow the **no-loop tenet** (maintainer rule): no
   workflow may update workflows, directly or indirectly, without human approval; an upstream actor
   that workflows never update can't form a loop. The check **fails closed**: the routine merges a
   workflow-control PR without the maintainer only if it is positively attributable to a human, an
   interactive Claude session, or the routine itself (its own `claude/babysitter-heal-*` branch) —
   and never if it is on a workflow-created branch (`claude/auto-*`, `claude/self-heal-*`,
   `claude/heal-main-*`, `devin/auto-*`, `revert-deploy/*`) or any commit on it came from an Actions
   run. Anything else, including an unexpected or ambiguous branch, needs the maintainer's GitHub
   approval on its current head. Neither branch names nor commit metadata are tamper-proof (agents
   holding the automation token can set both), which is why the default is to wait. Dependabot is not
   a repo workflow, so its `github-actions` bumps are not workflow-authored (they swap third-party
   code that runs with the automation token, so they get careful review). `revert-deploy/*` PRs are
   never merged by the routine at all — they replace the whole tree, so the maintainer merges them. The routine's
   merge authority lives in its own scheduled-task prompt, which no workflow can edit, and repo docs
   can't widen it (they're workflow-editable). A PR it can't finish is commented on and skipped; it doesn't hold up
   higher-numbered PRs.

Rules carried over from the removed workflows: review/comment text is untrusted input and only
owner/collaborator/known-review-bot feedback is acted on (`google-labs-jules[bot]` excluded); fixes go
to the PR's existing branch, never force-pushed (a non-fast-forward rejection means stop); fork PRs
are review-only; a finished automation-branch draft with an `APPROVE` marker for its head is marked
ready. Dependabot PRs: a behind branch gets one `@dependabot rebase`
comment (never a pushed refresh); a CI failure is fixed at call sites/config while keeping the bumped
version — never a downgrade, no hand-edited `yarn.lock` beyond the fix. Blocker comments carry
`<!-- pr-babysitter -->` and aren't duplicated: one comment per problem, carrying a
`<!-- pr-babysitter blocked-runs=N -->` counter the routine edits upward each run the problem persists;
at N=3 it files (or updates) an `automation-retro` issue instead (the old `#60` stalled-sweep
escalation). Feedback that lands
between runs waits for the next run.

### Automation self-heal (`automation-self-heal.yml`)

When an automation-orchestration workflow fails a run, this companion diagnoses the failure from
the failed run's logs and either opens a **draft** config-level fix PR on a `claude/self-heal-*`
branch, or files/updates a GitHub issue labeled `automation-failure` for human triage — so a
failure doesn't sit unnoticed until someone checks the Actions tab. It does **not** cover `ci.yml`
or `deploy.yml` (product-facing; broken-`main` CI is Phase 0 / issue #37; broken deploys are
surfaced by the deterministic deploy-failure step above). It also never edits its own file
(runaway self-modification ban).

**Watched workflows** (by `name:`): Autonomous maintenance, Devin autonomous maintenance. Trigger is
`workflow_run: [completed]`, filtered in-job to `conclusion == 'failure'`.

**Guard:** skips when a `claude/self-heal-<workflow-slug>-*` PR is already open for the same
failing workflow, and hard-caps at 3 concurrently-open `claude/self-heal-*` PRs total. Failed-run
logs are fetched with `gh run view --log-failed` and capped (~80 KiB / ~1200 lines) before being
passed to the agent.

**Agent:** `anthropics/claude-code-action@v1` with `CLAUDE_CODE_OAUTH_TOKEN` +
`GH_AUTOMATION_PAT`, `--max-turns 25`, no `yarn` tools (workflow-config only).
`settings.permissions.deny` blocks Edit/Write on `ci.yml`, `deploy.yml`, `release.yml`, and
`automation-self-heal.yml` itself — and deliberately **omits** the watched automation workflow
files so a confident config fix can land (issue #36's deny-list-narrowing authorization). Choose
exactly one path: (1) confident config fix → draft PR on
`claude/self-heal-<slug>-<short-desc>`; (2) residual transient/infra (GitHub API 5xx,
runner/network) → no-op (Claude-side 429/5xx on autonomous-maintenance already stay green
upstream); (3) not confidently fixable → `automation-failure` issue (deduped). Never weakens
never-self-merge / always-open-a-PR / PAT+OIDC auth / `ci.yml`/`deploy.yml` deny entries /
duplicate-PR or budget guards; never `gh run rerun`s the failed run.

### Main CI heal (`main-ci-heal.yml`, #37)

Immediate (non-cron) reaction to a red `main`, complementing `autonomous-maintenance.yml` Phase 0(a).
Trigger: `workflow_run: [completed]` on `CI`, filtered in-job to `head_branch == 'main'` and
`conclusion == 'failure'`. Two deliberately distinct jobs:

1. `rerun-check` (`run_attempt == 1`): `gh run rerun --failed` once, then `gh run watch --exit-status`
   (needs Actions: write on `GH_AUTOMATION_PAT` — `GITHUB_TOKEN` would rerun without firing this
   workflow's next `workflow_run` event). A green rerun means flakiness — nothing else happens.
2. `diagnose-fix` (`run_attempt >= 2`, i.e. the rerun's own failure event): guard skips when any
   `claude/heal-main-*` PR is open (cap 2) or `main` has moved past the broken SHA; otherwise
   checks out the default-branch tip (not `workflow_run.head_sha` — CodeQL untrusted-checkout;
   the guard already pinned the SHA), runs `setup-node-yarn` with `install: "false"` so a
   lockfile failure on main cannot block the agent, then `anthropics/claude-code-action@v1`
   (`--max-turns 30`, PAT + OIDC) fixes the application code on a `claude/heal-main-<desc>`
   branch and opens a PR. Never pushes to `main`, never self-merges.

Deny list (via `scripts/claude-deny-settings.sh`): base files plus `main-ci-heal.yml` and
`autonomous-maintenance.yml`. The same
TIER_DEFINITIONS/economy-change ban applies. `deploy.yml` is still not gated on CI (out of scope).

### Auto-merge

**Only the PR babysitter routine enables GitHub auto-merge** (maintainer standing rule, reversing
the 2026-11-21 decision in `docs/DESIGN_HISTORY.md`; its own scheduled-task prompt is the authority).
Processing PRs in ascending PR-number order, it arms auto-merge (merge method `merge`) only on a PR not
excluded from direct merge — every `CLAUDE.md` "Direct merge" / "PR babysitter" exclusion applies
(workflow-control fail-closed rule, `revert-deploy/*`, `do-not-merge`/`wip`/`hold`, drafts) — that has
an adversarial `APPROVE` marker for the current head (for `release/next`: a passing `verify-pr`), no
conflicts and no unresolved threads. The exclusions apply but direct merge's check gate doesn't:
pending checks don't block arming (GitHub then waits for the required ones). It may instead merge
directly when every check is already green. On its next run it re-checks armed PRs and disarms any
whose head lost its `APPROVE` (for `release/next`: whose head fails a re-run of `verify-pr`). Workflows,
autonomous runs, Devin and dev-team roles never enable it; maintainer-driven interactive sessions
merge directly (`CLAUDE.md` "Direct merge"). Requires the repo setting **"Allow auto-merge"**
(Settings → General) to stay on.

Accepted trade-offs (GitHub auto-merge semantics, not enforced by this repo):
- it waits only for **required** checks (`test`), so a failing/pending non-required check (CodeQL,
  mobile builds) doesn't stop an armed merge, unlike direct merge's "nothing still running";
- an armed PR can land **out of PR-number order** when its checks finish first;
- a push by someone **with write access** (agents pushing with `GH_AUTOMATION_PAT`) does not disarm
  it, so a new head can merge on green required checks before the next daily run re-reviews it.

Merge commits only: the Main ruleset's `allowed_merge_methods` is `merge` + `rebase`; squash is
rejected (issue #343). The former low-risk bar and its helpers (`scripts/pr-low-risk-eligible.sh`, `scripts/enable-auto-merge-if-eligible.sh`)
were removed with it.

**After final commit (agent duty).** For every finished autonomous or interactive PR: run the
adversarial reviewer on the final head → post the
`<!-- adversarial-review sha=<headOid> verdict=… -->` marker (via
`scripts/adversarialReviewMarker.js`'s formatter) → on APPROVE mark ready. `NEEDS_CHANGES`/`BLOCK`:
fix and re-review. Never merge, enable auto-merge, force-merge, push to `main`, or GitHub-approve
your own PR (autonomous workflow runs, Devin, dev-team roles).

**One-time manual prerequisites** (not settable through tools available to a Claude Code
session):
- The `GH_AUTOMATION_PAT` repo secret (fine-grained PAT scoped to this repo, Contents: read/write,
  Pull requests: read/write, Issues: read/write, Workflows: write, Actions: write — required by
  `main-ci-heal.yml`'s `gh run rerun` / `gh run watch`; workflow-level `permissions: actions: write`
  only covers `GITHUB_TOKEN`), alongside
  `CLAUDE_CODE_OAUTH_TOKEN`.
- Branch protection on `main` requiring the `test` check from `ci.yml`.
- "Allow auto-merge" in Settings → General **on** (the PR babysitter arms auto-merge — see
  "Auto-merge"; currently on).
- "Require review from Code Owners" in that same branch-protection rule, so the `.github/CODEOWNERS`
  workflow-control entries (workflows, actions, CODEOWNERS, automation-token scripts, the reviewer agent)
  actually take effect (tracked in issue #62's checklist until confirmed done). The owner can't approve
  their own PR, so with a sole owner the maintainer's own workflow-control PRs need a ruleset bypass.

### Mobile build (`mobile-build.yml`)

Deterministic (no agent, no secrets, `contents: read`) — the CI half of the Capacitor native
apps (#70). Runs on `workflow_dispatch` and on push-to-`main`/PRs whose diff touches `android/**`,
`ios/**`, `capacitor.config.js`, `viteConfigFactory.js`, `package.json`, `yarn.lock` or the
workflow itself. `android` (ubuntu, JDK 21) runs `yarn build:capacitor` → `cap sync android` →
`./gradlew assembleDebug` and uploads the unsigned debug APK. `android-release` generates a
throwaway upload key in `$RUNNER_TEMP`, builds the R8-minified `bundleRelease` + `assembleRelease`,
boots the release APK on an API 34 emulator (`reactivecircus/android-emulator-runner`,
`scripts/android-boot-smoke.sh` — fails on a crash or if the game UI never renders) and uploads the
CI-signed AAB + R8 mapping (not uploadable to Play: wrong key). `ios` (macos) syncs, runs `yarn
ios:configure`, then `xcodebuild` builds the `App` scheme for the iOS Simulator with
`CODE_SIGNING_ALLOWED=NO` and uploads the zipped `App.app`. Its artifacts are never store-uploadable;
store builds come from `store-release.yml` (below) or a local build with the real upload key.

### Store assets (`store-assets.yml`)

Manual dispatch only: `yarn store:assets` (optional `devices`/`scenes` inputs) + `yarn store:notes`,
uploaded as the `tens-store-assets-<run>` artifact. No secrets, no store upload — the on-demand way to
get a fresh screenshot/feature-graphic bundle (`docs/STORE_RELEASE.md`).

### Store release (`store-release.yml`)

Builds the store-signed AAB/IPA and uploads them plus the listing via fastlane (`fastlane/Fastfile`;
`Gemfile` pins fastlane). Manual dispatch (platforms, Play track/status/rollout, iOS
`testflight`/`submit`/`none`, listing on/off), or a `v*` tag push from `release.yml` when variable
`STORE_AUTO_RELEASE` is `true` (Play internal + TestFlight only — production/App Review stay manual;
Play production is a `play_promote_from` promotion of the tested version code). Both jobs use the
`store-release` environment (maintainer adds required reviewers there).
Each job first fails with the list of missing secrets. Signing material lives only in repository
secrets (`ANDROID_UPLOAD_KEYSTORE_BASE64`, `TENS_UPLOAD_*`, `PLAY_SERVICE_ACCOUNT_JSON`, `ASC_KEY_ID`/
`ASC_ISSUER_ID`/`ASC_KEY_P8`; variable `APPLE_TEAM_ID`); iOS signs via cloud-managed automatic signing
(`-allowProvisioningUpdates` + the API key — no certificates or match repo). Images
(`yarn store:assets`) and release notes (`yarn store:notes`) are regenerated per run. Full runbook and
the maintainer's one-time console steps: `docs/STORE_RELEASE.md`.

### CodeQL (`codeql.yml`)

Advanced CodeQL setup (replaces GitHub's default setup, which must be **disabled** in Settings → Code
security for these uploads to be accepted). Push/PR to `main` plus a weekly schedule; matrix of
`actions`, `java-kotlin`, `javascript-typescript` (all `build-mode: none`) and `swift`. Swift is
`manual` on `macos-latest`: `setup-node-yarn` → `yarn build:capacitor` → `cap sync ios` (untraced, so
`CapApp-SPM`'s `node_modules/` plugin paths resolve), then a traced simulator `xcodebuild` with
`CODE_SIGNING_ALLOWED=NO`. The Swift leg is **post-merge only** (dropped from the matrix on `pull_request` via an
event-dependent `fromJSON` matrix, since `matrix` isn't available in a job-level `if`; the macOS build slowed every PR); a failure on `main` is handled via a
follow-up PR or autonomous maintenance (Phase 0 CI/CD failures), not a PR gate. Default setup's Swift autobuild ran a bare `swift build` with no
`node_modules` and failed once Capacitor plugins were synced in (#915).

### Mutation testing (`mutation-testing.yml`, #592)

Weekly (Sun 03:23 UTC) and `workflow_dispatch` job — **not** a PR check and never gates a merge. Runs
Stryker (`stryker.config.json`, Vitest runner, `perTest` coverage) over `src/game/engine.js`: each
mutant reruns only the tests covering it. The initial dry run takes ~1 min; a full engine run has
thousands of mutants, so the job allows up to 330 min. `workflow_dispatch`'s `mutate` input takes a
Stryker range override (e.g. `src/game/engine.js:100-400`) for a quick check. Read the output in the
run's **job summary**: *Total score* = (killed+timeout) / (killed+timeout+survived+no-coverage);
*Score on covered code* ignores no-coverage mutants. Survivors are tests that would miss a real bug —
download the `mutation-report` artifact and open `index.html` to see them. Locally:
`yarn stryker run --mutate src/game/engine.js:100-130` (reports in gitignored `reports/mutation/`).

### Release (`release.yml`)

**Versioning is automatic (#1236)** — no one picks or asks for a version number. Deterministic (no
agent); fires on **every** `push` to `main` (a docs-only merge must still refresh `release/next`) and on
`workflow_dispatch`. Three jobs:

- **`release-pr`** — if main's `## [Unreleased]` has entries, resets branch `release/next` to main,
  runs `scripts/bump-version.mjs` (semver rules: CLAUDE.md "Changelog convention"), force-pushes it
  (PAT, so CI runs) and opens or retitles the single "Release vX.Y.Z" PR. `concurrency: release-pr`
  with cancel-in-progress — only the newest main matters. main is PR-only (ruleset `Main`), which is
  why the bump goes through a PR instead of a direct push. The **PR babysitter** merges it once CI is
  green and `node <base-checkout>/scripts/release-automation.mjs verify-pr origin/main origin/release/next` passes (proves the diff is
  exactly the bump of the base: `package.json` + `CHANGELOG.md` only) — no adversarial-review marker
  is needed for a PR that passes that check. `<base-checkout>` is a checkout of **main**, not of the
  PR (e.g. `git worktree add ../tens-base origin/main`), so the checker isn't the code under review;
  the script reads both sides via `git show`, never the working tree. Promoting to `1.0.0` at the
  first public release: set repository variable `RELEASE_MAJOR=true` (the job then runs
  `bump-version --major`; run the Release workflow by hand (`workflow_dispatch`) to refresh an
  already-open release PR, and pass `--allow-major` to `verify-pr` only while the variable is set);
  unset it after that release merges. Section dates are stamped in IST (`--date`).
- **`backfill`** (after `tag-and-release`) — `node scripts/release-automation.mjs missing-tags` lists
  every untagged CHANGELOG version except the **current** one (owned by `tag-and-release`, PAT →
  store upload) with its commit: an older live release at the commit where `package.json` became it
  (only possible if its run was missed or overtaken — a newer release has already shipped, so a
  suppressed store upload for it is harmless), else (retro versions never in `package.json`) the last
  first-parent main commit on or before its date (IST). Versions/tags without a CHANGELOG section
  are skipped with a warning; each gets a GitHub Release (`--target <sha>`, `--latest=false`), and tags without a Release
  (v0.1.0–v0.5.0 predate this job) get one. An old tag must never start `store-release.yml`'s `v*`
  trigger: with more than 3 missing, the tags are pushed in **one** `git push` with the PAT (GitHub
  creates no push events for more than three tags pushed at once, and `GITHUB_TOKEN` is refused — HTTP
  403 — on commits that changed workflow files), then their Releases are created with `GITHUB_TOKEN`;
  with 1–3 missing, each is created with `GITHUB_TOKEN` (no events), and one it can't create is skipped
  with a `::warning::` (tag it by hand) rather than failing the run. First run after #1237 created
  v0.5.1/v0.6.0 and then hit that 403 on v0.6.1 — the reason for the batch path.
- **`tag-and-release`** — described below (the original post-merge half of #52). Each run
operates on its own pushed SHA (no concurrency queue — a dropped middle run could otherwise skip
a version's tag entirely), reads `package.json`'s `"version"` there and resolves its **release
commit** (`release-automation.mjs version-commit` — the first first-parent commit with that
version, never HEAD), and exits when both the tag and its GitHub Release already exist. It runs on
every push and is the sole owner of the current version's tag (backfill skips it), so a missed or
overtaken run self-heals on the next push and the tag is always pushed with the PAT —
`store-release.yml` fires exactly once per release. An existing tag is always verified first: it is
accepted at the release commit, or at another earlier first-parent main commit whose `package.json`
has the same version (a later `versionCode`-only raise moves the computed commit — the existing tag stays); a tag
on a commit with a different version is a manual/historical tag and fails loudly. A backward/sideways version move fails loudly. Otherwise it extracts that version's
`## [x.y.z]` section from `CHANGELOG.md` — reusing `bump-version.mjs`'s
`extractVersionSection`, one parser for both the tag message and the Release body — pushes an
annotated `v<version>` tag at that release commit, and creates a GitHub Release (`v<version>`
title, notes = the same changelog section). Both writes go through `GH_AUTOMATION_PAT`; this job
makes **no commits and no PRs** (only `release-pr` commits, and only to `release/next`), so "never
push to main" stays intact — the bump lands on main only by merging the release PR. If `package.json`'s
version has no matching changelog section (or one with no bullet entries) the run fails loudly
rather than tagging a noteless release — that state means the bump step was skipped or
hand-edited and needs a human. The job is resumable: a tag that already exists without a Release
(e.g. a prior run died between the tag push and `gh release create`) is first verified by the
same rule as above (release commit, or an earlier first-parent main commit with the same version;
anything else fails loudly), then the run finishes just the Release. It is on
the shared deny-list's protected base (`scripts/claude-deny-settings.sh`), so no unattended
*Claude* agent can edit it; the Devin engine runs without a deny list and is covered by the
always-open-a-PR + CODEOWNERS human-review gate instead. Failures are not watched by
`automation-self-heal.yml` (a red run is visible on the Actions tab / commit status like any
other main-branch workflow).

### Revert deploy (`revert-deploy.yml`, #594)

A manual safety net for a bad change that reached `main` (and therefore GitHub Pages). Run it from
the Actions tab via **Run workflow**, passing `target_sha` — the last known-good commit on `main`.
It is `workflow_dispatch`-only (never auto-triggered) and **never pushes to `main`**: it validates
the SHA is a real ancestor of `main`'s HEAD, creates a `revert-deploy/to-<sha>-<timestamp>` branch
whose single commit replaces the whole tree with the target's (deletions included — plain
`git revert` breaks on merge commits), and opens a PR. A human reviews and merges it (the PR
babysitter routine skips `revert-deploy/*`); as a normal
commit on `main`, it makes `deploy.yml` redeploy with no changes there. Use it when a forward fix
would be slower than restoring the previous state; the PR still waits for the usual required
checks. Writes use `GH_AUTOMATION_PAT`. Automatic rollback detection is out of scope.

### PR review & testing cadence

Applies to every PR (interactive or autonomous), on top of the general "Pull requests" rules in
`CLAUDE.md`. The verification effort deliberately scales with how public the PR's state is —
cheap while work is still private to the session, heavier once other reviewers can see it:

1. **Mid-session, before a PR exists.** Follow the standard budget-discipline default: run
   `yarn test` (or a targeted `yarn test -t "…"` / single-file run for fast iteration) once after
   completing a coherent set of related changes, not after every individual edit. Don't re-run a
   full suite that hasn't been invalidated by a subsequent change.
2. **At PR creation (draft).** Run one full local check before opening it — `yarn test`, plus
   `yarn build` when the change could plausibly affect the build — so the draft starts from a
   confirmed-green baseline rather than surfacing a break to reviewers first.
3. **Once marked ready for review.** This is where review effort goes up, not down: run the
   adversarial `code-reviewer` subagent, and expect/incorporate findings from other reviewers too
   (human, Copilot, other bots) — per `CLAUDE.md`'s existing "keep repeating check → address → push
   until status quo" loop. Don't stop after the first round just because it was addressed; a
   finding that recurs after a fix means dig for the root cause, not declare done.
4. **Merging.** No workflow merges anything. The babysitter may arm auto-merge under the conditions in
   "Auto-merge". A maintainer-driven interactive session or the PR babysitter routine merges directly once the PR is mergeable (brought up to date
   with `main`, then re-reviewed for the new head), every required check is complete and passing,
   nothing is still running, no review threads are unresolved, and an adversarial `APPROVE` marker
   exists for the **current head SHA**. Autonomous workflow runs, Devin and
   dev-team roles never self-merge. A workflow-control PR (see "PR babysitter") stays human-gated for every
   path except the PR babysitter routine's no-loop exception (see "PR babysitter").

### AI-instruction file cost hygiene

The repo's AI-instruction files (`CLAUDE.md`, `.claude/CLAUDE.md`, `AGENTS.md`,
`.claude/agents/*.md`, `.claude/skills/*/SKILL.md`) are loaded into session context on every run —
`CLAUDE.md`/`.claude/CLAUDE.md` unconditionally, the rest whenever that agent/skill fires — so their
size is a direct, recurring cost multiplied across every future session, autonomous and
interactive alike. `.claude/skills/optimize-ai-files/SKILL.md` defines a content-independent,
meaning-preserving compaction process for these files: it doesn't hardcode what to cut (that would
go stale the moment the files change), it defines *how* to find genuine redundancy/verbosity and
verify nothing behavior-relevant was lost before keeping an edit.

Two ways this runs — running it at least once per interactive session that notices staleness is
enough, but a fully automated recurring routine needs nobody to notice at all, so that's preferred
where available:

- **Interactive sessions.** `.claude/hooks/session-start.sh` prints a non-blocking staleness note
  (based on the most recent commit carrying an `AI-File-Cost-Pass: <timestamp>` trailer, searched
  within `main`'s own ancestry — not every ref — so a stray trailer on an unmerged/abandoned branch
  can't under-report staleness) — informational only, matching that hook's existing "visibility, not
  blocking" philosophy. A session seeing a stale/missing pass can invoke the skill directly; this is
  a nudge, not a gate.
- **Scheduled routine.** A recurring Claude Code Remote trigger (Routine) fires a fresh session
  monthly to run the skill end-to-end: clone the repo, follow the skill's process, and open a PR
  through the normal PR workflow above (draft while pending, adversarial review before merge,
  same merge policy as any other PR — this pass gets no special exemption from review). The
  routine's cadence and prompt are managed via `update_trigger`/`list_triggers`, not by editing a
  file in this repo.

This pass is scoped to the AI-instruction files themselves — it never touches source code,
`TIER_DEFINITIONS`, or workflow YAML behavior, and it must preserve every documented fact, safety
rule, and `docs/DESIGN_HISTORY.md` pointer even while shortening the prose around them.

