import './scripts/build/prompts.js';
import { appendFileSync, mkdirSync } from 'node:fs';
import type { Reporter } from 'vitest/node';
import { defineConfig } from 'vitest/config';

const release = process.env.DAYMERIT_RELEASE_TESTS === '1';
const attempts: Reporter = {
  onTestCaseResult(test) {
    const diagnostics = test.diagnostic();
    if (!diagnostics?.retryCount && test.result().state !== 'failed') {
      return;
    }
    mkdirSync('output/release-tests', { recursive: true });
    appendFileSync(
      'output/release-tests/vitest.jsonl',
      `${JSON.stringify({ name: test.fullName, diagnostics, attempts: test.attempts() })}\n`,
    );
    if (diagnostics?.flaky) {
      console.warn(`Flaky Vitest result: ${test.fullName}`);
    }
  },
};
export default defineConfig({
  test: {
    ...(release ? { retry: 1, allowOnly: false, reporters: ['default', attempts] } : {}),
    environment: 'node',
    setupFiles: ['./tests/node-crypto.ts'],
    pool: 'forks',
    isolate: true,
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 15_000,
    teardownTimeout: 15_000,
    include: ['tests/**/*.test.ts'],
  },
});
