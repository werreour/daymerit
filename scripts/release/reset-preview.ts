import { ReleaseError } from './installation.js';
import { clearPreviewData } from './publish.js';

try {
  await clearPreviewData(process.env, fetch);
  console.log('Cleared preview application data and verified the active generation.');
} catch (error) {
  console.error(
    error instanceof ReleaseError ? error.message : 'Preview reset could not be verified.',
  );
  process.exitCode = 1;
}
