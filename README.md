# Deploy your own Daymerit

Copy this prompt into your coding assistant with this repository open:

```text
Help me deploy my own Daymerit to Cloudflare. Read AGENTS.md and
docs/self-hosting/quickstart.md, then inspect the current deployment scripts.
Ask for my domain, Cloudflare account, Telegram bot, and email provider.
Create resources for my installation; never reuse the upstream database,
worker, domain, credentials, or support identity. Replace all deployment and
branding references, including DEFAULT_PUBLIC_URL and the relevant tests.
Keep credentials in private env files/secrets and never print their values.
Run the checks and dry run, show me the exact target resources, then deploy
when I authorize it. Verify sign-in options, email, OAuth/MCP, and the secret-
authenticated Telegram webhook. Do not enable workers.dev or paid add-ons.
```

Daymerit records activities and signed points, displays daily/weekly/monthly progress against a configurable proportional point target, and maintains a personal scoring guide. Users can sign in through verified email or Telegram. Telegram and Apple Shortcuts & Siri (`POST /shortcuts/message`) use xAI to interpret messages; MCP lets an external assistant read and edit records directly, without calling Daymerit's AI.

[Read the documentation](https://docs.daymerit.io) · [Self-hosting guide](docs/self-hosting/quickstart.md) · [Architecture](docs/architecture/overview.md)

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

## 4. Configure private production values

Routine releases use the [manual GitHub Deploy workflow](docs/contributing/testing-and-ci.md#application-releases). Create the scoring and mail queues and their dead-letter queues before deploying. For self-hosting or emergency local releases, inject the following values into a clean process environment through your secret manager. The helper does not load or create production env files.

- The release helper derives `PUBLIC_URL` from the target route. If supplied, it must match that exact HTTPS origin.
- `TELEGRAM_BOT_TOKEN` and `TELEGRAM_BOT_USERNAME`: your production bot's token and username.
- `XAI_API_KEY`, and optionally your available scoring/router model IDs.
- `PASSWORD_PEPPER`: at least 32 cryptographically random characters. Keep this value stable and backed up; changing it invalidates existing email password credentials until recovery.
- `EMAIL_FROM`: your verified sender, for example `Daymerit <noreply@automation.example.net>`.
- `RESEND_API_KEY`: a sending-only key for that sender domain if using Resend. Otherwise configure the `EMAIL` binding.
- `TELEGRAM_WEBHOOK_SECRET`: a separate stable secret of 32–256 random base64url characters.
- `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` for the intended installation.

Generate secrets in a password manager or a secure local terminal. Never paste production credentials into issues, docs, screenshots, commits, or chat logs. Do not set `EMAIL_PREVIEW=true` in production.

Verify the sending domain's DNS and inbox delivery before inviting email users. [Email setup and failure behavior](docs/self-hosting/email-delivery.md) explains the provider choices.

## 5. Check, then deploy

```sh
npm run quality
npm run scan:publication
npm run preflight
npm run release:dry-run
```

Review the target Worker, D1 database, custom domain, and sender. For a **new, empty installation**, deploy:

```sh
BACKUP_READY=true npm run deploy
```

The helper builds once, runs quality/preflight/publication checks, verifies the Telegram bot and D1 identity, applies remote migrations, uploads configuration through Worker secrets, deploys the app/assets, verifies webhook authentication, and registers the Telegram webhook.

It does **not** create your database, take backups, pause writes, or publish your repository. For an existing installation, use the [backup and upgrade procedure](docs/operations/backups-and-upgrades.md) first. Migration `0018` changes the events primary key; an older event writer is not a compatible rollback after that change. Migration `0019` is additive (`user_targets`, no backfill). Migration `0020` rebuilds `email_challenges` in place to allow `change_email` challenges (preserving existing rows and indexes) and adds the `email_challenges_email`, `email_challenges_user`, `oauth_tokens_grant`, and `bot_operations_user` indexes. Migration `0021` is additive (`shortcut_tokens`, no backfill).

For [migrations 0022–0026](docs/operations/backups-and-upgrades.md#upgrading-across-migrations-00220026), pause writes and drain background work before upgrading. All browsers must sign in again and pending email changes must restart. Provision the queues first. Confirm the backup and write pause with `backup_ready` on GitHub or `BACKUP_READY=true` locally.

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
