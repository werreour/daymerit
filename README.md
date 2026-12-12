# Deploy your own Daymerit

Daymerit records activities and signed points, displays daily/weekly/monthly progress against a configurable proportional point target, and maintains a personal scoring guide. Users can sign in through verified email or Telegram. Telegram and Apple Shortcuts & Siri (`POST /shortcuts/message`) use xAI to interpret messages; MCP lets an external assistant read and edit records directly, without calling Daymerit's AI.

[Read the documentation](https://docs.daymerit.io) · [Self-hosting guide](docs/self-hosting/quickstart.md) · [Deploy with GitHub Actions](docs/deployment/github-actions.md) · [Architecture](docs/architecture/overview.md)

For an existing installation, start with the [preview](docs/deployment/preview.md) or [production](docs/deployment/production.md) checklist. A push to `main` runs Quality and can update the [documentation site](docs/deployment/github-pages.md). The application ships through **Actions → Deploy**.

## Set up an installation with a coding assistant

Copy this prompt into your coding assistant with this repository open:

```text
Help me deploy my own Daymerit to Cloudflare. Read AGENTS.md and
docs/self-hosting/quickstart.md and docs/deployment/github-actions.md.
Inspect the current deployment scripts.
Ask for my domain, Cloudflare account, Telegram bot, and email provider.
Create resources for my installation; never reuse the upstream database,
worker, domain, credentials, or support identity. Replace all deployment and
branding references, including DEFAULT_PUBLIC_URL and the relevant tests.
Use GitHub environment secrets. Never print credentials or commit them.
Run checks and rehearse with synthetic values. Show me the target resources.
Start the GitHub Deploy workflow only when I authorize it. Verify sign-in
options, email, OAuth/MCP and Telegram webhook authentication.
Do not enable workers.dev or paid add-ons.
```

## What you need

- Node.js **22.16+** and npm for the application, plus **Git LFS** (`git-lfs`) to fetch the walkthrough videos in `public/connect-media/`. Run `git lfs install --skip-repo` (Husky manages `.husky/pre-push` via `core.hooksPath=.husky/_`, so plain `git lfs install` fails with `Hook already exists: pre-push`). If you cloned before enabling Git LFS, run `git lfs pull` to replace pointer files with the real videos. The optional docs toolchain needs **Node 24.20+**.
- Your own Cloudflare account and a domain using Cloudflare DNS. The supplied release checks require a custom domain.
- A new Telegram bot from [BotFather](https://t.me/BotFather), plus an [xAI API key](https://console.x.ai/). The current deployment helper requires both, even if you only intend to use email/MCP. Apple Shortcuts & Siri also requires `XAI_API_KEY` (returning `503` without it).
- A verified email sender through [Resend](https://resend.com/) or Cloudflare's email service. Resend is the straightforward path for automated verification/recovery mail.
- A private place to store a stable password pepper, bot token, API keys, and database backups.

The repository is MIT-licensed. Hosting and AI/email services have their own quotas and billing. The app has execution/rate limits, not a guaranteed monetary spending cap.

## 1. Try it without credentials

Clone your fork and run:

```sh
npm ci
npx playwright install chromium
npm run build
npm run dev:test
```

Open <http://127.0.0.1:8767>. The isolated demo uses an in-memory database, fake integrations, and a local email outbox. Nothing is sent to Telegram, xAI, or email providers. Restarting clears the demo.

Demo email: `demo@daymerit.test` · Password: `Daymerit-preview-123`

For persistent local D1 and a separate development bot, follow [local development](docs/self-hosting/local-development.md). Keep development and production bot tokens separate.

## 2. Create your Cloudflare resources

```sh
npx wrangler login
npx wrangler d1 create your-daymerit-db
```

Save the **new** database ID from Wrangler's output. Edit `wrangler.jsonc`:

- Give the Worker a unique `name` for your installation.
- Replace `database_name` and `database_id` with your new database, keeping the binding named `DB`.
- Rename the scoring and mail queues in both producer and consumer bindings, including the dead-letter destinations. Follow the [queue setup instructions](docs/self-hosting/quickstart.md#4-provision-queues-and-configure-secrets).
- Replace the custom-domain route with your hostname, such as `daymerit.example.net`.
- Keep `workers_dev: false`, `preview_urls: false`, the `ASSETS` binding, `assets.run_worker_first`, and all three native rate-limit bindings.
- If using Resend only, remove the `send_email` block. If using Cloudflare email, replace its sender with your verified sender.

The committed identifiers point to the upstream installation. **Do not run the deployment helper until every target is yours.**

## 3. Set the public identity

Update these before running checks:

- `DEFAULT_PUBLIC_URL` in `src/shared/config.ts` to your HTTPS origin. The offline configuration check compares the Wrangler route against this default.
- `SOURCE_URL` in that file to your repository.
- `APPLE_SHORTCUT_URL` and `APPLE_SHORTCUT_ORIGIN` in that file to your own iCloud Shortcut template, or empty (the upstream link is hidden automatically on other origins).
- Support/operator references and inline GitHub header links in `public/terms.html`, `public/privacy.html`, the Settings/export UI, and translated support copy, as appropriate for your installation.
- Tests that intentionally assert those public URLs and support details when changing them.

Do not change internal cookie or database identifiers on an existing installation merely to rebrand it. See the [complete configuration checklist](docs/self-hosting/configuration.md).

## 4. Configure GitHub environments

Create the [GitHub environments and secrets](docs/deployment/environments.md) for the installations you operate. Restrict each environment to the workflow branch `main`. Keep the password pepper stable and backed up. Verify the [email sender](docs/self-hosting/email-delivery.md) and the target's service credentials before dispatch.

[Preview](docs/deployment/preview.md) uses a separate database, Worker, queues, Telegram bot, AI credentials and access restrictions. Every successful preview deployment clears its application data.

## 5. Check, then deploy

Run `npm run quality` and `npm run scan:publication`. Push the reviewed configuration to `main`. A push can publish the [documentation](docs/deployment/github-pages.md). Releasing the application requires a separate action.

1. Complete [production checks](docs/deployment/production.md) or [preview setup](docs/deployment/preview.md). For upgrades through [0022–0026](docs/operations/backups-and-upgrades.md#upgrading-across-migrations-00220026), verify the backup, pause writes and drain background work. Users will need to sign in again.
2. Open **Actions → Deploy → Run workflow**. Keep the workflow source on `main` and enter the trusted branch to release.
3. Choose `preview` or `production`. Confirm `backup_ready` for pending production migrations after verifying the prerequisites, including when creating the schema in an empty D1.
4. Start the run. Publication proceeds automatically after checks. Check the SHA, build ID and target URL in the summary.

See [Deploy with GitHub Actions](docs/deployment/github-actions.md) for the full procedure, [release recovery](docs/deployment/recovery.md) if it fails, or [local release and dry run](docs/deployment/local-release.md) for command-line operation.

## 6. Verify your installation

- The homepage offers email and Telegram sign-in; Telegram-only accounts do not require an email address.
- Registration delivers a verification message from your sender, and recovery works with a separate test account.
- `/webhook` rejects missing or invalid Telegram secrets. An authorized malformed payload is rejected before AI/tool execution.
- Your bot records a test activity and links to the correct day; edits to the guide link to the guide, and point-target updates link to Settings.
- Connections → AI connections (from the top-bar Connections button or Settings) exposes your origin's `/mcp` endpoint and OAuth connection instructions. Unauthenticated MCP requests receive `401`.
- Connections → Apple Shortcuts & Siri creates a revocable personal token (with a one-click **Add to Apple Shortcuts** link on the upstream origin); `POST /shortcuts/message` without a valid bearer token returns `401`, and a test message returns `200 { reply, links }`.
- A warm browser reload serves HTML and scripts from the service worker. Account data still requires the network; there is no offline data sync.

Use a dedicated test account and remove its synthetic records when finished. Do not use paid-provider calls in routine automated tests.

## Development and documentation

```sh
npm run quality              # App formatting, lint, Markdown lint, types, config, tests, build, browser flows
npm run scan:publication     # Working tree, public build assets, and reachable Git history
npm run docs:install         # Separate docs dependencies
npm run docs:dev             # Starlight preview; use Node 24.20+
npm run docs:check
npm run docs:build           # Static output and internal-link validation
```

Markdown lives in `docs/`; the Starlight renderer lives in `docs-site/`. See [testing and CI](docs/contributing/testing-and-ci.md) for automatic `main` checks, owner-approved PR runs, Git LFS hook/fork-PR caveats (including why `HUSKY=0` or `--no-verify` skips LFS uploads), and documentation publishing.

Scoring guides and new activities follow the account's preferred language when starting fresh or continue in their existing language, unless you explicitly instruct another language or a multilingual format; event edits preserve the event's existing language unless asked to change it. The app interface supports ten languages, and signed-in users can change or remove their email (when Telegram is linked) or permanently delete their account from Settings. WhatsApp, calendar merging, and offline record editing are not implemented. [Current limits](docs/reference/limits.md) describes the remaining boundaries.

## Fork configuration checklist

Public-origin and source-link assertions derive from `DEFAULT_PUBLIC_URL` and `SOURCE_URL` automatically. Review legal and mail assertions if changing support or sender wording, and update source references in `tests/documentation.test.ts` when moving documentation links. Documentation publishing needs your own `DOCS_SITE_URL`, source/edit links in `docs-site/astro.config.mjs`, and optionally `PR_CI_APPROVER` (the repository owner by default). Use a root documentation origin, such as a custom subdomain. Inject deployment credentials only when needed. The helper applies migrations non-interactively and does not guarantee email delivery configuration.
