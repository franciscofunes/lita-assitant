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
