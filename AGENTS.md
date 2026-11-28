# Agent Instructions

Keep implementation scoped to the brief. Inspect existing implementation and design
decisions before editing; read DESIGN.md for user-facing changes. Preserve unrelated
behavior. Do not commit or push unless explicitly instructed.

## Testing

Read `C:/Users/nolan/.claude/testing/TESTING_WORKFLOW.md` before writing or
running browser tests. The accepted kit is copied unchanged into `tests/support/`
and needs no machine-local workflow files to run.

Preview port: **4177**, or **4277** in a git worktree (`.git` is a file).
`PREVIEW_PORT` overrides it. Global setup compares served HTML with this checkout's
current `dist/index.html` and fails with `WRONG_SERVER` on a mismatch.
`BASE_URL` selects an external server and skips that local build comparison.

All browser runs use the npm scripts below. They acquire the machine-wide lock
before building. Never bypass the lock, run alongside another browser suite, or
stop another agent's run. Hardware Chromium is the default; report the logged
`[WebGL UNMASKED_RENDERER]`, workers, duration and result. SwiftShader is only
for compatibility or an unavailable GPU. Viewport: 1366 x 768, device scale factor 1.

| Tier / check | Command | Scope |
| --- | --- | --- |
| 1 Functional | `npm run e2e` | `tests/e2e/` |
| 2 Visual | `npm run e2e:visual` | `tests/visual/` |
| 3 Performance | `npm run e2e:perf` | `tests/perf/` (currently empty) |
| 4 Full regression | `npm run e2e:full` | All tiers including `tests/soak/` (currently empty) |
| Compatibility | `npm run e2e:compat` | Functional with SwiftShader |
| External/dev | `npm run e2e:dev` | Functional; set `BASE_URL` to the existing server |
| Legacy visual tool | `npm run shots` | Real-speed captures; external server defaults to 5320 |
| Kit | `npm run test:kit` | Node lock and identity self-tests |
| Types | `npm run typecheck` | No-emit TypeScript checks |
| Unit | `npm test` | Vitest |

For localized changes run the affected specs and direct consumers, e.g.
`npm run e2e -- tests/e2e/audio.spec.ts -g "speaker check replays"`.
Visual tests run for rendering, layout, art, camera or UI appearance changes;
perf tests run for changes to frame cost. Full regression is for releases,
major cross-system changes or an explicit request. The visual tier enables
its own capture output; functional screenshots can still use `SHOTS=1`.

### Test map

Paths below are relative to `tests/e2e/` unless stated otherwise.

| Spec / tool | Coverage | Source areas |
| --- | --- | --- |
| `loop.spec.ts` | Tap tutorial, stages, judge, free play, draw-call budget | `src/game/flow/`, `src/game/logic/`, `src/scene/`, `src/ui/` |
| `speech.spec.ts` | Voice playthrough, wrong answers, hints, recognition variants | `src/audio/`, `src/game/flow/ask.ts`, `src/game/logic/speechMatch.ts` |
| `fallback.spec.ts` | Blocked/absent mic, silence and network misses | `src/audio/recognition.ts`, `src/game/flow/ask.ts`, `src/ui/` |
| `audio.spec.ts` | Sound/mic checks, capability failures, settings, track cleanup | `src/audio/`, `src/ui/`, `src/game/flow/` |
| `save.spec.ts` | Autosave, Continue, New Game, corruption | `src/game/logic/save.ts`, `src/game/flow/`, `src/ui/` |
| `save-recovery.spec.ts` | Rejected records and backup recovery | `src/game/logic/save.ts`, `src/ui/` |
| `requests.spec.ts` | Visitor requests, hint ladder, persistence, count clues | `src/game/logic/requests.ts`, `src/game/flow/visitors.ts`, `src/ui/` |
| `count.spec.ts` | Fish count numbers and answer cleanup | `src/game/flow/`, `src/scene/`, `src/ui/` |
| `visitors.spec.ts` | Walking visitor taps, queue cleanup, celebration panel | `src/game/flow/visitors.ts`, `src/game/flow/input.ts`, `src/scene/`, `src/ui/` |
| `guide.spec.ts` | Next action, wrong-shop hints, overview, hand and glow | `src/game/logic/guide.ts`, `src/game/flow/`, `src/ui/`, `src/scene/` |
| `teach.spec.ts` | Assessment clues and optional sentence meanings | `src/game/logic/english.ts`, `src/game/flow/`, `src/ui/` |
| `layout.spec.ts` | Centered HUD, objectives, close-up, touch shops | `src/ui/`, `src/game/flow/input.ts` |
| `nav-layout.spec.ts` | Arrow geometry, goals collapsed/expanded | `src/ui/`, `src/game/flow/` |
| `arrows.spec.ts` | Wing navigation, ownership gates and preview locks | `src/game/flow/`, `src/game/logic/`, `src/ui/` |
| `phase2.spec.ts` | Ocean Hall, species, upgrades, crown, spoken names/numbers | `src/game/flow/`, `src/game/logic/`, `src/game/data/`, `src/ui/` |
| `decor-swap.spec.ts` | Occupied slots, compatible swaps, saved placement | `src/game/flow/`, `src/game/logic/`, `src/ui/`, `src/scene/` |
| `feeding.spec.ts` | Mixed diets, free pinch, care strip fit | `src/game/flow/`, `src/game/logic/`, `src/ui/` |
| `name-preview.spec.ts` | Picture vocabulary without purchases, listening guard | `src/ui/`, `src/audio/`, `src/game/flow/` |
| `speaker-hint.spec.ts` | Hint persistence, playback feedback, Lagoon species word | `src/ui/`, `src/audio/`, `src/game/flow/` |
| `tunnel.spec.ts` | Purchase, stocking, care, walking, visitors, persistence | `src/game/data/sharkTunnel.ts`, `src/game/flow/`, `src/scene/` |
| `hub.spec.ts` | Hub gates, introduction, map, doorways, reload | `src/game/flow/`, `src/game/logic/`, `src/scene/`, `src/ui/` |
| `coast.spec.ts` | Purchase, Penguin Paradise, Lagoon grant, care, previews, HUD | `src/game/coast/`, `src/game/logic/`, `src/game/flow/`, `src/ui/` |
| `coast-camera-arrival.spec.ts` | First visible arrival frame and indoor slide control | `src/game/cameraArrival.ts`, `src/game/coast/`, `src/scene/` |
| `outdoor.spec.ts` | Lagoon tricks, sanctuary activities, preview isolation, HUD | `src/game/lagoon/`, `src/game/flow/`, `src/game/logic/`, `src/scene/`, `src/ui/` |
| `rush.spec.ts` | Preparation, medals, bonus idempotence, cancellation, HUD | `src/game/rush/`, `src/game/logic/save.ts`, `src/ui/` |
| `rush-crowd.spec.ts` | Live arrival groups, caps, overlap, governor, cleanup and bonus | `src/game/rush/`, `src/game/flow/visitors.ts`, `src/scene/` |
| `tests/visual/rush-visual.spec.ts` | Capture-only crowd, awards and cabinet evidence | `src/game/rush/`, `src/scene/`, `src/ui/` |
| `tests/capture-reef-deck.mjs` | Standalone reef deck visual tool (external server) | `src/scene/` |
| `tests/coast-capture.mjs` | Standalone coast visual tool (external server) | `src/game/coast/`, `src/scene/` |
| `scripts/shots.mjs` | Real-speed care and celebration visual tool | `src/game/flow/`, `src/scene/`, `src/ui/` |
| `tests/support/kit.selftest.mjs` | Lock serialization/recovery/timeout and server identity | `tests/support/` |

Functional specs that also save images stay in Tier 1. Triangle/draw-call checks
stay functional. `rush-crowd` asserts crowd behavior and cleanup, so its incidental
FPS logging does not make it a perf-only test. No FPS-only spec currently exists.
The two standalone capture scripts remain unchanged; invoke external visual tools
through `node tests/support/test-lock.mjs -- "<command>"`.

Run **all of Tier 1** for shared/core changes: game loop, simulation/runtime/store,
input, save/progress, speech/audio, scene or area loading, renderer setup, shared
UI shell, build configuration, shared test helpers/stubs, or browser test setup.
The migration's full functional acceptance is controller-owned.

One worker is the default. **PW_WORKERS=2 is not yet eligible here**: no benchmark
has recorded the required speedup, identical results and CPU-work limit. Do not
use more than two workers. Desktop FPS is a GTX 1080 benchmark, never a Chromebook
estimate; Chromebook performance remains unmeasured.

Wait on state for readiness. Keep timed gameplay waits with a timed-mechanic
comment. Never update snapshots or evidence to make a test pass; Claude performs
final aesthetic judgment. Stop testing after required checks pass.

The unchanged kit exposes lock semantic state read-only in `holder` and
`tickets/*.json` under `AGENT_TEST_LOCK_DIR` (default:
`<LOCALAPPDATA or homedir>/agent-test-lock`); modification times are heartbeats.
Self-tests establish their holder/ticket preconditions and report
`HARNESS_PRECONDITION_FAILED` if those cannot be reached. Gameplay harness state
remains `window.__at.state()`; no gameplay state machine changes in this migration.
Run records are appended to `.tmp/test-runs.jsonl`.
