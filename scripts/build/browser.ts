import { createHash } from 'node:crypto';
import { copyFile, readFile, writeFile, mkdir, rm, readdir } from 'node:fs/promises';
import { PUBLIC_ASSETS } from '../../src/shared/assets.js';
import { build } from 'esbuild';
import wywInJS from '@wyw-in-js/esbuild';
import { DEFAULT_PUBLIC_URL, LOCAL_SUPPORT_EMAIL, publicOrigin } from '../../src/shared/config.js';
import { siteSettings } from '../release/installation.js';
const LFS_POINTER_PREFIX = Buffer.from('version https://git-lfs.github.com/spec/v1');

export const site = siteSettings(
  { ...process.env, SUPPORT_EMAIL: process.env.SUPPORT_EMAIL || LOCAL_SUPPORT_EMAIL },
  'production',
  publicOrigin(process.env.PUBLIC_URL || DEFAULT_PUBLIC_URL),
);
export const define = Object.fromEntries(
  Object.entries(site).map(([name, value]) => [`process.env.${name}`, JSON.stringify(value)]),
);

export async function browserBuild(
  outdir: string,
  entryPoints: Record<string, string>,
  themeEntry = 'src/browser/theme/init.ts',
) {
  await rm(outdir, { recursive: true, force: true });
  await mkdir(outdir, { recursive: true });
  await copyFile('public/_headers', `${outdir}/_headers`);
  for (const path of PUBLIC_ASSETS) {
    await copyFile(`public${path}`, `${outdir}${path}`);
  }
  // This script runs synchronously in the head, outside the ESM bundles.
  await build({
    entryPoints: [themeEntry],
    outfile: `${outdir}/theme.js`,
    bundle: true,
    format: 'iife',
    target: 'es2022',
    minify: true,
  });
  await build({
    entryPoints,
    metafile: true,
    external: ['./password-strength.js', '@fontsource-variable/*'],
    bundle: true,
    define,
    alias: { react: 'preact/compat' },
    jsx: 'automatic',
    jsxImportSource: 'preact',
    format: 'esm',
    target: 'es2022',
    outdir,
    minify: true,
    plugins: [
      wywInJS({
        filter: /\.styles\.ts$/,
        sourceMap: false,
        prefixer: false,
      }),
    ],
  }).then(({ metafile }) => {
    for (const name of Object.keys(metafile.inputs)) {
      if (outdir !== 'dist' && /^src\/(?:client|sw|server)\//.test(name)) {
        throw Error(`Unexpected application dependency in ${outdir}: ${name}`);
      }
    }
  });
}

export async function copyFingerprintedMedia(outdir: string, folder: string) {
  await mkdir(`${outdir}/${folder}`, { recursive: true });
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
    await writeFile(`${outdir}/${folder}/${name}`, bytes);
  }
}

export function escapeMarkup(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}
