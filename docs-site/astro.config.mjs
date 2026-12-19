import process from 'node:process';
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { unified } from '@astrojs/markdown-remark';
import { remarkDocLinks } from './src/remark-doc-links.mjs';
import { remarkMermaid } from './src/remark-mermaid.mjs';

export default defineConfig({
  site: process.env.DOCS_SITE_URL || 'https://docs.daymerit.io',
  trailingSlash: 'always',
  markdown: { processor: unified({ remarkPlugins: [remarkDocLinks, remarkMermaid] }) },
  integrations: [
    starlight({
      title: 'Daymerit Docs',
      markdown: { processedDirs: ['../docs'] },
      description: 'Self-hosting guides and current technical documentation for Daymerit.',
      logo: { src: './public/favicon.svg', replacesTitle: false },
      favicon: '/favicon.svg',
      social: [
        { icon: 'github', label: 'GitHub source', href: 'https://github.com/werreour/daymerit' },
      ],
      editLink: {
        baseUrl: `https://github.com/${process.env.GITHUB_REPOSITORY || 'werreour/daymerit'}/edit/main/docs/`,
      },
      customCss: ['./src/styles/theme.css'],
      sidebar: [
        {
          label: 'Start here',
          items: [
            { label: 'Overview', slug: 'index' },
            { label: 'Local demo and development', slug: 'self-hosting/local-development' },
            { label: 'First installation', slug: 'self-hosting/quickstart' },
            { label: 'Get tokens and keys', slug: 'self-hosting/credentials' },
            { label: 'Configuration', slug: 'self-hosting/configuration' },
            { label: 'Email delivery', slug: 'self-hosting/email-delivery' },
          ],
        },
        {
          label: 'Deployment',
          items: [
            { label: 'Deploy with GitHub Actions', slug: 'deployment/github-actions' },
            { label: 'Environments and secrets', slug: 'deployment/environments' },
            { label: 'Preview', slug: 'deployment/preview' },
            { label: 'Production', slug: 'deployment/production' },
            { label: 'Recover a failed release', slug: 'deployment/recovery' },
            { label: 'Local release and dry run', slug: 'deployment/local-release' },
            { label: 'Publish documentation', slug: 'deployment/github-pages' },
          ],
        },
        {
          label: 'Operations',
          items: [
            { label: 'D1 recovery and upgrades', slug: 'operations/backups-and-upgrades' },
            { label: 'Security model', slug: 'operations/security-model' },
            { label: 'Troubleshooting', slug: 'operations/troubleshooting' },
          ],
        },
        {
          label: 'Architecture',
          items: [
            { label: 'System overview', slug: 'architecture/overview' },
            { label: 'Accounts and authentication', slug: 'architecture/auth-and-accounts' },
            { label: 'MCP and OAuth', slug: 'architecture/mcp-and-oauth' },
            { label: 'Telegram and AI', slug: 'architecture/telegram-and-ai' },
            { label: 'Storage and schema', slug: 'architecture/storage-and-schema' },
            {
              label: 'Service worker and caching',
              slug: 'architecture/service-worker-and-caching',
            },
            { label: 'Frontend', slug: 'architecture/frontend' },
          ],
        },
        {
          label: 'Reference',
          items: [
            { label: 'HTTP API', slug: 'reference/api' },
            { label: 'MCP tools', slug: 'reference/mcp-tools' },
            { label: 'Limits and budgets', slug: 'reference/limits' },
          ],
        },
        {
          label: 'Contributing',
          items: [{ label: 'Testing and CI', slug: 'contributing/testing-and-ci' }],
        },
      ],
    }),
  ],
});
