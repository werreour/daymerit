import { readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import wywInJS from '@wyw-in-js/esbuild';
import { faviconLinks } from '../../src/shared/assets.js';
import landingCopy from '../../src/site/landing/locales/en.json' with { type: 'json' };
import { site, define, browserBuild, copyFingerprintedMedia, escapeMarkup } from './browser.js';
const outdir = 'output/build/site';
await browserBuild(outdir, { landing: 'src/site/landing/index.tsx' }, 'src/site/theme.ts');
await writeLandingPage();
const legalCss = await readFile('src/site/legal.css', 'utf8');
for (const page of ['terms.html', 'privacy.html']) {
  const source = await readFile(`src/site/${page}`, 'utf8');
  await writeFile(
    `${outdir}/${page}`,
    source
      .replace('<link rel="stylesheet" href="/legal.css" />', () => `<style>${legalCss}</style>`)
      .replaceAll('__APP_ORIGIN__', escapeMarkup(site.PUBLIC_URL))
      .replaceAll('__SUPPORT_EMAIL__', () => escapeMarkup(site.SUPPORT_EMAIL)),
  );
}
async function renderLandingHtml(): Promise<string> {
  await build({
    entryPoints: ['src/site/landing/prerender.tsx'],
    bundle: true,
    platform: 'node',
    format: 'esm',
    define,
    alias: { react: 'preact/compat' },
    jsx: 'automatic',
    jsxImportSource: 'preact',
    outfile: 'output/build/landing-render.mjs',
    plugins: [wywInJS({ filter: /\.styles\.ts$/, sourceMap: false, prefixer: false })],
  });
  const rendered: unknown = await import(
    pathToFileURL(resolve('output/build/landing-render.mjs')).href
  );
  if (
    !rendered ||
    typeof rendered !== 'object' ||
    !('html' in rendered) ||
    typeof rendered.html !== 'string'
  ) {
    throw Error('Landing page prerender did not produce HTML.');
  }
  return rendered.html;
}

async function publishFontAsset(specifier: string, name: string, extension: 'woff2' | 'txt') {
  const bytes = await readFile(new URL(import.meta.resolve(specifier)));
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  const path = `/landing-media/${name}-${digest}.${extension}`;
  await writeFile(`${outdir}${path}`, bytes);
  return path;
}

async function publishLandingFonts(css: string) {
  for (const family of ['onest', 'caveat']) {
    const pkg = `@fontsource-variable/${family}`;
    const license = await publishFontAsset(`${pkg}/LICENSE`, 'font-license', 'txt');
    css = `/* ${family} license: ${license} */\n${css}`;
    for (const subset of ['latin', 'cyrillic']) {
      const name = `${family}-${subset}`;
      const source = `${pkg}/files/${name}-wght-normal.woff2`;
      const path = await publishFontAsset(source, name, 'woff2');
      css = css.replaceAll(source, path);
    }
  }
  if (css.includes('@fontsource-variable/')) {
    throw Error('Unresolved font package URL in the landing page.');
  }
  return css;
}

async function writeLandingPage() {
  const content = await renderLandingHtml();
  await copyFingerprintedMedia(outdir, 'landing-media');
  const css = await publishLandingFonts(await readFile(`${outdir}/landing.css`, 'utf8'));
  const template = await readFile('src/site/index.html', 'utf8');
  await writeFile(
    `${outdir}/index.html`,
    template
      .replace('<!-- app-icons -->', faviconLinks())
      .replace(
        '<link rel="stylesheet" href="/landing.css" />',
        `<style id="landing-styles">${css}</style>`,
      )
      .replace('<!-- landing-content -->', content)
      .replaceAll('__INFO_ORIGIN__', escapeMarkup(site.INFO_URL))
      .replace('__LANDING_TITLE__', escapeMarkup(landingCopy['Page title']))
      .replace('__LANDING_DESCRIPTION__', escapeMarkup(landingCopy['Page description'])),
  );
  await rm(`${outdir}/landing.css`, { force: true });
}
