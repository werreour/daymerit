---
title: Publish documentation with GitHub Pages
description: Preview the handbook locally, configure a documentation domain and verify a Pages deployment from Quality.
---

The [Quality workflow](https://github.com/werreour/daymerit/blob/main/.github/workflows/quality.yml) publishes this site after a push to `main` passes both application and documentation checks. A manual Quality run verifies code without publishing. [Deploy](github-actions.md) releases the application to Cloudflare and leaves this site unchanged.

## Configure a fork

1. Under **Settings → Pages**, [choose GitHub Actions as the publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site). Verify that your plan supports Pages for the repository's visibility. Treat generated content as public, even when the source repository is private.
2. Use an origin that serves documentation from `/`, such as `https://docs.example.org`. The renderer generates root-relative links. A project URL under `/repository-name/` will break those links.
3. For a [custom subdomain](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site), reserve it in Pages settings before pointing DNS at GitHub. Set a DNS-only CNAME to `<owner>.github.io`. Wait for the certificate and enable HTTPS.
4. Set the repository variable `DOCS_SITE_URL` to the full documentation origin including `https://`. Source links point to upstream. The documentation edit link uses the repository that runs Quality.
5. Keep the `github-pages` environment separate from `preview` and `production`. This workflow needs Pages permissions and no application credentials.

## Write and preview pages

Edit canonical Markdown in `docs/`. Add new pages to the sidebar in `docs-site/astro.config.mjs`. Link to other pages with relative `.md` paths and optional heading fragments. The renderer translates them to site URLs during the build.

Use a `mermaid` code fence for diagrams. Start an entity diagram with `erDiagram` and describe the relationships in a `%%` comment on the next line. The first comment becomes the image’s alternative text. The [storage guide](../architecture/storage-and-schema.md#reading-the-schema) shows the format.

The build uses [Beautiful Mermaid](https://github.com/lukilabs/beautiful-mermaid) to produce static SVG images. Keep related tables in small groups. Put the parent first in one-to-many relationships, for example `users ||--o{ events : owns`. Check the rendered connections in both themes. Wide diagrams scroll within the page.

From the repository root with Node.js 24.20 or newer, run the following commands.

```sh
npm ci --prefix docs-site
npm run docs:dev
```

Open the local URL printed by Astro. Check the sidebar and page contents at wide and narrow widths. Stop the development server before building.

```sh
npm run docs:check
npm run docs:build
```

The build checks rendered internal links, heading anchors, assets and CSS references. It skips external URLs. The [documentation tests](https://github.com/werreour/daymerit/blob/main/tests/tooling/documentation.test.ts) check source references and sidebar coverage as part of the application suite.

## Confirm publication

1. Push the reviewed changes to `main`. Find the **Quality** run for the exact commit.
2. Check **App checks** and **Documentation checks and build**. Both must succeed. The documentation job scans publication and uploads the rendered `docs-site/dist` artifact on pushes to `main`.
3. Open **Publish documentation**, follow the deployment URL and verify an edited page and a heading link. The deployment uses the checked artifact.
4. If the previous version remains visible, compare the commit in **Deployments → github-pages** with the intended SHA. Check the trigger, job results, Pages source, custom domain and DNS. A manual Quality run or a pull request check does not replace the site.
