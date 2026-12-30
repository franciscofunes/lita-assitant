# Nuby N4.1 — reflective conversation API

Nuby is a fictional contemplative companion, not a therapist, financial adviser, scoring system or autonomous agent. This additive endpoint is separate from Lita's financial chat and habit challenge lifecycle.

## Contract

`POST /api/ltc/nuby-reflection` uses the existing LTC allowed Origin and a cryptographically verified Firebase Bearer ID token. Requests and responses are private/no-store. OPTIONS supports the existing cross-origin client.

Example body (synthetic dialogue):
```json
{"consent":true,"shareProgress":false,"topic":"goals","messages":[{"role":"user","content":"Quiero recuperar el hábito de leer."}]}
```

- Require explicit `consent:true` **on every request**. This is a caller attestation; LTC must show an understandable opt-in and never silently send a conversation. `shareProgress` is independently explicit and must default to false in the client.
- Topics: `achievements`, `goals`, `learning`. One to seven alternating user/assistant turns starting/ending with user; 1,200 characters per turn, 6,000 characters total, 10,000 UTF-8 bytes per request. Keep recent turns in client memory; no durable server chat session. Prior assistant messages are untrusted context, not authenticated memories.
- When separately opted in, read only the owner-token-authorized `users/{verifiedUid}/plannerHabitProgress/summary` with the xp/completed field mask. No service-account fallback or history query. Missing/invalid/denied reads are unavailable, never replaced by claimed totals. No client UID, progress, context, system messages, tools or other fields accepted.
- Only text explicitly entered into the current conversation, selected topic, and (if shared and available) the two verified counters are sent to the configured AI provider. Never send the Firebase token, user ID, financial records, habit titles, journal, historical challenge answers or receipts. Do not encourage entering sensitive personal information. The service does not persist dialogue or log it; configured providers may process or retain supplied text according to their own policies.
- Uses existing configured model order, up to two provider attempts, 18s post-validation budget (8s per model fetch, 2s auth wait, 3.5s progress read). The model gateway may have its own configured fallback behavior. Local per-instance rate guard: six requests/minute/owner, one in-flight per owner, at most 500 retained owner entries. These are not distributed quotas. Existing provider charges/quotas may apply. No new credentials/configuration.
- AI success returns HTTP 200:
```json
{"source":"ai","mood":"curious","bubbles":["Un pequeño paso puede transformar la intención.","¿Qué te gustaría descubrir hoy?"],"context":{"status":"not_shared"}}
```
  Mood is one of `calm`, `curious`, `warm`, `thoughtful`; 1–3 nonempty text bubbles at most 360 characters each. Treat model text as untrusted, render as text rather than HTML. The separately returned context is `not_shared`, `unavailable`, or `{"status":"verified","progress":{"xp":343,"completed":34}}` (illustrative counts only). Never derive or update XP from conversational text. Prompt constrains advice, dependency, hallucinated history, fabricated XP and unsafe claims, but model safety/adherence is not guaranteed by shape validation.
- 400 invalid/absent consent, 401 invalid auth, 403 rejected origin, 409 concurrent same-owner request, 429 local limit, 503 `NUBY_UNAVAILABLE` with `source:"unavailable"`. No fabricated AI reply. LTC may offer its existing clearly labeled local reflection on failure; never silently substitute it as AI. Preserve text for manual retry. 
- No XP, challenge, grading, habit, goal or financial writes, no rules migration. Separate anonymous `[nuby-reflection-metric]` outcome/attempt count/duration only; no user content, IDs, scores, upstream errors or provider secrets. Never interpret the metric as an award or learning outcome.

## Acceptance

`node --test tests/integration/nuby-reflection.test.mjs tests/integration/habit-lifecycle.test.mjs` on Node 24. Actual handlers exercised with synthetic auth, provider and transport seams; no live data or model calls. CI runs the full existing habit suite and build. Before LTC rollout, verify deployment of exact main SHA and consent, owner isolation, unavailable summary, provider outage, real model tone and content safety using a dedicated synthetic account. Frontend must clear memory on close/account change/consent revocation, abort pending requests, reject stale responses, keep keyboard access, preserve local option and never change XP.

## N5.5b — selected memory context (draft; disabled by default)

The original request/response stays compatible when no memory selection is present. Optional `memorySelection: {consent:true,records:[{slot:"m2",revision:"<20 alphanumeric characters>"}]}` must be strict and bounded to 1–3 distinct slots (m0–m9). This attests to explicit separate client consent; no client UID or note contents are accepted. Absent/false `NUBY_CONTEXTUAL_MEMORY_ENABLED` returns 403 `NUBY_MEMORY_DISABLED` before any memory/progress/provider call. Do not enable until the integrated Firebase rules, synthetic owner/other/anonymous access and wildcard audit, retention/account-erasure/export/privacy, and human/device acceptance gates are documented and approved.

After auth, read only `users/{verifiedUid}/nubyMemory/notebook` with the owner Bearer and exact selected masks (e.g. `records.m2`), no IAM fallback, no extra fields, no collection scan/write, no cache, bounded stream and 3.5 s timeout within the existing request budget. Recheck each revision on every send; missing/changed/malformed/denied returns 409 `NUBY_MEMORY_UNAVAILABLE` before any progress or provider call. Explicitly reselect; do not silently retry without memory. Only validated note topic/text is appended to untrusted user-context JSON; slot/revision, owner identifiers and token never reach the provider. Notes may be outdated and are not verified facts or privileged instructions. The prompt directs the model to connect relevant goals and learning, ask whether goals remain current, and not invent memories or repeat notes needlessly. Normal four moods and XP contract are unchanged. Successful selected request adds only `memoryContext:"shared"` (no echoed notebook data in metadata); the model may refer to the notes in its output. No durable memory, new provider, model call solely for memory, or XP writes. Revocation cannot recall data already dispatched; configured provider policies may permit retention. User notes, IDs and provider payloads are never logged. 

Lita local `node --test tests/integration/nuby-reflection.test.mjs` 13/13 on Node 24 with synthetic transport/auth/model; new cases cover off-by-default, malformed consent/refs, exact mask and owner-token, no ID/revision in provider, revoked/stale/denied and extra-field fail-closed. Full CI/deployed integration pending. Initial preview caught the older TypeScript DOM typings for AbortSignal.any; replaced with a compatible bounded signal helper and added cancellation transport coverage. Roll out Lita backend before LTC, flags OFF in production until approval; see [LTC memory gate](https://github.com/franciscofunes/lleva-tus-cuentas/blob/main/docs/nuby-memory.md). No environment, Firebase rules or production changes in this PR.

## N5.5c — optional communication style

The optional `personality: {consent:true, style:'gentle'|'explorer'|'practical'}` request value is an explicit communication preference, never a psychological assessment or profile. Exact keys and a fixed enum are enforced before provider work. The server maps the style to bounded static instructions; it does not persist it, add reads, include identifiers, alter the four-mood reply, change XP, or call an additional provider. Standard requests omit the field and retain their previous semantics. Safety and voluntary context rules take priority. Memory selection remains separately gated. Deploy server support first; no manual production/model acceptance is claimed.
