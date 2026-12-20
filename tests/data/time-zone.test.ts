import { expectReply, replies } from '../helpers/replies.js';
import assert from 'node:assert/strict';
import { afterAll, describe, test } from 'vitest';
import { z } from 'zod';
import type { Ai } from '../../src/server/use-cases/bot/ai-types.js';
import { modelItem } from '../../src/server/integrations/xai/responses.js';
import { processScoringMessage } from '../../src/server/use-cases/bot/scoring-agent.js';
import { botToolCallSchema } from '../../src/server/use-cases/bot/tool-definitions.js';
import { systemPrompt, tools } from '../../src/server/use-cases/bot/xai.js';
import { parse } from '../../src/shared/schemas.js';
import {
  formatDateTimeInZone,
  isValidTimeZone,
  timeZoneSchema,
} from '../../src/shared/time-zone.js';
import { createTestBotService, fixture, issueBrowserSession, sqlRow } from '../support.js';

const setTimeZoneResult = z.object({
  timeZone: z.string(),
  currentLocalDateTime: z.string(),
});

describe('time zone validation, system prompt, and bot set_timezone tool', () => {
  const { env, fetch, sqlite } = fixture();

  afterAll(() => {
    sqlite.close();
  });

  function readUserTimeZone(userId: string): string | number | null {
    const row = sqlRow(sqlite.prepare('SELECT time_zone FROM users WHERE id=?').get(userId));
    return row.time_zone ?? null;
  }

  async function seedWalkGuide(sender: string) {
    const { bot, profile } = await createTestBotService(env, sender);
    sqlite.prepare('UPDATE user_rubrics SET document=? WHERE user_id=?').run(
      JSON.stringify({
        notes: 'Walking guide',
        rules: [
          {
            id: 'walk',
            title: 'Walking',
            unit: 'walk',
            criteria: 'A walk.',
            points: 5,
          },
        ],
      }),
      profile.id,
    );
    return { bot, profile };
  }

  test('validates IANA time zone identifiers and rejects offsets, whitespace, and non-strings', () => {
    const validZones = [
      'UTC',
      'Etc/UTC',
      'America/New_York',
      'Europe/Berlin',
      'Asia/Tokyo',
      'America/Argentina/Buenos_Aires',
      'America/Port-au-Prince',
      'Etc/GMT+5',
    ];
    for (const zone of validZones) {
      assert.equal(isValidTimeZone(zone), true, `Expected valid IANA zone: ${zone}`);
      assert.equal(timeZoneSchema.safeParse(zone).success, true);
    }

    const invalidStrings = [
      '',
      '   ',
      ' America/New_York',
      'America/New_York ',
      'Mars/Olympus',
      'Not/A_Zone',
      'Lisbon',
      '+02:00',
      '-05:00',
      'UTC+2',
      '../UTC',
    ];
    for (const bad of invalidStrings) {
      assert.equal(isValidTimeZone(bad), false, `Expected invalid zone: ${bad}`);
      assert.equal(timeZoneSchema.safeParse(bad).success, false);
    }

    for (const nonString of [null, undefined, 123, {}, []]) {
      assert.equal(isValidTimeZone(nonString), false);
      assert.equal(timeZoneSchema.safeParse(nonString).success, false);
    }
  });

  test('formats configured vs unknown time zones in systemPrompt and advertises strict set_timezone schema', () => {
    const fixedNow = new Date('2026-12-08T20:30:00Z');
    const rubric = { notes: 'Scoring guide', rules: [], version: 1 };

    const tokyoPrompt = systemPrompt('Japanese', rubric, null, 'Asia/Tokyo', fixedNow);
    assert.match(tokyoPrompt, /Asia\/Tokyo/);
    assert.match(tokyoPrompt, /2026-12-09 05:30/);
    assert.match(tokyoPrompt, /set_timezone/);
    assert.ok(!tokyoPrompt.includes('Europe/Lisbon'));

    const nyPrompt = systemPrompt('English', rubric, null, 'America/New_York', fixedNow);
    assert.match(nyPrompt, /America\/New_York/);
    assert.match(nyPrompt, /2026-12-08 15:30/);
    assert.ok(!nyPrompt.includes('Europe/Lisbon'));

    for (const unknown of [null, undefined, 'Mars/Olympus']) {
      const prompt = systemPrompt('English', rubric, null, unknown, fixedNow);
      assert.match(prompt, /unknown/i);
      assert.match(prompt, /2026-12-08 20:30 UTC/);
      assert.match(prompt, /ask the owner for their time zone/i);
      assert.match(prompt, /set_timezone/);
      assert.ok(!prompt.includes('Europe/Lisbon'));
    }

    const setTool = tools.find((tool) => tool.name === 'set_timezone');
    assert.ok(setTool, 'set_timezone tool is advertised');
    assert.deepEqual(Object.keys(setTool.parameters.properties), ['timeZone']);
    assert.deepEqual(setTool.parameters.required, ['timeZone']);
    assert.equal(setTool.parameters.additionalProperties, false);
    for (const tool of tools) {
      assert.ok(!tool.description.includes('Europe/Lisbon'));
    }
  });

  test('isolates set_timezone per user, rejects invalid/owner-injected args, and handles idempotent replay vs conflict', async () => {
    const { bot: botA, profile: a } = await createTestBotService(env, '401');
    const { bot: botB, profile: b } = await createTestBotService(env, '402');
    const turnA = await botA.openTurn({
      id: 'tz-turn-a',
      chatId: '401',
      text: 'Set my timezone',
    });
    const turnB = await botB.openTurn({
      id: 'tz-turn-b',
      chatId: '402',
      text: 'Other user message',
    });
    assert.equal(turnA.profile?.time_zone, null);
    assert.equal(turnB.profile?.time_zone, null);

    for (const badArgs of [{ timeZone: 'Mars/Phobos' }, { timeZone: '+02:00' }, {}]) {
      await assert.rejects(
        async () =>
          botA.runTool(
            parse(botToolCallSchema, {
              turnId: 'tz-turn-a',
              callId: `bad-${JSON.stringify(badArgs)}`,
              name: 'set_timezone',
              args: badArgs,
            }),
          ),
        { status: 400 },
      );
    }

    for (const field of ['userId', 'user_id', 'accountId', 'ownerId', 'tenantId', 'extra']) {
      await assert.rejects(
        async () =>
          botA.runTool(
            parse(botToolCallSchema, {
              turnId: 'tz-turn-a',
              callId: `owner-${field}`,
              name: 'set_timezone',
              args: { timeZone: 'Asia/Tokyo', [field]: '402' },
            }),
          ),
        { status: 400 },
      );
    }

    const first = setTimeZoneResult.parse(
      await botA.runTool({
        turnId: 'tz-turn-a',
        callId: 'tz-set-1',
        name: 'set_timezone',
        args: { timeZone: 'Asia/Tokyo' },
      }),
    );
    assert.equal(first.timeZone, 'Asia/Tokyo');
    assert.match(first.currentLocalDateTime, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    assert.equal(readUserTimeZone(a.id), 'Asia/Tokyo');
    assert.equal(readUserTimeZone(b.id), null);

    const cookieA = await issueBrowserSession(env, a.id);
    const cookieB = await issueBrowserSession(env, '402');
    const profileA = await expectReply(
      await fetch('https://ritm.test/api/profile', {
        headers: { Cookie: cookieA },
      }),
      replies.profile,
    );
    const profileB = await expectReply(
      await fetch('https://ritm.test/api/profile', {
        headers: { Cookie: cookieB },
      }),
      replies.profile,
    );
    assert.equal(profileA.time_zone, 'Asia/Tokyo');
    assert.equal(profileB.time_zone, null);

    const replayed = setTimeZoneResult.parse(
      await botA.runTool({
        turnId: 'tz-turn-a',
        callId: 'tz-set-1',
        name: 'set_timezone',
        args: { timeZone: 'Asia/Tokyo' },
      }),
    );
    assert.deepEqual(replayed, first);

    await assert.rejects(
      botA.runTool({
        turnId: 'tz-turn-a',
        callId: 'tz-set-1',
        name: 'set_timezone',
        args: { timeZone: 'Europe/Berlin' },
      }),
      { status: 409 },
    );
    assert.equal(readUserTimeZone(a.id), 'Asia/Tokyo');
  });

  test('uses updated local datetime when setting timezone and recording an event in the same turn', async () => {
    const userId = '403';
    const { bot, profile } = await seedWalkGuide(userId);
    let step = 0;
    let delivered = '';
    const ai: Ai = {
      route: async () => ({ inScope: true, threadId: null, language: 'English' }),
      respond: async (options) => {
        step++;
        const instructions = String(options.instructions);
        if (step === 1) {
          assert.match(instructions, /Account time zone: unknown/);
          assert.match(instructions, /UTC/);
          assert.ok(!instructions.includes('Europe/Lisbon'));
          return {
            output: [
              {
                type: 'function_call',
                call_id: 'set-tz',
                name: 'set_timezone',
                arguments: JSON.stringify({ timeZone: 'America/New_York' }),
              },
            ],
          };
        }
        const input = z.array(modelItem).parse(options.input);
        if (step === 2) {
          const tzOut = input.find(
            (item) => item.type === 'function_call_output' && item.call_id === 'set-tz',
          );
          assert.ok(tzOut?.output);
          const parsed = setTimeZoneResult.parse(JSON.parse(tzOut.output) as unknown);
          assert.equal(parsed.timeZone, 'America/New_York');
          const [date, time] = parsed.currentLocalDateTime.split(' ');
          assert.ok(date && time);
          return {
            output: [
              {
                type: 'function_call',
                call_id: 'add-after-tz',
                name: 'add_event',
                arguments: JSON.stringify({
                  date,
                  time,
                  title: 'New York walk',
                  context: 'After setting timezone',
                  description: 'Recorded with updated local time',
                  ruleId: 'walk',
                  rubricVersion: 1,
                  quantity: 1,
                  unitPoints: null,
                  scoreReason: null,
                }),
              },
            ],
          };
        }
        return {
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: 'Saved America/New_York and walk (+5).' }],
            },
          ],
        };
      },
      summarize: async () => 'Set timezone to America/New_York and recorded walk.',
    };

    await processScoringMessage({
      turnId: `telegram-${701}`,
      chatId: 403,
      text: 'I am in New York, record my walk just now',
      bot,
      ai,
      send: async (reply) => {
        delivered = reply;
      },
    });
    assert.equal(step, 3);
    assert.match(delivered, /Saved America\/New_York/);
    assert.equal(readUserTimeZone(profile.id), 'America/New_York');
    const { bot: refreshedBot } = await createTestBotService(env, userId);
    const nextTurn = await refreshedBot.openTurn({
      id: 'tz-turn-403-next',
      chatId: '403',
      text: 'Next turn check',
    });
    assert.equal(nextTurn.profile?.time_zone, 'America/New_York');
    assert.equal(
      formatDateTimeInZone(new Date('2026-12-08T20:30:00Z'), 'America/New_York'),
      '2026-12-08 15:30',
    );
  });
});
