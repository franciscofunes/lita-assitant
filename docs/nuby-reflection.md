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
