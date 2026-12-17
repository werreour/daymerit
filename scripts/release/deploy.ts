import { registerDiscordCommands } from '../discord-commands.js';
import { z } from 'zod';
import { appendFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { checkAndBundle, preflightPackage } from './artifact.js';
import { targetConfig, targetSchema } from './worker-config.js';
import { runtimeValues } from './configuration.js';
import { checkReleaseContext, ReleaseError, required } from './installation.js';
import { liveAdapter, publish, webhook } from './publish.js';

async function main() {
  const mode = process.argv[2] ?? '';
  const target = targetSchema.parse(process.env.DEPLOY_TARGET || 'production');
  checkReleaseContext(target, mode, process.env);
  const env = { ...process.env, PREVIEW_GENERATION: randomUUID() };
  if (mode === 'webhook' && target === 'production') {
    await webhook(targetConfig(target, env), env);
    return;
  }
  const remote = mode === 'publish';
  if (!['deploy', 'package', 'publish', 'dry-run'].includes(mode)) {
    throw new ReleaseError('Invalid release command');
  }
  const sha =
    process.env.RELEASE_SHA ||
    execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const digest = remote ? required('RELEASE_DIGEST') : checkAndBundle(sha, target);
  const metadata = preflightPackage(sha, target, digest);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `digest=${digest}\nbuild=${metadata.buildId}\nurl=https://${metadata.config.routes[0].pattern}\n`,
    );
  }
  if (mode === 'package') {
    return;
  }
  if (mode === 'dry-run') {
    runtimeValues(metadata.config, target, env);
    console.log(`Validated ${target} package ${digest}. No remote changes made.`);
    return;
  }
  await publish(metadata, env, liveAdapter);
  if (remote && target === 'preview' && process.env.DISCORD_APPLICATION_ID?.trim()) {
    console.log('Registering private Discord commands for the deployed preview');
    try {
      await registerDiscordCommands(env);
    } catch {
      throw new ReleaseError(
        'Preview deployed but Discord command registration failed. Register the commands separately before testing.',
      );
    }
  }
}

main().catch((error: unknown) => {
  if (error instanceof ReleaseError) {
    console.error(error.message);
  } else if (error instanceof z.ZodError) {
    console.error(
      'Release validation failed',
      error.issues.map(({ code, path }) => ({ code, path })),
    );
  }
  console.error(
    'Release stopped. Check the last reported phase and verify any already applied changes before retrying.',
  );
  process.exitCode = 1;
});
