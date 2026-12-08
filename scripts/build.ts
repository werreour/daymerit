import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { PUBLIC_ASSETS, FAVICON_LINKS } from '../src/shared/assets.js';
import { buildLegalPages } from './legal-pages.js';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await build({
  entryPoints: {
    app: 'src/client/app.ts',
    'connect-page': 'src/client/connect-page.ts',
    'sw-update': 'src/client/sw-update.ts',
    'password-strength': 'src/client/auth/password-strength.ts',
  },
  external: ['./password-strength.js'],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  outdir: 'dist',
  minify: true,
});
const strengthBytes = await readFile('dist/password-strength.js');
const strengthName =
  'password-strength-' +
  createHash('sha256').update(strengthBytes).digest('hex').slice(0, 16) +
  '.js';
await rename('dist/password-strength.js', 'dist/' + strengthName);
await writeFile(
  'dist/app.js',
  (await readFile('dist/app.js', 'utf8')).replaceAll('./password-strength.js', './' + strengthName),
);
const css = await readFile('src/client/styles.css', 'utf8');
await writeFile('dist/styles.css', css);
for (const name of ['index.html', 'connect.html']) {
  const html = await readFile('src/client/' + name, 'utf8');
  await writeFile(
    'dist/' + name,
    html
      .replace('<!-- app-icons -->', FAVICON_LINKS)
      .replace(
        /<link\s+rel="stylesheet"\s+href="\/?styles\.css"\s*\/?>/,
        '<style id="app-styles">' + css + '</style>',
      ),
  );
}

await buildLegalPages();
await copyFile('public/_headers', 'dist/_headers');

await writeFile(
  'dist/sw-update.html',
  (await readFile('src/client/sw-update.html', 'utf8')).replace(
    '<!-- app-icons -->',
    FAVICON_LINKS,
  ),
);
for (const path of PUBLIC_ASSETS) await copyFile('public' + path, 'dist' + path);
const fingerprint = createHash('sha256');
for (const path of [
  'dist/index.html',
  'dist/connect.html',
  'dist/terms.html',
  'dist/privacy.html',
  'dist/app.js',
  'dist/connect-page.js',
  'dist/styles.css',
  'dist/' + strengthName,
  'dist/sw-update.html',
  'dist/sw-update.js',
  'src/sw/sw.ts',
  'src/shared/cache-policy.ts',
  'public/_headers',
  ...PUBLIC_ASSETS.map((path) => 'dist' + path),
]) {
  fingerprint.update(path).update(await readFile(path));
}
const buildId = fingerprint.digest('hex');
await writeFile('dist/version.json', JSON.stringify({ buildId }));
await build({
  entryPoints: ['src/sw/sw.ts'],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  outfile: 'dist/sw.js',
  minify: true,
  define: { BUILD_ID: JSON.stringify(buildId) },
});
