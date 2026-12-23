---
title: Deploy with GitHub Actions
description: Choose a trusted branch, run Daymerit's Deploy workflow and check which commit and build reached Cloudflare.
---

Use **Actions → Deploy → Run workflow** in your repository to release the application. A push to `main` runs **Quality** and can publish the documentation. It leaves the Cloudflare application unchanged.

| What you want to do                     | Where to start                                                                                 |
| --------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Install Daymerit for the first time     | [Create your resources](../self-hosting/quickstart.md) and [configure GitHub](environments.md) |
| Try a trusted branch with live services | [Prepare preview](preview.md)                                                                  |
| Upgrade an existing installation        | [Check migrations and recovery readiness](production.md)                                       |
| Investigate an interrupted run          | [Find the last completed phase](recovery.md)                                                   |
| Update only this documentation site     | [Publish with GitHub Pages](github-pages.md)                                                   |

## Before you start

**Run workflow authorizes the release.** There is no second approval after the tests. Review the intended commit, migration files and destination before starting. Confirm the [target's settings](environments.md#check-the-inventory) first. A build can pass even when credentials are missing.

Only the repository owner can start this [workflow](https://github.com/werreour/daymerit/blob/main/.github/workflows/deploy.yml). It compares the GitHub login of both the actor and the initiating user to the repository owner. A personal fork works with its owner's login. An organization must adapt both the owner check in **target** and the **publish** job condition to a trusted maintainer before using Deploy. For Reset preview, adapt the owner check in its `reset` job as well. The `PR_CI_APPROVER` setting only affects Quality.

## Fill in the form

1. Open **Actions** in your repository, select **Deploy**, then **Run workflow**. The workflow must exist on the default branch. See [GitHub's manual workflow guide](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow).
2. Leave **Use workflow from** on `main`. This chooses the trusted release scripts.
3. In **Repository branch to release**, enter the branch containing the app you reviewed. Use its short name, such as `main` or `release/calendar`. The branch must be in this repository. A fork URL, tag or commit hash cannot select a commit directly.
4. Choose **Destination** and the Workers to publish. Check the production confirmation using the table below.
5. Read the selected branch and target back before pressing **Run workflow**. Open the new run to follow its progress.

| Destination  | Branch example     | `backup_ready`                                         | Effect                                                                     |
| ------------ | ------------------ | ------------------------------------------------------ | -------------------------------------------------------------------------- |
| `preview`    | `release/calendar` | Leave unchecked                                        | Only `app` and `all` clear preview application data on activation          |
| `production` | `main`             | Required for pending migrations, including an empty D1 | Applies production migrations and publishes the app to the configured host |

The default scope `all` releases the app, public site and dashboard in sequence on either target. `app` runs the calendar release and its migrations alone. `site` publishes only the public site, with its binding to an already deployed app. `stats` publishes only the selected target’s dashboard after checking that the shared database has all the migrations in the candidate. Neither standalone release resets data, migrates the app, registers commands or changes webhooks. For a data-only reset, use [Reset preview](preview.md#reset-data-without-deploying).

Only the **publish** job in Deploy may apply production migrations. The [production checklist](production.md) explains how to verify readiness using Cloudflare metadata and synthetic tests. Never copy user data.

The two branch controls serve different purposes. For example, to test `release/calendar` on preview, run the workflow **from `main`** with **`branch=release/calendar`** and **`target=preview`**. The publisher uses the configuration from the dispatch commit on `main`. The effective target configuration packaged from the application branch must match the configuration derived from that `main` commit exactly. Even a different `compatibility_date` can stop publication after tests pass. Merge configuration changes into `main` first and bring older branches up to date before releasing them.

## Follow the run

### 1. Target

GitHub resolves the branch once. The summary shows the pinned SHA, up to 100 recent commits and migration changes since the last recorded release for this target. The first run lists migrations in the checkout. A divergence warning links to a comparison. The summary appears after dispatch, so review the changes beforehand.

Later pushes to the selected branch do not change the pinned build. Use a new run for another commit. Runs for the same destination share a concurrency group. Wait for the active run to finish before starting a replacement.

### 2. Check

The **bundle** job checks out the pinned commit with Git LFS, builds the three Workers and their public assets once and packages them with the migrations and configuration. It scans the source, Git history and generated files before uploading the package, then records the artifact ID and a SHA-256 digest. The four **check** jobs run in parallel on separate runners. Each verifies the same package and uses the selected commit. They check that the public files match the package after testing.

| Job       | Work                                                                        |
| --------- | --------------------------------------------------------------------------- |
| `desktop` | Desktop Playwright project with an isolated test server                     |
| `mobile`  | Mobile Playwright project with its own test server                          |
| `unit`    | All Vitest suites, including API, database and tooling tests                |
| `other`   | Formatting, lint, types, configuration, architecture and Git history checks |

A failure leaves the other jobs running for diagnostics. Publication waits for all four jobs to succeed.

| Runner             | Automatic retries per failed test | Maximum attempts |
| ------------------ | --------------------------------- | ---------------- |
| Vitest             | 1                                 | 2                |
| Playwright desktop | 2                                 | 3                |
| Playwright mobile  | 2                                 | 3                |

Persistent failures stop the release. A passing retry permits publication. Open **Artifacts** and select the lane’s diagnostic archive (for example, `test-diagnostics-mobile`) when available to inspect the failed attempts. Diagnostics have seven-day retention. Treat retained traces as potentially public. Include only synthetic test data. Test retries never repeat migrations or uploads.

### 3. Publish

The publisher checks the previous release record again and verifies the package digest, target, SHA and configuration. It uses the tested bytes without rebuilding. The workflow passes deployment secrets only to the step that runs the publish helper.

For app releases the helper verifies the bot, database and all four queues before applying migrations. It also reports whether the xAI key lists [Voice permission](environments.md#voice-recognition). A warning here lets the release continue. After migrations, the helper uploads the Worker and assets, fetches `/version.json`, tests the Telegram endpoint and registers the webhook. Preview then verifies its binding and activates a [new, empty generation](preview.md#what-a-reset-does). For both production and preview, the publisher then [registers the private commands](preview.md#messenger-apps) if the target has Discord configured. GitHub records the deployment and reports its URL, SHA and build ID.

## Verify the result

Check that **publish** succeeded. Match the summary's SHA to the commit you intended to ship. For app releases, open the target's `/version.json` and compare `buildId` with the summary. A Git SHA identifies the source commit. The build ID identifies the public files the browser should load.

Use the [preview checks](preview.md#verify-the-isolation) or [production checks](production.md#verify-the-live-service) before announcing the release. If a phase failed, [inspect the remote state](recovery.md) before starting a new dispatch. Start a fresh **Run workflow** for each release attempt. A full re-run fails the first-attempt check. Re-running failed jobs alone can turn checks green while skipping **publish**.
