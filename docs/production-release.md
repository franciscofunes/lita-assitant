# Production release verification

## Native deployment configuration (one-time dashboard action)

Use the existing Vercel project **lita**, not a new project. Open [project settings](https://vercel.com/francisco-funes-projects/lita/settings) and choose Environments → Production → Branch Tracking. Set the production branch to main; enable automatic production domain assignment/promotion if disabled. Keep Preview deployments enabled for feature branches. Confirm the Git repository is franciscofunes/lita-assitant. In Environment Variables, confirm Automatically expose System Environment Variables is enabled (the version endpoint reads only two documented non-secret system variables). Do not replace credentials, disable deployment protection, or disconnect/reconnect the Git integration as a workaround.

Official references: [Git integration](https://vercel.com/docs/git), [environments](https://vercel.com/docs/deployments/environments), [system variables](https://vercel.com/docs/environment-variables/system-environment-variables), [deployment checks](https://vercel.com/docs/deployment-checks). Where available, use native required deployment checks with the existing PR CI and protected main; verify support and configure in the dashboard rather than claiming a gate already exists.

## Verification after every merge

The native Git integration is responsible for building and releasing main. The new GitHub Actions workflow Verify Lita production release runs on every push to main and can also be dispatched manually from main. It cancels superseded verification runs and polls the real public domain at /api/version for up to ten minutes. Success means the full commit equals GITHUB_SHA and VERCEL_ENV is production. A ready Preview, stale production or missing metadata cannot pass. No Vercel token, paid AI requests, Firebase access, extra deployment pipeline or automatic promotion is needed. The workflow is a post-deployment assertion, not a pre-release gate and not an auto-deployer. GitHub notification behavior depends on account settings.

The endpoint returns only the validated full SHA and deployment environment, with no cache. The repository is public; no user data, configuration secrets or commit author metadata are exposed.

If the verification fails, check the actual deployment's target, branch tracking, auto-promotion, build logs and system variable exposure. For an urgent release use a new production deployment of the verified current main commit; do not promote an untested Preview with Preview environment configuration or change the domain manually. Re-run the verification from main. A later main push supersedes the previous check. The first merge of this PR requires the version endpoint to reach production before the workflow can pass.

Acceptance: observe a fresh reviewed main merge automatically produce a READY production deployment and serve the exact SHA, with the verification workflow green, without manual deployment. This acceptance remains pending until the one-time dashboard configuration is confirmed and a fresh merge is observed.
