import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { SUPPORTED_LANGUAGES } from '../../src/shared/i18n/languages.js';
import { beforeAll, test, vi } from 'vitest';
import { createTestBotService, createTestTelegramServices, fixture } from '../support.js';
import { processScoringMessage } from '../../src/server/use-cases/bot/scoring-agent.js';
import { DiscordClient } from '../../src/server/use-cases/bot/discord-client.js';
import { WhatsAppClient } from '../../src/server/use-cases/bot/whatsapp-client.js';
import { periodStats } from '../../src/server/use-cases/bot/period-stats.js';
import { createTelegramRuntime } from '../../src/server/use-cases/bot/runtime.js';
import { statisticsSvg } from '../../src/server/use-cases/bot/statistics-card.js';
import { statisticsPng } from '../../src/server/use-cases/bot/statistics-renderer.js';
import { unpackRecap } from '../../src/server/use-cases/bot/statistics-reply.js';
import { telegramReply } from '../../src/server/use-cases/bot/telegram-reply.js';
import { outputText } from '../../src/server/use-cases/bot/xai.js';
import { runTool } from '../../src/server/use-cases/bot/tool-execution.js';

beforeAll(async () => {
  // Emulate Wrangler's binary module imports, but run the actual Worker
  // initializer and renderer. Charts must be ready before the first request.
  vi.doMock('@resvg/resvg-wasm/index_bg.wasm', async () => ({
    default: new WebAssembly.Module(await readFile('node_modules/@resvg/resvg-wasm/index_bg.wasm')),
  }));
  for (const name of ['latin', 'latin-ext', 'cyrillic']) {
    const path = `@fontsource-variable/onest/files/onest-${name}-wght-normal.woff2`;
    vi.doMock(path, async () => ({
      default: new Uint8Array(await readFile(`node_modules/${path}`)).buffer,
    }));
  }
  vi.doMock('../../src/server/fonts/calendar-cjk.ttf', async () => ({
    default: new Uint8Array(await readFile('src/server/fonts/calendar-cjk.ttf')).buffer,
  }));
  vi.doMock('cloudflare:workers', () => ({ WorkerEntrypoint: class {} }));
  await import('../../src/server/worker.js');
});

test('Sunday weeks align chart totals and prior periods without shifting rolling windows', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { store, profile } = await createTestBotService(env, '5644');
  sqlite
    .prepare('UPDATE users SET date_format=?,time_format=?,week_start=? WHERE id=?')
    .run('mdy', '12h', 'sunday', profile.id);
  sqlite
    .prepare('INSERT INTO events(id,date,time,title,points,user_id) VALUES(?,?,?,?,?,?)')
    .run('run', '2026-12-13', '18:30', 'Run', 4, profile.id);
  const week = await periodStats(store, 'week', '2026-12-14');
  assert.deepEqual([week.from, week.to, week.totalPoints], ['2026-12-13', '2026-12-19', 4]);
  assert.equal(week.reflectionEvidence.previousPeriods[0]?.from, '2026-12-06');
  const rolling = await periodStats(store, 7, '2026-12-14');
  assert.equal(rolling.from, '2026-12-08');
  const day = await periodStats(store, 'day', '2026-12-13');
  assert.match(statisticsSvg(day, 'English'), /6:30 PM/);
});

test('period charts isolate accounts and distinguish zero, missing and negative days across month boundaries', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { bot, store, profile } = await createTestBotService(env, '234');
  const other = await createTestBotService(env, '235');
  const insert = sqlite.prepare(
    'INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,?,?,?,?,?,?)',
  );
  insert.run('one', '2026-02-28', '09:00', 'Walk', -2, 'Rain', 'Park', profile.id);
  insert.run('two', '2026-02-28', '09:00', 'Tea', 0, 'Rest', 'Tea', profile.id);
  insert.run('three', '2026-03-01', '10:00', 'Rest', 0, 'Quiet', '', profile.id);
  insert.run('one', '2026-02-28', '09:00', 'Other', 200, 'Hidden', 'Private', other.profile.id);
  sqlite
    .prepare('UPDATE users SET target_period=?,target_hundredths=? WHERE id=?')
    .run('month', 28000, profile.id);
  const week = await periodStats(store, 'week', '2026-03-01');
  assert.deepEqual(
    [week.from, week.to, week.totalPoints, week.eventCount],
    ['2026-02-23', '2026-03-01', -2, 3],
  );
  assert.equal(week.days[0]?.count, 0);
  assert.equal(week.days[6]?.count, 1);
  assert.equal(week.days[0]?.goal, 10);
  assert.equal(week.days[6]?.goal, 280 / 31);
  assert.equal(week.target, 69.03225806);
  const today = await periodStats(store, 'day', '2026-02-28');
  assert.ok('activities' in today);
  assert.equal(today.activities[0]?.context, 'Rain');
  assert.ok('sampleActivities' in week);
  assert.equal(week.sampleActivities[0]?.context, 'Rain');
  assert.equal(week.loggedDays, 2);
  assert.equal(week.pointsRemaining, 71.03225806);
  assert.doesNotMatch(JSON.stringify(week), /Hidden|Private/);
  assert.doesNotMatch(JSON.stringify(today), /Hidden|Private/);
  assert.equal(statisticsSvg(today, 'Russian').match(/09:00/g)?.length, 1);
  const month = await periodStats(store, 'month', '2026-03-01');
  const svg = statisticsSvg(month, 'English');
  assert.equal(svg.match(/stroke-dasharray/g)?.length, 5);
  for (let date = 1; date <= 31; date++) {
    assert.ok(svg.includes(`>${date} `));
  }
  const png = statisticsPng(month, 'Russian');
  assert.ok(png);
  assert.deepEqual([...png.slice(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(Buffer.from(png).readUInt32BE(20) > 1000);
  const call = {
    name: 'period_stats',
    call_id: 'test',
    arguments: JSON.stringify({ period: 'month', date: '2026-03-01' }),
  };
  assert.match(JSON.stringify(await runTool(bot, 'test', call, false)), /Invalid tool/);
});

test('the Worker renders all supported locales with real weekday labels on Asian calendars', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { store } = await createTestBotService(env, '234');
  const week = await periodStats(store, 'week', '2026-12-14');
  const month = await periodStats(store, 'month', '2026-12-14');
  for (const language of SUPPORTED_LANGUAGES) {
    const png = statisticsPng(week, language);
    assert.ok(png, language);
    assert.equal(Buffer.from(png).readUInt32BE(16), 840);
  }
  assert.match(statisticsSvg(week, 'pt'), />sáb</u);
  assert.match(statisticsSvg(month, 'pt'), />20 dom</u);
  assert.match(statisticsSvg(month, 'zh'), />14 周一</u);
  assert.match(statisticsSvg(month, 'ja'), />14\(月\)</u);
  assert.notDeepEqual(statisticsPng(month, 'ja'), statisticsPng(month, 'zh'));
});

for (const rejectPhoto of [false, true]) {
  test(`Telegram delivers a chart once and preserves caption entities (photo rejection: ${rejectPhoto})`, async ({
    onTestFinished,
  }) => {
    const { env, sqlite } = fixture();
    onTestFinished(() => sqlite.close());
    await createTestBotService(env, '234');
    let steps = 0;
    const sent: string[] = [];
    const runtime = createTelegramRuntime({
      token: 'mock',
      allowedIds: null,
      services: createTestTelegramServices(env),
      ai: {
        route: async () => ({ inScope: true, threadId: null, language: 'en' }),
        respond: async () => ({
          output:
            ++steps === 1
              ? [
                  {
                    type: 'function_call',
                    name: 'period_stats',
                    call_id: 'stats',
                    arguments: JSON.stringify({ period: 'week', date: '2026-12-07' }),
                  },
                ]
              : [
                  {
                    type: 'message',
                    role: 'assistant',
                    content: [
                      {
                        type: 'output_text',
                        text: JSON.stringify({
                          caption: { sections: [] },
                          reflection: ['Omit for an empty period.'],
                        }),
                      },
                    ],
                  },
                ],
        }),
        summarize: async () => '',
      },
      fetcher: async (url, init) => {
        const method =
          new URL(url instanceof Request ? url.url : url).pathname.split('/').at(-1) ?? '';
        if (method !== 'sendChatAction') {
          sent.push(method);
        }
        if (method === 'sendPhoto') {
          const bytes = Buffer.from(await new Response(init?.body).arrayBuffer());
          assert.ok(bytes.includes(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])));
          assert.ok(bytes.includes('13 Dec 2026 · 0 points'));
          assert.ok(bytes.includes('caption_entities'));
          assert.ok(bytes.includes('"type":"bold"'));
          if (rejectPhoto) {
            return Response.json({ ok: false, error_code: 400, description: 'Bad photo' });
          }
        }
        if (method === 'sendMessage') {
          assert.ok(typeof init?.body === 'string');
          assert.match(init.body, /13 Dec 2026 · 0 points/);
        }
        return Response.json({ ok: true, result: {} });
      },
    });
    const update = {
      update_id: 45678,
      message: {
        message_id: 1,
        date: 1700000000,
        from: { id: 234, is_bot: false, first_name: 'Test' },
        chat: { id: 234, type: 'private' as const, first_name: 'Test' },
        text: 'How was my week?',
      },
    };
    await runtime.handle(update);
    await runtime.handle(update);
    assert.deepEqual(sent, rejectPhoto ? ['sendPhoto', 'sendMessage'] : ['sendPhoto']);
    assert.equal(steps, 2);
    // ICU versions differ on thin spaces around the date range separator.
    const saved = sqlite.prepare('SELECT reply FROM bot_turns').get()?.reply;
    assert.ok(typeof saved === 'string');
    assert.equal(saved.replaceAll('\u2009–\u2009', '–'), '7–13 Dec 2026 · 0 points');
  });
}

test('four-digit targets and totals stay distinct from per-event limits and fractional goals', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { store, profile } = await createTestBotService(env, '234');
  const insert = sqlite.prepare(
    'INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,?,?,?,?,?,?)',
  );
  for (const [i, points] of [999, 1].entries()) {
    insert.run(String(i), '2026-12-14', '09:00', 'Walk', points, '', 'Park', profile.id);
  }
  sqlite
    .prepare('UPDATE users SET target_period=?,target_hundredths=? WHERE id=?')
    .run('day', 100000, profile.id);
  const week = await periodStats(store, 'week', '2026-12-14');
  assert.equal(week.totalPoints, 1000);
  assert.equal(week.target, 7000);
  assert.equal(week.days[0]?.goal, 1000);
  const svg = statisticsSvg(week, 'English');
  assert.match(svg, />1000<\/text>/);
  assert.match(svg, />\/ 7000<\/text>/);
  sqlite.prepare("UPDATE users SET target_period='month' WHERE id=?").run(profile.id);
  const month = await periodStats(store, 'month', '2026-12-14');
  assert.equal(month.days[0]?.goal, 1000 / 31);
  assert.equal(month.target, 1000);
  assert.match(statisticsSvg(month, 'English'), />32\.26<\/text>/);
});

test('a monthly reflection retries independently of the chart, with a single model answer', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { profile } = await createTestBotService(env, '234');
  const insert = sqlite.prepare(
    'INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,?,?,?,?,?,?)',
  );
  for (let i = 1; i <= 20; i++) {
    insert.run(
      String(i),
      `2026-12-${String(i).padStart(2, '0')}`,
      '09:00',
      `Project ${i}`,
      i === 1 ? -2 : i,
      'offline beta',
      'Shipped',
      profile.id,
    );
  }
  const sent: string[] = [];
  let failText = true;
  let routes = 0;
  let answers = 0;
  const focus = 'You returned to the project on twenty different days.';
  const change = 'Your biggest result came on the twentieth.';
  const sections = ['Releases', 'Testing'].map((topic, group) => ({
    topic,
    items: Array.from({ length: 4 }, (_, i) => `Project ${group * 4 + i + 2} shipped.`),
  }));
  const caption = [
    'December 2026 · 207 points',
    ...sections.map(({ topic, items }) => [topic, ...items.map((item) => `• ${item}`)].join('\n')),
  ].join('\n\n');
  const expected = `${focus}\n\n${change}`;
  const services = createTestTelegramServices(env);
  const account = services.account;
  let failedSave = false;
  services.account = async (...args) => {
    const service = await account(...args);
    return {
      ...service,
      async saveState(payload) {
        if (payload.delivered && !failedSave) {
          failedSave = true;
          throw Error('Temporary failure after Telegram accepted the reflection.');
        }
        await service.saveState(payload);
      },
    };
  };
  const runtime = createTelegramRuntime({
    token: 'mock',
    allowedIds: null,
    services,
    ai: {
      route: async ({ message }) => {
        routes++;
        assert.equal(message, 'что было за месяц');
        return {
          inScope: true,
          threadId: null,
          language: 'en',
        };
      },
      respond: async (options) => {
        if (!options.text) {
          return statsCall('month', '2026-12-14');
        }
        answers++;
        assert.match(JSON.stringify(options.text), /calendar_recap/);
        const receipt = z
          .array(z.object({ output: z.string().optional() }))
          .parse(options.input)
          .at(-1);
        assert.ok(receipt?.output);
        const data = z
          .object({
            totalPoints: z.number(),
            eventCount: z.number(),
            sampleActivities: z.array(z.object({ points: z.number(), context: z.string() })),
          })
          .parse(JSON.parse(receipt.output));
        assert.equal(data.totalPoints, 207);
        assert.equal(data.eventCount, 20);
        assert.equal(data.sampleActivities.length, 20);
        assert.equal(data.sampleActivities[0]?.points, -2);
        assert.equal(data.sampleActivities.at(-1)?.context, 'offline beta');
        return {
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [
                {
                  type: 'output_text',
                  text: JSON.stringify({
                    caption: { sections },
                    reflection: [focus, change],
                  }),
                },
              ],
            },
          ],
        };
      },
      summarize: async () => '',
    },
    fetcher: async (url, init) => {
      const method =
        new URL(url instanceof Request ? url.url : url).pathname.split('/').at(-1) ?? '';
      if (method === 'sendPhoto') {
        const bytes = Buffer.from(await new Response(init?.body).arrayBuffer());
        assert.ok(bytes.includes(caption));
        assert.ok(!bytes.includes(focus));
        sent.push(method);
      }
      if (method === 'sendMessage') {
        sent.push(method);
        if (failText) {
          failText = false;
          return Response.json({ ok: false, error_code: 500, description: 'Transient' });
        }
        assert.ok(typeof init?.body === 'string');
        const followup = z
          .object({ text: z.string(), entities: z.array(z.unknown()) })
          .parse(JSON.parse(init.body));
        assert.equal(followup.text, expected);
        assert.deepEqual(followup.entities, []);
      }
      return Response.json({ ok: true, result: {} });
    },
  });
  const update = {
    update_id: 45679,
    message: {
      message_id: 1,
      date: 1700000000,
      from: { id: 234, is_bot: false, first_name: 'Test' },
      chat: { id: 234, type: 'private' as const, first_name: 'Test' },
      text: 'что было за месяц',
    },
  };
  await assert.rejects(runtime.handle(update));
  await runtime.handle(update);
  assert.equal(failedSave, true);
  assert.equal(routes, 1);
  assert.equal(answers, 1);
  assert.deepEqual(sent, ['sendPhoto', 'sendMessage', 'sendMessage']);
  assert.equal(
    sqlite.prepare('SELECT reply FROM bot_turns').get()?.reply,
    `${caption}\n\n${expected}`,
  );
});

test('reflection evidence uses account-local elapsed targets, repeated titles and comparable periods', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { store, profile } = await createTestBotService(env, '234');
  const other = await createTestBotService(env, '235');
  sqlite.prepare("UPDATE users SET time_zone='Pacific/Auckland' WHERE id=?").run(profile.id);
  sqlite
    .prepare("UPDATE users SET target_period='week',target_hundredths=10500 WHERE id=?")
    .run(profile.id);
  const insert = sqlite.prepare(
    'INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,?,?,?,?,?,?)',
  );
  insert.run('old', '2026-12-13', '10:00', 'Old', 9, 'Private history', '', profile.id);
  insert.run('private', '2026-12-13', '10:00', 'Other', 200, 'Hidden', '', other.profile.id);
  insert.run('morning', '2026-12-14', '09:00', 'Project', 12, '', '', profile.id);
  insert.run('evening', '2026-12-14', '19:00', 'Project', 10, '', '', profile.id);
  insert.run('walk', '2026-12-14', '18:00', 'Walk', 11, '', '', profile.id);
  insert.run('late', '2026-12-14', '23:00', 'Late', -1, '', '', profile.id);
  const now = new Date('2026-12-13T23:15:00Z');
  const result = await periodStats(store, 'week', '2026-12-14', now);
  const { contributions, previousPeriods, currentPace } = result.reflectionEvidence;
  assert.equal(result.totalPoints, 32);
  assert.equal(result.pointsRemaining, 73);
  assert.equal(result.daysMeetingGoal, 1);
  assert.equal(contributions?.earned, 33);
  assert.equal(contributions?.deductions, -1);
  assert.deepEqual(contributions?.leadingTitles[0], {
    title: 'Project',
    count: 2,
    loggedDays: 1,
    points: 22,
  });
  assert.deepEqual(currentPace, {
    through: '2026-12-14',
    points: 32,
    targetThroughToday: 15,
    daysAfterToday: 6,
    averageNeededAfterToday: 12.17,
  });
  assert.equal(previousPeriods.length, 4);
  assert.equal(previousPeriods[0]?.points, 9);
  assert.equal(previousPeriods[0]?.loggedDays, 1);
  assert.equal(previousPeriods[1]?.points, null);
  assert.doesNotMatch(JSON.stringify(result), /Private history|Hidden/);
  const day = await periodStats(store, 'day', '2026-12-14', now);
  assert.equal(day.reflectionEvidence.previousPeriods.length, 7);
  assert.equal(day.reflectionEvidence.completedTargetPeriods?.length, 4);
  assert.equal(day.reflectionEvidence.matchedPeriods?.change, 23);
  assert.equal(day.reflectionEvidence.currentPace?.averageNeededAfterToday, null);
  const month = await periodStats(store, 'month', '2026-12-14', now);
  assert.equal(month.reflectionEvidence.previousPeriods.length, 3);
  assert.equal(month.reflectionEvidence.previousPeriods[0]?.atCurrentTarget, 450);
  assert.equal(month.reflectionEvidence.currentPace?.targetThroughToday, 210);
  for (let i = 0; i < 200; i++) {
    insert.run(`extra-${i}`, '2026-12-14', '08:00', 'Repeating', 1, '', '', profile.id);
  }
  const busy = await periodStats(store, 'week', '2026-12-14', now);
  assert.equal(busy.totalPoints, 232);
  assert.equal(busy.reflectionEvidence.contributions, null);
});

function modelReply(record: unknown) {
  return {
    output: [
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: JSON.stringify(record) }],
      },
    ],
  };
}

test('caption dates, totals and daily scores come from the same receipt as the chart', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { profile, store } = await createTestBotService(env, '234');
  const insert = sqlite.prepare(
    "INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,'2026-12-14',?,?,?,'','',?)",
  );
  insert.run('walk', '08:00', 'Walk', 2, profile.id);
  insert.run('swim', '09:00', 'Swim', 6, profile.id);
  insert.run('tea', '10:00', 'Tea', 0, profile.id);
  const dayStats = await periodStats(store, 'day', '2026-12-14');
  const entries = ['Прогулка', '🏊 Бассейн, 8 × 200 м', 'Чай на балконе'];
  const day = unpackRecap(modelReply({ caption: { entries }, reflection: [] }), dayStats, 'ru');
  assert.equal(day.output[0]?.telegramReflection, '');
  assert.equal(
    outputText(day),
    '14 декабря 2026 г. · **8 баллов** · 3 записи\n\n• Прогулка — +2\n🏊 Бассейн, 8 × 200 м — +6\n• Чай на балконе — 0',
  );
  const weekStats = await periodStats(store, 7, '2026-12-14');
  const week = unpackRecap(
    modelReply({
      caption: {
        sections: [
          { topic: 'На улице', items: ['Прогулка', 'Чай на балконе'] },
          { topic: 'Бассейн', items: ['Проплыл 8 отрезков по 200 м'] },
        ],
      },
      reflection: ['Три четверти баллов принесла одна тренировка.'],
    }),
    weekStats,
    'ru',
  );
  const [photo] = telegramReply(outputText(week), [], 'ru', true);
  assert.ok(photo);
  assert.equal(
    photo.text.replace('2026\u202fг.', '2026 г.'),
    '8–14 дек. 2026 г. · 8 баллов\n\nНа улице\n• Прогулка\n• Чай на балконе\n\nБассейн\n• Проплыл 8 отрезков по 200 м',
  );
  assert.deepEqual(
    photo.entities.map((entity) => photo.text.slice(entity.offset, entity.offset + entity.length)),
    ['8 баллов', 'На улице', 'Бассейн'],
  );
  assert.equal(week.output[0]?.telegramReflection, 'Три четверти баллов принесла одна тренировка.');
});

test('monthly reflection separates recurring work, a one-day turnaround and finished target weeks', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { store, profile } = await createTestBotService(env, '234');
  const other = await createTestBotService(env, '235');
  sqlite.prepare("UPDATE users SET time_zone='Europe/Lisbon' WHERE id=?").run(profile.id);
  sqlite
    .prepare("UPDATE users SET target_period='week',target_hundredths=10500 WHERE id=?")
    .run(profile.id);
  const insert = sqlite.prepare(
    "INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,'10:00',?,?,'','',?)",
  );
  for (let day = 1; day <= 14; day++) {
    const n = String(day).padStart(2, '0');
    insert.run(n, `2026-11-${n}`, day <= 4 ? 'Cycling' : 'Studio', 10, profile.id);
    insert.run(
      `dec-${n}`,
      `2026-12-${n}`,
      day <= 4 ? `Atlas · Step ${n}` : 'Studio',
      day <= 12 ? 14 : day === 13 ? 18 : 32,
      profile.id,
    );
  }
  insert.run('late', '2026-11-15', 'Outside comparison', 40, profile.id);
  insert.run('other', '2026-11-05', 'Hidden', 50, other.profile.id);
  const now = new Date('2026-12-14T20:00:00Z');
  const result = await periodStats(store, 'month', '2026-12-01', now);
  const { currentPace, matchedPeriods, completedTargetPeriods, contributions } =
    result.reflectionEvidence;
  assert.equal(currentPace?.points, 218);
  assert.equal(currentPace?.balanceBeforeToday, -9);
  assert.equal(currentPace?.todayPoints, 32);
  assert.equal(currentPace?.balanceThroughToday, 8);
  assert.equal(currentPace?.averageNeededAfterToday, 14.53);
  assert.equal(matchedPeriods?.previous.to, '2026-11-14');
  assert.equal(matchedPeriods?.current.to, '2026-12-14');
  assert.equal(matchedPeriods?.change, 78);
  assert.deepEqual(
    matchedPeriods?.focusChanges?.find((row) => row.title === 'Cycling'),
    {
      title: 'Cycling',
      previousPoints: 40,
      points: 0,
      change: -40,
      previousLoggedDays: 4,
      loggedDays: 0,
    },
  );
  assert.deepEqual(
    contributions?.leadingTitles.find((row) => row.title === 'Atlas'),
    {
      title: 'Atlas',
      points: 56,
      count: 4,
      loggedDays: 4,
    },
  );
  assert.equal(completedTargetPeriods?.length, 4);
  assert.equal(completedTargetPeriods?.[0]?.to, '2026-12-13');
  assert.equal(completedTargetPeriods?.[0]?.points, 102);
  assert.equal(completedTargetPeriods?.[0]?.atCurrentTarget, 105);
  assert.doesNotMatch(JSON.stringify(result), /Outside comparison|Hidden/);
});

test('matched months use their common dates and retain totals when prior labels are incomplete', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { store, profile } = await createTestBotService(env, '234');
  sqlite.prepare("UPDATE users SET time_zone='Europe/Lisbon' WHERE id=?").run(profile.id);
  const insert = sqlite.prepare(
    "INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,'10:00',?,?,'','',?)",
  );
  insert.run('early', '2024-03-01', 'Walk', 2, profile.id);
  insert.run('after', '2024-03-30', 'Trip', 10, profile.id);
  insert.run('leap', '2024-02-29', 'Walk', 0, profile.id);
  const now = new Date('2024-04-04T20:00:00Z');
  const month = await periodStats(store, 'month', '2024-03-31', now);
  assert.equal(month.totalPoints, 12);
  assert.equal(month.reflectionEvidence.currentPace, null);
  const matched = month.reflectionEvidence.matchedPeriods;
  assert.equal(matched?.current.to, '2024-03-29');
  assert.equal(matched?.previous.to, '2024-02-29');
  assert.equal(matched?.previous.points, 0);
  assert.equal(matched?.current.loggedDays, 1);
  assert.equal(matched?.change, 2);
  assert.equal(matched?.focusChanges?.[0]?.change, 2);
  for (let i = 0; i < 200; i++) {
    insert.run(String(i), '2024-02-28', 'Run', 1, profile.id);
  }
  const busy = await periodStats(store, 'month', '2024-03-31', now);
  assert.equal(busy.reflectionEvidence.matchedPeriods?.change, -198);
  assert.equal(busy.reflectionEvidence.matchedPeriods?.focusChanges, null);
  const sparse = await periodStats(store, 'month', '2024-03-31', new Date('2024-03-30T12:00Z'));
  assert.equal(sparse.reflectionEvidence.currentPace?.balanceBeforeToday, undefined);
});

function statsCall(period: number | string, date: string, callId = 'chart') {
  return {
    output: [
      {
        type: 'function_call',
        name: 'period_stats',
        call_id: callId,
        arguments: JSON.stringify({ period, date, confirmation: null }),
      },
    ],
  };
}

test('rolling reports use the chosen day count and the account-local end date', async ({
  onTestFinished,
}) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-13T23:15:00Z'));
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { profile } = await createTestBotService(env, '234');
  sqlite.prepare("UPDATE users SET time_zone='Pacific/Auckland' WHERE id=?").run(profile.id);
  sqlite
    .prepare("UPDATE users SET target_period='week',target_hundredths=10500 WHERE id=?")
    .run(profile.id);
  const insert = sqlite.prepare(
    "INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,'10:00','Walk',?,'','',?)",
  );
  for (const [date, points] of [
    ['2026-11-14', 5],
    ['2026-11-15', 8],
    ['2026-12-07', 4],
    ['2026-12-08', 9],
    ['2026-12-12', 10],
    ['2026-12-13', 12],
    ['2026-12-14', 32],
    ['2026-12-15', 100],
  ] as const) {
    insert.run(date, date, points, profile.id);
  }
  for (const [days, text, from, previousFrom, total, target] of [
    [2, 'последние 2 дня', '2026-12-13', '2026-12-11', 44, 30],
    [7, 'а если последние 7 дней?', '2026-12-08', '2026-12-01', 63, 105],
    [30, 'последние 30 дней', '2026-11-15', '2026-10-16', 75, 450],
  ] as const) {
    let photos = 0;
    const runtime = createTelegramRuntime({
      token: 'mock',
      allowedIds: null,
      services: createTestTelegramServices(env),
      ai: {
        route: async () => ({
          inScope: true,
          threadId: null,
          language: 'ru',
        }),
        respond: async ({ input, instructions, text: format }) => {
          if (!format) {
            assert.match(String(instructions), /Pacific\/Auckland: 2026-12-14/u);
            assert.deepEqual(input, [{ role: 'user', content: text }]);
            return statsCall(days, '2026-12-14');
          }
          const receipt = z
            .array(z.object({ output: z.string().optional() }))
            .parse(input)
            .at(-1);
          assert.ok(receipt?.output);
          const data = z
            .object({
              from: z.string(),
              to: z.string(),
              target: z.number(),
              totalPoints: z.number(),
              rollingDays: z.number(),
              reflectionEvidence: z.object({
                previousPeriods: z.array(z.object({ from: z.string() })),
              }),
            })
            .parse(JSON.parse(receipt.output));
          assert.deepEqual(
            [data.from, data.to, data.rollingDays, data.totalPoints, data.target],
            [from, '2026-12-14', days, total, target],
          );
          assert.equal(data.reflectionEvidence.previousPeriods[0]?.from, previousFrom);
          return modelReply({ caption: { sections: [] }, reflection: [] });
        },
        summarize: async () => '',
      },
      fetcher: async (url, init) => {
        if (new URL(url instanceof Request ? url.url : url).pathname.endsWith('/sendPhoto')) {
          photos++;
          const bytes = Buffer.from(await new Response(init?.body).arrayBuffer());
          assert.ok(bytes.includes(`${total} балл`));
          if (days === 30) {
            assert.ok(bytes.includes('15 нояб. – 14 дек.'));
          }
        }
        return Response.json({ ok: true, result: {} });
      },
    });
    await runtime.handle({
      update_id: 60000 + days,
      message: {
        message_id: days,
        date: 1700000000,
        from: { id: 234, is_bot: false, first_name: 'Test' },
        chat: { id: 234, type: 'private' },
        text,
      },
    });
    assert.equal(photos, 1);
  }
});

test('a date after setting a rule reaches the assistant with the original subject despite a router recap guess', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { bot, store } = await createTestBotService(env, '237', 'ru');
  const prior = await store.createOrReadTurn('telegram-605', '237', 'По три балла за партию');
  await store.bindTurnToThread(prior, null, 'ru');
  const reply = 'Добавил шахматы в правила. За каждую партию +3.';
  await store.updateTurnState({
    id: prior.id,
    reply,
    delivered: true,
    memorySaved: true,
    state: [],
  });
  const question = 'Сколько партий записать за сегодня? По 3 балла за каждую.';
  let attempts = 0;
  let routes = 0;
  const sent: string[] = [];
  const run = () =>
    processScoringMessage({
      turnId: 'telegram-606',
      chatId: 237,
      text: 'а на сегодня?',
      bot,
      telegram: { start: () => {}, progress: async () => {} },
      send: async (message, _links, _language, chart) => {
        assert.equal(chart, undefined);
        sent.push(message);
      },
      ai: {
        route: async ({ recent }) => {
          routes++;
          assert.equal(recent.at(-1)?.reply, reply);
          return {
            threadId: prior.id,
            inScope: true,
            language: 'ru',
            recap: { period: 'day', date: '2026-12-14' },
          };
        },
        respond: async (options) => {
          assert.ok(options.tools);
          assert.equal(options.text, undefined);
          assert.deepEqual(options.input, [
            { role: 'user', content: prior.user_text },
            { role: 'assistant', content: reply },
            { role: 'user', content: 'а на сегодня?' },
          ]);
          if (++attempts === 1) {
            throw Error('temporary outage');
          }
          return {
            output: [
              {
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: question }],
              },
            ],
          };
        },
        summarize: async () => '',
      },
    });
  await assert.rejects(run(), /temporary outage/u);
  await run();
  assert.equal(routes, 1);
  assert.deepEqual(sent, [question]);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM events').get()?.n, 0);
});

test('a follow-up to a recap still charts the requested rolling dates after the assistant selects statistics', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { bot, store, profile } = await createTestBotService(env, '238', 'ru');
  profile.time_zone = 'UTC';
  const prior = await store.createOrReadTurn('telegram-607', '238', 'Как прошла эта неделя?');
  await store.bindTurnToThread(prior, null, 'ru');
  await store.updateTurnState({
    id: prior.id,
    reply: 'За неделю 40 баллов.',
    delivered: true,
    memorySaved: true,
    state: [],
  });
  let photos = 0;
  let steps = 0;
  await processScoringMessage({
    turnId: 'telegram-608',
    chatId: 238,
    text: 'а за 7 дней по 10 декабря включительно?',
    bot,
    telegram: { start: () => {}, progress: async () => {} },
    send: async (_message, _links, _language, chart) => {
      assert.ok(chart);
      assert.equal(chart.data.days.length, 7);
      assert.equal(chart.data.from, '2026-12-04');
      assert.equal(chart.data.to, '2026-12-10');
      photos++;
    },
    ai: {
      route: async () => ({
        threadId: prior.id,
        inScope: true,
        language: 'ru',
      }),
      respond: async (options) => {
        if (++steps === 1) {
          assert.ok(options.tools);
          assert.match(JSON.stringify(options.input), /За неделю 40/u);
          return statsCall(7, '2026-12-10');
        }
        assert.match(JSON.stringify(options.text), /calendar_recap/u);
        return modelReply({ caption: { sections: [] }, reflection: [] });
      },
      summarize: async () => '',
    },
  });
  assert.equal(photos, 1);
  assert.equal(steps, 2);
});

test('a chart read before a target change permits the change and a fresh chart with the new target', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { bot } = await createTestBotService(env, '239');
  let steps = 0;
  let progress = 0;
  let deliveries = 0;
  await processScoringMessage({
    turnId: 'telegram-609',
    chatId: 239,
    text: 'Show yesterday and change my goal to 25 per day',
    bot,
    telegram: {
      start: () => {},
      progress: async () => {
        progress++;
        throw Error('Temporary outage');
      },
    },
    send: async (message, links, _language, chart) => {
      deliveries++;
      assert.equal(chart?.data.target, 25);
      assert.match(message, /Saved your goal/u);
      assert.equal(links.length, 2);
      assert.ok(links[0]?.endsWith('/settings'));
      assert.ok(links[1]?.endsWith('/day/2026-12-14/review'));
    },
    ai: {
      route: async () => ({ inScope: true, threadId: null, language: 'en' }),
      respond: async ({ tools, input }) => {
        steps++;
        if (steps === 1) {
          return statsCall('day', '2026-12-14');
        }
        if (steps === 2) {
          assert.match(JSON.stringify(tools), /set_point_target/);
          return {
            output: [
              {
                type: 'function_call',
                name: 'set_point_target',
                call_id: 'target',
                arguments: JSON.stringify({
                  period: 'day',
                  points: 25,
                  confirmedChanges: ['set_point_target'],
                  confirmation: 'Untrusted',
                }),
              },
            ],
          };
        }
        if (steps === 3) {
          return {
            output: [
              {
                type: 'function_call',
                name: 'period_stats',
                call_id: 'new',
                arguments: JSON.stringify({
                  period: 'day',
                  date: '2026-12-14',
                  confirmedChanges: ['set_point_target'],
                  confirmation: 'Saved your goal.',
                }),
              },
            ],
          };
        }
        assert.match(JSON.stringify(input), /usesDefaultTarget/);
        return modelReply({
          caption: { entries: [] },
          reflection: [],
          confirmedChanges: ['set_point_target'],
          confirmation: 'Saved your goal.',
        });
      },
      summarize: async () => '',
    },
  });
  assert.equal(steps, 4);
  assert.equal(progress, 1);
  assert.equal(deliveries, 1);
});

test('long localized prose keeps the chart and malformed captions fall back to verified totals', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { store, profile } = await createTestBotService(env, '240');
  sqlite
    .prepare(
      "INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES('a','2026-12-14','09:00','Walk',3,'','',?)",
    )
    .run(profile.id);
  const stats = await periodStats(store, 'month', '2026-12-14');
  const topic = 'Тренировки и восстановление';
  const reflection = 'A longer observation. '.repeat(12).trim();
  const report = unpackRecap(
    modelReply({ caption: { sections: [{ topic, items: ['Walk'] }] }, reflection: [reflection] }),
    stats,
    'ru',
  );
  assert.ok(outputText(report).includes(topic));
  assert.equal(report.output[0]?.telegramReflection, reflection);
  const partial = unpackRecap(
    modelReply({
      confirmation: ' ',
      caption: { sections: [{ topic: '', items: ['Walk', '', 'Run', 'Read', 'Swim', 'Extra'] }] },
      reflection: ['', reflection],
    }),
    stats,
    'ja',
  );
  assert.match(outputText(partial), /2026年12月/u);
  assert.match(outputText(partial), /• Walk\n• Run\n• Read\n• Swim$/u);
  assert.equal(partial.output[0]?.telegramReflection, reflection);
  const direct = unpackRecap(
    modelReply({ answer: 'Three points.', caption: { sections: [] }, reflection: [] }),
    stats,
    'en',
  );
  assert.equal(outputText(direct), 'Three points.');
  assert.equal(direct.output[0]?.telegramReflection, undefined);
  const fallback = unpackRecap(modelReply({ caption: 'malformed' }), stats, 'en');
  assert.equal(outputText(fallback), 'December 2026 · **3 points**');
});

test('Discord delivers a PNG with a caption and separate reflection without pinging mentions', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { store } = await createTestBotService(env, '5645');
  const data = await periodStats(store, 'week', '2026-12-14');
  const delivered: string[] = [];
  const provider: typeof fetch = async (_url, init) => {
    if (init?.body instanceof FormData) {
      const file = init.body.get('files[0]');
      assert.ok(file instanceof Blob);
      assert.deepEqual(
        [...new Uint8Array(await file.slice(0, 4).arrayBuffer())],
        [137, 80, 78, 71],
      );
      const payload = init.body.get('payload_json');
      assert.ok(typeof payload === 'string');
      delivered.push(payload);
    } else {
      assert.ok(typeof init?.body === 'string');
      delivered.push(init.body);
    }
    return Response.json({});
  };
  const client = new DiscordClient(
    { token: 'test', appId: '111111111111111111' },
    '123456789012345678',
    provider,
    async () => {},
  );
  const checkpoints: number[] = [];
  const chart = {
    data,
    reflection: 'Reflection',
  };
  const progress = {
    sentParts: 0,
    checkpoint: async (n: number) => {
      checkpoints.push(n);
    },
  };
  await client.reply('**Weekly** @everyone', [], 'en', chart, progress);
  assert.equal(delivered.length, 2);
  assert.match(delivered[0] ?? '', /\*\*Weekly\*\*/);
  assert.ok(delivered[0]?.includes('"allowed_mentions":{"parse":[]}'));
  assert.ok(delivered[1]?.includes('Reflection'));
  assert.deepEqual(checkpoints, [1]);
  await client.reply('Summary', [], 'en', chart, { ...progress, sentParts: 1 });
  assert.equal(delivered.length, 3);
  assert.equal(delivered[2], delivered[1]);
});

test('WhatsApp delivers a captionless chart before the separate reflection', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { store } = await createTestBotService(env, '5646');
  const data = await periodStats(store, 'week', '2026-12-14');
  const delivered: string[] = [];
  const client = new WhatsAppClient(
    {
      phone: '15550000000',
      phoneId: '23',
      businessId: '24',
      token: 'test',
      secret: 'test',
      verify: 'test',
      key: 'test',
    },
    '15550000001',
    async (_url, init) => {
      if (init?.body instanceof FormData) {
        assert.ok(init.body.get('file') instanceof Blob);
        return Response.json({ id: '1234' });
      }
      assert.ok(typeof init?.body === 'string');
      delivered.push(init.body);
      return Response.json({});
    },
    async () => {},
  );
  const checkpoint = vi.fn(async () => {});
  await client.reply(
    '',
    [],
    'en',
    { data, reflection: 'Reflection' },
    { sentParts: 0, checkpoint },
  );
  assert.equal(delivered.length, 2);
  assert.match(delivered[0] ?? '', /"image":\{"id":"1234"\}/);
  assert.match(delivered[1] ?? '', /Reflection/);
  assert.deepEqual(checkpoint.mock.calls, [[1]]);
});

test('an empty day can explain missing records without manufacturing an activity or a trend', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { store } = await createTestBotService(env, '296');
  const stats = await periodStats(store, 'day', '2026-12-10');
  const reply = unpackRecap(
    modelReply({
      caption: { entries: ['Imagined activity'] },
      emptyNote: 'I cannot find the ride we discussed.',
      reflection: ['Imagined trend'],
    }),
    stats,
    'en',
  );
  assert.match(outputText(reply), /0 entries\n\nI cannot find the ride/);
  assert.doesNotMatch(outputText(reply), /Imagined/);
  assert.equal(reply.output[0]?.telegramReflection, '');
});

test('Discord drops unsupported activity claims in progress and chart confirmations but keeps the chart and target link', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { bot } = await createTestBotService(env, '297');
  let step = 0;
  const sent: string[] = [];
  const overclaim = {
    confirmation: 'Saved the walk and the target.',
    confirmedChanges: ['set_point_target', 'add_event'],
  };
  await processScoringMessage({
    turnId: 'discord-test-297',
    chatId: 297,
    bot,
    text: 'Log the walk, set 20 points a day and show my day.',
    telegram: {
      channel: 'discord',
      start: () => {},
      progress: async (text) => {
        sent.push(text);
      },
    },
    send: async (msg, links, _language, chart) => {
      sent.push(msg);
      assert.equal(chart?.data.eventCount, 0);
      assert.ok(links.some((link) => link.endsWith('/settings')));
    },
    ai: {
      route: async () => ({ inScope: true, threadId: null, language: 'en' }),
      summarize: async () => '',
      respond: async () => {
        step++;
        if (step === 1) {
          return {
            output: [
              {
                type: 'function_call',
                name: 'set_point_target',
                call_id: 'goal',
                arguments: JSON.stringify({ period: 'day', points: 20 }),
              },
            ],
          };
        }
        if (step === 2) {
          return {
            output: [
              {
                type: 'function_call',
                name: 'period_stats',
                call_id: 'chart',
                arguments: JSON.stringify({ period: 'day', date: '2026-12-10', ...overclaim }),
              },
            ],
          };
        }
        return modelReply({
          ...overclaim,
          caption: { entries: [] },
          emptyNote: 'Nothing was logged.',
        });
      },
    },
  });
  assert.equal(sent.length, 1);
  assert.doesNotMatch(sent.join(' '), /Saved the walk/);
  assert.match(sent[0] ?? '', /Nothing was logged/);
  assert.equal(sqlite.prepare('SELECT count(*) n FROM events').get()?.n, 0);
});

test('Discord retries a premature recap reply before delivery and lets the scorer select the date', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { bot, profile } = await createTestBotService(env, '298');
  profile.time_zone = 'UTC';
  let step = 0;
  const sent: string[] = [];
  await processScoringMessage({
    turnId: 'discord-test-298',
    chatId: 298,
    bot,
    text: 'How did my day go?',
    telegram: { channel: 'discord', start: () => {}, progress: async () => {} },
    send: async (msg, links, _language, chart) => {
      sent.push(msg);
      assert.equal(chart?.data.eventCount, 0);
      assert.ok(links.some((link) => link.endsWith('/day/2026-12-10/review')));
    },
    ai: {
      route: async () => ({ inScope: true, calendarLookup: true, threadId: null, language: 'en' }),
      summarize: async () => '',
      respond: async ({ input }) => {
        step++;
        assert.doesNotMatch(JSON.stringify(input), /Checking now/);
        if (step === 1) {
          return {
            output: [
              {
                type: 'message',
                role: 'assistant',
                content: [{ type: 'output_text', text: 'Checking now.' }],
              },
            ],
          };
        }
        if (step === 2) {
          return statsCall('day', '2026-12-10');
        }
        return modelReply({ caption: { entries: [] }, emptyNote: 'Nothing was logged.' });
      },
    },
  });
  assert.equal(sent.length, 1);
  assert.match(sent[0] ?? '', /Nothing was logged/);
});

test('a monthly recap keeps every section and the separate reflection across messengers', async ({
  onTestFinished,
}) => {
  const { env, sqlite } = fixture();
  onTestFinished(() => sqlite.close());
  const { store, profile } = await createTestBotService(env, '5650');
  const insert = sqlite.prepare(
    "INSERT INTO events(id,date,time,title,points,context,description,user_id) VALUES(?,?,'09:00',?,3,'','',?)",
  );
  const sections = ['Reading', 'Cycling', 'Cooking'].map((topic, group) => ({
    topic,
    items: Array.from({ length: 4 }, (_, i) => {
      const day = String(group * 4 + i + 1).padStart(2, '0');
      const title = `${topic} session ${day} with the neighborhood club at the community center on the waterfront`;
      insert.run(day, `2026-12-${day}`, title, profile.id);
      return title;
    }),
  }));
  const data = await periodStats(store, 'month', '2026-12-14');
  const paragraphs = ['Each group met four times.', 'All three contributed equally.'] as const;
  const report = unpackRecap(
    modelReply({ caption: { sections }, reflection: paragraphs }),
    data,
    'en',
  );
  const caption = outputText(report);
  const reflection = report.output[0]?.telegramReflection;
  assert.ok(typeof reflection === 'string');
  const chart = { data, reflection };
  const expected = [...sections.flatMap(({ topic, items }) => [topic, ...items]), ...paragraphs];
  const telegram = [
    ...telegramReply(caption, [], 'en', true),
    ...telegramReply(reflection, [], 'en'),
  ];
  const messages: string[] = [];
  const provider: typeof fetch = async (_url, init) => {
    if (init?.body instanceof FormData) {
      const payload = init.body.get('payload_json');
      if (typeof payload === 'string') {
        messages.push(payload);
      }
      return Response.json({ id: '1234' });
    }
    assert.ok(typeof init?.body === 'string');
    messages.push(init.body);
    return Response.json({});
  };
  const discord = new DiscordClient(
    { token: 'test', appId: '111111111111111111' },
    '123456789012345678',
    provider,
    async () => {},
  );
  const whatsapp = new WhatsAppClient(
    {
      phone: '15550000000',
      phoneId: '23',
      businessId: '24',
      token: 'test',
      secret: 'test',
      verify: 'test',
      key: 'test',
    },
    '15550000001',
    provider,
    async () => {},
  );
  const outputs = [telegram.map(({ text }) => text)];
  for (const client of [discord, whatsapp]) {
    await client.reply(caption, [], 'en', chart);
    outputs.push(messages.splice(0));
  }
  for (const chunks of outputs) {
    const body = chunks.join('\n');
    for (const item of expected) {
      assert.ok(body.includes(item), item);
    }
    assert.ok(chunks.at(-1)?.includes(paragraphs[0]));
    assert.ok(!chunks.at(-1)?.includes('Cooking'));
  }
});
