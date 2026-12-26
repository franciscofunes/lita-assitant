# LTC + Lita habit evolution roadmap

Canonical plan for habit challenges across this backend and franciscofunes/lleva-tus-cuentas. Updated 2026-12-25. Do not duplicate status in the frontend.

## Status and acceptance gates
| Phase | Status | Acceptance |
|---|---|---|
| P0 Availability | Merged PR #94; production verification pending | Exact main SHA live; provider outage and novelty exhaustion yield usable challenge and atomic base XP |
| P1 Reliability | History recovery, fallback mode #97 and LTC draft #369 merged; provenance pending | Optional history failures degrade safely; bounded retries; fallback question provenance; no duplicate awards; preserve answer on retry |
| P2 Evaluation transparency | #99 and #100 merged and deployed; runtime QA pending | Versioned persisted rubric, evidence quotes validated against answer, concise explanations, explicit ungraded status, legacy compatibility |
| P3 LTC UI | LTC #370 merged and READY; visual QA pending | Render rubric and award breakdown on initial response and reopen; mobile light/dark; no fabricated grades |
| P4 Evolution | P4.1–P4.5 merged; authenticated QA pending | Separate participation XP from learning evidence; dated trends, per-habit history, reinforcement and spaced review; no invented mastery percentages |
| P5 Quality and release | P5.1 merged/deployed; P5.2a in review | Synthetic lifecycle and adversarial evals, latency and fallback telemetry without user content, exact production SHA and authenticated isolated QA |

## Execution contract
Read applicable AGENTS.md and relevant feature docs (docs/ltc-habit-challenges.md; frontend docs/personal-planner.md). Inspect current main, open PRs and CI before choosing first unfinished phase. Use one reviewable PR per coherent change. Backend additive contract before frontend consumer. Preserve consent, owner scope, sensitive-topic restrictions and atomic XP receipts. No real financial data in tests. Never expose hidden reasoning; explain evaluation using observable criteria and evidence. Record PR, commit, CI and production evidence here; distinguish implemented, merged, deployed and verified. Never mark done on inference. Stop on blockers and record next action.

## Harness
Use GitHub and Vercel connectors for live state; existing test suites for deterministic verification. Optional design plugin for UI exploration. Delegate independent backend, frontend, QA/security and deployment reviews when supported; orchestrator owns integration and status. Add focused repo-local skills only for repeated workflows, with trigger descriptions and tests. No new custom MCP server required. Keep credentials in existing secure stores.

## References
- https://developers.openai.com/cookbook/examples/codex/iterating-development-workflows-with-codex
- https://developers.openai.com/blog/skills-agents-sdk
- https://developers.openai.com/plugins/concepts/skills

## Handoff
Current: P5.1 merged and both exact production SHAs READY. P5.2a assessment outcome observability and Nubi/answered-history diagnostics in review. Merge after CI, then verify selected habit in an authenticated isolated account and continue P5.2 provider health/reporting using representative telemetry (no user content). P5.3 latency/reliability budgets and P5.4 isolated authenticated production QA remain pending. Explicit fallback provenance, independent deployed Firestore rules verification and actual mobile QA remain open; local fallback stays reflection. Never recalculate XP on replay.

## Cross-repo checkpoint
- LTC PR [#369](https://github.com/franciscofunes/lleva-tus-cuentas/pull/369): draft recovery implemented, review/CI pending. Session storage, 30-minute restore window, matching account/habit/period/question; no automatic submission. Expiration checked on access, not guaranteed physical deletion at deadline. Verify production and privacy lifecycle before closing P1.
- Next: explicit fallback provenance and evaluation status, with compatible Firestore rules rollout.

- P2 first increment: expose validated existing version-1 receipt rubric and graded/ungraded/unknown status on API response; no schema migration or XP recalculation. Evidence quotes, explicit question provenance, frontend rendering and integration verification remain pending. LTC #369 and Lita #98 merged; production builds triggered, readiness not yet verified.

- PR #99 merged at 9384031; production deployment dpl_83BsruLcPzvP9Rt9ZYqNXa1WPBVL initiated. Previous LTC #369 and Lita #98 verified READY on production domains. P2 evidence increment: optional literal excerpts validated against answer, persisted atomically in owner-readable award receipt, no XP changes. CI, authenticated lifecycle, frontend rendering and explicit provenance pending. Next: frontend rubric and evidence display, including ungraded/unknown states.

- PR #100 merged at 397fec2; production deployment dpl_SderZwH7NTrbYLULeQ4BJRuVfT9p last observed QUEUED. LTC [#370](https://github.com/franciscofunes/lleva-tus-cuentas/pull/370) adds modal rubric/evidence and preserves API metadata. CI, reopen contract, authenticated mobile/desktop visual review and production verification remain acceptance gates. Next: P4 learning evolution, after closing these gates; explicit fallback provenance still pending.

- P4.1: existing owner-only progress history returns validated rubric/status alongside XP, bounded to latest 20 receipts. No answer excerpts, no new queries or XP changes. LTC #370 production READY at 989e452; Lita #101 deployment initiated at 0037b65. Next P4.2: frontend analytics with explicit sample window, graded counts and no mastery claims. CI and authenticated QA pending.

- P4.1 #102 merged at e20500d; production deployment dpl_4VntEL7e7wPPuXLH2rygMZw6NpoE initiated. P4.2 frontend branch feat/habit-assessment-overview adds recent receipt analytics within existing Mi aprendizaje. Existing concept review queue and spaced repetition already implemented; extend rather than duplicate. Next P4.3 dated per-habit trends. CI, authenticated QA and provenance pending.

- P4.2 LTC #371 and Lita #103 merged; exact production SHAs adf97b7 and 1785d1b verified READY. P4.3 branch feat/habit-dated-assessment-trends adds dated per-habit criterion observations, using the same global 20-receipt window. No extra requests or writes. Next P4.4 evidence-based reinforcement suggestions; P4.5 extend existing review queue. Verify automatic Git deployment after next merge before manual fallback. CI, visual QA, reopen contract and explicit provenance remain pending.

- P4.3 #372/#104 merged; automatic production builds observed without manual trigger. Production observation: holalita.vercel.app 7b9edd3ff44790a6be3993efd28f02daee7a9e40 READY; llevatuscuentas.vercel.app 715a3eb8de5f31e538e455b56d86036a15255ebc READY. P4.4a reuses existing recommendation engine, prioritizes due unresolved formative evidence before routine recall, retains recent-question cooldown and consent/sensitive gates. No additional AI calls or XP changes. Tests added; CI pending. Next P4.4b expose advisory selection rationale without claiming the generated question followed it; preserve replay and fallback semantics. P4.5 review scheduling and P5 authenticated QA remain pending.

- P4.4a #105 merged after fixing escaped newline regression. P4.4b LTC #373 adds advisory UI and optional immutable rules field; backend feat/habit-objective-persistence stores only accepted draft strategy, behind HABIT_OBJECTIVE_PERSISTENCE=true (default off). Merge/deploy both, publish and verify compatible Firestore rules before enabling flag; verify reopen, fallback and legacy records with isolated QA. No additional AI calls or XP changes. CI pending. Next P4.5 after rollout acceptance.

- P4.4b #106 and LTC #373 merged; owner confirmed rules published; production flag enabled, Lita deployment dpl_9rpgxDmXNgKiwSU27TFf4HnyxLZS READY at 27f431f; LTC d5c0056 READY. Authenticated QA and independent rules verification outstanding. P4.5a LTC #374 aligns due review ordering with reinforcement-first policy, keeps future chronological and existing intervals, explains advisory nature and cooldown. CI pending. Next: parity fixtures across repos and authenticated lifecycle QA; then P5 observability. No additional AI calls or XP changes.

- P4.5a/b: LTC [#374](https://github.com/franciscofunes/lleva-tus-cuentas/pull/374) and Lita [#107](https://github.com/franciscofunes/lita-assitant/pull/107) merged, including parity fixtures and tests. Prior head CI passed ([LTC 51848798191](https://github.com/franciscofunes/lleva-tus-cuentas/actions/runs/51848798191), [Lita 51847753989](https://github.com/franciscofunes/lita-assitant/actions/runs/51847753989)). Main SHAs: LTC `9a6720a05e7708e2386979cbf9b5a15f86638069`, Lita `efed2efa308cfedfecada50dc7f439ab0ff94cd5`. Prior production checkpoint READY on those exact SHAs; authenticated QA remains outstanding.

## P5 quality and release gates
| Increment | State | Acceptance |
|---|---|---|
| P5.1 Automated lifecycle regressions | Merged; exact deployments READY | Existing real-handler synthetic Firestore/provider harness: accepted objective, valid/invalid rubric and quotes, reopen/replay, progress history privacy, overlapping evaluation, failed atomic write and retry; existing cross-frequency and conflict tests retained. LTC component regressions: lost response, draft retention, duplicate submit guard, replay display, fallback and review/assessment refresh. Both PR CI must pass before merge. |
| P5.2 Provider observability | P5.2a assessment outcomes in review | Extend existing provider telemetry/reporting with actionable fallback and error health; no answer, prompt, or private financial content. |
| P5.3 Performance and reliability | Pending | Measure latency budgets, fallback rates, bounded retry and timeout behavior using synthetic data; preserve consent and XP integrity. |
| P5.4 Authenticated production acceptance | Pending | Verify exact deployed main SHAs and isolated account lifecycle, rules, mobile light/dark, no duplicate awards; no real financial data. |

P5.1 backend local validation: Node 24 `node --test tests/integration/habit-lifecycle.test.mjs` 12/12 passing. The integration suite executes the actual route/scoring/storage with synthetic external seams; overlap is same-process and the existing conflict injection tests model cross-instance races, not a real Firebase concurrency test. No production source, dependencies, XP/Firestore rules or provider configuration changes. Companion LTC [#375](https://github.com/franciscofunes/lleva-tus-cuentas/pull/375), head `13f57a730ab3666373f350acd19886dfe75daaba`: focused Node 24 / Jest 27 / React 18 isolated harness passed 25/25 across both component suites (not full locked build). Both GitHub CI and release evidence pending; no authenticated QA claim.

- P5.1 Lita [#108](https://github.com/franciscofunes/lita-assitant/pull/108) merged at `6a952c0cc8dce10ab44a696a0fabfa8d5b0e7a08`, Habit challenge checks [51865487491](https://github.com/franciscofunes/lita-assitant/actions/runs/51865487491) passed, production alias holalita.vercel.app READY `dpl_J2Lc6xK2ZW9N1seE7HXX3ug8i2Wy`. LTC [#375](https://github.com/franciscofunes/lleva-tus-cuentas/pull/375) merged at `24a2d93290aa4587d02c29505f885ec47098f4c8`, Personal planner checks [51865451670](https://github.com/franciscofunes/lleva-tus-cuentas/actions/runs/51865451670) passed, production alias llevatuscuentas.vercel.app READY `dpl_6MbjDhZkS32p3cRT3pyCoykb3MuS`. Authenticated acceptance still pending.

- P5.2a / user feedback: reported 33 challenges and 330 XP overall, last 20 awards 200 participation XP and 0 graded. Code confirms only explicitly selected non-sensitive educational quiz may earn learning XP; Automatic (default), Reflection and Practical do not. Invalid model evaluation can also earn base only; screenshot alone does not identify which mode/condition applied to individual challenges. Recent anonymous production telemetry (55-minute query) showed three successful requests, one cache hit, two accepted fresh drafts and no provider fallback in that small window; cannot link logs to an account or infer historical causes. Companion LTC [#376](https://github.com/franciscofunes/lleva-tus-cuentas/pull/376) displays actual stored modes/answered counts and directs to scoped preferences; original Nubi procedural Three.js companion follows confirmed XP without separate storage or scoring. This PR adds an allowlisted fresh saved assessment outcome to the existing request metric and report (graded, non-quiz participation, ungraded quiz, local fallback, already awarded day). No user/habit IDs, scores, answer, prompt or sensitive classification; no replay or failed commit counted. Never regrade or alter existing rewards. Local backend targeted 18/18 tests, LTC isolated 28/28; full CI, mobile/WebGL and authenticated QA pending. Next P5.2b provider health/quality trend interpretation and P5.3 latency budgets after collecting representative evidence.

- P5.2b universal assessment foundation: owner requested grading across all challenge modes. Backend opt-in HABIT_UNIVERSAL_ASSESSMENT defaults off; preserve legacy receipt schema, 10 base + up to 10 bonus, sensitive-topic exclusion, atomic awards and existing quiz-only knowledge memory. Generic non-quiz rubric uses relevance, clarity and concrete development/application. Before enabling: mode-aware frontend labels and separate knowledge vs response-quality analytics, integration tests for all modes and replay, verify sensitive/fallback behavior, CI and authenticated QA. No historical regrading. P5.2 provider health work remains pending.

- P5.2b UI checkpoint: LTC #377 implements mode-aware individual assessment labels and bonus wording, with regression tests. Aggregate history still needs server-owned assessment-kind metadata and neutral legacy handling before activation. Keep HABIT_UNIVERSAL_ASSESSMENT off; verify integration, CI, production and sensitive-topic policy. No historical XP changes.

- P5.2c: persist server-owned assessmentKind on new graded atomic receipts and expose only allowlisted kinds in bounded history. Legacy receipts remain unclassified; no backfill or XP changes. Frontend must separate knowledge, response quality and unclassified bonuses. Keep universal flag off pending lifecycle and UI validation.

- P5.2d lifecycle checkpoint: LTC #378 and Lita #112 merged with green targeted CI. Add actual-handler flag-on tests for all four modes, persisted kind, replay, quiz-only knowledge, sensitive answer, invalid rubric and provider outage. CI pending; keep flag off. Remaining activation gates: sensitive-topic policy review, separate per-kind averages and authenticated production QA.

- P5.2e preactivation UI gate: LTC #379 separates criterion averages and daily trends by explicit assessment kind, with neutral legacy counts and regression coverage. CI and deployment pending; keep universal flag off until sensitive-topic review and authenticated acceptance.

- P5.2e safety checkpoint: conservative personal-finance disclosure guard shared by scoring and existing sensitive-topic checks; neutral educational finance remains eligible. Regression tests added; keyword matching is not exhaustive. LTC #379 merge and CI, authenticated acceptance and production flag activation remain pending. No historical regrading.

- P5.2e rollout: LTC #379 and Lita #115 merged, CI runs 51884857162 and 51885118551 successful. Production aliases verified READY: LTC dbdd20d994a09f24d410cb51cf867f35cb7c51b3 (dpl_2pSZHm9Buw3cy5obqNQU7mJmampH); Lita 136f61ae8bd0c8ad5298aafad72792db363a5596 (dpl_6Ve4WgdsTsp117hbYgJd94MK2y5f) after setting HABIT_UNIVERSAL_ASSESSMENT=true for production. Authenticated acceptance remains pending; latest queried 55-minute telemetry window returned no matching logs. No historical regrading.
- P5.3a: report-only provisional latency budgets for fresh successful open (12s) and evaluate (15s), separate p95 and over-budget counts; minimum 20 observations per action before reporting budget status. These are engineering targets, not measured production baselines. CI and representative telemetry pending. No runtime timeout, retry, routing or XP changes. Next: inspect representative evidence before tuning runtime; P5.4 authenticated acceptance remains open.

- P5.3b: Lita #116 merged at 8f03be004171196779acc4968ce59668adb00e40; CI run 51892370067 last observed in progress. Extend existing offline report with per-provider/model/action HTTP 429 and 5xx counts, completion success rate, accepted drafts per attempt, generation p95 and sample review gate (50 attempts). Reuse existing routing proposal and its stricter human review gates; no automatic ranking or routing change. Representative production metrics and authenticated QA remain pending. Next P5.3c bounded retry analysis after evidence collection.

## Coordinated delivery — Lita and Nuby

Nuby's companion roadmap lives in [LTC docs/nuby-aura-roadmap.md](https://github.com/franciscofunes/lleva-tus-cuentas/blob/main/docs/nuby-aura-roadmap.md). Preserve all existing P5 acceptance gates; the companion is a parallel frontend track, not a replacement.

- N1: LTC #380 merged at 8cd6c2bd975ce5f797f00b2f8cc697b371bae8d8; CI partially pending and visual QA outstanding.
- P5.3b: Lita #117 CI 51892513942 successful; merge pending at checkpoint. P5.3c retry analysis remains evidence-gated; no blind runtime tuning.
- Next parallel increments: N2 floating companion and P5.3c retry diagnostics. N3 accessible comic overlay follows N2. N4 reflective AI integration requires owner-scoped consent, verified context, bounded requests, safe fallback, and no XP or financial writes. Reuse P5 telemetry/privacy conventions without mixing reflection with graded challenges.
- P5.4 and N5: coordinated authenticated acceptance, mobile/WebGL, accessibility, replay integrity and deployment verification. Neither track is complete until its actual acceptance gates pass.
