import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });
await build({
  entryPoints: ['app.ts', 'connect-page.ts', 'sw-update.ts'],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  outdir: 'dist',
  minify: true,
});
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

await copyFile('_headers', 'dist/_headers');

await copyFile('sw-update.html', 'dist/sw-update.html');
const fingerprint = createHash('sha256');
for (const path of [
  'dist/index.html',
  'dist/connect.html',
  'dist/app.js',
  'dist/connect-page.js',
  'dist/styles.css',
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
