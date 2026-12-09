import { createHash } from 'node:crypto';
import wywInJS from '@wyw-in-js/esbuild';
import { build } from 'esbuild';
import { PUBLIC_ASSETS, FAVICON_LINKS } from '../../src/shared/assets.js';
import { STARTUP } from '../../src/sw/shared/cache-policy.js';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import landingCopy from '../../src/client/landing/locales/en.json' with { type: 'json' };
import { DEFAULT_PUBLIC_URL } from '../../src/shared/config.js';
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';

await prepareOutput();
await bundleClient();
const strengthName = await fingerprintPasswordStrength();
await writePagesAndAssets();
const buildId = await fingerprintBuild(strengthName);
await bundleServiceWorker(buildId);

async function prepareOutput() {
  await rm('dist', { recursive: true, force: true });
  await mkdir('dist', { recursive: true });
}

async function bundleClient() {
  await build({
    entryPoints: {
      app: 'src/client/app.tsx',
      landing: 'src/client/landing/index.tsx',
      'connect-page': 'src/client/connect-page.ts',
      'sw-update': 'src/sw/browser/update.ts',
      'password-strength': 'src/client/auth/password-strength.ts',
    },
    external: ['./password-strength.js'],
    bundle: true,
    jsx: 'automatic',
    jsxImportSource: 'preact',
    format: 'esm',
    target: 'es2022',
    outdir: 'dist',
    minify: true,
    plugins: [
      wywInJS({
        filter: /\.styles\.ts$/,
        sourceMap: false,
        prefixer: false,
      }),
    ],
  });
}

async function fingerprintPasswordStrength() {
  const strengthBytes = await readFile('dist/password-strength.js');
  const strengthName = `password-strength-${createHash('sha256')
    .update(strengthBytes)
    .digest('hex')
    .slice(0, 16)}.js`;
  await rename('dist/password-strength.js', `dist/${strengthName}`);
  const app = await readFile('dist/app.js', 'utf8');
  if (!app.includes('./password-strength.js')) {
    throw Error('Password strength module import was not found in the application bundle.');
  }
  await writeFile('dist/app.js', app.replaceAll('./password-strength.js', `./${strengthName}`));
  return strengthName;
}

async function writePagesAndAssets() {
  const css = await readFile('dist/app.css', 'utf8');
  await rm('dist/app.css', { force: true });
  await rm('dist/connect-page.css', { force: true });
  for (const name of ['index.html', 'connect.html']) {
    const html = await readFile(`src/client/${name}`, 'utf8');
    await writeFile(
      `dist/${name}`,
      html
        .replace('<!-- app-icons -->', FAVICON_LINKS)
        .replace(
          /<link\s+rel="stylesheet"\s+href="\/?styles\.css"\s*\/?>/,
          `<style id="app-styles">${css}</style>`,
        ),
    );
  }

  await writeLandingPage();
  await copyFile('public/terms.html', 'dist/terms.html');
  await copyFile('public/privacy.html', 'dist/privacy.html');
  await copyFile('public/_headers', 'dist/_headers');

  await writeFile(
    'dist/sw-update.html',
    (await readFile('src/sw/browser/update.html', 'utf8')).replace(
      '<!-- app-icons -->',
      FAVICON_LINKS,
    ),
  );
  for (const path of PUBLIC_ASSETS) {
    await copyFile(`public${path}`, `dist${path}`);
  }
}

async function renderLandingHtml(): Promise<string> {
  await build({
    entryPoints: ['src/client/landing/prerender.tsx'],
    bundle: true,
    platform: 'node',
    format: 'esm',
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

function escapeMarkup(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

async function writeLandingPage() {
  const content = await renderLandingHtml();
  const css = await readFile('dist/landing.css', 'utf8');
  const template = await readFile('src/client/landing.html', 'utf8');
  await writeFile(
    'dist/landing.html',
    template
      .replace('<!-- app-icons -->', FAVICON_LINKS)
      .replace(
        '<link rel="stylesheet" href="/landing.css" />',
        `<style id="landing-styles">${css}</style>`,
      )
      .replace('<!-- landing-content -->', content)
      .replaceAll('__PUBLIC_ORIGIN__', DEFAULT_PUBLIC_URL)
      .replace('__LANDING_TITLE__', escapeMarkup(landingCopy['Page title']))
      .replace('__LANDING_DESCRIPTION__', escapeMarkup(landingCopy['Page description'])),
  );
  await rm('dist/landing.css', { force: true });
  await mkdir('dist/landing-media', { recursive: true });
  const media = await readdir('public/landing-media');
  for (const name of media) {
    if (!/^[a-z-]+-[a-f0-9]{16}\.(png|webp|mp4)$/.test(name)) {
      throw Error('Only fingerprinted, sanitized landing media belongs in public/landing-media.');
    }
    await copyFile(`public/landing-media/${name}`, `dist/landing-media/${name}`);
  }
}

async function fingerprintBuild(strengthName: string) {
  const fingerprint = createHash('sha256');
  for (const path of [
    ...STARTUP.map((asset) => `dist${asset}`),
    `dist/${strengthName}`,
    'dist/sw-update.html',
    'dist/sw-update.js',
    'src/sw/worker/sw.ts',
    'src/sw/shared/cache-policy.ts',
    'public/_headers',
  ]) {
    fingerprint.update(path).update(await readFile(path));
  }
  return fingerprint.digest('hex');
}

async function bundleServiceWorker(buildId: string) {
  await writeFile('dist/version.json', JSON.stringify({ buildId }));
  await build({
    entryPoints: ['src/sw/worker/sw.ts'],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    outfile: 'dist/sw.js',
    minify: true,
    define: { BUILD_ID: JSON.stringify(buildId) },
  });
}
