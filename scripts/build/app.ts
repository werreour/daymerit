import './prompts.js';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { faviconLinks } from '../../src/shared/assets.js';
import { relative, resolve, sep } from 'node:path';
import { readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { browserBuild, copyFingerprintedMedia } from './browser.js';
await browserBuild('dist', {
  app: 'src/client/app.tsx',
  'sw-update': 'src/sw/browser/update.ts',
  'password-strength': 'src/client/auth/password-strength.ts',
});
await fingerprintPasswordStrength();
await writePagesAndAssets();
await bundleServiceWorker();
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
  const html = await readFile('src/client/index.html', 'utf8');
  await writeFile(
    'dist/index.html',
    html
      .replace('<!-- app-icons -->', faviconLinks())
      .replace(
        '<link rel="stylesheet" href="/styles.css" />',
        `<style id="app-styles">${css}</style>`,
      ),
  );
  await copyFingerprintedMedia('dist', 'connect-media');
  await writeFile(
    'dist/sw-update.html',
    // Recovery must not depend on the cache it is replacing.
    (await readFile('src/sw/browser/update.html', 'utf8')).replace(
      '<!-- app-icons -->',
      faviconLinks('standalone'),
    ),
  );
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
