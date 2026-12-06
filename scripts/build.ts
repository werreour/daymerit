import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { buildLegalPages } from './legal-pages.js';
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await build({
  entryPoints: ['app.ts', 'connect-page.ts', 'sw-update.ts', 'password-strength.ts'],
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
const css = await readFile('styles.css', 'utf8');
await writeFile('dist/styles.css', css);
for (const name of ['index.html', 'connect.html']) {
  const html = await readFile(name, 'utf8');
  await writeFile(
    'dist/' + name,
    html.replace(
      /<link\s+rel="stylesheet"\s+href="\/?styles\.css"\s*\/?>/,
      '<style id="app-styles">' + css + '</style>',
    ),
  );
}

await buildLegalPages();
await copyFile('_headers', 'dist/_headers');

await copyFile('sw-update.html', 'dist/sw-update.html');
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
  'service-worker/sw.ts',
  'service-worker/policy.ts',
  '_headers',
]) {
  fingerprint.update(path).update(await readFile(path));
}
const buildId = fingerprint.digest('hex');
await writeFile('dist/version.json', JSON.stringify({ buildId }));
await build({
  entryPoints: ['service-worker/sw.ts'],
  bundle: true,
  format: 'iife',
  target: 'es2022',
  outfile: 'dist/sw.js',
  minify: true,
  define: { BUILD_ID: JSON.stringify(buildId) },
});
