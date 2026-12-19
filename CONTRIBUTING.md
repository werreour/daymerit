# Contributing to Daymerit

Daymerit is maintainer-led. We welcome bug fixes, usability and accessibility improvements, translations and clearer documentation. For a substantial change, open a discussion or an issue first. Describe the problem, who encounters it and how to reproduce it. Maintainers set product direction and decide what to merge.

Use the [private reporting instructions](SECURITY.md) for security issues.

## Try a change locally

Use Node.js 24.20 or newer and Git LFS. From a full checkout, run these commands.

```bash
git lfs install --skip-repo
git lfs pull
npm ci
npx playwright install chromium
npm run dev:demo
```

Open [the calendar](http://127.0.0.1:8767/) or [the public site](http://127.0.0.1:8768/). The demo uses an isolated database and simulated integrations. [Local development](docs/self-hosting/local-development.md) lists the synthetic sign-ins. Restarting resets the data. Use invented examples in tests and screenshots. Keep credentials, recordings and real account data out of patches.

## Check the behavior you changed

Start with the smallest relevant suite. For example, these commands exercise request boundaries and mobile navigation.

```bash
npm test -- tests/api/route-boundaries.test.ts
npm run test:e2e -- tests/e2e/modal-navigation.spec.ts --project=mobile
```

Run `npm run quality` and `npm run scan:publication` before submitting. For documentation changes, run `npm ci --prefix docs-site`, `npm run docs:check` and `npm run docs:build`. See [testing and CI](docs/contributing/testing-and-ci.md) for prerequisites and Git hooks.

## Open a pull request

Describe the behavior before and after the change, how you verified it and any remaining gaps. Explain the rollout and recovery path for database or protocol changes. Include desktop and mobile examples for visual changes.

The owner reviews the exact commit before starting **Quality** with the PR number and full head SHA. A new push requires another approval. PR checks run without deployment secrets. Keep untrusted code out of privileged jobs. Maintainers arrange the required AI reviews at no cost to contributors. Maintainers also decide when to update dependencies and pinned actions manually.
