import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    pool: 'forks',
    isolate: true,
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 15_000,
    teardownTimeout: 15_000,
    include: ['tests/*.test.ts'],
  },
});
