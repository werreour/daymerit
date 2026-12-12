import { runtimeValues } from './configuration.js';
import { targetConfig, targetSchema } from './worker-config.js';

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--config-only') {
  targetConfig('production');
  console.log('Checked Worker routes, assets, D1, migrations, queues, cron and rate limits.');
} else if (!args.length) {
  const target = targetSchema.parse(process.env.DEPLOY_TARGET || 'production');
  const config = targetConfig(target, process.env.PREVIEW_DATABASE_ID);
  runtimeValues(config, target, { ...process.env, PREVIEW_GENERATION: 'preflight' });
  console.log(
    'Release settings checked locally. Verify delivery, backups and migration compatibility before deployment.',
  );
} else {
  throw Error('Usage: npm run preflight -- [--config-only]');
}
