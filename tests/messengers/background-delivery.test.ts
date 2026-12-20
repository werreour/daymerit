import { channels, queued } from './queued-fixture.js';
import assert from 'node:assert/strict';
import { test, afterEach, vi } from 'vitest';
import { timestamp } from '../../src/server/core/clock.js';
import { hash, sameSecret } from '../../src/server/core/crypto.js';
import { allowPreviewEmail } from '../../src/server/core/preview.js';
import { consumeScoring } from '../../src/server/http/scoring-queue.js';
import { telegramWebhook } from '../../src/server/http/webhooks/telegram.js';
import { recoverScoring } from '../../src/server/models/scoring-work.js';
import { pruneBotHistory } from '../../src/server/models/retention.js';
import { ensureUser } from '../helpers/accounts.js';
import { deleteAccount, acceptBotRegistration } from '../../src/server/models/users.js';
import { transcribeTelegramAudio } from '../../src/server/use-cases/bot/transcription.js';
import { BotStore } from '../../src/server/models/bot.js';
import { fixture, returningTelegramUser } from '../support.js';

const handles: { close(): void }[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.close();
  }
});

function scoring(hasTask = true) {
  const { env, sqlite } = fixture();
  handles.push(sqlite);
  const sent: { id: string; generation: string }[] = [];
  const secret = 'fake-secret';
  env.TELEGRAM_WEBHOOK_SECRET = secret;
  env.XAI_API_KEY = 'mock';
  env.SCORING_QUEUE = {
    async send(body) {
      sent.push(body);
      return { metadata: { metrics: { backlogCount: 1, backlogBytes: 100 } } };
    },
  };
  const replies: string[] = [];
  const openings: string[] = [];
  let models = 0;
  const provider: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url.startsWith('https://api.x.ai/')) {
      if (typeof init?.body === 'string' && init.body.includes('"name":"transcript_choice"')) {
        return mockClassification({ choice: 'preferred' });
      }
      if (typeof init?.body === 'string' && init.body.includes('"name":"introduction_opening"')) {
        openings.push(init.body);
        return mockOpening(hasTask);
      }
      if (typeof init?.body === 'string' && init.body.includes('"name":"introduction_intent"')) {
        return mockIntent('confirm');
      }
      models++;
      return Response.json({
        output: [
          {
            type: 'message',
            role: 'assistant',
            content: [
              {
                type: 'output_text',
                text: JSON.stringify({ inScope: false, language: 'English', threadId: null }),
              },
            ],
          },
        ],
      });
    }
    assert.ok(url.startsWith('https://api.telegram.org/'));
    if (url.endsWith('/sendMessage')) {
      assert.ok(typeof init?.body === 'string');
      replies.push(init.body);
    }
    return Response.json({ ok: true, result: { message_id: 1 } });
  };
  function submit(
    id: number,
    sender = 123,
    text: string | Record<string, unknown> = 'hello',
    date = timestamp(),
  ) {
    const body = JSON.stringify({
      update_id: id,
      message: {
        date,
        ...(typeof text === 'string' ? { text } : text),
        from: { id: sender },
        chat: { id: sender, type: 'private' },
      },
    });
    return telegramWebhook(
      new Request('https://ritm.test/webhook', {
        method: 'POST',
        headers: { 'X-Telegram-Bot-Api-Secret-Token': secret },
        body,
      }),
      env,
      { fetcher: provider },
    );
  }
  const run = (i: number, fetcher: typeof fetch = provider) =>
    consumeScoring(env, sent[i], fetcher);
  return { env, sqlite, sent, submit, run, provider, replies, openings, models: () => models };
}

test('scoring intake reserves the sender quota before queueing and leaves processing attempts intact', async () => {
  const q = scoring();
  await returningTelegramUser(q.env, '123');
  await returningTelegramUser(q.env, '456');
  const key = await hash('bot:123');
  const count = () =>
    q.sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(key)?.count;
  await q.submit(100);
  await Promise.all(Array.from({ length: 14 }, (_, i) => q.submit(101 + i)));
  assert.equal(q.sent.length, 12);
  assert.equal(count(), 12);
  assert.equal(q.models(), 0);
  assert.equal(q.replies.length, 1);
  assert.equal(q.sqlite.prepare('SELECT count(*) n FROM scoring_work').get()?.n, 12);
  assert.equal(q.sqlite.prepare('SELECT sum(attempts) n FROM messenger_deliveries').get()?.n, 0);
  await q.submit(100);
  assert.equal(q.sent.length, 13);
  assert.equal(await q.run(0), true);
  assert.equal(q.models(), 1);
  assert.equal(count(), 12);
  assert.equal((await q.submit(115, 123, '/start')).status, 200);
  assert.equal(q.replies.length, 3);
  assert.equal((await q.submit(116, 456)).status, 200);
  assert.equal(q.sent.length, 14);
});

test('a denied scoring update never creates an account or revives after the quota resets', async () => {
  const q = scoring();
  const key = await hash('bot:123');
  q.sqlite
    .prepare('INSERT INTO request_limits(key,count,reset_at) VALUES(?,12,?)')
    .run(key, Date.now() + 60_000);
  assert.equal((await q.submit(120)).status, 200);
  q.sqlite.prepare('UPDATE request_limits SET reset_at=0 WHERE key=?').run(key);
  await q.submit(120);
  assert.equal(q.sent.length, 0);
  assert.equal(q.replies.length, 1);
  assert.equal(q.sqlite.prepare('SELECT 1 FROM users').get(), undefined);
  assert.equal(q.sqlite.prepare('SELECT 1 FROM scoring_work').get(), undefined);
  await returningTelegramUser(q.env, '123');
  await q.submit(121);
  assert.equal(q.sent.length, 1);
  assert.equal(q.sqlite.prepare('SELECT count FROM request_limits WHERE key=?').get(key)?.count, 1);
});

test('first contact needs private acceptance before storage or scoring and can retry a failed acceptance', async () => {
  const q = scoring();
  await q.submit(130, 123, 'First message');
  assert.equal(q.sent.length, 0);
  assert.equal(q.models(), 0);
  assert.equal(q.sqlite.prepare('SELECT * FROM scoring_work').get(), undefined);
  assert.equal(q.sqlite.prepare('SELECT * FROM users').get(), undefined);
  const prompt = q.replies[0] ?? '';
  assert.match(prompt, /\/terms/);
  assert.match(prompt, /\/privacy/);
  const data = prompt.match(/terms:\d+:[a-f0-9]+/)?.[0];
  assert.ok(data);
  const accept = (update: number, sender: number) =>
    telegramWebhook(
      new Request('https://ritm.test/webhook', {
        method: 'POST',
        headers: { 'X-Telegram-Bot-Api-Secret-Token': 'fake-secret' },
        body: JSON.stringify({
          update_id: update,
          callback_query: {
            id: 'test',
            from: { id: sender },
            message: { chat: { id: sender, type: 'private' }, message_id: 1 },
            data,
          },
        }),
      }),
      q.env,
      { fetcher: q.provider },
    );
  assert.equal((await accept(131, 456)).status, 200);
  assert.equal(q.sqlite.prepare('SELECT * FROM users').get(), undefined);
  q.sqlite.exec(
    "CREATE TRIGGER unavailable BEFORE INSERT ON users BEGIN SELECT RAISE(ABORT, 'outage'); END",
  );
  assert.equal((await accept(132, 123)).status, 503);
  q.sqlite.exec('DROP TRIGGER unavailable');
  assert.equal((await accept(132, 123)).status, 200);
  assert.equal(
    q.sqlite
      .prepare(
        "SELECT terms_accepted FROM users JOIN linked_accounts ON user_id=id WHERE provider='telegram' AND provider_id='123'",
      )
      .get()?.terms_accepted,
    1,
  );
  assert.equal(q.sent.length, 0);
  await q.submit(133, 123, 'Log my walk');
  assert.equal(await q.run(0), true);
  assert.equal(q.models(), 0);
  assert.match(q.replies.at(-1) ?? '', /Log my walk/);
  await q.submit(134, 123, 'yes');
  assert.equal(await q.run(1), true);
  assert.equal(q.models(), 1);
});

const noTranscription = {
  language: 'en',
  select: async () => assert.fail('Unexpected transcription comparison'),
  renew: async () => {},
  onResponse: async () => assert.fail('Unexpected speech recognition'),
};

const sampleVoice = { file_id: 'private-id', file_unique_id: 'unique', duration: 5 };

test('a voice request waits for the introduction and a spoken yes resumes it exactly once', async () => {
  const q = scoring();
  await acceptBotRegistration(q.env, '123', 'ru');
  const forms: FormData[] = [];
  const calls: string[] = [];
  const provider: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url.endsWith('/getFile')) {
      return Response.json({ ok: true, result: { file_path: 'voice/file_9.oga' } });
    }
    if (url === 'https://api.telegram.org/file/bottest-token/voice/file_9.oga') {
      return new Response('synthetic');
    }
    if (url === 'https://api.x.ai/v1/stt' && init?.body instanceof FormData) {
      forms.push(init.body);
      return Response.json({
        text: forms.length <= 2 ? 'Запиши прогулку.' : 'Да.',
        language: forms.length <= 2 ? 'ru-RU' : 'en',
      });
    }
    if (typeof init?.body === 'string' && init.body.includes('scope and conversation router')) {
      calls.push(typeof init?.body === 'string' ? init.body : '');
    }
    return q.provider(input, init);
  };
  await q.submit(135, 123, { voice: sampleVoice });
  assert.equal(await q.run(0, provider), true);
  assert.match(q.replies[0] ?? '', /Daymerit.*Запиши прогулку\./u);
  assert.equal(q.models(), 0);
  assert.deepEqual([...(forms[0]?.keys() ?? [])], ['model', 'file']);
  const file = forms[0]?.get('file');
  assert.ok(file instanceof File);
  assert.equal(file.name, 'voice.ogg');
  assert.equal(await file.text(), 'synthetic');
  await q.submit(136, 123, { voice: sampleVoice });
  assert.equal(await q.run(1, provider), true);
  assert.equal(await q.run(1, provider), true);
  assert.equal(forms.length, 4);
  assert.deepEqual(
    forms.map((form) => form.get('language')),
    [null, 'ru', null, 'ru'],
  );
  assert.equal(calls.length, 1);
  assert.match(calls[0] ?? '', /Запиши прогулку/u);
  assert.doesNotMatch(calls[0] ?? '', /private-id|test-token|Ты задаёшь правила/u);
  await q.submit(137, 123, 'Как прошёл день?');
  assert.equal(await q.run(2, provider), true);
  assert.equal(q.models(), 2);
});

test('one router call selects a verbatim transcript before adding the caption or asks again', async () => {
  for (const choice of ['automatic', 'preferred', 'unclear', 'unexpected', 'malformed', 'blank']) {
    const q = scoring();
    await returningTelegramUser(q.env, '123', 'ru');
    const forms: FormData[] = [];
    const comparisons: string[] = [];
    const router: string[] = [];
    let downloads = 0;
    const provider: typeof fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url.endsWith('/getFile')) {
        return Response.json({ ok: true, result: { file_path: 'voice/file_31.oga' } });
      }
      if (url.includes('telegram.org/file/')) {
        downloads++;
        return new Response('synthetic');
      }
      if (url.endsWith('/stt') && init?.body instanceof FormData) {
        forms.push(init.body);
        const text = forms.length === 1 ? 'Regista a caminhada.' : 'Запиши чтение.';
        return Response.json({
          text,
          language: forms.length === 1 ? 'pt-PT' : 'ru',
          duration: 2.1,
        });
      }
      const body = typeof init?.body === 'string' ? init.body : '';
      if (body.includes('transcript_choice')) {
        comparisons.push(body);
        if (choice === 'blank') {
          return Response.json({ output: [] });
        }
        const output = choice === 'malformed' ? '{' : JSON.stringify({ choice });
        return Response.json({
          output: [
            {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: output }],
            },
          ],
        });
      }
      if (body.includes('scope and conversation router')) {
        router.push(body);
      }
      return q.provider(input, init);
    };
    await q.submit(138, 123, { voice: sampleVoice, caption: `Вчера ${'а'.repeat(1500)}` });
    assert.equal(await q.run(0, provider), true);
    assert.equal(downloads, 1);
    assert.deepEqual(
      forms.map((form) => form.get('language')),
      [null, 'ru'],
    );
    assert.deepEqual([...(forms[1]?.keys() ?? [])], ['model', 'language', 'file']);
    assert.equal(comparisons.length, 1);
    assert.match(comparisons[0] ?? '', /Regista a caminhada.*Запиши чтение/u);
    assert.doesNotMatch(comparisons[0] ?? '', /Вчера|private-id|test-token|telegram.org|"tools"/u);
    if (choice === 'automatic' || choice === 'preferred') {
      assert.equal(router.length, 1);
      assert.match(router[0] ?? '', /Вчера/u);
      assert.equal(router[0]?.includes('Regista a caminhada'), choice === 'automatic');
      assert.equal(router[0]?.includes('Запиши чтение'), choice === 'preferred');
    } else {
      assert.equal(router.length, 0);
      assert.match(q.replies.at(-1) ?? '', /аудио/u);
      assert.equal(q.sqlite.prepare('SELECT * FROM bot_turns').get(), undefined);
    }
  }
});

test('matching transcriptions still reach the router together after one file download', async () => {
  let calls = 0;
  const text = await transcribeTelegramAudio(
    'mock',
    'test-token',
    sampleVoice,
    async (input) => {
      calls++;
      const url = input instanceof Request ? input.url : input.toString();
      if (url.endsWith('/getFile')) {
        return Response.json({ ok: true, result: { file_path: 'music/album/song 1.v2.mp3' } });
      }
      if (url.includes('telegram.org/file/')) {
        assert.ok(url.endsWith('/music/album/song%201.v2.mp3'));
        return new Response('synthetic');
      }
      return Response.json({ text: 'Привет', language: 'Russian', duration: 2 });
    },
    {
      language: 'ru',
      select: async (automatic, preferred) => {
        assert.deepEqual([automatic, preferred], ['Привет', 'Привет']);
        return 'preferred';
      },
      renew: async () => {},
      onResponse: async () => {},
    },
  );
  assert.equal(text, 'Привет');
  assert.equal(calls, 4);
});

test('long voice messages use both passes even without a detected language', async () => {
  const q = scoring();
  await returningTelegramUser(q.env, '123', 'ru');
  await q.submit(139, 123, { audio: { ...sampleVoice, duration: 20 } });
  let uploads = 0;
  assert.equal(
    await q.run(0, async (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url.endsWith('/getFile')) {
        return Response.json({ ok: true, result: { file_path: 'music/file_31.mp3' } });
      }
      if (url.includes('telegram.org/file/')) {
        return new Response('synthetic');
      }
      if (url.endsWith('/stt')) {
        uploads++;
        return Response.json({ text: 'I finished my book.', duration: 20.3 });
      }
      return q.provider(input, init);
    }),
    true,
  );
  assert.equal(uploads, 2);
  assert.equal(q.models(), 1);
});

test('both speech requests start together and an empty candidate leaves the other available', async () => {
  let startPreferred!: () => void;
  const preferredStarted = new Promise<void>((resolve) => {
    startPreferred = resolve;
  });
  const languages: FormDataEntryValue[] = [];
  let comparisons = 0;
  let responses = 0;
  const result = await transcribeTelegramAudio(
    'mock',
    'test-token',
    sampleVoice,
    async (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url.endsWith('/getFile')) {
        return Response.json({ ok: true, result: { file_path: 'voice/file.oga' } });
      }
      if (url.endsWith('.oga')) {
        return new Response('synthetic');
      }
      assert.ok(init?.body instanceof FormData);
      const language = init.body.get('language');
      languages.push(language ?? 'auto');
      if (!language) {
        await preferredStarted;
        return Response.json({ text: 'Walked five miles.' });
      }
      startPreferred();
      return Response.json({ text: '  ' });
    },
    {
      language: 'en',
      voiceLanguage: 'ru',
      select: async (automatic, preferred) => {
        comparisons++;
        assert.deepEqual([automatic, preferred], ['Walked five miles.', '']);
        return 'automatic';
      },
      renew: async () => {},
      onResponse: async () => {
        responses++;
      },
    },
  );
  assert.equal(result, 'Walked five miles.');
  assert.deepEqual(languages, ['auto', 'ru']);
  assert.equal(comparisons, 1);
  assert.equal(responses, 2);
});

test.each([
  ['preferred', 400],
  ['automatic', 422],
  ['preferred', 200],
  ['automatic', 200],
] as const)(
  'one unusable %s pass (HTTP %i) still lets the router judge the other',
  async (failed, status) => {
    const text = 'Walked five miles.';
    const choice = failed === 'preferred' ? 'automatic' : 'preferred';
    const select = vi.fn(async () => choice);
    const result = await transcribeTelegramAudio(
      'mock',
      'test-token',
      sampleVoice,
      async (input, init) => {
        const url = input instanceof Request ? input.url : input.toString();
        if (url.endsWith('/getFile')) {
          return Response.json({ ok: true, result: { file_path: 'voice/file.oga' } });
        }
        if (url.endsWith('.oga')) {
          return new Response('synthetic');
        }
        assert.ok(init?.body instanceof FormData);
        const pass = init.body.has('language') ? 'preferred' : 'automatic';
        if (pass !== failed) {
          return Response.json({ text });
        }
        return Response.json(
          { text: status === 200 ? 'x'.repeat(4001) : 'provider error' },
          { status },
        );
      },
      { ...noTranscription, select, onResponse: async () => {} },
    );
    assert.deepEqual(select.mock.calls, [failed === 'preferred' ? [text, ''] : ['', text]]);
    assert.equal(result, text);
  },
);

test.each([
  [403, 403],
  [400, 403],
  [403, 400],
  [500, 403],
  [403, 500],
])(
  'speech refusal (%i, %i) reports unavailability without using the caption or retrying',
  async (automatic, preferred) => {
    const q = scoring();
    await returningTelegramUser(q.env, '123', 'en');
    await q.submit(143, 123, { voice: sampleVoice, caption: 'Walked five miles' });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const settled = await q.run(0, async (input, init) => {
        const url = input instanceof Request ? input.url : input.toString();
        if (url.endsWith('/getFile')) {
          return Response.json({ ok: true, result: { file_path: 'voice/file.oga' } });
        }
        if (url.endsWith('.oga')) {
          return new Response('synthetic');
        }
        if (url.endsWith('/stt')) {
          assert.ok(init?.body instanceof FormData);
          const status = init.body.has('language') ? preferred : automatic;
          return new Response('private provider response', { status });
        }
        return q.provider(input, init);
      });
      assert.equal(settled, true);
      assert.equal(q.models(), 0);
      assert.equal(q.replies.length, 1);
      assert.match(q.replies[0] ?? '', /transcription is unavailable/);
      assert.doesNotMatch(q.replies[0] ?? '', /private provider response|Walked|403/);
      assert.deepEqual(warn.mock.calls, [['Speech service refused transcription (HTTP 403).']]);
      assert.equal(q.sqlite.prepare('SELECT * FROM bot_turns').get(), undefined);
    } finally {
      warn.mockRestore();
    }
  },
);

test.each([
  [400, 429],
  [429, 400],
])('mixed speech errors (%i, %i) preserve delivery retries', async (automatic, preferred) => {
  await assert.rejects(
    transcribeTelegramAudio(
      'mock',
      'test-token',
      sampleVoice,
      async (input, init) => {
        const url = input instanceof Request ? input.url : input.toString();
        if (url.endsWith('/getFile')) {
          return Response.json({ ok: true, result: { file_path: 'voice/file.oga' } });
        }
        if (url.endsWith('.oga')) {
          return new Response('synthetic');
        }
        assert.ok(init?.body instanceof FormData);
        return new Response(null, { status: init.body.has('language') ? preferred : automatic });
      },
      noTranscription,
    ),
    /Audio processing failed/,
  );
});

test('a provider refusal after Telegram unlink cannot send a stale notice', async () => {
  const q = scoring();
  await returningTelegramUser(q.env, '123');
  await q.submit(144, 123, { voice: sampleVoice });
  const provider: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url.endsWith('/getFile')) {
      return Response.json({ ok: true, result: { file_path: 'voice/file.oga' } });
    }
    if (url.endsWith('.oga')) {
      return new Response('synthetic');
    }
    if (url.endsWith('/stt')) {
      q.sqlite.exec("DELETE FROM linked_accounts WHERE provider='telegram' AND provider_id='123'");
      return new Response(null, { status: 403 });
    }
    return q.provider(input, init);
  };
  await q.run(0, provider);
  assert.equal(q.replies.length, 0);
  assert.equal(q.models(), 0);
  assert.equal(q.sqlite.prepare('SELECT * FROM bot_turns').get(), undefined);
});

test('audio is ignored before consent and oversized or unreadable recordings never trigger scoring', async () => {
  const q = scoring();
  await q.submit(140, 123, { audio: sampleVoice });
  assert.equal(q.sent.length, 0);
  assert.match(q.replies[0] ?? '', /privacy/u);
  await acceptBotRegistration(q.env, '123', 'ru');
  await q.submit(141, 123, { voice: { ...sampleVoice, duration: 181 } });
  await q.submit(142, 123, { audio: sampleVoice, caption: 'Запиши обед' });
  let downloads = 0;
  const provider: typeof fetch = async (input, init) => {
    if ((input instanceof Request ? input.url : input.toString()).endsWith('/getFile')) {
      downloads++;
      return Response.json({ ok: true, result: { file_path: '../escape.ogg' } });
    }
    return q.provider(input, init);
  };
  assert.equal(await q.run(0, provider), true);
  assert.equal(downloads, 0);
  assert.equal(await q.run(1, provider), true);
  assert.equal(downloads, 1);
  assert.equal(q.models(), 0);
  assert.match(q.replies.at(-1) ?? '', /аудио/u);
  assert.equal(q.sqlite.prepare('SELECT * FROM messenger_introductions').get(), undefined);
});

test('audio downloads reject redirects and excessive bytes even without a Telegram size hint', async () => {
  for (const response of [
    Response.redirect('https://unexpected.example/'),
    new Response(new Uint8Array(6 * 1024 * 1024 + 1)),
  ]) {
    const redirects: (RequestRedirect | undefined)[] = [];
    const result = await transcribeTelegramAudio(
      'mock',
      'test-token',
      sampleVoice,
      async (_, init) => {
        redirects.push(init?.redirect);
        if (redirects.length === 1) {
          return Response.json({ ok: true, result: { file_path: 'music/file_2.mp3' } });
        }
        return response;
      },
      noTranscription,
    );
    assert.equal(result, null);
    assert.deepEqual(redirects, ['manual', 'manual']);
  }
});

test('moving the Telegram link closes the pending request for the previous owner', async () => {
  const q = scoring();
  const owner = await acceptBotRegistration(q.env, '123', 'ru');
  await ensureUser(q.env, '456');
  await q.submit(145, 123, 'Запиши прогулку');
  assert.equal(await q.run(0), true);
  q.sqlite.exec(
    "UPDATE linked_accounts SET user_id='456' WHERE provider='telegram' AND provider_id='123'",
  );
  await q.submit(146, 123, 'да');
  assert.equal(await q.run(1), true);
  assert.equal(q.models(), 0);
  assert.doesNotMatch(q.replies.at(-1) ?? '', /Запиши прогулку/u);
  const oldStore = new BotStore(q.env, owner.id);
  assert.equal((await oldStore.introductions.read())?.decision, 'expired');
});

function mockClassification(
  result: { intent: string } | { hasTask: boolean } | { choice: string },
) {
  return Response.json({
    output: [
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: JSON.stringify(result) }],
      },
    ],
  });
}

function mockIntent(intent: string) {
  return mockClassification({ intent });
}

function mockOpening(hasTask: boolean) {
  return mockClassification({ hasTask });
}

test('a greeting alone ends onboarding and the next message goes straight to scoring', async () => {
  for (const greeting of [
    'привет',
    'Привет! 👋',
    '👋',
    'こんにちは！',
    'Hello!',
    'эм... проба связи',
    'Рад познакомиться с тобой',
    'Привет, а что ты умеешь?',
  ]) {
    const q = scoring(false);
    const owner = await acceptBotRegistration(q.env, '123', 'ru');
    await q.submit(141, 123, greeting);
    assert.equal(await q.run(0), true);
    assert.equal(await q.run(0), true);
    assert.equal(q.replies.length, 1);
    assert.equal(q.openings.length, 1);
    assert.ok(q.openings[0]?.includes(greeting));
    assert.doesNotMatch(q.openings[0] ?? '', /"tools"|user_id|chat_id/u);
    assert.match(q.replies[0] ?? '', /голосовые.*Расскажешь/u);
    assert.doesNotMatch(q.replies[0] ?? '', /blockquote|Начнём с этого|Сделать\?/u);
    await q.submit(142, 123, 'Покажи неделю');
    assert.equal(await q.run(1), true);
    assert.equal(q.models(), 1);
    assert.equal(q.openings.length, 1);
    const store = new BotStore(q.env, owner.id);
    const next = await store.readTurn(`telegram-${q.sent[1]?.id}`);
    assert.equal(next?.user_text, 'Покажи неделю');
  }
});

test('the first update after an upgrade can supply the missing detail in an active chat', async () => {
  const q = scoring();
  const owner = await acceptBotRegistration(q.env, '123', 'ru');
  const store = new BotStore(q.env, owner.id);
  const prior = await store.createOrReadTurn('telegram-140', '123', 'Сегодня плавание');
  await store.bindTurnToThread(prior, null, 'ru');
  const reply = 'Сколько минут записать?';
  await store.updateTurnState({
    id: prior.id,
    reply,
    delivered: true,
    memorySaved: true,
    state: [],
  });
  await q.submit(141, 123, '30');
  assert.equal(await q.run(0), true);
  assert.ok(q.openings[0]?.includes(reply));
  assert.equal((await store.introductions.read())?.answer_id, null);
  assert.equal(q.models(), 0);
});

test('a greeting with an activity still waits for approval and preserves the whole request', async () => {
  const q = scoring();
  const owner = await acceptBotRegistration(q.env, '123', 'ru');
  const message = 'Привет! Запиши пробежку на 5 км';
  await q.submit(147, 123, message);
  assert.equal(await q.run(0), true);
  assert.equal(q.openings.length, 1);
  assert.equal(q.models(), 0);
  assert.ok(q.replies[0]?.includes(message));
  assert.match(q.replies[0] ?? '', /blockquote/u);
  await q.submit(148, 123, 'да');
  assert.equal(await q.run(1), true);
  const resumed = await new BotStore(q.env, owner.id).readTurn(`telegram-${q.sent[1]?.id}`);
  assert.equal(resumed?.user_text, message);
});

test('a failed welcome can be delivered again without leaving a pending task', async () => {
  const q = scoring(false);
  const owner = await acceptBotRegistration(q.env, '123', 'ru');
  await q.submit(149, 123, 'Привет');
  assert.equal(
    await q.run(0, async (input, init) => {
      const url = input instanceof Request ? input.url : input.toString();
      return url.endsWith('/sendMessage')
        ? new Response('unavailable', { status: 503 })
        : q.provider(input, init);
    }),
    false,
  );
  const store = new BotStore(q.env, owner.id);
  assert.equal(await store.introductions.read(), undefined);
  assert.equal(await q.run(0), true);
  assert.equal(q.replies.length, 1);
  assert.equal((await store.introductions.read())?.answer_id, `telegram-${q.sent[0]?.id}`);
});

test('retrying a failed clarification cannot reinterpret the same words as consent', async () => {
  const q = scoring();
  const owner = await acceptBotRegistration(q.env, '123', 'ru');
  await q.submit(154, 123, 'Запиши чтение сегодня');
  assert.equal(await q.run(0), true);
  await q.submit(155, 123, 'может быть');
  assert.equal(
    await q.run(1, async (input, init) => {
      if (typeof init?.body === 'string' && init.body.includes('introduction_intent')) {
        return mockIntent('clarify');
      }
      const url = input instanceof Request ? input.url : input.toString();
      return url.endsWith('/sendMessage')
        ? new Response('unavailable', { status: 503 })
        : q.provider(input, init);
    }),
    false,
  );
  // The default mock would classify a second attempt as a confirmation.
  assert.equal(await q.run(1), true);
  const store = new BotStore(q.env, owner.id);
  assert.equal((await store.introductions.read())?.answer_id, null);
  assert.match(q.replies.at(-1) ?? '', /первую просьбу/u);
  assert.equal(q.models(), 0);
});

test('conversational confirmation resumes the quoted task and keeps corrections on retries', async () => {
  for (const [reply, intent] of [
    ['хотелось бы', 'confirm'],
    ['ага, только запиши на вчера', 'amend'],
  ] as const) {
    const q = scoring();
    await acceptBotRegistration(q.env, '123', 'ru');
    await q.submit(156, 123, 'Запиши чтение сегодня');
    assert.equal(await q.run(0), true);
    await q.submit(157, 123, reply);
    const classifications: string[] = [];
    const requests: string[] = [];
    const provider: typeof fetch = async (input, init) => {
      const body = typeof init?.body === 'string' ? init.body : '';
      if (body.includes('introduction_intent')) {
        classifications.push(body);
        return mockIntent(intent);
      }
      if (body.includes('scope and conversation router')) {
        requests.push(body);
        if (requests.length === 1) {
          return new Response('temporary outage', { status: 503 });
        }
      }
      return q.provider(input, init);
    };
    assert.equal(await q.run(1, provider), false);
    assert.equal(await q.run(1, provider), true);
    assert.equal(classifications.length, 1);
    assert.ok(classifications[0]?.includes(reply));
    assert.doesNotMatch(classifications[0] ?? '', /Запиши чтение|"tools"/u);
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.match(request, /Запиши чтение сегодня/u);
      assert.equal(request.includes(reply), intent === 'amend');
    }
  }
});

test('uncertainty prompts a check without consuming the request and a natural decline cancels it', async () => {
  const q = scoring();
  const owner = await acceptBotRegistration(q.env, '123', 'ru');
  await q.submit(160, 123, 'Запиши прогулку');
  assert.equal(await q.run(0), true);
  const store = new BotStore(q.env, owner.id);
  for (const [index, answer, intent] of [
    [1, 'возможно', 'clarify'],
    [2, 'нет, не хотелось бы', 'cancel'],
  ] as const) {
    await q.submit(160 + index, 123, answer);
    assert.equal(
      await q.run(index, async (input, init) => {
        if (typeof init?.body === 'string' && init.body.includes('introduction_intent')) {
          return mockIntent(intent);
        }
        return q.provider(input, init);
      }),
      true,
    );
    const marker = await store.introductions.read();
    assert.equal(marker?.decision, index === 1 ? null : 'cancel');
    assert.equal(q.models(), 0);
  }
});

test('declining, replacing or letting a first request expire keeps it out of scoring', async () => {
  for (const answer of ['нет', 'Покажи неделю', 'да']) {
    const q = scoring();
    await acceptBotRegistration(q.env, '123', 'ru');
    await q.submit(150, 123, 'Запиши чтение');
    assert.equal(await q.run(0), true);
    if (answer === 'да') {
      q.sqlite.exec('UPDATE bot_turns SET completed_at=completed_at-3601000');
    }
    await q.submit(151, 123, answer);
    const calls: string[] = [];
    assert.equal(
      await q.run(1, async (input, init) => {
        if (
          (input instanceof Request ? input.url : input.toString()).startsWith('https://api.x.ai/')
        ) {
          if (typeof init?.body === 'string' && init.body.includes('introduction_intent')) {
            return mockIntent(
              answer === 'Покажи неделю' ? 'replace' : answer === 'да' ? 'confirm' : 'cancel',
            );
          }
          calls.push(typeof init?.body === 'string' ? init.body : '');
        }
        return q.provider(input, init);
      }),
      true,
    );
    assert.equal(q.models(), answer === 'Покажи неделю' ? 1 : 0);
    assert.doesNotMatch(calls.join(''), /Запиши чтение/u);
    if (answer === 'да') {
      assert.match(q.replies.at(-1) ?? '', /ещё раз/u);
    }
  }
});

test('a failed prompt retried after acceptance never sends pre-agreement text to scoring', async () => {
  const q = scoring();
  const reply = q.replies;
  const update = {
    update_id: 171,
    message: {
      date: timestamp(),
      text: 'hello',
      from: { id: 123 },
      chat: { id: 123, type: 'private' },
    },
  };
  const request = new Request('https://ritm.test/webhook', {
    method: 'POST',
    headers: { 'X-Telegram-Bot-Api-Secret-Token': 'fake-secret' },
    body: JSON.stringify(update),
  });
  const failed = await telegramWebhook(request, q.env, {
    fetcher: async () => {
      throw Error('offline');
    },
  });
  assert.equal(failed.status, 503);
  await acceptBotRegistration(q.env, '123');
  await q.submit(171);
  await q.submit(171);
  assert.equal(reply.length, 1);
  assert.equal(q.sent.length, 0);
  assert.equal(q.models(), 0);
});

test('durable handoff, duplicate and reordered wakeups, delivery fencing and unrelated senders', async () => {
  const q = scoring();
  await returningTelegramUser(q.env, '123');
  await returningTelegramUser(q.env, '456');
  let enqueue!: () => void;
  const held = new Promise<void>((resolve) => {
    enqueue = resolve;
  });
  q.env.SCORING_QUEUE = {
    async send(body) {
      q.sent.push(body);
      await held;
      return { metadata: { metrics: { backlogCount: 1, backlogBytes: 100 } } };
    },
  };
  let acknowledged = false;
  const first = q.submit(1).then((response) => {
    acknowledged = true;
    return response;
  });
  while (!q.sent.length) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  assert.equal(acknowledged, false);
  enqueue();
  assert.equal((await first).status, 200);
  await q.submit(2);
  await q.submit(1);
  assert.equal(q.models(), 0);
  assert.match(q.sent[0]!.id, /^dm_/);
  assert.deepEqual(q.sent[0], q.sent[2]);
  assert.equal(q.sent[0]?.generation, 'production');
  let release!: () => void;
  let notify!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const entered = new Promise<void>((resolve) => {
    notify = resolve;
  });
  const pending = q.run(1, async (input, init) => {
    if ((input instanceof Request ? input.url : input.toString()).startsWith('https://api.x.ai/')) {
      notify();
      await gate;
    }
    return q.provider(input, init);
  });
  await entered;
  assert.equal(await q.run(0), false);
  assert.equal((await q.submit(3, 123, '/start')).status, 200);
  assert.equal((await q.submit(4, 456)).status, 200);
  assert.equal(await q.run(3), true);
  release();
  assert.equal(await pending, false);
  assert.equal(await q.run(0), true);
  assert.equal(await q.run(1), true);
  assert.equal(await q.run(2), true);
  assert.equal(q.models(), 3);
  assert.equal(
    q.sqlite.prepare('SELECT COUNT(*) n FROM scoring_work WHERE payload IS NOT NULL').get()?.n,
    0,
  );
  assert.equal(
    q.sqlite.prepare("SELECT count(*) n FROM messenger_deliveries WHERE status='done'").get()?.n,
    4,
  );
  assert.ok(q.replies.some((body) => body.includes('"is_disabled":true')));
});

test('retry after failed enqueue or stale processing lease charges once, cannot replay deleted or expired work', async () => {
  const q = scoring();
  const owner = await returningTelegramUser(q.env, '123');
  const binding = q.env.SCORING_QUEUE!;
  q.env.SCORING_QUEUE = {
    send: async () => {
      throw Error('offline');
    },
  };
  assert.equal((await q.submit(11)).status, 503);
  q.env.SCORING_QUEUE = binding;
  assert.equal((await q.submit(11)).status, 200);
  assert.equal(
    await q.run(0, async () => {
      throw Error('simulated outage');
    }),
    false,
  );
  const counters = q.sqlite.prepare('SELECT * FROM request_limits ORDER BY key').all();
  assert.equal(await q.run(0), true);
  assert.deepEqual(q.sqlite.prepare('SELECT * FROM request_limits ORDER BY key').all(), counters);
  await q.submit(12);
  await deleteAccount(q.env, owner.id);
  assert.equal(await q.run(1), true);
  await q.submit(12);
  await q.submit(13, 123, 'old', timestamp() - 86401);
  assert.equal(q.sent.length, 2);
  assert.equal(q.sqlite.prepare('SELECT id FROM users').get(), undefined);
  assert.equal(q.models(), 1);
});

test('a configured Telegram admin does not restrict production scoring', async () => {
  const q = scoring();
  await returningTelegramUser(q.env, '123');
  await returningTelegramUser(q.env, '456');
  q.env.DEPLOY_ENV = 'production';
  q.env.TELEGRAM_ADMIN_USER_ID = '123';
  await q.submit(1, 456);
  assert.equal(q.sent.length, 1);
  assert.equal(q.sent[0]?.generation, 'production');
  assert.match(q.sent[0].id, /^dm_/);
  assert.equal(await q.run(0), true);
  assert.equal(q.models(), 1);
});

test('preview blocks incomplete configuration, old work and unrelated identities', async () => {
  const q = scoring();
  await returningTelegramUser(q.env, '123');
  q.env.DEPLOY_ENV = 'preview';
  assert.equal(allowPreviewEmail(q.env, 'a@example.test'), false);
  q.env.PREVIEW_ALLOWED_EMAIL_DOMAIN = '@example.test';
  q.env.PREVIEW_GENERATION = 'r1';
  assert.equal(allowPreviewEmail(q.env, 'a@example.test'), false);
  q.env.TELEGRAM_ADMIN_USER_ID = '123';
  assert.equal(allowPreviewEmail(q.env, 'A@EXAMPLE.TEST'), true);
  assert.equal(allowPreviewEmail(q.env, 'a@sub.example.test'), false);
  assert.equal((await q.submit(1)).status, 503);
  q.sqlite.exec("INSERT INTO preview_release VALUES(1,'r1')");
  await q.submit(2, 456);
  await q.submit(3);
  assert.equal(q.sent.length, 1);
  assert.equal(q.sent[0]?.generation, 'r1');
  assert.match(q.sent[0].id, /^dm_/);
  q.sqlite.exec("UPDATE preview_release SET generation='r2'");
  assert.equal(await q.run(0), true);
  assert.equal(q.models(), 0);
  assert.equal(q.sqlite.prepare('SELECT id FROM users WHERE id=456').get(), undefined);
});

test('retention prunes completed state, protects pending work and rejects a retired shortcut replay', async () => {
  const { env, sqlite } = scoring();
  await ensureUser(env, 'a');
  const store = new BotStore(env, 'a', 'shortcuts', { keyed: true });
  const id = `shortcut-${'a'.repeat(32)}`;
  await store.createOrReadTurn(id, 'a', 'done');
  await store.createOrReadTurn('pending', 'a', 'active');
  sqlite
    .prepare(
      `INSERT INTO bot_operations(id,arguments,result,turn_id,user_id,operation) VALUES('op','{"userId":"a","name":"add_event"}','{}',?,'a','add_event')`,
    )
    .run(id);
  sqlite.exec(
    "INSERT INTO bot_threads(id,user_id,chat_id,language) VALUES('old','a','a','en'),('active','a','a','en'); UPDATE bot_turns SET thread_id='active' WHERE id='pending';",
  );
  sqlite.prepare('UPDATE bot_turns SET delivered=1 WHERE id=?').run(id);
  // The delivery trigger starts the retention period on SQLite's clock.
  const completed = await store.readTurn(id);
  assert.ok(completed?.completed_at);
  const expiresAt = completed.completed_at + 7 * 86_400_000;
  await pruneBotHistory(env, expiresAt - 1);
  assert.ok(await store.readTurn(id));
  await pruneBotHistory(env, expiresAt);
  assert.equal(await store.readTurn(id), null);
  assert.ok(await store.readTurn('pending'));
  assert.equal(sqlite.prepare('SELECT id FROM bot_threads').get()?.id, 'active');
  assert.equal(sqlite.prepare('SELECT id FROM bot_operations').get(), undefined);
  assert.ok(await store.readGuide());
  await assert.rejects(store.createOrReadTurn(id, 'a', 'done'), { status: 410 });
});
test('native secret comparison handles different UTF-8 byte lengths', () => {
  assert.equal(sameSecret('é', 'a'), false);
  assert.equal(sameSecret('é', 'é'), true);
  assert.equal(sameSecret('ab', 'ba'), false);
});

test('expiry waits for the current lease and retires an abandoned transcript without rerunning the model', async () => {
  const q = scoring();
  const owner = await returningTelegramUser(q.env, '123');
  await q.submit(51);
  const now = Date.now();
  const store = new BotStore(q.env, owner.id, 'telegram', { deliveryId: q.sent[0]!.id });
  await store.createOrReadTurn('telegram-51', '123', 'queued');
  q.sqlite
    .prepare(
      'UPDATE scoring_work SET created_at=? WHERE delivery_id=(SELECT id FROM messenger_deliveries WHERE substr(external_key,3)=CAST(51 AS TEXT))',
    )
    .run(now - 86401_000);
  q.sqlite
    .prepare(
      'UPDATE messenger_deliveries SET attempts=1,lease_until=?,updated_at=? WHERE CAST(substr(external_key,3) AS INTEGER)=51',
    )
    .run(now + 90_000, now);
  await pruneBotHistory(q.env, now);
  assert.equal(await q.run(0), false);
  assert.equal((await store.readTurn('telegram-51'))?.completed_at, null);
  await pruneBotHistory(q.env, now + 91_000);
  assert.equal(await q.run(0), true);
  assert.equal(q.models(), 0);
  assert.equal(
    q.sqlite
      .prepare(
        'SELECT status FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=51',
      )
      .get()?.status,
    'failed',
  );
  assert.ok((await store.readTurn('telegram-51'))?.completed_at);
});

test('scoring stops at three processing attempts even if transport delivers more copies', async () => {
  const q = scoring();
  await returningTelegramUser(q.env, '123');
  await q.submit(52);
  const down: typeof fetch = async () => {
    throw Error('mock service offline');
  };
  for (const settled of [false, false, true, true]) {
    assert.equal(await q.run(0, down), settled);
  }
  const delivery = q.sqlite
    .prepare(
      'SELECT attempts,status FROM messenger_deliveries WHERE CAST(substr(external_key,3) AS INTEGER)=52',
    )
    .get();
  assert.equal(delivery?.attempts, 3);
  assert.equal(delivery?.status, 'failed');
  assert.equal(
    q.sqlite
      .prepare(
        'SELECT payload FROM scoring_work WHERE delivery_id=(SELECT id FROM messenger_deliveries WHERE substr(external_key,3)=CAST(52 AS TEXT))',
      )
      .get()?.payload,
    null,
  );
});

test('recovery wakes stranded work once per interval, tolerates corrupt predecessors and stops after completion', async () => {
  const q = scoring();
  await returningTelegramUser(q.env, '123');
  await q.submit(61);
  await q.submit(62);
  q.sqlite.exec(
    "UPDATE scoring_work SET payload='malformed' WHERE delivery_id=(SELECT id FROM messenger_deliveries WHERE substr(external_key,3)=CAST(61 AS TEXT))",
  );
  const now = Date.now();
  await recoverScoring(q.env, now);
  assert.equal(q.sent.length, 2);
  await recoverScoring(q.env, now + 1201_000);
  await recoverScoring(q.env, now + 1202_000);
  assert.equal(q.sent.length, 4);
  assert.equal(await q.run(3), false);
  assert.equal(await q.run(3), true);
  assert.equal(await q.run(2), true);
  await recoverScoring(q.env, now + 5000_000);
  assert.equal(q.sent.length, 4);
  assert.equal(q.models(), 1);
});

test('the bot offers no service statistics or registration bypass to the owner', async () => {
  const q = scoring();
  q.env.COLLECT_USAGE = 'true';
  await q.submit(301, 123, '/stats');
  assert.equal(q.replies.length, 1);
  assert.match(q.replies[0] ?? '', /Terms of use/);
  await returningTelegramUser(q.env, '123');
  await q.submit(302, 123, '/stats 7');
  assert.equal(q.sent.length, 1);
  assert.equal(q.replies.length, 1);
});

test('Telegram confirms each saved group, keeps typing, and queues a correction with the finished context', async () => {
  const q = scoring();
  await acceptBotRegistration(q.env, '123', 'en');
  q.env.PUBLIC_URL = 'https://calendar.example.test';
  await q.submit(480, 123, 'Set my walking rule and log two walks');
  assert.equal(await q.run(0), true);
  assert.equal(q.models(), 0);
  assert.equal(q.sqlite.prepare('SELECT count(*) n FROM events').get()?.n, 0);
  await q.submit(481, 123, 'yes');
  const message = (text: string) =>
    Response.json({
      output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }],
    });
  const tool = (name: string, args: unknown) =>
    Response.json({
      output: [{ type: 'function_call', name, call_id: name, arguments: JSON.stringify(args) }],
    });
  const walk = (title: string) => ({
    name: 'add_event',
    args: {
      date: '2026-12-10',
      time: '10:00',
      title,
      context: '',
      description: '',
      ruleId: 'walk',
      rubricVersion: 2,
      quantity: 1,
      unitPoints: null,
      scoreReason: null,
    },
  });
  const methods: string[] = [];
  const messages: string[] = [];
  const routed: string[] = [];
  let step = 0;
  let entered!: () => void;
  let resume!: () => void;
  const waiting = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const held = new Promise<void>((resolve) => {
    resume = resolve;
  });
  const provider: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    const body = typeof init?.body === 'string' ? init.body : '';
    if (!url.startsWith('https://api.x.ai/')) {
      methods.push(url.split('/').at(-1) ?? '');
      if (url.endsWith('/sendMessage')) {
        messages.push(body);
      }
      return Response.json({ ok: true, result: true });
    }
    if (body.includes('introduction_intent')) {
      return mockIntent('confirm');
    }
    if (body.includes('scope and conversation router')) {
      routed.push(body);
      return message(
        JSON.stringify({
          inScope: true,
          language: 'English',
          threadId: routed.length === 1 ? null : `telegram-${q.sent[0]?.id}`,
        }),
      );
    }
    if (body.includes('factual English summary')) {
      await vi.advanceTimersByTimeAsync(8000);
      return message('Both walks are saved.');
    }
    step++;
    if (step === 1) {
      await vi.advanceTimersByTimeAsync(8000);
      return tool('read_rubric', {});
    }
    if (step === 2) {
      return tool('update_rubric', {
        version: 1,
        document: {
          notes: '',
          rules: [{ id: 'walk', title: 'Walk', unit: 'walk', criteria: 'One walk', points: 3 }],
        },
      });
    }
    if (step === 3) {
      assert.match(body, /"confirmation":/);
      return tool('batch_events', {
        confirmedChanges: ['update_rubric'],
        confirmation: 'Walks are now worth 3 points in [your guide](rubric).',
        actions: [walk('Park'), walk('Beach')],
      });
    }
    if (step === 4) {
      entered();
      await held;
      return new Response('Temporary failure', { status: 503 });
    }
    if (step === 5) {
      assert.match(body, /telegramConfirmation/);
      return message(
        JSON.stringify({
          reply: '😊 Both walks are in for [Thursday](2026-12-10), +6 together.',
          claimedChanges: ['add_event', 'add_event'],
          destinations: [],
        }),
      );
    }
    return message(
      JSON.stringify({ reply: 'Which walk should I move?', claimedChanges: [], destinations: [] }),
    );
  };
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    const first = q.run(1, provider);
    await Promise.race([
      waiting,
      first.then(() => {
        throw Error('Turn ended before batch');
      }),
    ]);
    assert.deepEqual(methods, [
      'sendChatAction',
      'sendChatAction',
      'sendChatAction',
      'sendMessage',
      'sendChatAction',
    ]);
    assert.equal(q.sqlite.prepare('SELECT count(*) n FROM events').get()?.n, 2);
    assert.equal((await q.submit(482, 123, 'Actually move one to yesterday')).status, 200);
    assert.equal(await q.run(2, provider), false);
    assert.equal(routed.length, 1);
    assert.match(routed[0] ?? '', /Set my walking rule and log two walks/);
    resume();
    assert.equal(await first, false);
    await vi.advanceTimersByTimeAsync(8000);
    assert.equal(methods.length, 5);
    assert.equal(await q.run(1, provider), true);
    assert.deepEqual(methods.slice(5), ['sendChatAction', 'sendMessage']);
    assert.equal(messages.length, 2);
    assert.match(messages[0] ?? '', /"text":"Walks are now worth 3 points in your guide\."/);
    assert.match(messages[0] ?? '', /"url":"https:\/\/calendar.example.test\/rubric"/);
    assert.doesNotMatch(messages[1] ?? '', /rubric/);
    assert.match(messages[1] ?? '', /"text":"😊 Both walks are in for Thursday, \+6 together\."/);
    assert.equal(messages[1]?.match(/\/day\/2026-12-10\/review/g)?.length, 1);
    assert.equal(q.sqlite.prepare('SELECT count(*) n FROM events').get()?.n, 2);
    assert.equal(await q.run(2, provider), true);
    assert.match(routed[1] ?? '', /Walks are now worth 3 points in your guide/);
    assert.match(routed[1] ?? '', /Both walks are in for Thursday/);
    assert.doesNotMatch(routed[1] ?? '', /calendar.example.test|\(rubric\)/);
  } finally {
    resume();
    vi.useRealTimers();
  }
});

test('STT retries a temporary outage without asking the owner to send the same recording again', async () => {
  const q = scoring();
  await returningTelegramUser(q.env, '123');
  await q.submit(3240, 123, { voice: sampleVoice });
  let uploads = 0;
  const provider: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : input.toString();
    if (url.endsWith('/getFile')) {
      return Response.json({ ok: true, result: { file_path: 'voice/file_31.oga' } });
    }
    if (url.endsWith('.oga')) {
      return new Response('fake voice');
    }
    if (url.endsWith('/stt')) {
      return ++uploads === 1
        ? new Response('temporary', { status: 503 })
        : Response.json({ text: 'Walked', language: 'en' });
    }
    return q.provider(input, init);
  };
  assert.equal(await q.run(0, provider), false);
  assert.equal(q.replies.length, 0);
  assert.equal(await q.run(0, provider), true);
  assert.equal(uploads, 4);
  assert.equal(q.models(), 1);
  assert.equal(q.replies.length, 1);
});

test('an uncertain reply cannot keep an expired request open, but a new task still works', async () => {
  for (const intent of ['clarify', 'replace']) {
    const q = scoring();
    const owner = await acceptBotRegistration(q.env, '123', 'ru');
    await q.submit(3311, 123, 'Запиши чтение');
    await q.run(0);
    q.sqlite.exec('UPDATE bot_turns SET completed_at=completed_at-3601000');
    await q.submit(3312, 123, intent === 'clarify' ? 'Что?' : 'Покажи неделю');
    await q.run(1, async (input, init) => {
      if (typeof init?.body === 'string' && init.body.includes('introduction_intent')) {
        return mockIntent(intent);
      }
      return q.provider(input, init);
    });
    const intro = await new BotStore(q.env, owner.id).introductions.read();
    assert.equal(intro?.decision, intent === 'clarify' ? 'expired' : 'replace');
    assert.equal(q.models(), intent === 'clarify' ? 0 : 1);
  }
});

test('saving an amended task and claiming its confirmation roll back together', async () => {
  const q = scoring();
  const owner = await acceptBotRegistration(q.env, '123', 'en');
  const store = new BotStore(q.env, owner.id);
  await store.introductions.claim('telegram-301');
  q.sqlite.exec(
    "CREATE TRIGGER outage BEFORE INSERT ON bot_turns BEGIN SELECT RAISE(ABORT,'outage'); END",
  );
  const task = { chatId: '123', text: 'Went walking\n\nActually yesterday' };
  await assert.rejects(store.introductions.decide('telegram-301', 'telegram-302', task), /outage/);
  assert.equal((await store.introductions.read())?.answer_id, null);
  q.sqlite.exec('DROP TRIGGER outage');
  await store.introductions.decide('telegram-301', 'telegram-302', task);
  await store.introductions.decide('telegram-301', 'telegram-303', task);
  assert.equal((await store.readTurn('telegram-302'))?.user_text, task.text);
  assert.equal(await store.readTurn('telegram-303'), null);
});

test('midnight applies only to a known local date when confirming a recent request', async () => {
  for (const zone of [null, 'UTC']) {
    const q = scoring();
    const profile = await acceptBotRegistration(q.env, '123', 'ru');
    q.sqlite.prepare('UPDATE users SET time_zone=? WHERE id=?').run(zone, profile.id);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-03-29T23:59:30Z'));
      await q.submit(3410, 123, 'Запиши чтение');
      await q.run(0);
      q.sqlite.prepare('UPDATE bot_turns SET completed_at=?').run(Date.now());
      vi.setSystemTime(new Date('2026-03-30T00:00:15Z'));
      await q.submit(3411, 123, 'да');
      await q.run(1);
      const intro = await new BotStore(q.env, profile.id).introductions.read();
      assert.equal(intro?.decision, zone ? 'expired' : 'confirm');
    } finally {
      vi.useRealTimers();
    }
  }
});

test('retryable audio failures never include the Telegram URL in their cause', async () => {
  await assert.rejects(
    transcribeTelegramAudio(
      'mock',
      'secret-token',
      sampleVoice,
      async (url) => {
        throw Error(`Network interrupted at ${url instanceof Request ? url.url : url.toString()}`);
      },
      noTranscription,
    ),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.doesNotMatch(error.message, /secret-token/);
      assert.equal(error.cause, undefined);
      return true;
    },
  );
});

for (const channel of channels) {
  test(`${channel} settles unusable queued work without calling providers`, async ({
    onTestFinished,
  }) => {
    const job = await queued(channel);
    onTestFinished(() => job.sqlite.close());
    if (channel === 'telegram') {
      delete job.env.TELEGRAM_BOT_TOKEN;
    } else {
      job.sqlite.exec("UPDATE scoring_work SET payload='malformed'");
    }
    assert.equal(await job.run(async () => assert.fail('unexpected provider call')), true);
    const row = job.sqlite
      .prepare('SELECT completed_at,payload,user_id,sender_id FROM scoring_work')
      .get();
    assert.ok(row?.completed_at);
    assert.equal(row.payload, null);
    assert.equal(row.user_id, null);
    assert.equal(row.sender_id, null);
  });
}
