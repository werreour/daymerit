import { replies } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import { afterEach, beforeEach, describe, test } from 'vitest';
import { ApiError } from '../../src/client/api/index.js';
import { markdownExport } from '../../src/client/settings/data-export.js';
import { ensureUser } from '../helpers/accounts.js';
import { encodeEventCursor } from '../../src/shared/calendar-api.js';
import { ACCOUNT_PRECONDITION_HEADER } from '../../src/shared/config.js';
import { fixture, issueBrowserSession } from '../support.js';

describe('Markdown ZIP export', () => {
  let env: ReturnType<typeof fixture>['env'];
  let fetch: ReturnType<typeof fixture>['fetch'];
  let sqlite: ReturnType<typeof fixture>['sqlite'];
  let sessionCookie = '';
  let otherCookie = '';

  const guide = {
    notes: '## General instruction\n\n**Keep it meaningful.**',
    rules: [
      {
        id: 'focus',
        title: 'Focus',
        unit: 'session',
        points: { min: 1, max: 10 },
        criteria: '- Choose by effort.',
      },
    ],
  };

  const paths: string[] = [];
  const profilePreconditions: Array<string | undefined> = [];

  async function read(path: string, accountId?: string) {
    paths.push(path);
    if (path === '/api/profile') {
      profilePreconditions.push(accountId);
    }
    const response = await fetch(`https://daymerit.test${path}`, {
      headers: {
        Cookie: sessionCookie,
        ...(accountId ? { [ACCOUNT_PRECONDITION_HEADER]: accountId } : {}),
      },
    });
    const data = await response.json();
    if (!response.ok) {
      throw Error(replies.error.parse(data).error);
    }
    return data;
  }

  beforeEach(async () => {
    ({ env, fetch, sqlite } = fixture());
    paths.length = 0;
    profilePreconditions.length = 0;
    sessionCookie = await issueBrowserSession(env, '123');
    await ensureUser(env, 'other');
    otherCookie = await issueBrowserSession(env, 'other');
    sqlite
      .prepare('UPDATE user_rubrics SET document=? WHERE user_id=?')
      .run(JSON.stringify(guide), '123');
    for (let index = 0; index < 110; index++) {
      sqlite
        .prepare(
          'INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,?,?,?,?,?,?)',
        )
        .run(
          `export-${index}`,
          '2026-12-05',
          '09:30',
          `Focused work ${index}`,
          index === 0 ? -3 : 2,
          `Context 🌿\n\n${'Long context. '.repeat(400)}`,
          '## Notes\n\n- A useful result.',
          '123',
        );
    }
    sqlite
      .prepare(
        'INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,?,?,?,?,?,?)',
      )
      .run('private-other', '2026-12-06', '12:00', 'OTHER USER PRIVATE', 3, '', '', 'other');
  });

  afterEach(() => {
    sqlite.close();
  });

  test('exports all pages with limit=100, opaque cursors, account precondition, and zero credential or cross-user leaks', async () => {
    paths.length = 0;
    profilePreconditions.length = 0;
    const archive = unzipSync(await markdownExport(read, undefined, '123'));
    assert.deepEqual(
      profilePreconditions,
      ['123', '123'],
      'Initial and final /api/profile reads pin the displayed account precondition',
    );
    const files = Object.fromEntries(
      Object.entries(archive).map(([name, bytes]) => [name, strFromU8(bytes)]),
    );
    assert.deepEqual(Object.keys(files).sort(), [
      'README.md',
      'account.md',
      'days/2026-12-05.md',
      'scoring-guide.md',
    ]);
    assert.equal((files['days/2026-12-05.md']?.match(/^## 09:30/gm) || []).length, 110);
    assert.ok(files['days/2026-12-05.md']?.includes('Context 🌿'));
    assert.ok(files['days/2026-12-05.md']?.includes('**Points:** -3'));
    assert.ok(files['scoring-guide.md']?.includes('Points per session: 1 to 10'));
    assert.ok(files['scoring-guide.md']?.includes('**Keep it meaningful.**'));
    assert.ok(
      paths.some(
        (path) =>
          path.includes('from=0001-01-01') &&
          path.includes('to=9999-12-31') &&
          path.includes('limit=100') &&
          path.includes('cursor=') &&
          path.includes('snapshot='),
      ),
      'All pages are exported with limit=100, explicit date bounds and opaque string cursors',
    );
    assert.ok(
      !paths.some((path) => /[?&]cursor=\d+(?:&|$)/.test(path)),
      'Export never sends numeric offset cursors',
    );
    assert.ok(!Object.values(files).join('').includes('OTHER USER PRIVATE'));
    assert.ok(!Object.values(files).join('').includes(sessionCookie));
    assert.ok(
      !Object.values(files)
        .join('')
        .includes(env.PASSWORD_PEPPER || ''),
    );
  });

  test('detects concurrent calendar/guide mutations, unauthenticated reads, and account switches', async () => {
    await assert.rejects(
      markdownExport(async (path, expectedAccount) => {
        if (path.includes('cursor=')) {
          sqlite.prepare('UPDATE events SET points=3 WHERE id=?').run('export-0');
        }
        return read(path, expectedAccount);
      }),
      /Calendar changed/,
    );
    let guides = 0;
    await assert.rejects(
      markdownExport(async (path, expectedAccount) => {
        if (path === '/api/rubric' && ++guides === 2) {
          sqlite.prepare('UPDATE user_rubrics SET version=version+1 WHERE user_id=?').run('123');
        }
        return read(path, expectedAccount);
      }),
      /Calendar changed/,
    );
    await assert.rejects(
      markdownExport(async (path) => {
        const response = await fetch(`https://daymerit.test${path}`);
        if (!response.ok) {
          throw Error('Unauthenticated');
        }
        return response.json();
      }),
      /Unauthenticated/,
    );

    // Cookie already switched before export starts must reject on the initial /api/profile request.
    let preSwitchedCalls = 0;
    await assert.rejects(
      markdownExport(
        async (path, expectedAccount) => {
          preSwitchedCalls += 1;
          assert.equal(path, '/api/profile');
          assert.equal(expectedAccount, '123');
          const response = await fetch(`https://daymerit.test${path}`, {
            headers: {
              Cookie: otherCookie,
              ...(expectedAccount ? { [ACCOUNT_PRECONDITION_HEADER]: expectedAccount } : {}),
            },
          });
          const data = await response.json();
          if (!response.ok) {
            throw Error(replies.error.parse(data).error);
          }
          return data;
        },
        undefined,
        '123',
      ),
      /The signed-in account changed/,
    );
    assert.equal(
      preSwitchedCalls,
      1,
      'Pre-switched cookie stops export immediately on initial /api/profile precondition',
    );

    // Even a custom reader that drops the header must reject a mismatched initial profile ID.
    await assert.rejects(
      markdownExport(
        async (path) => {
          const response = await fetch(`https://daymerit.test${path}`, {
            headers: { Cookie: otherCookie },
          });
          return response.json();
        },
        undefined,
        '123',
      ),
      /Calendar changed/,
    );

    // Matching guide/snapshot versions cannot defeat the server-side account precondition.
    await assert.rejects(
      markdownExport(async (path, expectedAccount) => {
        const response = await fetch(`https://daymerit.test${path}`, {
          headers: {
            Cookie: path === '/api/profile' && !expectedAccount ? sessionCookie : otherCookie,
            ...(expectedAccount ? { [ACCOUNT_PRECONDITION_HEADER]: expectedAccount } : {}),
          },
        });
        const data = await response.json();
        if (!response.ok) {
          throw Error(replies.error.parse(data).error);
        }
        return data;
      }),
      /The signed-in account changed/,
    );

    let firstGuide = true;
    await assert.rejects(
      markdownExport(async (path, expectedAccount) => {
        // A -> B -> A: revision numbers and final profile can match despite a foreign guide.
        const cookie = path === '/api/rubric' && firstGuide ? otherCookie : sessionCookie;
        if (path === '/api/rubric') {
          firstGuide = false;
        }
        const response = await fetch(`https://daymerit.test${path}`, {
          headers: {
            Cookie: cookie,
            ...(expectedAccount ? { [ACCOUNT_PRECONDITION_HEADER]: expectedAccount } : {}),
          },
        });
        const data = await response.json();
        if (!response.ok) {
          throw Error(replies.error.parse(data).error);
        }
        return data;
      }),
      /The signed-in account changed/,
    );

    const identityOverride = await fetch('https://daymerit.test/api/events', {
      headers: { Cookie: sessionCookie, [ACCOUNT_PRECONDITION_HEADER]: 'other' },
    });
    assert.equal(
      identityOverride.status,
      409,
      'An expected account is a precondition, never an identity override',
    );

    // A custom reader that omits preconditions must still reject foreign event ownership.
    await assert.rejects(
      markdownExport(async (path, expectedAccount) => {
        if (path.startsWith('/api/events')) {
          const response = await fetch(`https://daymerit.test${path}`, {
            headers: { Cookie: otherCookie },
          });
          return response.json();
        }
        return read(path, expectedAccount);
      }),
      /Calendar changed/,
    );
  });

  test('rejects numeric, repeated, and non-progressing pagination cursors and honors AbortSignal', async () => {
    await assert.rejects(
      markdownExport(async (path, expectedAccount) => {
        if (path.startsWith('/api/events')) {
          return { events: [], snapshot: 1, nextCursor: 50 };
        }
        return read(path, expectedAccount);
      }),
    );

    const syntheticEvent = (id: string) => ({
      id,
      user_id: '123',
      date: '2026-12-05',
      time: '09:30',
      title: `Synthetic ${id}`,
      points: 1,
      context: '',
      description: '',
      version: 1,
      created_at: '2026-12-05',
      updated_at: '2026-12-05',
    });
    const repeatedCursor = encodeEventCursor({ date: '2026-12-05', time: '09:30', id: 'loop-1' });
    let loopCalls = 0;
    await assert.rejects(
      markdownExport(async (path, expectedAccount) => {
        if (path.startsWith('/api/events')) {
          loopCalls += 1;
          return {
            events: [syntheticEvent(`loop-${loopCalls}`)],
            snapshot: 1,
            nextCursor: repeatedCursor,
          };
        }
        return read(path, expectedAccount);
      }),
      /Invalid export pagination/,
    );
    await assert.rejects(
      markdownExport(async (path, expectedAccount) => {
        if (path.startsWith('/api/events')) {
          return { events: [], snapshot: 1, nextCursor: repeatedCursor };
        }
        return read(path, expectedAccount);
      }),
      /Invalid export pagination/,
    );

    const aborted = new AbortController();
    aborted.abort();
    await assert.rejects(markdownExport(read, aborted.signal), { name: 'AbortError' });
  });

  test('retries 429 with bounded Retry-After clamping up to 3 attempts, skips non-429 retries, and aborts waits immediately', async () => {
    {
      const waits: number[] = [];
      let pageOneAttempts = 0;
      const archiveAfterRetry = unzipSync(
        await markdownExport(
          async (path, expectedAccount) => {
            if (
              path.startsWith('/api/events') &&
              path.includes('limit=100') &&
              !path.includes('cursor=')
            ) {
              pageOneAttempts += 1;
              if (pageOneAttempts === 1) {
                throw new ApiError('Too many requests. Try again later.', 429, 2);
              }
              if (pageOneAttempts === 2) {
                throw new ApiError('Too many requests. Try again later.', 429, 0);
              }
            }
            return read(path, expectedAccount);
          },
          undefined,
          '123',
          async (delayMs) => {
            waits.push(delayMs);
          },
        ),
      );
      assert.equal(pageOneAttempts, 3);
      assert.deepEqual(waits, [2000, 1000]);
      assert.equal(
        (strFromU8(archiveAfterRetry['days/2026-12-05.md']!).match(/^## 09:30/gm) || []).length,
        110,
      );
    }

    {
      // Huge Retry-After clamps to 60s and stops after 3 total attempts.
      const waits: number[] = [];
      let attempts = 0;
      await assert.rejects(
        markdownExport(
          async () => {
            attempts += 1;
            throw new ApiError('Too many requests. Try again later.', 429, 999);
          },
          undefined,
          '123',
          async (delayMs) => {
            waits.push(delayMs);
          },
        ),
        (error: unknown) => error instanceof ApiError && error.status === 429,
      );
      assert.equal(attempts, 3);
      assert.deepEqual(waits, [60_000, 60_000]);
    }

    {
      // Missing Retry-After uses bounded default delay (5s).
      const waits: number[] = [];
      let attempts = 0;
      await markdownExport(
        async (path, expectedAccount) => {
          if (path === '/api/rubric' && attempts === 0) {
            attempts += 1;
            throw new ApiError('Too many requests. Try again later.', 429);
          }
          return read(path, expectedAccount);
        },
        undefined,
        '123',
        async (delayMs) => {
          waits.push(delayMs);
        },
      );
      assert.deepEqual(waits, [5000]);
    }

    {
      // Non-429 ApiErrors (e.g. 409) never retry even if retryAfterSeconds is set.
      const waits: number[] = [];
      let attempts = 0;
      await assert.rejects(
        markdownExport(
          async () => {
            attempts += 1;
            throw new ApiError('Calendar changed. Refresh and try again.', 409, 2);
          },
          undefined,
          '123',
          async (delayMs) => {
            waits.push(delayMs);
          },
        ),
        /Calendar changed/,
      );
      assert.equal(attempts, 1);
      assert.deepEqual(waits, []);
    }

    {
      // Real cancellable waitWithAbort cancels immediately on signal abort without waiting 60s.
      const controller = new AbortController();
      let attempts = 0;
      const startedAt = Date.now();
      const promise = markdownExport(
        async () => {
          attempts += 1;
          setTimeout(() => controller.abort(), 10);
          throw new ApiError('Too many requests. Try again later.', 429, 60);
        },
        controller.signal,
        '123',
      );
      await assert.rejects(promise, { name: 'AbortError' });
      assert.equal(attempts, 1);
      assert.ok(Date.now() - startedAt < 2000, 'Aborted 429 wait must settle immediately');
    }
  });

  test('exports empty accounts without day files', async () => {
    sqlite.prepare('DELETE FROM events WHERE user_id=?').run('123');
    assert.deepEqual(Object.keys(unzipSync(await markdownExport(read))).sort(), [
      'README.md',
      'account.md',
      'scoring-guide.md',
    ]);
  });
});
