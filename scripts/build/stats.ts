import { readFile, rm, writeFile } from 'node:fs/promises';
import { faviconLinks } from '../../src/shared/assets.js';
import { browserBuild } from './browser.js';
const outdir = 'output/build/stats';
await browserBuild(outdir, { stats: 'src/stats/client/index.tsx' });
const html = await readFile('src/stats/client/index.html', 'utf8');
const css = await readFile(`${outdir}/stats.css`, 'utf8');
await writeFile(
  `${outdir}/index.html`,
  html
    .replace('<!-- app-icons -->', faviconLinks())
    .replace('<link rel="stylesheet" href="/stats.css" />', `<style>${css}</style>`),
);
await rm(`${outdir}/stats.css`);
