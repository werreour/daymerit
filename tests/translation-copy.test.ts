import assert from 'node:assert/strict';
import type { Update } from 'grammy/types';
import { afterEach, describe, test } from 'vitest';
import { HttpError } from '../src/shared/errors.js';
import bootstrapCopy from '../src/shared/i18n/bootstrap.json' with { type: 'json' };
import { SUPPORTED_LANGUAGES, type LanguageCode } from '../src/shared/i18n/languages.js';
import { pointSummary } from '../src/client/calendar/model.js';
import { catalogs, createClientI18n, setLanguage, t } from '../src/client/i18n/register.js';
import { emailCopy } from '../src/server/use-cases/auth/email-copy.js';
import {
  decideTelegramAuth,
  inspectTelegramAuth,
} from '../src/server/use-cases/auth/telegram-approval.js';
import {
  botText,
  normalizeTelegramAuthPurpose,
  scopeReply,
  telegramAuthCopy,
  telegramAuthErrorText,
  telegramLinkConsent,
  telegramLinkTitle,
} from '../src/server/use-cases/bot/language.js';
import { createTelegramRuntime } from '../src/server/use-cases/bot/runtime.js';
import { fixture } from './support.js';

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!).sort();
}

const NEW_CLIENT_KEYS = [
  'The signed-in account changed. Refresh and try again.',
  'Previous month',
  'Next month',
  'Return to {host}',
  'Week {range}',
  '{date}, no entries',
  '{date}, {summary}',
  '{points} points_zero',
  '{points} points_one',
  '{points} points_few',
  '{points} points_many',
  '{points} points_other',
  '{min} to {max} points',
  'Language: {language}',
  'Copy: {label}',
  'This link request has expired.',
  'Linking was declined in Telegram.',
  'Disconnect linked account',
  'Load more',
  'Read and write',
  'Read only',
  'Link Telegram before removing your email.',
  'Verify an email before changing it.',
  'Enter a different email address.',
  'Sign in again before deleting your account.',
  'Type the confirmation phrase to delete your account.',
  'Change email',
  'Check your new inbox',
  'Remove email',
  'Confirm your new email',
  'New email: {email}',
  'Delete account',
  'Type {phrase} to confirm.',
  'Delete account permanently',
  'Apple Shortcuts & Siri',
  'Create shortcut token',
  'Regenerate token',
  'Revoke',
  'This replaces your current shortcut token and breaks existing shortcuts until updated.',
  'This disables your current shortcut token immediately.',
  'Active · Created {date}',
  'Last used {date}',
  'How to set up Apple Shortcuts',
  'Add “Ask for Input” (Text).',
  'Add “Get Contents of URL”: set Method to POST, add header Authorization: Bearer <token>, and set Request Body to JSON with field text = Provided Input.',
  'Add “Get Dictionary Value” for key reply.',
  'Add “Show Result” with that value.',
  'Add to Apple Shortcuts',
  'Opens Apple Shortcuts and asks for your token once.',
  'Next',
  'Done',
] as const;

const KNOWN_HTTP_ERRORS = [
  'This Telegram account already has a calendar. Sign in with Telegram and add email in Settings; existing calendars are not merged.',
  'Disconnect your current Telegram account first.',
  'The account changed. Start linking again.',
  'This request belongs to a different Telegram account.',
  'The decision is already final or this request is unavailable.',
  'Invalid linking request.',
  'Invalid decision.',
  'Invalid Telegram identity.',
  'Route not found.',
] as const;

describe('translation copy, plurals, and Telegram auth localization', () => {
  afterEach(() => {
    setLanguage('en', { persist: false });
  });

  test('maintains 10-locale catalog parity, key order, and placeholder integrity', () => {
    const enKeyOrder = Object.keys(catalogs.en);
    assert.equal(enKeyOrder.length, 326);
    for (const key of NEW_CLIENT_KEYS) {
      assert.equal(Object.hasOwn(catalogs.en, key), true, `Missing new key in en.json: ${key}`);
    }

    for (const code of SUPPORTED_LANGUAGES) {
      const catalog = catalogs[code];
      assert.deepEqual(Object.keys(catalog), enKeyOrder, `Key order mismatch in ${code}.json`);
      for (const key of enKeyOrder) {
        const value = catalog[key];
        assert.ok(value && value.trim().length > 0, `Empty translation for ${code}:${key}`);
        assert.deepEqual(
          placeholders(value),
          placeholders(catalogs.en[key]!),
          `Placeholder mismatch for ${code}:${key}`,
        );
      }
      assert.deepEqual(Object.keys(bootstrapCopy[code]), ['updating', 'updateFailed']);
    }
  });

  test('localizes account-change key and aligns English consent copy across all 10 locales', async () => {
    const client = await createClientI18n();
    const accountChangedKey = 'The signed-in account changed. Refresh and try again.';
    for (const code of SUPPORTED_LANGUAGES) {
      client.setLanguage(code);
      const translated = client.t(accountChangedKey);
      assert.ok(translated.length > 0);
      if (code !== 'en') {
        assert.notEqual(
          translated,
          accountChangedKey,
          `Untranslated account-change key in ${code}`,
        );
      }
    }
    assert.equal(
      catalogs.en['Agree to the Terms of use and Privacy notice to register.'],
      'Agree to the Terms of use and confirm you have read the Privacy notice to register.',
    );
    assert.equal(catalogs.en['Back to sign in'], 'Back to sign-in');
    assert.ok(
      catalogs.en[
        "Before closing Daymerit or deleting an account for inactivity, we will give at least one month's notice so you can download your data."
      ]?.includes('one month’s notice'),
    );
  });

  test('renders parameterized sentences, native punctuation, and production i18next plural point labels', async () => {
    const client = await createClientI18n();
    const expectedPluralSamples: Readonly<
      Record<LanguageCode, ReadonlyArray<readonly [number, string]>>
    > = {
      en: [
        [0, '0 points'],
        [1, '+1 point'],
        [-1, '−1 point'],
        [2, '+2 points'],
        [21, '+21 points'],
      ],
      zh: [
        [0, '0积分'],
        [1, '+1积分'],
        [-1, '−1积分'],
        [5, '+5积分'],
      ],
      es: [
        [0, '0 puntos'],
        [1, '+1 punto'],
        [-1, '−1 punto'],
        [2, '+2 puntos'],
      ],
      fr: [
        [0, '0 point'],
        [1, '+1 point'],
        [-1, '−1 point'],
        [2, '+2 points'],
      ],
      pt: [
        [0, '0 pontos'],
        [1, '+1 ponto'],
        [-1, '−1 ponto'],
        [2, '+2 pontos'],
      ],
      ru: [
        [0, '0 баллов'],
        [1, '+1 балл'],
        [-1, '−1 балл'],
        [2, '+2 балла'],
        [5, '+5 баллов'],
        [11, '+11 баллов'],
        [21, '+21 балл'],
        [-22, '−22 балла'],
      ],
      de: [
        [0, '0 Punkte'],
        [1, '+1 Punkt'],
        [-1, '−1 Punkt'],
        [2, '+2 Punkte'],
      ],
      ja: [
        [0, '0ポイント'],
        [1, '+1ポイント'],
        [-1, '−1ポイント'],
        [5, '+5ポイント'],
      ],
      it: [
        [0, '0 punti'],
        [1, '+1 punto'],
        [-1, '−1 punto'],
        [2, '+2 punti'],
      ],
      uk: [
        [0, '0 балів'],
        [1, '+1 бал'],
        [-1, '−1 бал'],
        [2, '+2 бали'],
        [5, '+5 балів'],
        [11, '+11 балів'],
        [21, '+21 бал'],
        [-22, '−22 бали'],
      ],
    };

    for (const code of SUPPORTED_LANGUAGES) {
      client.setLanguage(code);
      setLanguage(code, { persist: false });
      for (const [count, expected] of expectedPluralSamples[code]) {
        assert.equal(
          pointSummary(count),
          expected,
          `Production pointSummary plural mismatch for ${code} count=${count}`,
        );
      }
      const rangeAria = client.t('{min} to {max} points', { min: '+1', max: '+5' });
      assert.ok(rangeAria.includes('+1') && rangeAria.includes('+5'));
      assert.equal(rangeAria.includes('…'), false, `ARIA range still uses ellipsis in ${code}`);
      assert.ok(client.t('Return to {host}', { host: 'chatgpt.com' }).includes('chatgpt.com'));
      assert.ok(client.t('Week {range}', { range: '23–29' }).includes('23–29'));
    }

    assert.equal(
      client.t('Return to {host}', { host: 'chatgpt.com' }),
      'Повернутися до chatgpt.com',
    );
    client.setLanguage('ja');
    setLanguage('ja', { persist: false });
    assert.equal(client.t('Return to {host}', { host: 'chatgpt.com' }), '戻り先：chatgpt.com');
    assert.equal(client.t('Week {range}', { range: '03/23～03/29' }), '03/23～03/29の週');
    assert.equal(client.t('{date}, no entries', { date: '3月15日' }), '3月15日、記録なし');
    assert.equal(
      t('{date}, {summary}', { date: '3月15日', summary: pointSummary(5) }),
      '3月15日、+5ポイント',
    );
    assert.equal(client.t('{min} to {max} points', { min: '+1', max: '+5' }), '+1〜+5ポイント');
    assert.equal(client.t('Language: {language}', { language: '日本語' }), '言語：日本語');
    assert.equal(
      client.t('Copy: {label}', { label: client.t('Connection URL') }),
      'コピー：接続URL',
    );

    client.setLanguage('zh');
    assert.equal(client.t('Return to {host}', { host: 'chatgpt.com' }), '返回至chatgpt.com');
    assert.equal(client.t('Week {range}', { range: '3/23 – 3/29' }), '周：3/23 – 3/29');
    assert.equal(client.t('{date}, no entries', { date: '3月15日' }), '3月15日，无记录');
    assert.equal(client.t('{min} to {max} points', { min: '+1', max: '+5' }), '+1至+5积分');
    assert.equal(client.t('Language: {language}', { language: '简体中文' }), '语言：简体中文');

    client.setLanguage('fr');
    assert.equal(
      client.t('Language: {language}', { language: 'Français' }),
      'Langue\u00a0: Français',
    );
    assert.equal(
      client.t('Copy: {label}', { label: client.t('Connection URL') }),
      'Copier\u00a0: URL de connexion',
    );
  });

  test('preserves per-locale confirmed defect regressions across catalogs', () => {
    assert.equal(catalogs.zh.Connected, '已关联');
    assert.equal(catalogs.zh['Not connected'], '未关联');
    assert.equal(catalogs.zh.Connect, '关联');
    assert.equal(catalogs.zh['Disconnect linked account'], '解除关联');
    assert.equal(catalogs.zh['Then click {action}.'], '然后点击“{action}”。');

    assert.equal(
      catalogs.es['Use a password with 12–256 characters.'],
      'Usa una contraseña de 12 a 256 caracteres.',
    );
    assert.equal(
      catalogs.es['Too many attempts. Try again in 15 minutes.'],
      'Demasiados intentos. Inténtalo de nuevo en 15 minutos.',
    );
    assert.ok(
      catalogs.es[
        'Cloud assistants need the deployed HTTPS address. This is a local preview.'
      ]?.includes('vista previa local'),
    );
    assert.ok(
      catalogs.es['Your calendar stays yours. Disconnect any time in Connections.']?.includes(
        'Desconéctalo',
      ),
    );

    assert.ok(catalogs.fr['Verify your email']?.includes('e\u2011mail'));
    assert.ok(
      catalogs.fr[
        'This Telegram account already has a calendar. Sign in with Telegram and add email in Settings; existing calendars are not merged.'
      ]?.includes('dans les paramètres\u202f;'),
    );

    assert.equal(catalogs.pt['Reset your password'], 'Repõe a tua palavra-passe');
    assert.equal(emailCopy('pt', true).subject, 'Repõe a tua palavra-passe');
    assert.ok(
      catalogs.pt[
        'Download your activity log and scoring guide as Markdown files in a ZIP archive.'
      ]?.includes('ficheiro ZIP'),
    );
    assert.ok(
      catalogs.pt[
        'This Telegram account already has a calendar. Sign in with Telegram and add email in Settings; existing calendars are not merged.'
      ]?.includes('não são combinados'),
    );

    assert.equal(catalogs.ru['Per {unit}'], 'За единицу: {unit}');
    assert.equal(catalogs.ru['{range} points'], 'Баллы: {range}');
    assert.ok(
      catalogs.ru[
        'Open the bot and approve this browser. Your calendar will open here automatically.'
      ]?.includes('в этом браузере'),
    );
    assert.ok(
      catalogs.ru[
        'This Telegram account already has a calendar. Sign in with Telegram and add email in Settings; existing calendars are not merged.'
      ]?.includes('в настройках'),
    );

    assert.equal(
      catalogs.de['If asked, choose Automatic registration (DCR).'],
      'Falls du gefragt wirst, wähle Automatic registration (DCR).',
    );
    assert.ok(
      catalogs.de[
        'The assistant opens Daymerit. Sign in to the account you want to connect, review the requested access and approve.'
      ]?.includes('den angeforderten Zugriff'),
    );

    assert.equal(catalogs.ja.Connected, '連携済み');
    assert.equal(catalogs.ja['Not connected'], '未連携');
    assert.equal(catalogs.ja.Connect, '連携');
    assert.equal(catalogs.ja['Disconnect linked account'], '連携を解除');
    assert.equal(catalogs.ja['Return to'], '戻り先:');
    assert.equal(
      catalogs.ja['If asked, choose Automatic registration (DCR).'],
      '選択を求められたら、「Automatic registration (DCR)」を選択します。',
    );
    assert.equal(catalogs.ja['Then click {action}.'], '次に「{action}」をクリックします。');
    assert.equal(
      catalogs.ja['Your calendar stays yours. Disconnect any time in Connections.']?.includes(
        'あなた',
      ),
      false,
    );

    assert.ok(
      catalogs.it[
        'Return to the assistant after approval. If you see a Connect button, click it to finish.'
      ]?.includes('cliccalo'),
    );
    assert.ok(
      catalogs.it['Sign in with Telegram again before updating this legacy account.']?.includes(
        'vecchio account',
      ),
    );

    assert.equal(catalogs.uk['Per {unit}'], 'За одиницю: {unit}');
    assert.equal(catalogs.uk['{range} points'], 'Бали: {range}');
    assert.ok(
      catalogs.uk[
        'Open the bot and approve this browser. Your calendar will open here automatically.'
      ]?.includes('у цьому браузері'),
    );
    assert.ok(
      catalogs.uk[
        'The assistant opens Daymerit. Sign in to the account you want to connect, review the requested access and approve.'
      ]?.includes('запитаний доступ'),
    );
    assert.ok(
      catalogs.uk[
        'This Telegram account already has a calendar. Sign in with Telegram and add email in Settings; existing calendars are not merged.'
      ]?.includes('в налаштуваннях'),
    );
  });

  test('verifies Telegram bot copy, purpose-specific linking copy, and distinct HttpError localization', () => {
    assert.equal(normalizeTelegramAuthPurpose('link'), 'link');
    assert.equal(normalizeTelegramAuthPurpose('login'), 'login');
    assert.equal(normalizeTelegramAuthPurpose('other'), 'login');

    assert.equal(botText('en', 'signInTitle'), 'Sign in to Daymerit');
    assert.ok(botText('en', 'activityHelp').includes('change scoring rules, and edit or remove'));
    assert.ok(botText('en', 'activityHelp').includes('sign in to the website'));
    assert.equal(botText('zh', 'requestedAtLabel'), '请求时间');
    assert.equal(botText('zh', 'unavailable'), '未知');
    assert.ok(scopeReply('zh').includes('账户设置'));
    assert.ok(telegramLinkConsent('es', 'a@b.test').includes('Autoriza solo si'));
    assert.ok(telegramLinkConsent('fr', 'a@b.test').includes('N’autorisez que si'));
    assert.ok(telegramLinkConsent('pt', 'a@b.test').includes('Autoriza apenas se'));
    assert.ok(telegramLinkConsent('it', 'a@b.test').includes('Autorizza solo se'));
    assert.ok(botText('pt', 'activityHelp').includes('iniciar sessão no site'));
    assert.equal(botText('ru', 'signInWarning').includes('Подтвердите вход'), false);
    assert.ok(botText('ru', 'signInExpired').includes('Срок действия запроса на вход'));
    assert.equal(botText('ja', 'requestedAtLabel'), 'リクエスト日時');
    assert.ok(botText('ja', 'signInExpired').includes('ログインリクエスト'));
    assert.equal(botText('uk', 'locationLabel'), 'Приблизне розташування за IP');
    assert.equal(botText('uk', 'signInWarning').includes('Підтвердьте вхід'), false);
    assert.ok(botText('uk', 'activityHelp').includes('довідник балів'));
    assert.ok(scopeReply('uk').includes('довідником балів'));
    assert.ok(botText('uk', 'signInExpired').includes('Термін дії запиту на вхід'));

    for (const code of SUPPORTED_LANGUAGES) {
      const login = telegramAuthCopy(code, 'login');
      const link = telegramAuthCopy(code, 'link');
      assert.equal(link.title, telegramLinkTitle(code));
      assert.notEqual(login.title, link.title, `Login and link titles match in ${code}`);
      assert.notEqual(login.approveButton, link.approveButton, `Approve buttons match in ${code}`);
      assert.notEqual(login.approved, link.approved, `Approved alerts match in ${code}`);
      assert.notEqual(login.declined, link.declined, `Declined alerts match in ${code}`);
      assert.notEqual(
        login.alreadyApproved,
        link.alreadyApproved,
        `Already-approved replies match in ${code}`,
      );
      assert.notEqual(
        login.alreadyDeclined,
        link.alreadyDeclined,
        `Already-declined replies match in ${code}`,
      );
      assert.notEqual(login.warning, link.warning, `Login and link warnings match in ${code}`);
      assert.notEqual(login.expired, link.expired, `Login and link expired copy match in ${code}`);

      const nonMergeText = telegramAuthErrorText(
        new HttpError(KNOWN_HTTP_ERRORS[0], 409),
        code,
        'link',
      );
      const disconnectFirstText = telegramAuthErrorText(
        new HttpError(KNOWN_HTTP_ERRORS[1], 409),
        code,
        'link',
      );
      const accountChangedText = telegramAuthErrorText(
        new HttpError(KNOWN_HTTP_ERRORS[2], 409),
        code,
        'link',
      );
      const differentAccountText = telegramAuthErrorText(
        new HttpError(KNOWN_HTTP_ERRORS[3], 409),
        code,
      );
      const finalDecisionText = telegramAuthErrorText(
        new HttpError(KNOWN_HTTP_ERRORS[4], 409),
        code,
      );
      const invalidRequestText = telegramAuthErrorText(
        new HttpError(KNOWN_HTTP_ERRORS[5], 400),
        code,
      );
      const genericFailureText = telegramAuthErrorText(
        new Error('Unexpected internal error'),
        code,
      );
      const unknownHttpErrorText = telegramAuthErrorText(
        new HttpError('Some unknown error', 400),
        code,
      );
      const protoKeyText = telegramAuthErrorText(new HttpError('toString', 400), code);

      assert.equal(
        new Set([
          nonMergeText,
          disconnectFirstText,
          accountChangedText,
          differentAccountText,
          finalDecisionText,
          invalidRequestText,
          genericFailureText,
        ]).size,
        7,
        `Security error messages collapsed in ${code}`,
      );
      assert.equal(unknownHttpErrorText, botText(code, 'requestFailed'));
      assert.equal(protoKeyText, botText(code, 'requestFailed'));
      assert.equal(genericFailureText, botText(code, 'requestFailed'));

      const expired410 = new HttpError(
        'This sign-in request has expired. Create a new request on the website.',
        410,
      );
      assert.equal(telegramAuthErrorText(expired410, code, 'link'), link.expired);
      assert.equal(telegramAuthErrorText(expired410, code, 'login'), login.expired);
      const neutralExpired = telegramAuthErrorText(expired410, code);
      assert.ok(neutralExpired.length > 0);
      if (code !== 'en') {
        assert.notEqual(
          nonMergeText,
          KNOWN_HTTP_ERRORS[0],
          `Non-merge warning leaked English in ${code}`,
        );
        assert.notEqual(
          differentAccountText,
          KNOWN_HTTP_ERRORS[3],
          `Different-account error leaked English in ${code}`,
        );
        assert.notEqual(
          neutralExpired,
          'This request has expired. Create a new request on the website.',
          `Expired error leaked English in ${code}`,
        );
      }
    }
  });

  test('keeps literal untrusted placeholder interpolation safe across all 10 locales', async () => {
    const client = await createClientI18n();
    const untrusted = '<img src=x onerror=1>$&{host}$t(Month)';
    for (const code of SUPPORTED_LANGUAGES) {
      client.setLanguage(code);
      assert.ok(client.t('Return to {host}', { host: untrusted }).includes(untrusted));
      assert.ok(telegramLinkConsent(code, untrusted).includes(untrusted));
    }
  });

  test('honors browser uiLanguage, purpose, localized security errors, and rethrows transient errors in Telegram auth runtime', async () => {
    const challenge = 'A'.repeat(43);
    const telegramUserId = 123;
    type RecordedTelegramCall = { method: string; data: Record<string, unknown> };

    function makeRuntime(
      auth: Parameters<typeof createTelegramRuntime>[0]['services']['auth'],
      sent: RecordedTelegramCall[],
    ) {
      return createTelegramRuntime({
        token: 'mock',
        allowedIds: [String(telegramUserId)],
        fetcher: async (url, init) => {
          const href = typeof url === 'string' ? url : url instanceof URL ? url.href : url.url;
          const method = href.split('/').pop() ?? '';
          const data =
            typeof init?.body === 'string'
              ? (JSON.parse(init.body) as Record<string, unknown>)
              : {};
          sent.push({ method, data });
          return Response.json({
            ok: true,
            result: method === 'sendMessage' ? { message_id: 10 } : true,
          });
        },
        services: {
          auth,
          account: () => {
            throw new Error('Auth flow must not resolve account');
          },
        },
      });
    }

    function startAuthUpdate(updateId: number, languageCode: string, token = challenge): Update {
      return {
        update_id: updateId,
        message: {
          message_id: updateId,
          date: 1_700_000_000,
          from: {
            id: telegramUserId,
            is_bot: false,
            first_name: 'Owner',
            language_code: languageCode,
          },
          chat: { id: telegramUserId, type: 'private', first_name: 'Owner' },
          text: `/start auth_${token}`,
        },
      };
    }

    function callbackUpdate(
      updateId: number,
      decision: 'approve' | 'deny',
      languageCode: string,
      token = challenge,
    ): Update {
      return {
        update_id: updateId,
        callback_query: {
          id: `cb-${updateId}`,
          chat_instance: 'ci-copy-test',
          from: {
            id: telegramUserId,
            is_bot: false,
            first_name: 'Owner',
            language_code: languageCode,
          },
          message: {
            message_id: 10,
            date: 1_700_000_000,
            chat: { id: telegramUserId, type: 'private', first_name: 'Owner' },
          },
          data: `auth:${decision}:${token}`,
        },
      };
    }

    // 7a. Link prompt uses browser uiLanguage, omits unavailable fields, and has no duplicate warning.
    const linkSent: RecordedTelegramCall[] = [];
    const linkRuntime = makeRuntime(
      {
        inspect: async () => ({
          purpose: 'link',
          status: 'pending',
          createdAt: Date.UTC(2026, 2, 15, 12, 0, 0),
          metadata: {
            host: 'daymerit.io',
            targetEmail: 'owner@example.test',
            uiLanguage: 'fr',
          },
        }),
        decide: async (_token, _userId, decision) => ({
          status: decision === 'approve' ? 'approved' : 'denied',
          purpose: 'link',
          uiLanguage: 'fr',
        }),
      },
      linkSent,
    );
    const textOf = (call: RecordedTelegramCall | undefined): string =>
      typeof call?.data.text === 'string' ? call.data.text : '';

    await linkRuntime.handle(startAuthUpdate(1, 'en'));
    assert.equal(linkSent.length, 1);
    assert.equal(linkSent[0]?.method, 'sendMessage');
    const promptText = textOf(linkSent[0]);
    const frLink = telegramAuthCopy('fr', 'link');
    assert.ok(promptText.startsWith(frLink.title));
    assert.ok(promptText.includes(telegramLinkConsent('fr', 'owner@example.test')));
    assert.ok(promptText.endsWith(frLink.warning));
    assert.equal(promptText.includes(botText('fr', 'unavailable')), false);
    assert.equal(promptText.includes(botText('fr', 'screenLabel')), false);
    assert.equal(promptText.includes(botText('fr', 'signInWarning')), false);
    const replyMarkup = linkSent[0]?.data.reply_markup as
      { inline_keyboard: Array<Array<{ text: string }>> } | undefined;
    assert.equal(replyMarkup?.inline_keyboard[0]?.[0]?.text, frLink.approveButton);
    assert.equal(replyMarkup?.inline_keyboard[0]?.[1]?.text, frLink.declineButton);

    // 7b. Callbacks honor browser uiLanguage + purpose for both login and link, approve and deny.
    const callbackCases: ReadonlyArray<{
      purpose: 'login' | 'link';
      decision: 'approve' | 'deny';
      uiLanguage: LanguageCode;
      telegramLanguage: string;
    }> = [
      { purpose: 'link', decision: 'approve', uiLanguage: 'uk', telegramLanguage: 'en' },
      { purpose: 'link', decision: 'deny', uiLanguage: 'de', telegramLanguage: 'en' },
      { purpose: 'login', decision: 'approve', uiLanguage: 'ja', telegramLanguage: 'en' },
      { purpose: 'login', decision: 'deny', uiLanguage: 'es', telegramLanguage: 'en' },
    ];
    for (const [index, testCase] of callbackCases.entries()) {
      const sent: RecordedTelegramCall[] = [];
      const runtime = makeRuntime(
        {
          inspect: async () => {
            throw new Error('Unexpected inspect');
          },
          decide: async () => ({
            status: testCase.decision === 'approve' ? 'approved' : 'denied',
            purpose: testCase.purpose,
            uiLanguage: testCase.uiLanguage,
          }),
        },
        sent,
      );
      await runtime.handle(
        callbackUpdate(20 + index, testCase.decision, testCase.telegramLanguage),
      );
      const expectedCopy = telegramAuthCopy(testCase.uiLanguage, testCase.purpose);
      const expectedAlert =
        testCase.decision === 'approve' ? expectedCopy.approved : expectedCopy.declined;
      assert.equal(sent[0]?.method, 'answerCallbackQuery');
      assert.equal(sent[0]?.data.text, expectedAlert);
      assert.equal(sent[1]?.method, 'editMessageReplyMarkup');
    }

    // 7c. Real DB flow: browser language on POST /api/auth/request flows through decideTelegramAuth.
    const { env, fetch: appFetch, sqlite } = fixture();
    try {
      const reqRes = await appFetch('http://127.0.0.1:8766/api/auth/request', {
        method: 'POST',
        headers: { Origin: 'http://127.0.0.1:8766', 'Content-Type': 'application/json' },
        body: JSON.stringify({ language: 'ja', screen: '390 × 844' }),
      });
      assert.equal(reqRes.status, 201);
      const reqBody = (await reqRes.json()) as { botUrl: string };
      const realChallenge = new URL(reqBody.botUrl).searchParams.get('start')!.slice(5);
      const realSent: RecordedTelegramCall[] = [];
      const realRuntime = makeRuntime(
        {
          inspect: (token, uid) => inspectTelegramAuth(env, token, uid),
          decide: (token, uid, decision) => decideTelegramAuth(env, token, uid, decision),
        },
        realSent,
      );
      await realRuntime.handle(startAuthUpdate(30, 'en', realChallenge));
      assert.equal(realSent[0]?.method, 'sendMessage');
      assert.ok(textOf(realSent[0]).startsWith(telegramAuthCopy('ja', 'login').title));

      await realRuntime.handle(callbackUpdate(31, 'approve', 'en', realChallenge));
      assert.equal(realSent[1]?.method, 'answerCallbackQuery');
      assert.equal(realSent[1]?.data.text, telegramAuthCopy('ja', 'login').approved);
    } finally {
      sqlite.close();
    }

    // 7d. Known 4xx security HttpErrors are localized cleanly on callbacks with zero English leakage.
    const securityErrors = [
      new HttpError(KNOWN_HTTP_ERRORS[0], 409),
      new HttpError(KNOWN_HTTP_ERRORS[1], 409),
      new HttpError(KNOWN_HTTP_ERRORS[2], 409),
      new HttpError(KNOWN_HTTP_ERRORS[3], 409),
      new HttpError(KNOWN_HTTP_ERRORS[4], 409),
      new HttpError('This sign-in request has expired. Create a new request on the website.', 410),
    ];
    for (const [index, error] of securityErrors.entries()) {
      const sent: RecordedTelegramCall[] = [];
      const runtime = makeRuntime(
        {
          inspect: async () => {
            throw error;
          },
          decide: async () => {
            throw error;
          },
        },
        sent,
      );
      await runtime.handle(callbackUpdate(50 + index, 'approve', 'ru'));
      assert.equal(sent[0]?.method, 'answerCallbackQuery');
      assert.equal(sent[0]?.data.text, telegramAuthErrorText(error, 'ru'));
      assert.notEqual(sent[0]?.data.text, error.message);
    }

    // 7e. Transient 5xx and lease-loss errors are never swallowed and emit zero Telegram API calls.
    for (const [index, transientError] of [
      new Error('Telegram delivery lease was lost.'),
      new HttpError('Database temporarily unavailable.', 503),
    ].entries()) {
      const sent: RecordedTelegramCall[] = [];
      const runtime = makeRuntime(
        {
          inspect: async () => {
            throw transientError;
          },
          decide: async () => {
            throw transientError;
          },
        },
        sent,
      );
      await assert.rejects(
        runtime.handle(startAuthUpdate(70 + index, 'de')),
        (err) => err === transientError,
      );
      await assert.rejects(
        runtime.handle(callbackUpdate(80 + index, 'approve', 'de')),
        (err) => err === transientError,
      );
      assert.equal(sent.length, 0);
    }
  });
});
