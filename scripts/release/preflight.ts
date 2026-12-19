import { localSurfaces } from './surfaces.js';
import { siteSettings } from './installation.js';
import { runtimeValues } from './configuration.js';
import { checkWorkerConfig, targetConfig, targetSchema } from './worker-config.js';

localSurfaces();
const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--config-only') {
  checkWorkerConfig();
  console.log('Checked Worker routes, assets, D1, migrations, queues, cron and rate limits.');
} else if (!args.length) {
  const target = targetSchema.parse(process.env.DEPLOY_TARGET || 'production');
  const config = targetConfig(target, process.env);
  siteSettings(process.env, target, `https://${config.routes[0].pattern}`);
  runtimeValues(config, target, { ...process.env, PREVIEW_GENERATION: 'preflight' });
  console.log(
    'Release settings checked locally. Verify delivery, D1 recovery readiness and migration compatibility before deployment.',
  );
} else {
  throw Error('Usage: npm run preflight -- [--config-only]');
}
