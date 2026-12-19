import './prompts.js';
import { createHash } from 'node:crypto';
import wywInJS from '@wyw-in-js/esbuild';
import { build } from 'esbuild';
import { PUBLIC_ASSETS, faviconLinks } from '../../src/shared/assets.js';
import { pathToFileURL } from 'node:url';
import { relative, resolve, sep } from 'node:path';
import landingCopy from '../../src/client/landing/locales/en.json' with { type: 'json' };
import { DEFAULT_PUBLIC_URL, LOCAL_SUPPORT_EMAIL, publicOrigin } from '../../src/shared/config.js';
import { siteSettings } from '../release/installation.js';
import { connectMedia } from '../../src/shared/connect-media.js';
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';

const LFS_POINTER_PREFIX = Buffer.from('version https://git-lfs.github.com/spec/v1');

const site = siteSettings(
  { ...process.env, SUPPORT_EMAIL: process.env.SUPPORT_EMAIL || LOCAL_SUPPORT_EMAIL },
  'production',
  publicOrigin(process.env.PUBLIC_URL || DEFAULT_PUBLIC_URL),
);
const define = Object.fromEntries(
  Object.entries(site).map(([name, value]) => [`process.env.${name}`, JSON.stringify(value)]),
);

await prepareOutput();
await bundleClient();
await fingerprintPasswordStrength();
await writePagesAndAssets();
await bundleServiceWorker();

async function prepareOutput() {
  await rm('dist', { recursive: true, force: true });
  await mkdir('dist', { recursive: true });
}

async function bundleClient() {
  // This script runs synchronously in the head, outside the ESM bundles.
  await build({
    entryPoints: ['src/client/theme/init.ts'],
    outfile: 'dist/theme.js',
    bundle: true,
    format: 'iife',
    target: 'es2022',
    minify: true,
  });
  await build({
    entryPoints: {
      app: 'src/client/app.tsx',
      stats: 'src/client/stats/index.tsx',
      landing: 'src/client/landing/index.tsx',
      'connect-page': 'src/client/connect-page.ts',
      'sw-update': 'src/sw/browser/update.ts',
      'password-strength': 'src/client/auth/password-strength.ts',
    },
    external: ['./password-strength.js', '@fontsource-variable/*'],
    bundle: true,
    define,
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
}

async function writePagesAndAssets() {
  const css = await readFile('dist/app.css', 'utf8');
  await rm('dist/app.css', { force: true });
  await rm('dist/connect-page.css', { force: true });
  const connectPreloads = `<link rel="preload" as="image" type="image/webp" href="${connectMedia.chatgpt.poster}" />`;
  for (const name of ['index.html', 'connect.html']) {
    const html = await readFile(`src/client/${name}`, 'utf8');
    await writeFile(
      `dist/${name}`,
      html
        .replace('<!-- app-icons -->', faviconLinks())
        .replace('<!-- connect-preloads -->', connectPreloads)
        .replace(
          /<link\s+rel="stylesheet"\s+href="\/?styles\.css"\s*\/?>/,
          `<style id="app-styles">${css}</style>`,
        ),
    );
  }

  const stats = await readFile('src/client/stats.html', 'utf8');
  const statsCss = await readFile('dist/stats.css', 'utf8');
  await writeFile(
    'dist/stats.html',
    // Standalone stats loads from the network even when an older app shell is incomplete.
    stats
      .replace('<!-- app-icons -->', faviconLinks('standalone'))
      .replace('<link rel="stylesheet" href="/stats.css" />', `<style>${statsCss}</style>`),
  );
  await rm('dist/stats.css');
  await writeLandingPage();
  await copyFingerprintedMedia('connect-media');
  for (const page of ['terms.html', 'privacy.html']) {
    const source = await readFile(`public/${page}`, 'utf8');
    await writeFile(
      `dist/${page}`,
      source.replaceAll('__SUPPORT_EMAIL__', () => escapeMarkup(site.SUPPORT_EMAIL)),
    );
  }
  await copyFile('public/_headers', 'dist/_headers');

  await writeFile(
    'dist/sw-update.html',
    // Recovery must not depend on the cache it is replacing.
    (await readFile('src/sw/browser/update.html', 'utf8')).replace(
      '<!-- app-icons -->',
      faviconLinks('standalone'),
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
    define,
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

async function publishFontAsset(specifier: string, name: string, extension: 'woff2' | 'txt') {
  const bytes = await readFile(new URL(import.meta.resolve(specifier)));
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  const path = `/landing-media/${name}-${digest}.${extension}`;
  await writeFile(`dist${path}`, bytes);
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
  await copyFingerprintedMedia('landing-media');
  const css = await publishLandingFonts(await readFile('dist/landing.css', 'utf8'));
  const template = await readFile('src/client/landing.html', 'utf8');
  await writeFile(
    'dist/landing.html',
    template
      .replace('<!-- app-icons -->', faviconLinks())
      .replace(
        '<link rel="stylesheet" href="/landing.css" />',
        `<style id="landing-styles">${css}</style>`,
      )
      .replace('<!-- landing-content -->', content)
      .replaceAll('__PUBLIC_ORIGIN__', escapeMarkup(site.PUBLIC_URL))
      .replace('__LANDING_TITLE__', escapeMarkup(landingCopy['Page title']))
      .replace('__LANDING_DESCRIPTION__', escapeMarkup(landingCopy['Page description'])),
  );
  await rm('dist/landing.css', { force: true });
}

async function copyFingerprintedMedia(folder: string) {
  await mkdir(`dist/${folder}`, { recursive: true });
  const media = await readdir(`public/${folder}`);
  for (const name of media) {
    const expected =
      /^[a-z-]+-([a-f0-9]{16})\.(png|webp|mp4)$/.exec(name)?.[1] ??
      (folder === 'landing-media' && /^[a-z-]+-([a-f0-9]{16})\.webm$/.exec(name)?.[1]);
    if (!expected) {
      throw Error(`Only fingerprinted, sanitized media belongs in public/${folder}.`);
    }
    const source = `public/${folder}/${name}`;
    const bytes = await readFile(source);
    if (bytes.subarray(0, LFS_POINTER_PREFIX.length).equals(LFS_POINTER_PREFIX)) {
      throw Error(
        `${source} is a Git LFS pointer, not media bytes. Install Git LFS (git-lfs), run "git lfs install --skip-repo", and run "git lfs pull".`,
      );
    }
    const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
    if (digest !== expected) {
      throw Error(`${source} content hash mismatch: expected ${expected}, got ${digest}.`);
    }
    await writeFile(`dist/${folder}/${name}`, bytes);
  }
}

async function bundleServiceWorker() {
  const hashes: Record<string, string> = {};
  for (const entry of (await readdir('dist', { recursive: true, withFileTypes: true })).filter(
    (file) => file.isFile(),
  )) {
    const file = resolve(entry.parentPath, entry.name);
    const key = `/${relative('dist', file).split(sep).join('/')}`;
    hashes[key] = createHash('sha256')
      .update(await readFile(file))
      .digest('hex');
  }
  // Include recovery, headers and the compiled worker itself without a circular hash.
  const marker = '__DAYMERIT_BUILD_ID__';
  const source = await build({
    entryPoints: ['src/sw/worker/sw.ts'],
    bundle: true,
    format: 'iife',
    target: 'es2022',
    write: false,
    minify: true,
    define: {
      BUILD_ID: JSON.stringify(marker),
      ASSET_HASHES: JSON.stringify(
        Object.fromEntries(
          Object.keys(hashes)
            .sort()
            .map((key) => [key, hashes[key]]),
        ),
      ),
    },
  });
  const template = source.outputFiles[0]?.text;
  if (!template?.includes(marker)) {
    throw Error('Missing service worker build marker');
  }
  const buildId = createHash('sha256').update(template).digest('hex');
  await writeFile('dist/sw.js', template.replaceAll(marker, buildId));
  await writeFile('dist/version.json', JSON.stringify({ buildId }));
}
