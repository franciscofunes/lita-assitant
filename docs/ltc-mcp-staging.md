# MCP staging isolation and deployment gate (6.4c.2)

The disposable Hydra CI lab passed, but that lab uses simulated Firebase identity and Firestore. This runbook prepares a separate hosted test environment; it does not provision anything or enable production. Do not reuse real account data or credentials.

## Roadmap status

| Phase | Evidence / status |
| --- | --- |
| 6.4a hosted OAuth browser acceptance runner | Merged; local callback, mocked HTTPS and CI passed; deployed OAuth not yet tested |
| 6.4b Spark-compatible project separation | Merged; mocked IAM/token/storage and CI passed; three real projects not yet provisioned |
| 6.4c.1 read-only cloud preflight | Merged; live execution requires authenticated operator and three isolated projects |
| 6.4c.2 provisioning and IAM write-denial verification | Probe implemented; actual provisioning/live run blocked pending authenticated account, project slots, no billing, inherited IAM, rules and fixtures |
| 6.4c.3 isolated Ory + preview acceptance | Pending; confirm free developer plan supports required custom flow and actual RFC 8707, stable origins, protection and disabled smoke |
| 6.4d real hosted OAuth and third-party client tests | Pending; two-owner scope, revocation, provider negatives and quota concurrency |
| Production remote activation | Blocked by hard staging gate and separate security/review decision |

## 1. Three isolated Spark-capable Firebase projects (6.4b)

Phase 6.4b supersedes the earlier one-project/three-named-database design. Firestore permits only one free database per project; additional databases and TTL deletes require billing. Use purpose-specific isolation boundaries, not quota sharding. Do not link billing, exceed existing project-creation quotas, or create additional projects to increase throughput. Check your account's available project slots and that each project remains on Spark/no Cloud Billing before creating any resources; if any prerequisite cannot be satisfied, stop. This code change does not create projects or certify a zero-cost live deployment. Ory HTTPS hosting, Vercel protection and any other service plan still require independent verification.

Choose three different disposable project IDs containing staging and never reuse production projects (examples only):

| Project | Its only database | Purpose |
| --- | --- | --- |
| ltc-staging-fixture | (default) | Firebase Auth accounts A/B, synthetic portfolio positions/snapshots |
| ltc-staging-consent | (default) | OAuth grants; no financial records |
| ltc-staging-rate | (default) | Fixed quota counters; no financial records |

Enable Firebase Authentication and Firestore Native mode in the financial fixture project only as needed; create two synthetic accounts with distinct Firebase UIDs. The consent and quota projects only need Firestore and their service accounts. Do not enable client authentication, copy production data, or migrate existing consent records into these projects. The runtime rejects the previous named-database environment variables instead of silently falling back to production or a shared database.

Deploy owner-only client rules for the synthetic financial fixture project; deny all clients in the consent and quota projects. These complete rules are **only** for the latter two projects:

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /{document=**} { allow read, write: if false; }
  }
}
```

Create four different service accounts with least-privilege roles scoped to their own isolated project. The portfolio reader must not be an owner/editor and must not have writes.

| Principal | Project | Required entity access |
| --- | --- | --- |
| Portfolio reader | fixture | get, list (no writes) |
| Consent reader | consent | get only |
| Consent writer | consent | get, create, update (no delete) |
| Quota writer | rate | get, create, update (no delete) |

Use project-local custom roles or the narrowest supported IAM permissions; verify the actual REST operations and deny all unnecessary permissions. No cross-project grants, inherited broad grants, service account impersonation, default Firebase Admin credentials, or notification credentials. Google IAM server access bypasses Firestore Security Rules. Verify access with each principal, including the negative matrix: all other projects denied, portfolio and consent readers cannot create/update/delete, and writers cannot change financial records. Use disposable test records only for explicit permission probes; an unexpected write or cross-project success blocks activation. Keep secrets outside source control. Runtime validates the four key JSON project IDs and exact distinct service-account email domains; this is a guard against misconfiguration, not proof of IAM.

[Firestore free quota](https://firebase.google.com/docs/firestore/quotas) · [Firebase project limits](https://firebase.google.com/docs/projects/learn-more) · [Firestore IAM](https://cloud.google.com/firestore/docs/security/iam)

## 2. Stable preview branches and origins

After merging the paired PRs, create a protected, reviewed branch mcp-staging in each repository. Assign stable distinct HTTPS preview aliases on Vercel; configure the following variables **only** for that branch's Preview deployments. Enable the Vercel system environment variables; the backend requires VERCEL_ENV=preview and VERCEL_GIT_COMMIT_REF=mcp-staging. Do not change the production environment. A preview protected by Vercel authentication may prevent third-party client discovery or OAuth callback; resolve this only for the isolated staging endpoint, never by exposing the production project or distributing bypass secrets to external clients.

Lita server variables (placeholders, not valid credentials):

| Variable | Staging value |
| --- | --- |
| LTC_MCP_STAGING_ONLY | true |
| LTC_MCP_STAGING_STORAGE | split-projects |
| FIREBASE_PROJECT_ID / LTC_MCP_STAGING_FIREBASE_PROJECT | isolated financial/auth fixture project ID |
| LTC_MCP_STAGING_CONSENT_PROJECT | separate consent project ID |
| LTC_MCP_STAGING_RATE_PROJECT | separate quota project ID |
| LTC_MCP_STAGING_FIXTURE_UIDS | exactly two comma-separated synthetic Firebase UIDs A/B, no other users |
| LTC_MCP_ALLOWED_CLIENT_IDS | one registered public fixture client ID |
| LTC_MCP_STAGING_LITA_ORIGIN | exact HTTPS Lita preview origin |
| LTC_MCP_STAGING_LTC_ORIGIN | exact HTTPS LTC preview origin |
| LTC_MCP_RESOURCE | Lita preview origin + /api/ltc/mcp |
| LTC_MCP_CONSENT_ORIGINS / LTC_MCP_ORY_LTC_ORIGIN | exact LTC preview origin |
| LTC_MCP_PROVIDER | ory |
| LTC_MCP_ENABLED / LTC_MCP_CONSENT_ENABLED / LTC_MCP_ORY_ENABLED | false initially |
| LTC_MCP_READ_SERVICE_ACCOUNT_JSON | dedicated fixture reader secret |
| LTC_MCP_CONSENT_READ_SERVICE_ACCOUNT_JSON | separate read-only consent reader secret |
| LTC_MCP_CONSENT_SERVICE_ACCOUNT_JSON | dedicated isolated grant writer secret |

Remove LTC_MCP_CONSENT_DATABASE and LTC_MCP_RATE_DATABASE from the isolated preview completely (even empty values are rejected). The four service account keys must belong to their specified projects; consent reader/writer must be different. Only the two fixture UIDs and one client are accepted. Configure Ory issuer, introspection and admin variables as described in [remote MCP guide](ltc-mcp-remote.md). Ory advertises a free Developer project with OAuth authorization-code capability. Verify custom login/consent and protection limits in the actual account before choosing it. Use a separate Ory development project/issuer or protected HTTPS Hydra environment, a manually registered test client and exact callback; the pinned OSS lab's audience-only behavior does not prove RFC 8707 support. Newer Ory deployments document a resource-indicators feature flag; enable it only in the isolated development project and test the exact behavior. Do not replace the pinned lab with an unverified image tag. Verify actual resource-indicator behavior before onboarding external MCP clients. Do not assume managed production plans are free.

LTC build variables: set the existing REACT_APP_* Firebase configuration to the isolated project, REACT_APP_MCP_STAGING_FIREBASE_PROJECT to the same project ID and REACT_APP_MCP_STAGING_LITA_ORIGIN / REACT_APP_MCP_STAGING_LTC_ORIGIN to the exact preview origins. Add the LTC preview origin to Firebase authorized domains and configure the issuer login/consent URLs to LTC preview /integraciones/autorizar. Do not use unrelated Lita features in the fixture build: MCP routing is isolated, other endpoints are not part of this staging work.

## 3. Acceptance checks before external access

- With all flags false, MCP metadata and POST must return 404; production must remain unavailable even if a remote flag is set accidentally (staging gate rejects production).
- Confirm preview settings and credential scope, then enable only the isolated preview flags. Unauthenticated POST must return 401, incorrect Origin 403, correct metadata resource/audience. Confirm no secrets or PII appear in logs.
- Use user A/B synthetic Firebase logins, authorize distinct scopes and perform real code exchange via Ory, then call both MCP tools. Confirm per-owner isolation, field masking, UID/path rejection, revocation and changed generation, invalid token, invalid audience, wrong verifier and expiry. Check that no financial writes are possible.
- Verify persistent distributed quotas before external testing; no warm-instance fallback is allowed. Keep staging limited to a controlled test client until those checks pass.
- Do not promote preview to production. Production activation needs a separate reviewed change to the hard staging gate, real client interoperability, production security review and an explicit decision.

The runbook and runtime changes do not provision projects, enable billing, change secrets, deploy IAM/rules, or complete real client/live staging QA. If any of these gates fails, set all feature flags false in the preview and redeploy; remove fixture credentials and delete only the explicitly designated disposable environment when finished.

[Vercel branch-specific variables](https://vercel.com/docs/environment-variables/manage-across-environments) · [Ory OAuth custom consent](https://www.ory.com/docs/oauth2-oidc/custom-login-consent/flow).

## 4. Distributed quota database (6.2b.5)

Remote POST handlers require the third isolated project's default database and dedicated quota writer. Use deny-all client rules and project-only IAM as specified above. Do not configure a paid TTL policy. This phase retains fixed UTC-minute compare-and-set accounting; it does not relax request quotas.

Preview-only variables (in addition to section 2):

| Variable | Required value |
| --- | --- |
| LTC_MCP_RATE_SERVICE_ACCOUNT_JSON | dedicated quota writer credential for the quota project |
| LTC_MCP_RATE_HMAC_KEY | random 32-byte secret encoded as 64 lowercase hex characters |

Generate the secret locally with `openssl rand -hex 32` and enter it directly in the protected preview environment. Do not print or share it in chat/logs. Keep it stable across deployments; rotating it resets current counters and creates a new generation of keys. With a stable key and the two explicit fixture UIDs, there are at most 15 active counter document keys (three shared entry buckets plus six owner buckets per fixture). The same documents are reused every minute. The stored expiresAt is diagnostic metadata only; no TTL policy or automatic deletion is required. No bearer token, client IP, raw UID, challenge, scope or financial value is persisted. If rotating the fixture accounts/key, disable the preview first and clean up old test records using administrator tooling only after review. Do not give the runtime delete permission. Dispose of the explicitly dedicated projects after the test.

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

The pre-authentication budgets deliberately use fixed global keys instead of untrusted IP or token values, avoiding arbitrary document creation. A hostile caller can nevertheless exhaust the shared budget and temporarily block other users, including revocation; keep staging private/controlled, enforce Vercel or upstream WAF limits before the function, and use the existing emergency disable flags or upstream token revocation if the UI is unavailable. The limiter itself still consumes Google OAuth and Firestore calls; it is not a DDoS/cost shield. No public access or production activation is approved by these changes. Before onboarding, test a real quota database with concurrent requests across separate instances, validate counter reuse and IAM isolation, and confirm upstream throttling and emergency revocation. The CI tests use simulated Firestore preconditions, not actual deployed infrastructure.

References: [Firestore conditional patch](https://cloud.google.com/firestore/docs/reference/rest/v1/projects.databases.documents/patch), [Firestore free quota](https://firebase.google.com/docs/firestore/quotas).

## 5. Hosted HTTPS smoke runner (6.2b.6)

The new local runner requires Node 24 and no new dependencies. It never creates Firebase projects, changes IAM, enables flags or writes portfolio data. It accepts only exact HTTPS staging origins (hostnames must contain a staging label), a separate Firebase project ID containing staging, and an explicit synthetic-only acknowledgement for authenticated checks. It never follows redirects or sends tokens to the issuer or the LTC frontend. Use a controlled staging deployment with upstream WAF and appropriate access protection before testing. If Vercel authentication blocks the API, arrange a test-only access policy before running; do not weaken production protection or share bypass secrets with assistants.

Set these non-secret values in a local shell, replacing placeholders with the actual isolated fixture values:

```sh
export LTC_SMOKE_LITA_ORIGIN=https://lita-mcp-staging.example
export LTC_SMOKE_LTC_ORIGIN=https://ltc-mcp-staging.example
export LTC_SMOKE_FIREBASE_PROJECT=ltc-staging-fixture
node scripts/mcp-hosted-smoke.mjs disabled
```

The disabled mode requires no credentials and verifies that metadata, MCP POST and consent POST are inaccessible (404). After the separately reviewed preview setup and flags are enabled, create two synthetic users with exactly one position each: A has USD 101.25, B has ARS 202.50 and name MCP synthetic B, institution Fixture institution. A grants portfolio:read + portfolio:amounts, B grants portfolio:read + portfolio:names to the same registered test client. Obtain Firebase ID tokens for each fixture user and separate OAuth access tokens through the existing consent flow. Supply four short-lived credentials via local environment variables LTC_SMOKE_FIREBASE_A, LTC_SMOKE_FIREBASE_B, LTC_SMOKE_OAUTH_A, LTC_SMOKE_OAUTH_B. Do not commit them, put them in a shell history, paste them into chat, or run secret-bearing tests on PR workflows. Set LTC_SMOKE_SYNTHETIC_ONLY=yes, LTC_SMOKE_ISSUER to the exact discovery issuer including its slash if applicable, and LTC_SMOKE_CLIENT_ID to the registered fixture client ID.

```sh
node scripts/mcp-hosted-smoke.mjs enabled
# Optional: explicitly revoke only fixture A's consent, then verify A's
# token is denied and B remains unaffected. Reauthorize A before repeating.
LTC_SMOKE_ALLOW_REVOKE=yes node scripts/mcp-hosted-smoke.mjs revoke
unset LTC_SMOKE_FIREBASE_A LTC_SMOKE_FIREBASE_B LTC_SMOKE_OAUTH_A LTC_SMOKE_OAUTH_B
```

Reports contain static check names and statuses only. The enabled runner verifies resource metadata, missing/invalid tokens, origin rejection, both authenticated consents, initialization and read-only tool discovery, exact synthetic balances/names by scope, native currency summaries, field allowlist, and rejection of arbitrary UID. Revocation is opt-in. Local JWT claim decoding is only a safety guard; server authentication is what validates signatures. This runner does not itself perform the browser OAuth code exchange, provision services, verify IAM, load-test the rate limit, or support protected-preview bypass credentials. Those are separate acceptance steps. Automated PR tests use mock HTTP responses and do not require secrets. A passing mock runner test is not a passing hosted smoke test.

Cost gate: each purpose-specific project stays on Spark, uses one default database and no TTL policy. Fixed-minute rate limits are not daily free-tier limits: monitor the three projects' usage, run only the controlled fixture tests, and stop/disable before quotas are exhausted. A quota failure must fail closed, never trigger billing or a fallback. Verify the available upstream/Vercel protection and Ory hosting plan independently; if a paid plan or insufficient project slots are required, stop. No cloud resources or billing changes are performed by this script.


## 6. Phase 6.4a — hosted browser OAuth acceptance

This is the next acceptance step, **not provisioning or a production release**. The previous runner required manually obtained OAuth access tokens. The new dependency-free Node 24 runner performs protected-resource discovery, finds the expected Ory authorization server, checks its exact issuer/authorization/token endpoints and advertised S256 support, and obtains two tokens with actual authorization-code exchanges. It sends the RFC 8707 `resource` parameter in both requests, without falling back to the legacy `audience` parameter.

Prerequisites: complete sections 1–4, including verification of Spark/project limits, isolated credentials, stable preview origins, upstream limits and disabled-mode smoke verification. Register one **public** fixture OAuth client (no client secret, authorization-code grant, no refresh grant), allow the three baseline scopes as applicable (`portfolio:read`, `portfolio:amounts`, `portfolio:names`; no history is requested here), set the exact permitted resource and register the exact loopback callback `http://127.0.0.1:16275/callback`. The port must be free on the desktop running the runner. Pre-authorize the same fixture client in LTC separately as fixture A and B using the exact grants in section 5; the existing bridge requires that consent record before approving the issuer consent challenge. Do not use a real account. Use a fresh browser session and verify the issuer and LTC staging origins before entering fixture credentials.

From a trusted local checkout on macOS/Linux with a desktop browser:

- Set the non-secret staging origins, Firebase project, exact root issuer (including trailing slash if advertised), and client ID from section 5.
- Provide the two freshly issued synthetic Firebase ID tokens (A and B) via the local environment as in section 5. No OAuth access tokens or client secret are needed. Use a private terminal; never put secrets in shell history or paste them into a chat, CI job, or issue.
- Ensure the fixture enables only the isolated preview flags and the disabled-mode check has passed before activation.
- Run:

```sh
LTC_SMOKE_SYNTHETIC_ONLY=yes LTC_SMOKE_BROWSER_OAUTH=yes node scripts/mcp-browser-oauth.mjs
```

The runner binds only to 127.0.0.1, starts one browser authorization at a time, generates independent random state and PKCE verifiers, times out after five minutes per callback, validates the callback and exchanges its code only at the expected issuer. The browser opens through the OS without printing the authorization URL. Complete fixture A's login/consent promptly. **Sign out of LTC staging and sign in as fixture B** for the second flow (issuer `prompt=login` alone does not reset a Firebase browser session). The opposite grants and fixture-specific data are validated by the existing hosted smoke checks. Fresh Firebase fixture tokens are required when those checks run; if they expire or are too old, restart with newly issued fixture tokens.

For explicit fixture-only revocation after the other checks, use:

```sh
LTC_SMOKE_SYNTHETIC_ONLY=yes LTC_SMOKE_BROWSER_OAUTH=yes LTC_SMOKE_ALLOW_REVOKE=yes node scripts/mcp-browser-oauth.mjs revoke
```

This revokes fixture A's stored consent and verifies its token is denied while fixture B remains authorized. Reauthorize A before repeating. The runner never prints codes, tokens, raw responses, financial payloads or callback URLs, and never saves credentials to disk; the browser/OS may retain navigation history or session data, so close the browser fixture session and remove the tokens from the local environment afterward. No token is sent to any host discovered from untrusted metadata; redirects in programmatic requests are rejected, and the Firebase tokens are used only by the existing exact Lita consent endpoint.

CI tests exercise the real loopback listener using an injected synthetic browser callback and mock HTTPS transport, covering issuer pinning, resource parameters in both exchanges, fresh PKCE, state/issuer/duplicate callback rejection, timeout and denial, refusal of unexpected refresh tokens/scopes, and the existing smoke contract. Passing CI is not evidence of a live hosted issuer/Firebase connection. A successful hosted run demonstrates one preregistered public client can use the resource-bearing flow; it does not prove a provider rejects every wrong-resource request (particularly if the provider assigns a default audience), registration support for third-party clients, real quota concurrency/IAM isolation, or ChatGPT/Codex/Claude cloud interoperability. Wrong-verifier/code-replay and wrong-audience checks remain in the local Hydra lab; verify those negative cases with the actual hosted provider before external onboarding. Production remains hard-disabled.

References: [MCP authorization 2025-11-25](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization), [RFC 8707](https://www.rfc-editor.org/rfc/rfc8707.html), [RFC 8252](https://www.rfc-editor.org/rfc/rfc8252.html).


## 7. Phase 6.4c.1 — live, read-only staging preflight

Use this before any preview flags are enabled. It is a local operator tool and does **not** create projects, enable billing/APIs, grant roles, change rules, seed documents, deploy or perform financial writes. The checked-in tests mock Google Cloud commands and HTTP; actual cloud execution requires a locally authenticated Google Cloud CLI and the four staging service-account credentials.

1. Confirm three available Firebase project slots in the Google account and create only the three intended Spark/no-billing projects from section 1. Stop if you are prompted for billing or a paid plan. Do not modify existing production projects.
2. Create exactly one standard Native default database in each, with no TTL policies. Establish rules, roles and synthetic fixture users from sections 1–2. Each of the four accounts must have a single, unconditional, project-local custom IAM role whose permission set is exactly the entity permissions specified in section 1. The roles use the permission names `datastore.entities.get`, `datastore.entities.list`, `datastore.entities.create`, `datastore.entities.update` as applicable. Do not use predefined owner/editor roles or cross-project grants. Verify permissions required by the actual Google API; if the narrow role does not work, investigate rather than broadening it automatically.
3. In each of the three projects' default databases, create an administrative disposable sentinel document at `ltcMcpPreflight/probe` with only one string field `marker` = `ltc-mcp-staging-preflight-v1`. Keep this collection limited to that one sentinel. No real financial values, accounts or permissions are stored there. Client rules must not allow access to the sentinel.
4. Authenticate the Google Cloud CLI locally using the intended account with read access to the projects, billing metadata, database/TTL metadata, IAM policy and custom role descriptions. Inspect the selected account before running the script. It invokes fixed, project-scoped read-only commands and does not initiate sign-in or ask for additional permissions. No live credentials on CI; no keys or operator tokens in this repository, chat, command history or artifacts.
5. Supply the four dedicated service-account JSON values privately in the local environment (same variable names as section 2 and section 4). Supply only the actual staging project IDs, the two synthetic UIDs and the explicitly false activation flags. The following placeholders must be replaced with the actual isolated values:

```sh
export LTC_MCP_STAGING_ONLY=true
export LTC_MCP_STAGING_STORAGE=split-projects
export FIREBASE_PROJECT_ID=ltc-staging-fixture
export LTC_MCP_STAGING_FIREBASE_PROJECT="$FIREBASE_PROJECT_ID"
export LTC_MCP_STAGING_CONSENT_PROJECT=ltc-staging-consent
export LTC_MCP_STAGING_RATE_PROJECT=ltc-staging-rate
export LTC_MCP_STAGING_FIXTURE_UIDS=fixture-a,fixture-b
export LTC_MCP_ENABLED=false LTC_MCP_CONSENT_ENABLED=false LTC_MCP_ORY_ENABLED=false
LTC_MCP_PREFLIGHT_ACK=yes node scripts/mcp-staging-preflight.mjs
```

Do not set the legacy database variables even to empty values. The runner checks each project's active state, no associated billing account, exactly one Native standard default database and absence of TTL configuration. It inspects the direct project IAM policy and custom roles for the four service-account principals, rejecting shared, cross-project, broader or conditional bindings. It then mints each account's short-lived datastore token and reads only the synthetic sentinel. Own-project GET must succeed and match the marker; cross-project GET must return HTTP 403 (404 is not proof of denial). Only the portfolio reader may list its own sentinel collection. Responses, project/account IDs, token values, CLI stdout/stderr and credentials are not printed. It fails closed if any check is ambiguous.

Limits of this check: direct IAM binding inspection cannot prove inherited/group/conditional policies elsewhere, nor does a successful GET prove write denial or exact effective permissions. No writes are attempted, including writes to financial collections. Before activation, separately review effective inherited IAM and explicitly verify positive create/update for the consent and quota writers and negative create/update/delete for the readers and cross-project principals on dedicated disposable test records only. Inspect client rules, real fixture data, project/plan usage and upstream protection. The preflight is a point-in-time check; repeat after IAM or billing changes and before activating. It is not a substitute for real hosted OAuth, resource-indicator negative tests or production review.

Ory provider selection: the vendor advertises a free Developer plan and OAuth authorization-code support; this is **not** evidence that a particular account/project supports the required custom consent bridge. Confirm it supports exact login/consent URLs, the protected admin/introspection APIs, public client registration, and resource indicators before setting any flag true. If any feature needs a paid plan, stop rather than upgrading automatically or relaxing validation. The existing local pinned Hydra integration remains the zero-cost code-flow lab, not hosted acceptance.

References: [gcloud billing projects describe](https://cloud.google.com/sdk/gcloud/reference/billing/projects/describe), [Firestore database listing](https://cloud.google.com/sdk/gcloud/reference/firestore/databases/list), [Firestore TTL listing](https://cloud.google.com/sdk/gcloud/reference/firestore/fields/ttls/list), [Cloud Billing API](https://cloud.google.com/billing/docs/reference/rest/v1/ProjectBillingInfo), [Ory Network developer projects](https://www.ory.com/docs/network/getting-started), [Ory resource indicator contract](https://www.ory.com/docs/reference/openapi/o-auth-2-authorize).


## 8. Phase 6.4c.2 — live, disposable IAM write verification

Provisioning and the actual live probe remain pending authenticated Google account access and available free project slots. Do not assume a successful CI run proves effective permissions or authorizes activation.

After completing sections 1 and 7, have the authorized staging operator review effective inherited IAM and client rules, then create exactly one **disposable** document at the fixed path `ltcMcpIamProbe/guard` in each of the three default databases. Set only the string field `marker` to `ltc-mcp-iam-probe-v1`. This collection must be reserved exclusively for this probe and contain no real data, no business records, no document subcollections and no client-accessible rules. These are separate from the read-only preflight sentinel.

From the same trusted local environment as section 7, with all feature flags still explicitly false and all four dedicated credentials already supplied privately, run:

```sh
LTC_MCP_PREFLIGHT_ACK=yes LTC_MCP_IAM_WRITE_ACK=yes node scripts/mcp-staging-iam-writes.mjs
```

This explicit acknowledgement authorizes actual create/update/delete **attempts** on disposable fixtures only. The command reruns the entire read-only preflight before any write and verifies each guard's exact name, marker-only contents and update timestamp. All attempted updates/deletes use an exact last-update precondition; new documents use randomized IDs beginning with `iam-`. No user documents or financial collections are accessed. Stop immediately on any missing, malformed or non-disposable guard.

| Principal | Own project expected | Other two projects expected |
| --- | --- | --- |
| Portfolio reader | Create/update/delete denied | Create/update/delete denied |
| Consent reader | Create/update/delete denied | Create/update/delete denied |
| Consent writer | Create/update/read-back allowed; delete denied | Create/update/delete denied |
| Quota writer | Create/update/read-back allowed; delete denied | Create/update/delete denied |

The runner attempts all 32 expected denies first and requires exactly HTTP 403 on each; any success, 404, precondition failure, or other response is a failed gate. A successful unexpected write or deletion may change a disposable probe record; stop and investigate privileges, then reseed the fixture as necessary. Only after the negative matrix passes does it create and update one unique record in each writer's own project, read back its marker and finally verify that all three original guards remain unchanged. This performs at most four intended successful writes per run and never retries a write automatically; response loss may leave a disposable document. An authorized operator must inspect and clean up the probe-only `iam-*` documents after the run, using their own administrative access; never grant delete access to the four app accounts for cleanup. Do not enable billing or TTL.

Tests mock Google REST and gcloud while exercising the actual permission matrix, ordering, preflight, explicit acknowledgement, guard validation, preconditions, denied writer, unexpected access and read-back checks. A live pass is point-in-time evidence for these exact roles and operations; it is not proof of every effective IAM permission, group inheritance, client rule, concurrent quota behavior, provider capability, or live OAuth. Do not activate any feature until the other roadmap gates pass.

References: [Firestore createDocument](https://docs.cloud.google.com/firestore/docs/reference/rest/v1/projects.databases.documents/createDocument), [Firestore patch](https://docs.cloud.google.com/firestore/docs/reference/rest/v1/projects.databases.documents/patch), [Firestore delete](https://docs.cloud.google.com/firestore/docs/reference/rest/v1/projects.databases.documents/delete).
