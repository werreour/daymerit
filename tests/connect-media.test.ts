import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'vitest';
import { connectMedia } from '../src/shared/connect-media.js';

const LFS_POINTER_PREFIX = Buffer.from('version https://git-lfs.github.com/spec/v1');

describe('connect walkthrough media integrity', () => {
  test('every connectMedia source and poster exists, is real media bytes, and matches its SHA-256 filename hash', () => {
    const entries = Object.entries(connectMedia);
    assert.ok(entries.length > 0, 'Expected at least one connectMedia entry');

    for (const [assistant, media] of entries) {
      for (const [field, urlPath] of [
        ['source', media.source],
        ['poster', media.poster],
      ] as const) {
        const match = /^\/connect-media\/([a-z-]+-([a-f0-9]{16})\.(?:mp4|webp))$/.exec(urlPath);
        assert.ok(
          match?.[1] && match[2],
          `Invalid fingerprinted path for ${assistant}.${field}: ${urlPath}`,
        );

        const filePath = join('public', 'connect-media', match[1]);
        assert.equal(existsSync(filePath), true, `Missing media file: ${filePath}`);

        const bytes = readFileSync(filePath);
        assert.equal(
          bytes.subarray(0, LFS_POINTER_PREFIX.length).equals(LFS_POINTER_PREFIX),
          false,
          `${filePath} is a Git LFS pointer instead of media bytes (run "git lfs pull")`,
        );

        const actualHash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
        assert.equal(actualHash, match[2], `SHA-256 prefix mismatch for ${filePath}`);
      }
    }
  });
});
