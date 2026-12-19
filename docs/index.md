---
title: Daymerit documentation
description: Run Daymerit locally, deploy it through GitHub Actions, connect assistants and operate your installation.
---

Daymerit is a private activity calendar. Record activities, keep a personal scoring guide and compare daily, weekly and monthly totals with your goals. Use the browser, Telegram, WhatsApp, Discord, Apple Shortcuts or an assistant connected through MCP.

## Start here

- **[Try the local demo](self-hosting/local-development.md)** to explore a populated calendar or walk through the first-day tour. You can do this without provider credentials.
- **[Install your own copy](self-hosting/quickstart.md)** to set up Cloudflare, your domain, a database and queues. Review the [configuration checklist](self-hosting/configuration.md) before deploying a fork.
- **[Get tokens and keys](self-hosting/credentials.md)** for Cloudflare, Telegram, xAI and email, generate private values and find your preview IDs.
- **[Deploy with GitHub Actions](deployment/github-actions.md)** to release a trusted branch to an existing installation. Check the [environment settings](deployment/environments.md) first.

## Choose a destination

- **[Preview](deployment/preview.md)** uses live integrations with restricted access. Choose `preview` in Deploy. Activating `app` or `all` clears preview application data. Standalone `site` and `stats` releases preserve it.
- **[Production](deployment/production.md)** serves real users. Review migrations and D1 recovery readiness before choosing `production` in Deploy.
- **[Documentation](deployment/github-pages.md)** goes to GitHub Pages. Push to `main` and follow Quality.

A green **Quality** run does not mean the application was released. To confirm a release, check the **Deploy** summary and compare the build ID with the target's `/version.json`.

## Operate the service

- [Recover a failed release](deployment/recovery.md) or [rehearse a deployment locally](deployment/local-release.md).
- [Check D1 Time Travel and rehearse with synthetic data](operations/backups-and-upgrades.md) before applying schema changes.
- [Configure email delivery](self-hosting/email-delivery.md) and [troubleshoot sign-in, queues and browser updates](operations/troubleshooting.md).
- Review the [security model](operations/security-model.md) and [limits and budgets](reference/limits.md). Daymerit processes account data on the server. It has no end-to-end encryption or offline sync of private records.

Design [production deployments](deployment/production.md#keep-production-online) to keep services available throughout the rollout. Keep recovery in Cloudflare and never copy user data. See [messenger deployment](deployment/preview.md#messenger-apps). To test locally, follow the setup guide for [WhatsApp](self-hosting/local-development.md#local-whatsapp-test-number) or [Discord](self-hosting/local-development.md#local-discord-bot).

## Integrate and contribute

- [HTTP API](reference/api.md) covers browser sessions, Apple Shortcuts, webhooks and authentication.
- [MCP tools](reference/mcp-tools.md) and [OAuth](architecture/mcp-and-oauth.md) explain how an assistant obtains permission to read and update a calendar.
- [System overview](architecture/overview.md) maps requests to the Worker, storage, queues and external services. [Telegram and AI](architecture/telegram-and-ai.md) explains how messages turn into activities.
- [Accounts](architecture/auth-and-accounts.md), [storage](architecture/storage-and-schema.md), [frontend](architecture/frontend.md) and [browser caching](architecture/service-worker-and-caching.md) cover individual subsystems.
- [Testing and CI](contributing/testing-and-ci.md) covers local verification, isolated tests, pull request approval and Git hooks.
