# MCP staging isolation and deployment gate (6.2b.4)

The disposable Hydra CI lab passed, but that lab uses simulated Firebase identity and Firestore. This runbook prepares a separate hosted test environment; it does not provision anything or enable production. Do not reuse real account data or credentials.

## 1. Separate Firebase project

Create a disposable Firebase project whose ID contains staging (e.g. ltc-mcp-staging-<unique-suffix>). Enable Authentication and Firestore in Native mode. Create only synthetic users A and B and their synthetic USD/ARS positions. Use the default database for fixtures. Create a separate named Firestore database mcp-consent-staging for grants. Verify pricing/Blaze requirements for a named database before creating it. Never copy the production database. The actual production ID and origins are explicitly blocked by the runtime gate.

Deploy appropriate owner-only fixture rules in the default database and deny all client access in the authorization database (a complete rules file for that database only):

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} { allow read, write: if false; }
  }
}
```

The authorization writer needs get/create/update on the named database only; the reader needs get on that database and get/list on the default database. Prefer database-specific IAM conditions and separate service accounts. Google IAM bypasses Firestore Security Rules; verify actual access with both accounts, not only the console's display. Ensure writer cannot access or write the default database and neither account can write financial fixtures. If the required isolation or database configuration is unavailable, stop rather than fall back to the default database. Keep key credentials outside source control; no production credentials, no Editor/Owner grants. See [Firestore database management](https://firebase.google.com/docs/firestore/manage-databases) and [Firestore IAM](https://cloud.google.com/firestore/docs/security/iam).

## 2. Stable preview branches and origins

After merging the paired PRs, create a protected, reviewed branch mcp-staging in each repository. Assign stable distinct HTTPS preview aliases on Vercel; configure the following variables **only** for that branch's Preview deployments. Enable the Vercel system environment variables; the backend requires VERCEL_ENV=preview and VERCEL_GIT_COMMIT_REF=mcp-staging. Do not change the production environment. A preview protected by Vercel authentication may prevent third-party client discovery or OAuth callback; resolve this only for the isolated staging endpoint, never by exposing the production project or distributing bypass secrets to external clients.

Lita server variables (placeholders, not valid credentials):

| Variable | Staging value |
| --- | --- |
| LTC_MCP_STAGING_ONLY | true |
| FIREBASE_PROJECT_ID / LTC_MCP_STAGING_FIREBASE_PROJECT | same isolated Firebase project ID |
| LTC_MCP_STAGING_LITA_ORIGIN | exact HTTPS Lita preview origin |
| LTC_MCP_STAGING_LTC_ORIGIN | exact HTTPS LTC preview origin |
| LTC_MCP_RESOURCE | Lita preview origin + /api/ltc/mcp |
| LTC_MCP_CONSENT_ORIGINS / LTC_MCP_ORY_LTC_ORIGIN | exact LTC preview origin |
| LTC_MCP_CONSENT_DATABASE | mcp-consent-staging |
| LTC_MCP_PROVIDER | ory |
| LTC_MCP_ENABLED / LTC_MCP_CONSENT_ENABLED / LTC_MCP_ORY_ENABLED | false initially |
| LTC_MCP_READ_SERVICE_ACCOUNT_JSON | dedicated fixture reader secret |
| LTC_MCP_CONSENT_SERVICE_ACCOUNT_JSON | dedicated isolated grant writer secret |

Configure Ory issuer, introspection and admin variables as described in [remote MCP guide](ltc-mcp-remote.md). Use a separate Ory development project/issuer or protected HTTPS Hydra environment, a manually registered test client and exact callback; the OSS lab's audience-only behavior does not prove RFC 8707 support. Verify actual resource-indicator behavior before onboarding external MCP clients. Do not assume managed production plans are free.

LTC build variables: set the existing REACT_APP_* Firebase configuration to the isolated project, REACT_APP_MCP_STAGING_FIREBASE_PROJECT to the same project ID and REACT_APP_MCP_STAGING_LITA_ORIGIN / REACT_APP_MCP_STAGING_LTC_ORIGIN to the exact preview origins. Add the LTC preview origin to Firebase authorized domains and configure the issuer login/consent URLs to LTC preview /integraciones/autorizar. Do not use unrelated Lita features in the fixture build: MCP routing is isolated, other endpoints are not part of this staging work.

## 3. Acceptance checks before external access

- With all flags false, MCP metadata and POST must return 404; production must remain unavailable even if a remote flag is set accidentally (staging gate rejects production).
- Confirm preview settings and credential scope, then enable only the isolated preview flags. Unauthenticated POST must return 401, incorrect Origin 403, correct metadata resource/audience. Confirm no secrets or PII appear in logs.
- Use user A/B synthetic Firebase logins, authorize distinct scopes and perform real code exchange via Ory, then call both MCP tools. Confirm per-owner isolation, field masking, UID/path rejection, revocation and changed generation, invalid token, invalid audience, wrong verifier and expiry. Check that no financial writes are possible.
- Configure durable distributed quotas and enforce them before external testing; existing warm-instance limiter is not a global protection. Keep staging limited to a controlled test client until those checks pass.
- Do not promote preview to production. Production activation needs a separate reviewed change to the hard staging gate, real client interoperability, production security review and an explicit decision.

No provisioning, billing, secret changes, IAM/rules deployment, real client connection or live staging QA was performed by this PR. If any of these gates fails, set all feature flags false in the preview and redeploy; remove fixture credentials and delete only the explicitly designated disposable environment when finished.

[Vercel branch-specific variables](https://vercel.com/docs/environment-variables/manage-across-environments) · [Ory OAuth custom consent](https://www.ory.com/docs/oauth2-oidc/custom-login-consent/flow).

## 4. Distributed quota database (6.2b.5)

Remote POST handlers now require a third, staging-only named database `mcp-rate-staging`. It must have deny-all client rules and a dedicated quota service account restricted by database-level IAM to get/create/update quota documents. Verify the account cannot read or write the financial default database or the consent database. Do not reuse the consent, financial reader, or notification service account. The code rejects identical credential emails where configured, but real IAM isolation must still be tested. Provisioning another named database and TTL may require billing; review quotas and costs before creating it. No Redis subscription is required.

Preview-only variables:

| Variable | Required value |
| --- | --- |
| LTC_MCP_RATE_DATABASE | mcp-rate-staging |
| LTC_MCP_RATE_SERVICE_ACCOUNT_JSON | dedicated quota writer credential for the fixture project |
| LTC_MCP_RATE_HMAC_KEY | random 32-byte secret encoded as 64 lowercase hex characters |

Generate the secret locally with `openssl rand -hex 32` and enter it directly in the protected preview environment. Do not print or share it in chat/logs. Keep it stable across deployments; rotating it changes bucket keys and resets the current counters. Never reuse production credentials. Add a Firestore TTL policy for collection group `ltcMcpRate`, field `expiresAt`, in the quota database only. TTL cleanup is asynchronous and billable where applicable; it does not determine whether a quota window is active. Counters expire seven days after their last counted minute. Only pseudonymous HMAC document IDs, window, count and expiry are stored. No bearer token, client IP, raw UID, challenge, scope or financial value is persisted.

### Fixed UTC-minute staging budgets

| Bucket | Requests/minute |
| --- | ---: |
| MCP POST, globally before introspection | 60 |
| Consent POST, globally before Firebase verification | 30 |
| Ory POST, globally before Firebase verification | 30 |
| MCP requests per verified owner (all registered clients combined) | 30 |
| Financial tool calls per verified owner | 10 |
| Consent list per verified owner | 15 |
| Consent authorize per verified owner | 5 |
| Consent revoke per verified owner | 15 |
| Ory login/consent requests per verified owner | 20 |

Every counted request consumes its budget before performing the corresponding work; failed or rejected requests are not refunded. HTTP 429 includes Retry-After in seconds. Missing/malformed storage, missing credentials, ambiguous writes or exhausted CAS retries fail closed with HTTP 503. Fixed-window boundaries can allow two bursts across adjacent minutes. Firestore's atomic updateTime/exists preconditions prevent lost updates across Vercel instances. Four bounded retries address explicit conflicts, not unknown commit outcomes. There is no process-local fallback. Ory and consent browsers can read Retry-After via CORS. Metadata discovery, OPTIONS and unsupported GET/DELETE are not counted, and return no portfolio data.

The pre-authentication budgets deliberately use fixed global keys instead of untrusted IP or token values, avoiding arbitrary document creation. A hostile caller can nevertheless exhaust the shared budget and temporarily block other users, including revocation; keep staging private/controlled, enforce Vercel or upstream WAF limits before the function, and use the existing emergency disable flags or upstream token revocation if the UI is unavailable. The limiter itself still consumes Google OAuth and Firestore calls; it is not a DDoS/cost shield. No public access or production activation is approved by these changes. Before onboarding, test a real quota database with concurrent requests across separate instances, validate TTL and IAM isolation, and confirm upstream throttling and emergency revocation. The CI tests use simulated Firestore preconditions, not actual deployed infrastructure.

References: [Firestore conditional patch](https://cloud.google.com/firestore/docs/reference/rest/v1/projects.databases.documents/patch), [Firestore TTL](https://firebase.google.com/docs/firestore/ttl).
