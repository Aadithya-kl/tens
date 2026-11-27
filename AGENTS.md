# AGENTS.md

Context for AI agents working on this repository. This is a condensed pointer, not a second source
of truth — `CLAUDE.md` and `src/CLAUDE.md` (game rules/economy/page roles; plus their `docs/*.md` references) are authoritative for current behavior. If
anything below ever conflicts with `CLAUDE.md`, `CLAUDE.md` wins; fix this file to match in the same
change rather than letting the two drift (a stale mirror here is worse than no mirror at all).

Player labels (issue #988; code identifiers unchanged): Power page = id `'boosters'`; Cell → Fusion = `computeCores` → `computeMegacomputers`; Cores → Superclouds (KFlops → QFlops outputs) = `flop01`–`flop10`; Accelerate = global tickspeed; Bitrate/Bandwidth/Staging/Compile/Ping/Flush Pool/Turbo-Balanced-Eco replace the old Speed/pool speed/buffer/Combine/tap/Reset Pool/Burst-Standard-Sustain. Full table: `src/CLAUDE.md`.

Terminology: player-facing "Prestige" is the umbrella term for all reset-for-rewards; the Factory reset is **Purge** (formerly named Reboot, now the Era-ascension layer; PP = Purge Points), the global tickspeed track is **Accelerate** (formerly Clock Speed/Speed Up/Latency). Code and state use the Purge names too (`purge`, `purgeGame`, `PURGE_THRESHOLD`, automation keys `speedUp`/`purge`; older `prestige`/`reboot` save keys migrate via `save-migration/migrateToV3`); only Prestige-Point/museum identifiers keep `prestige`. Player labels (#986): Firmware = `'perks'`, Compression = `prestigeDoublePpLevel`, Reboot = `era`/`eraGame`, Kernels = `eons`, Reformat = `resetByteFoundry`, Milestones = `'milestones'`, System log = `prestigeMuseum`, Manual = `'info'`; see `src/CLAUDE.md`.

## Project

**Tens** — a React incremental game. Every mechanic uses powers of ten. Top-level destinations via
shared bottom `AppNav` in progression order: **Foundry → Power → Compute → Factory → Firmware → Challenges → More**. Storage
is under Foundry as continuous **Data Stream + Disk** sections on the same screen (not its own AppNav
item, and no second-level Data Stream | Storage tabs). **Firmware** (after the first Prestige, or earlier once Buy max is unlocked) has icon tabs 🤖 Automation / ✦ Prestige (one row per automation:
unlock/milestone → pause Switch → speed upgrade / Speed bonus, Sleep mode cap (4 h + 4 h per PP level), Compression, Cache Warm (20 PP), Playtime bonus (100 PP), Overflow mode, Buy max (achievement-unlocked), Buy mode Bytes/Bits). More (Manual, Milestones, Stats, Achievements, Settings) is always available — even
during the Byte Foundry gate. A further More entry, **Dev Mode** (`DevModePage`), renders only in a
dev build (`import.meta.env.DEV`) — a sandbox for seeding/experimenting with an isolated save, never in the
production bundle; `yarn build:dev` builds a Dev-Mode-enabled variant published at `/tens/dev/` (own `dev:`-prefixed saves, no backward-compat); see `CLAUDE.md`'s "Dev Mode" section and `docs/DEVMODE_REFERENCE.md`. Reset (full save wipe) and
Reformat Byte Foundry live under Settings → Danger zone (see CLAUDE.md's SettingsPage entry for what
each wipes/keeps). No backend — state lives in React and persists to `localStorage`.

## Tech stack

| Tool | Version | Notes |
|------|---------|-------|
| React | 19 | JSX transform enabled |
| Vite | 8 | OXC-based; JSX files **must** use the `.jsx` extension |
| Vitest | 5 | Runs via `yarn test` |
| Playwright | 1 | Real-browser e2e suite, `yarn test:e2e`, chromium only |
| styled-components | 6 | All component styling |
| Yarn | 1 (Classic) | `yarn@1.22.22` via Corepack; lockfile is v1 format |

## Commands

```sh
yarn install --frozen-lockfile   # CI does this; use plain `yarn install` locally after lockfile changes
yarn dev          # dev server → http://127.0.0.1:<port>/tens/
yarn build        # production build (Pages base + PWA)
yarn build:capacitor # CAPACITOR=1 build for native wrap (relative base, no PWA plugin)
yarn cap:sync     # cap sync (copy dist/ into android/ + ios/)
yarn cap:android  # build:capacitor + sync + open Android Studio (cap:ios → Xcode)
yarn android:aab  # signed, R8-minified release AAB (docs/RELEASE_ANDROID.md); ios:configure → Info.plist ad keys
yarn store:assets # store screenshots + feature graphic → fastlane/ (store:notes → release notes); docs/STORE_RELEASE.md
yarn test         # run all tests once (Vitest)
yarn test:watch   # watch mode
yarn test:e2e     # Playwright end-to-end suite (real chromium, against yarn dev)
yarn audit        # dependency audit
yarn lint:workflows # bash -n every `run:` block in .github/workflows/*.yml + .github/actions/** (#738),
                  # then scripts/lint-conflict-markers.mjs: fails on committed git conflict markers (#945)
yarn bump-version # cut CHANGELOG Unreleased → dated release + bump package.json
yarn gen-pwa-icons # regenerate public/pwa-*.png + apple-touch-icon.png + favicon.ico
```

> **Critical:** Vite 8 uses OXC, which infers JSX from the file extension. Any file containing JSX
> **must** be `.jsx`, not `.js`, or the build/tests will fail.

## Repo layout

```
CLAUDE.md                ← authoritative current-behavior reference (start here)
docs/
  DESIGN_HISTORY.md       ← the "why": superseded formulas, incident write-ups, rejected alternatives —
                            check before changing a formula/workflow a past iteration may have tried
  AUTOMATION.md           ← full autonomous-workflow phase-by-phase reference
  ECONOMY_REFERENCE.md    ← full economy/prestige/tickspeed mechanic + engine function/constants reference
  FOUNDRY_MECHANICS_REFERENCE.md ← full Byte Foundry/Storage/Disks/Data Lakes/Power prose (moved out of CLAUDE.md)
  MAINPAGE_REFERENCE.md   ← full MainPage UI field-by-field reference
  COMPONENTS_REFERENCE.md ← full Button/Money/StatCard prop/styling reference
  THEMING_REFERENCE.md    ← full design-token/font/ThemeProvider reference
  PWA_REFERENCE.md        ← full installable-PWA (manifest/icons/service-worker) reference
  TESTING_REFERENCE.md    ← full Vitest + Playwright e2e conventions (query contracts, timers, spec list)
  NATIVE_APPS_REFERENCE.md ← Capacitor Android/iOS wrap: SDK targets, release signing, feature flags, mobile-build.yml
  STORE_RELEASE.md        ← automated Play/App Store pipeline (fastlane/, store-release.yml) + maintainer prerequisites
src/
  game/
    layers.js             ← TIER_DEFINITIONS array + all constants (single source of truth)
    engine.js              ← pure state functions (no React, no side effects)
    useIncrementalGame.js  ← React hook; wires the engine to useState + localStorage
    save-migration/        ← offloads save adaptation; adaptSaveForCurrentSchema returns current-compatible state
    storage.js             ← localStorage persistence; calls save-migration on every load, then mergeState.
                              Also Dev Mode's own isolated `'dev'` slot (separate from numbered player slots)
  components/
    AppNav/, AppMenu/      ← bottom nav (Foundry → Power → Compute → Factory → Firmware → Challenges → More) + More sheet (Manual / Milestones / Stats / Achievements / Settings)
    Button/, BuyMaxToggle/, Switch/, Money/, ConfirmDialog/, OfflineProgressNotice/, IncompatibleSaveNotice/, StatCard/, DiskArrayRow/, BoostBadge/, SpeedDetailsPopover/, LeadIcon/
                            ← shared styled components; see docs/COMPONENTS_REFERENCE.md
    DataLakePanel/          ← one Data Lake's own self-contained block (title + disk-square rows
                            per sub-size showing live fill + a Buy/auto-buy/Upgrade-Capacity
                            button), embedded per pool on ByteFoundryPage (below that pool's own
                            disks); see "Byte Foundry" below
  pages/
    ByteFoundryPage/index.jsx ← pre-game tap-to-earn bootstrap; Data Stream + Disks continuous sections; see
                               "Byte Foundry" below
    StoragePage/index.jsx  ← thin Disks list wrapper (primary UI is Foundry; not top-level AppNav)
    ComputePage/index.jsx  ← Foundry Power (Cells/charge chain/Boost); nav Power, page id `'boosters'`
    ComputeFlopsPage/index.jsx ← PP Compute (Flops); nav Compute, page id `'compute'`; reveals at 100 PP
    MainPage/index.jsx     ← the game (Byte Factory); data-driven from TIER_DEFINITIONS
    InfoPage/index.jsx     ← Manual; evergreen mechanic explanations as collapsed topics, revealed by progress
    PerksPage/index.jsx    ← Firmware: Automation / Prestige icon tabs (feature-grouped); AppNav after first Prestige or once Buy max is unlocked
    ChallengesPage/        ← page id `'challenges'`; top tabs 🏁 Factory / 📅 Daily
    AchievementsPage/      ← page id `'achievements'`; via AppNav → More
    MilestonesPage/index.jsx ← Milestones timeline / Reboot status; via AppNav → More
    StatsPage/index.jsx    ← page id `'stats'`; pure renderer of `game/stats.js` selectors; via AppNav → More
    SettingsPage/index.jsx ← Supporter (web) / Test Supporter (active Dev Mode) / Cloud save / Store / saves / System log / Reboot / Task Manager /
                              Legal / Reset; via AppNav → More
    DevModePage/index.jsx  ← dev-build-only sandbox; isolated save toggle, quick-seed presets, a
                              Variables tree auto-generated by walking live game.state (AppNav-style tabs + search; no
                              hand-maintained field list — see stateFields.js), raw state-JSON editor;
                              via AppNav → More, gated behind `import.meta.env.DEV` (absent from `yarn
                              build`'s output)
  theme/                   ← design tokens (dark+light) + ThemeProvider + GlobalStyle
  App.jsx                  ← root component; page toggle + AppNav/AppMenu (not a router)
  index.jsx                ← ReactDOM.createRoot entry
  services/                ← config.js (feature flags ADS/IAP/CLOUD_SAVE, store ids, policy URLs),
                           monetization/ (MonetizationService: no-op / AdMob / RevenueCat), cloudSave/
                           (Firebase Auth + Firestore, delete account), nativeShell.js (splash hide)
capacitor.config.js        ← Capacitor app id/name, webDir dist, includePlugins from ad/IAP flags (#70)
android/, ios/              ← committed Capacitor native projects; CI builds via mobile-build.yml
vite.config.js             ← thin wrapper delegating to viteConfigFactory.js
viteConfigFactory.js       ← real Vite config: path aliases (below) + dev/test server config +
                           VitePWA plugin (omitted when CAPACITOR=1) + `virtual:tens-features`
                           (flags + loaders; a disabled feature's code is never bundled)
```

## Architecture

**All game logic is pure** (`src/game/engine.js`) — functions of `(args) => state => newState`, no React,
no side effects. `useIncrementalGame.js` is the only place holding React state (tick timer, localStorage
persistence), called once in `App.jsx` and shared by every page via a `game` prop.
`MainPage/index.jsx` is a pure renderer driven entirely by `TIER_DEFINITIONS` and hook state;
`InfoPage/index.jsx` is the Manual (evergreen explanations; reads only progress, to reveal topics — `MANUAL_SECTION_REVEALS`);
`StoragePage`/`ComputePage`/`ComputeFlopsPage`/`MilestonesPage`/`SettingsPage`/`DevModePage` are pure
renderers. `App.jsx` switches pages via a local `page` `useState` and a shared bottom `AppNav` (Foundry →
Power → Compute → Factory → Firmware → Challenges → More), with `ByteFoundryPage` additionally forced onto screen —
overriding whatever `page` says, except on gate-exempt utility pages
(`'info'`/`'boosters'`/`'compute'`/`'milestones'`/`'settings'`/`'dev'`) — whenever
`intro.mainGameUnlocked` is still false (see "Byte Foundry"). Storage is continuous Foundry sections
(Data Stream + Disks), not gate-exempt on its own. Factory stays hidden during the gate; More (Manual /
Milestones / Settings) stays reachable so utilities never require unlocking the main game. Once unlocked, Foundry is just
another AppNav destination. `intro.mainGameUnlocked` is PERMANENT (`latchMainGameUnlocked` in
`engine.js`) — never reset by a real Prestige or Reboot — so the gate is effectively
one-time-ever, on a save's very first cycle only.

There are 10 tiers, ids `tier01`–`tier10` (display names `Kilobytes`–`Quettabytes`, a byte-scale
theme). Every tier is bought with the base currency (`MONEY_ID = 'base'`, display "Bits") and
produces the tier below it; `tier01` costs Bits but produces whole Bytes (`BYTES_ID = 'bytes'`),
credited as `BITS_PER_BYTE` Bits each — Bytes and Bits are one pool (`resources.base`). Bytes are still
not a purchasable tier — the ladder starts at Kilobytes; a fresh
save earns its first Kilobytes via the Byte Foundry below, not by buying a `tier00`/Bytes entry.
**Do not guess at cost/production formulas, the purchase-level system, Purge, Reboot,
or tickspeed mechanics here** — they're intricate and have changed shape multiple times (see
`docs/DESIGN_HISTORY.md`). Read `docs/ECONOMY_REFERENCE.md` (or the matching section of `CLAUDE.md`)
before touching `src/game/engine.js`, `src/game/layers.js`, or any economy constant.

### Byte Foundry

`ByteFoundryPage` is a pre-game tap-to-earn screen every fresh save passes through once — a
one-time-ever gate (`latchMainGameUnlocked` — see above) before `MainPage`. Pinging fills the **Data
Stream** (Buffer-capped, binary units — Disks/Data Lakes/caches stay SI); Compile turns it into a
permanent Byte generator grown via **Upgrade Capacity** / **Upgrade Bitrate** (one at a time, entirely
OUTSIDE the forced priority order Disk Fill > Provision Disk > Compute Boost). Displayed Speed is
*derived* (`getDataStreamSpeedBytesPerSecond`, exponent `getDataStreamSpeedExponent`), not purchased.
A fill-based multiplier scales real delivery only, never the displayed Speed/Bandwidth; taps never
speed a fill — a Data Stream ping speeds Upgrade Capacity/Bitrate, a pool ping speeds that pool's
consumers (disks, merges, provisioning, lake). Disks fill from their pool buffer and pull into Factory
automatically (no redeem step; clicking an empty disk expedites it, drawing on smaller disks too), and
each pool's overflow feeds its own Data Lake. Lake units buy Boosters/Cells for Power (`ComputePage`)
through one per-lake "🏷️ `<cost>`" control: buy now if affordable, else arm a one-shot
`autoConvertActive` fill-then-buy-exactly-1 (never a persistent loop) — until that pool reaches 9/9/9
(`boosterAuto`, latched per lake for the Reboot cycle, surviving resets), after which the control is a
non-clickable cost label and every affordable Booster converts automatically. Each compute-ladder
entity caps at 10, or 18 (10 + a gradually-filled 8-slot reserve) once that tier's outbound merge
boundary has auto-merge. PP **Compute (Flops)** (`ComputeFlopsPage`, nav **Compute**) reveals at 100 PP.
At a pool's 9/9/9, full-lake, unreachable-next-Booster wall, its pool-local **Flush** adds 1,000
permanent lake-only capacity, empties that pool's Storage/lake, and free-rebuilds its disks one at a
time (blocking only new provisioning starts in later pools); lake speed is 10% of its pool's base
Bandwidth, +10% additive per flush (+5% per Reclamation III/IV), and a pool's first two flushes directly
upgrade its within-pool Bitrate-exponent steps (permanent; no achievement involved). The generator, Disks, Data Lakes, Compute entities and the Data Stream balance
persist across every Purge; Reboot (`buildEraIntroReset`) wipes Disks/Data Lakes/Compute entity
balances while keeping `byteCreated`, the `mainGameUnlocked` latch, and select automation-unlock flags.

**Same caveat, extended to Data Stream Capacity, pool Bandwidth, Provision Disk, Data Lakes
(fill/Boosters/capacity ladder), stranded-disk handling, the Buy/Upgrade button precedence, and
pool-liveness-is-Capacity-only — every formula/threshold/UI-rendering/gating detail is deliberately
omitted; do not guess at any of it.** See `src/CLAUDE.md` ("Economy model", "Architecture — page renderers") and
`docs/ECONOMY_REFERENCE.md`/`docs/COMPONENTS_REFERENCE.md`; read those before touching
`src/game/engine.js`, `src/game/layers.js`, `TIER_DEFINITIONS`, or `ByteFoundryPage`/`StoragePage`/
`ComputePage`, and check `docs/DESIGN_HISTORY.md` first if changing a formula/gate a past iteration may
already have tried and rejected.

Once **Overflow mode** is unlocked (`isOverflowModeUnlocked`: Auto-Purge's interval upgraded to 1 s
or less; permanent latch `purge.unboundedUnlocked`), production no longer freezes at 1 Googol Bytes
and Purge is optional. PP earn floor(money powers of ten / 64) (100 at Googol, unbounded only in Overflow mode), improvable via
Compression on Firmware → Prestige. The production speed bonus is a one-time 1 PP purchase there (×1.1
at 1 Purge, then ×(1 + log10 Purges): ×2 at 10, ×3 at 100, ×4 at 1,000), the PP tutorial — see `docs/ECONOMY_REFERENCE.md`.

For run times / pacing questions — and after any change that can significantly affect ideal Foundry
or prestige timings — use the `simulate-run-times` skill and publish via `publish-strategy.sh`.
Snapshots land on the stable orphan branch `ideal-run-strategy` as **one file per run** under
`runs/` (never merge into `main`; do not rename with an agent/session suffix). Details:
`.claude/skills/simulate-run-times/SKILL.md` / `CLAUDE.md`.

### Adding a new tier

Add one entry to `TIER_DEFINITIONS` in `src/game/layers.js` (naming-agnostic `id` next in the
`tier0N`/`tierNN` sequence, `name`, `symbol`, `baseCost`, `costResourceId: MONEY_ID`,
`producesResourceId` set to the previous tier's `id`, `baseTickSpeedSeconds` set to the next integer
in the sequence). No other file needs changing.

### Path aliases (`vite.config.js`)

`components/X` → `src/components/X`, `game/X` → `src/game/X`, `pages/X` → `src/pages/X`,
`theme/X` → `src/theme/X`, `save-migration/X` → `src/save-migration/X`, `services/X` → `src/services/X`. Use these aliases in imports, not relative paths. Directory imports
resolve to that dir's `index.jsx`/`index.js`.

## Testing

- Test files live next to source: `engine.test.js`, `layers.test.js`, `storage.test.js`,
  `App.test.jsx`. Environment: jsdom, globals enabled. Setup file: `src/setupTests.js`.
- `yarn test` is green — run it for the current test count (counts are intentionally not recorded in
  docs: they went stale and made the docs a merge-conflict hot-spot).
- Full conventions (role/label queries, fake-timer ordering, `fast-check`, current id scheme, the
  separate `yarn test:e2e` Playwright suite): `docs/TESTING_REFERENCE.md`.

## Changelog convention

`CHANGELOG.md` (repo root, Keep a Changelog format) tracks user-facing/behaviorally-relevant changes
from `v0.5.0` onward — add an entry under `## [Unreleased]`'s matching subheading for any such PR;
skip it for docs-only/internal CI changes. `package.json`'s `"version"` mirrors this file's released
sections. Versioning is automatic (never ask, never bump in a feature PR): `release.yml` keeps a
`release/next` PR with the `yarn bump-version` result; 0.y.z → breaking/Added/Removed = minor, else
patch; from 1.0.0 ideal semver. Mark breaking bullets `**Breaking:**` (see `CLAUDE.md`'s Changelog convention).

## Issue tracking conventions

- **Maintainer checklist (#62):** pinned at the top of the Issues tab, deliberately **unlabeled** (not
  a `claude-task` work item — see `CLAUDE.md`'s Issue tracking section). Do not add labels or unpin
  without understanding why.
- `claude-task`-labeled issues are the work backlog for the scheduled automation (see `CLAUDE.md`'s
  Orchestration model / `docs/AUTOMATION.md`). Order: `priority:high` first, then normal (unlabeled)
  issues by lowest issue number, then `priority:low` last (only picked once nothing higher-tier is
  eligible — not an absolute ban, a maintainer/interactive session can still ask for one directly).
- Whoever files a `claude-task` issue should also apply a `size:S`/`size:M`/`size:L` label (S = a
  single small focused change; M = a normal run-sized task; L = large, likely needs a partial
  `Part of #N` slice) — Phase A weighs this against its own remaining budget when picking a task.
- `bug`-labeled `claude-task` issues are filed by automation runs that spot a defect outside their
  task's scope, or by the code-scanning/secret-scanning alert-to-bug wiring (#55) — each carries an
  explicit **Impact** line that Phase A may weigh to reorder *within* a priority tier
  (`priority:high` still jumps outright).
- **GitHub Milestones vs Project `Track`:** complementary axes. A Milestone targets one planned release
  (due date + automatic X/Y-closed progress); `Track` groups issues by theme/dependency chain and can
  span releases. Interactive sessions and Planning (#53) should assign **player-facing**
  feature/economy issues to the matching milestone. Milestones are named by feature, never by version
  (versions are automatic); open: `Guide screens`, `Guide screens — spotlights & What's new`. Process/infrastructure
  `claude-task` issues typically stay off a milestone.

## Budget discipline

Applies to every session, not just automation:

- **Claude:** self-estimate remaining 5-hour Claude usage window and target roughly **half** of it
  per session (soft).

See `CLAUDE.md`'s "Budget discipline" paragraph and `docs/AUTOMATION.md` Cost implications for the
full soft-target/overshoot/partial-slice policy — not restated here to avoid drift between the two
copies.

## Automation engine

The unattended pipeline runs the **Claude** engine (`autonomous-maintenance.yml`,
`automation-self-heal.yml`; `anthropics/claude-code-action` where an agent is involved) on `claude/*`
branches, four times daily at 4am/10am/4pm/10pm IST (slot → task kind → model). A parallel **Devin CLI**
engine (`devin-autonomous-maintenance.yml`; `workflow_dispatch` only since 2026-10-20, as is
`devin-workflow-health.yml`) consumes the same `claude-task` backlog on `devin/auto-*` branches (auth:
`DEVIN_CLI_CREDENTIALS`; git/`gh` via `GH_AUTOMATION_PAT`). Both engines share one 5-open-PR ceiling
(`claude/auto-*` + `devin/auto-*` together) and the same merge path. No workflow follows up on, refreshes or merges
PRs: a daily Claude Code scheduled routine (the "PR babysitter", `docs/AUTOMATION.md`) does that, processing
PRs in ascending PR-number order (it may arm auto-merge, so a PR can land out of order).
The Devin prompt has no file-scope restriction (it may edit `.github/workflows/`, its own file
included), but every change lands via PR and workflow-file changes stay human-gated. On your own PR,
loop check feedback → address → resolve threads until mergeable before the run ends (post-run feedback
waits for the PR babysitter routine).

Everything else lives in `docs/AUTOMATION.md` — read it before touching any `.github/workflows/*.yml`:
`main-ci-heal.yml`, `revert-deploy.yml`, `release.yml` (keeps the automatic `release/next` bump PR open while
Unreleased has entries; on a `package.json` version bump tags `v<x.y.z>` + creates the Release; backfills untagged versions), the run summary (`## RUN SUMMARY` in each run's job summary,
#74), guard-step feeds (bounded by standing rule #81: explicit `--limit` + display cap with "+N more";
number + title + labels only, never bodies), the Discussions "Ideas" feed (#66, propose-only), the
orphaned-branch feed (#59, `scripts/orphan-branch-scan.sh`), shared helpers
(`.github/actions/setup-node-yarn` — trusted refs only,
`scripts/claude-deny-settings.sh`), and two reliability rules: GitHub disables a `schedule` trigger
after 60 days without repository activity (cron dormancy), and `autonomous-maintenance.yml`'s
`concurrency` block uses `cancel-in-progress: false` so a manual dispatch queues behind a running task
instead of orphaning its branch.

## Code review tooling

- `.claude/agents/code-reviewer.md` — a comprehensive, adversarial reviewer subagent for any PR or
  working diff: verified `file:line`-cited findings with confidence labels, a merge verdict, and an
  explicit coverage report. Read-only. Use before merging any non-trivial change.
- `.claude/skills/economy-change-review/SKILL.md` — a narrow, mechanical spec-vs-implementation
  cross-check for diffs touching `TIER_DEFINITIONS`/economy constants in `src/game/layers.js`; the
  code-reviewer agent invokes its checklist as a required step on economy-touching diffs.
- `.claude/agents/{designer,programmer,qa}.md` + `.claude/skills/dev-team/SKILL.md` — a producer loop
  (designer spec → programmer → qa → code-reviewer) for one task at a time; it opens a PR and follows
  the normal PR rules, never merging itself.

Verification effort scales with how public a PR is — minimal testing before one exists, one full
check at draft creation, multiple adversarial-review rounds once ready. Full detail: `docs/AUTOMATION.md`'s "PR review & testing cadence".

**Aesthetic review on every UI change:** before marking a PR ready, render the real screen (Playwright, ~430px wide, both themes, seeded `localStorage`; throwaway script), inspect the screenshot, and fix misalignment, cramped spacing, inconsistency with neighbouring components, or unintended size changes; share the screenshots.

**After the final commit** on a finished PR: run the adversarial `code-reviewer`, post its
`<!-- adversarial-review sha=… verdict=… -->` marker as a PR comment, and mark the PR ready on
`APPROVE`. Only the PR babysitter routine enables GitHub auto-merge, and only on a PR not excluded from
direct merge (all direct-merge exclusions apply; pending checks don't block arming) with a current-head `APPROVE` (for `release/next`: a passing
`verify-pr`), no conflicts and no unresolved threads; every other agent/workflow never does. Never force-merge,
never push to `main`, never GitHub-approve your own PR. Full detail: `CLAUDE.md` Pull requests +
`docs/AUTOMATION.md` Auto-merge.

**Direct merge (maintainer standing rule):** in maintainer-driven interactive sessions and the PR
babysitter routine (which processes PRs in ascending PR-number order), for every PR in this repo: once the PR is
green — mergeable (no conflicts; update a "behind" branch first, then re-run the reviewer for the new head), every required check complete and
passing, nothing still running, no unresolved review threads, and an adversarial `APPROVE` marker for the
current head SHA — merge it directly (`gh pr merge --merge` / `merge_pull_request`). Never for workflow-control diffs (`.github/workflows/**`, `.github/actions/**`,
`.github/CODEOWNERS`, scripts workflows run with the automation token, `.claude/agents/code-reviewer.md`) unless
positively attributable to a human or interactive session (babysitter only; fails closed), never for `revert-deploy/*`, never over a failing/pending check. Autonomous
runs, Devin and dev-team roles keep their never-self-merge rule.

**Merge-when-met rule (maintainer standing rule):** once the requested behavior is delivered and the green-and-`APPROVE` conditions above hold, proceed to merge rather than holding for polish; leftovers become a follow-up PR.

## AI-instruction file cost hygiene

`.claude/skills/optimize-ai-files/SKILL.md` trims the token footprint of `CLAUDE.md`/this file/
agent+skill files without changing behavior (content-independent — it re-derives redundancy each
run, no hardcoded cut list). Runs via a staleness note in `.claude/hooks/session-start.sh` and a
monthly automated Routine. Detail: `docs/AUTOMATION.md`.

## Issue-authoring tooling

- `.claude/skills/file-task-issue/SKILL.md` — full `claude-task` issue-template guidance,
  size/priority labeling, conflict-avoidance `Blocked by #N` sequencing, the `blocked` label's two
  meanings, epic/sub-issue grouping, and when an issue needs no PR. Use when filing a new backlog
  issue, splitting a feature into a sequence, or tightening an existing issue's spec.

## Automation design principles

Three conventions guide this repo's automation design (see `CLAUDE.md` / `docs/AUTOMATION.md` for the
full rationale and examples):

1. **Determinism-first** — prefer a plain deterministic script over a Claude invocation whenever no
   genuine judgment is needed (e.g. `release.yml` is plain shell).
2. **Judgment-call transparency** — when a genuine judgment call is made on something the spec didn't
   pin down, state the reasoning explicitly (e.g. in a PR description or issue comment) rather than
   deciding silently.
3. **Conflict-avoidance sequencing** — when splitting large work into a sequence of issues, chain them
   with `Blocked by #N` whenever two issues would edit the same lines/files, even without a strict
   functional dependency, purely to avoid concurrent-edit conflicts.

## Funding

`.github/FUNDING.yml` declares GitHub Sponsors for `mohanpednekar` (native repo "Sponsor" button).
Enrollment on `github.com/sponsors` is a separate maintainer-only step tracked in issue #62.

## License

`LICENSE` (repo root) is an explicit all-rights-reserved notice, not an OSS license — code stays
publicly visible but isn't legally reusable without written permission. No `CODE_OF_CONDUCT`/
`CONTRIBUTING` — deliberately omitted for this solo, AI-driven hobby project.

## Security notes

- Dev and test servers bind to `127.0.0.1` — do not change to `0.0.0.0`.
- All purchases, autobuyer upgrades, and prestige are validated in `engine.js`, not just via disabled
  UI buttons — the engine is the single point of truth regardless of which UI control triggered it.
- Timer effects are cleaned up on unmount.
- Save/load wraps `localStorage` in try/catch (quota/private-browsing) and strips
  `__proto__`/`constructor` from parsed JSON before merge.
- Workflow-control changes (`.github/workflows/**`, `.github/actions/**`, `.github/CODEOWNERS`, scripts workflows
  run with the automation token, `.claude/agents/code-reviewer.md`) require the repo owner's review — no workflow may
  update workflows, directly or indirectly, without human approval. The PR babysitter routine may merge one only when
  it is positively attributable to a human or interactive session (`docs/AUTOMATION.md` "PR babysitter").
  `.github/CODEOWNERS` enforces this once branch protection enables "Require review from Code Owners".

Data Lakes (#1087): permanent 1-unit buffer (`fillBits`) + ×1/×10/×100/×1000 disks (`depositedUnits`); timed `lakeTransfer`s (`tickDataLakeTransfers`) move the buffer into ×1 disks and consolidate 9 smaller disks of every size + a full buffer into the next; ordinary pool disks fill directly (no write-cache flush). See `docs/ECONOMY_REFERENCE.md` "Hierarchical lake disks".

Challenge mode (epic #1037): state `challenges`, registry `CHALLENGE_DEFINITIONS` and rollout Set `LIVE_CHALLENGE_IDS` (F1–F25 live; UI: Challenges page 🏁 Factory tab + Factory `ChallengeBanner`) in `layers.js`; `enterChallenge`/`exitChallenge`/`getPurgeGoalBits` in `engine.js`; a challenge unlocks at 5× its automation's unlock Purge (tier autobuyer n at Purge n, tier tickspeed n + 10); the three speed-upgrade buyers refuse until a live challenge is completed; definitions may carry run-wide `levers` (production / Accelerate & Scale Up powers / cost multiplier), and F9's corruption falls with unlocked Foundry disk sizes. See `docs/ECONOMY_REFERENCE.md` "Challenge mode".

Daily challenges (epic #1062, switch `DAILY_CHALLENGES_FEATURE` + first Purge): `src/game/dailyChallenges.js` (time-dependent functions take `nowMs`; none reads the clock itself), state `daily`; three seeded Factory-only runs per UTC date (10 min / 1 h / 10 h) with modified conditions (`DAILY_MODIFIER_POOL` levers via `runLevers`), a seeded head start and starting balance, and a seeded objective (reach a balance / own tier units / complete tier levels / Accelerate level / Overclock level) whose target is calculated from a reference-bot simulation (bot wins after half the limit, by 9 min / 50 min / 8 h). Runs carry engine automations by format (10 min a seeded mix, 1 h buying only, 10 h everything, with switches). UI: Challenges page 📅 Daily tab; a run is played on the `MainPage` component itself, fed the run's own state. Bump `DAILY_GENERATOR_VERSION` whenever the generator, reference bot or simulated engine behavior changes. See `src/CLAUDE.md` and `docs/ECONOMY_REFERENCE.md` "Daily challenges".

Achievements (epic #1046, switch `ACHIEVEMENTS_FEATURE`, on): `achievements` state, `ACHIEVEMENT_*` registry in `layers.js`, `detectAchievements`/`getCompletedAchievementGroups` in `engine.js`, `AchievementsPage` under More; rows show requirement progress and reward (before/after earning); `components/AchievementToasts` toasts each earned id (5 s, 0.25 s stagger, max 5 visible; queued toasts wait while the tab is hidden, visible ones keep their timers). A pool's first two Flush Pool actions permanently upgrade its two within-pool Bitrate steps (`intro.poolExponentBonuses`, kept across Reformat/Purge/Reboot); 5 Reclamation achievements (pools compacted 1/3/6/8/all): I/II raise the plain within-pool exponent step from 1% to 2%/3%, III/IV each add +5% to every Data Lake's speed, V (every pool, grand reward) syncs Bitrate to Capacity: no separate Upgrade Bitrate, one Upgrade does both (the split stays the default without it). Power / First Purge / Late Purge / Reboot groups (#1051) are effect-free apart from stars (+1% production each, additive) achievements fed by lifetime counters. Level power achievements (`levelPower1`–`10`) each add 0.05 to the per-level multiplier base (1.0 → 1.5 with all ten; `getLevelMultiplierBase`). See `docs/ECONOMY_REFERENCE.md` "Achievements".
