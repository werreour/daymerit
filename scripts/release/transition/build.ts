import { execFileSync } from 'node:child_process';
import { cpSync, readFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

// This pinned revision is the last 0034 source. Only the optional transition
// package builds it, in the unprivileged check job without deployment secrets.
const revision = 'b8c5d1f9dfcc427e6087862950be865a87f1b409';
// The pinned source gates counters on report access. Backport just the
// collection switch in the extracted copy, leaving both report gates closed.
function enableCollection(cwd: string) {
  for (const [file, count] of [
    ['models/usage', 2],
    ['models/campaign', 2],
    ['http/arrivals', 1],
  ] as const) {
    const path = `${cwd}/src/server/${file}.ts`;
    const source = readFileSync(path, 'utf8');
    const guard = /!statsOwner\(((?:this\.)?env)\)/g;
    if (source.match(guard)?.length !== count) {
      throw Error(`Unexpected legacy collection guards in ${file}`);
    }
    writeFileSync(path, source.replace(guard, "$1.COLLECT_USAGE !== 'true'"));
  }
}

export function buildTransition(sha: string, env: NodeJS.ProcessEnv) {
  const cwd = 'output/previous';
  rmSync(cwd, { recursive: true, force: true });
  mkdirSync(cwd, { recursive: true });
  const source = execFileSync(
    'git',
    [
      'archive',
      revision,
      'scripts',
      'src',
      'package.json',
      'tsconfig.json',
      'public/terms.html',
      'public/privacy.html',
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  execFileSync('tar', ['-xf', '-'], { cwd, input: source });
  enableCollection(cwd);
  cpSync('public', `${cwd}/public`, { recursive: true });
  execFileSync(
    process.execPath,
    [resolve('node_modules/tsx/dist/cli.mjs'), 'scripts/build/app.ts'],
    { cwd, env, stdio: 'inherit' },
  );
  // Both generations must share the initialized WASM renderer.
  writeFileSync(
    `${cwd}/src/server/use-cases/bot/statistics-renderer.ts`,
    "export { statisticsPng } from '../../../../../../src/server/use-cases/bot/statistics-renderer.js';",
  );
  writeFileSync(
    'output/transition.ts',
    `
 import previous from './previous/src/server/worker-handlers.js';
 import {countVisit} from './previous/src/server/models/campaign.js';
 import {receiveDiscord} from './previous/src/server/http/discord.js';
 import {telegramRegistration as messengerRegistration} from './previous/src/server/models/users.js';
 import {shouldSendBotRateLimitNotice} from './previous/src/server/http/middlewares/rate-limit.js';
 import {transition} from '../scripts/release/transition/entry.js';
 const release=transition(previous,{countVisit,receiveDiscord,messengerRegistration,shouldSendBotRateLimitNotice},${JSON.stringify(sha)});
 export default release.handlers;
 export const DiscordGateway=release.gateway;
 export const PublicMetrics=release.metrics;
 `,
  );
}
