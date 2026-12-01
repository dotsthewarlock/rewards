# Rewards Companion — v16

**Current checkpoint: M0 architectural disposition approved; clean development transition.** User authorizes M0 governance/reset only, not runtime implementation or production promotion. This record supersedes historical roadmap, dispatches and writer assignments. One Master role, renewable context. Read AGENTS.md first; load contracts by task.

## Strategy
Clean atomic rewrite, diagnostic-first, bookmarklet-first iteration, extension convergence. Original v15 is the practical behavior reference; v15.1–15.11 regression history and Dev 0.6.x modular components are evidence/reuse candidates, not inherited execution authority. Atomic means independently testable responsibilities, not exactly-once external effects. Preserve all existing user data, source, releases and rollback. Separate new v16 source under src/, tests/v16/ and build/ only as needed; old runtime/build/test paths frozen. No v16 code or CI changes in M0.

## Roadmap
| Milestone | Outcome / exit | Primary distribution |
|---|---|---|
| M0 | Archive closing ref, compact canonical policy, isolated source namespace, verified unchanged protected tree and refs | Repository |
| M1 | Passive MV3 diagnostics with scoped lifecycle observation, rolling local history, sanitized preview/export/pause/clear. Exact package tests and independent privacy/permission review; native observation pending until actual user installation/feedback | Extension ZIP |
| M2 | Exact barcode/data utilities, queue/history/rewards/settings, compatibility, import/export and checked persistence; shared interface and generated testing build | Bookmarklet |
| M3 | Recognize legitimate visible success, exact source linkage, idempotent checked capture, no unrelated writes or auto-claim | Bookmarklet |
| M4 | Core v15 workflow parity; stage-aware preparation and ordinary progression, explicit reviewed authorization, durable intent, ownership and cancellation before effects | Bookmarklet |
| M5 | Recovery/resilience: unresolved outcomes, verified continuation, lifecycle and integrated milestone platform checks | Both |
| M6 | Shared M3 UX, platform convergence, reproducible artifacts, integrated diagnostics and independent rollback | Both |
| M7 | Consolidated native/accessibility/data/security/performance/installation/update/rollback acceptance; separately authorized live E4 and Stable gate | Both |

Start useful data/UI work after M1 scoped design/evidence permits, not after exhaustive observation; one writer and stable interface. M1 is first independently useful delivery. UI/UX may proceed independently using synthetic provider when justified, not a mandatory separate stream. M1 does not confer transaction authority. M4 essential recovery safeguards must precede any effects, not deferred to M5. Do early MV3 compatibility checkpoints at meaningful shared-module changes. Keep diagnostic recorder passive when bookmarklet used; no competing engine. Retain extension ZIP for listener changes and coherent integration; generate immutable bookmarklet from shared source for routine iteration. Use existing launcher without modifying production during M0. No new infrastructure.

## Active authority register
| Owner | State / scope |
|---|---|
| Outgoing Master (M0) | CLOSED on verified M0 fast-forward; releases companion-dev writer. |
| Successor Master | Eligible M1 only upon user-directed NEW GO and preflight of exact current refs/ownership. One writer on companion-dev; may reserve independent module branch explicitly if justified. No automatic transfer from this record. |
| a-cmp, a-scr, a-audit, d-cmp, others | No active writer. Legacy reservations closed/retired or deferred; no implied resumption. |
| M2–M7 | Planned, not active write or live/Stable authorization. |

M1 scope: implement/read-only listener, tests, local packaged ZIP and scoped CI; independent non-writing privacy/permissions acceptance before any testing publication; exact package integrity/rollback review and separately scoped publication under existing release rules. User-directed install/native feedback separate from package availability; no live claims, cache changes, transaction engine or Stable promotion. Verify no conflicting installed engine before any later operational switching. If independent review needed, route concise EVAL with exact candidate and no writes; continue eligible work. Master records actual M1 state/reservation after user mandate, not a heartbeat.

## Preserved checkpoints (pre-M0 exact refs)
- Archive branch [archive/companion-v15](https://github.com/dotsthewarlock/rewards/tree/archive/companion-v15), immutable commit [9b10a1be2d2c325a9bbdb8317b3c66b51e16e3a3](https://github.com/dotsthewarlock/rewards/commit/9b10a1be2d2c325a9bbdb8317b3c66b51e16e3a3). Freeze by policy, no branch deletion or history rewrite; exact SHA is the durable identity.
- Production main [53101c4](https://github.com/dotsthewarlock/rewards/commit/53101c4936739de43509e251f7e1c6406e868b06); Stable v15.5, Preview 0.6.0-dev-1713e98e643e, latest testing [v15.11](https://dotsthewarlock.github.io/rewards/companion/launcher/releases/15.11/). Main channels.json verified from exact ref, unchanged by M0. Prior v15.11 accepted candidate [2a2aef8](https://github.com/dotsthewarlock/rewards/commit/2a2aef89fdc28f141be58d3ad0e3d01548b987d3), [CI 46577104406](https://github.com/dotsthewarlock/rewards/actions/runs/46577104406), main CI 46578559969 / Pages 46578558371; hosted 42/42 reported in closure. Native acceptance outstanding. Original v15 remains independent fallback.
- companion-functional-dev f0b41928cd4bfc386ef661bc65acef47cf9effd5; launcher-dev 0b292902b3d07bbb83dbfa87afded1137ceecde0; companion-ci-scope-dev f504016ee8fb4adfc0c89d50419c261802a2ef07 (prepared, unaccepted/unintegrated); companion-d3-contract cda324a6c84cb01bb549d8b100a6f5753e86dd02; launcher-package-verification b31cb77c59a61eafc3aa2dacf14a55e9244ab8d6; Rewards-10.17.2026 0033e6f0366d4850ae13d83bea8fb934ac6d99e5. No changes to these refs.
- M0 design basis: prior audit identifies entangled execution/recovery predicates, divergent maintenance/shared schemas, synthetic-vs-real stage gaps and overbroad CI. Original v15 87,848 bytes; v15.11 139,893 bytes. Dev visible-active-barcode final guard fails on observed separate email stage; do not weaken actual submitted identity requirement without defensible new evidence. Prior acceptance-to-hosted 147s (83s preparation/relay +64s staging/hosted); target <90s, focused CI <60s. No timing-only rebuild. Legacy native/device and listener parity limitations remain; no new native verification in M0.

## Read by scope
- [AGENTS.md](AGENTS.md) — authority and operating rules.
- [Workspace contract](docs/workspace-contract.md) — v16 modules, state, effects and compatibility.
- [Diagnostics and acceptance](docs/04_DIAGNOSTICS_AND_ACCEPTANCE.md) — M1 recording, privacy and tests.
- [Campaign evidence](docs/02_CAMPAIGN_EVIDENCE.md), [v15 baseline](docs/03_V15_BASELINE_CONTRACT.md), [M3 UX](docs/05_M3_UX_CONTRACT.md) — substantive evidence/requirements; historical sequencing superseded.
- [Release contract](docs/release.md), [launcher README](launcher/README.md), [native acceptance](docs/native-acceptance.md) — task-specific existing distribution/safety evidence; legacy schedules not active. Read applicable sections on demand, not whole histories. Full prior README and policies: [archive](https://github.com/dotsthewarlock/rewards/blob/9b10a1be2d2c325a9bbdb8317b3c66b51e16e3a3/companion/README.md).
- Existing dev records remain accessible; raw private logs not repository inputs. No operational dependency on ChatGPT history.

## M0 verification and successor
M0 modifies only four governance/contract Markdown files. All legacy executable, CI, fixture, package, launcher and production bytes remain in place; archive exact original tree. No empty scaffold, runtime build or tests, device action, production push or promotion. M1 must establish v16-specific build/test scope without invoking frozen legacy suites for routine changes, retaining applicable integrity and risk checks. This is isolation by namespace and policy, not a completed new build system. Full independent verification of the M0 commit/ref is performed at closure; use actual current HEAD, not a guessed self-referential SHA. Successor preflights refs, this register and diagnostics contract, then proceeds within user-directed M1 scope. No further M0 planning or repeated audit required absent changed evidence.
