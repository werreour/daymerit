import { catalogs as serverCatalogs } from '../../src/server/i18n/catalogs.js';
import assert from 'node:assert/strict';
import { expect, vi } from 'vitest';
import { applicationErrors } from '../../src/shared/api-errors.js';
import { computed } from '@preact/signals';
import { h, isValidElement, type ComponentChildren } from 'preact';
import { describe, test } from 'vitest';
import { z } from 'zod';
import {
  ApiError,
  errorMessage,
  requestJson,
  responseError,
} from '../../src/client/api/transport.js';
import {
  LocalizedText,
  catalogs,
  createClientI18n,
  formatLocalizedText,
  languages,
  type DocumentLike,
  type LanguageStorage,
} from '../../src/client/i18n/register.js';

import { emailCopy } from '../../src/server/i18n/email.js';
import bootstrapCopy from '../../src/shared/i18n/bootstrap.json' with { type: 'json' };
import {
  botText,
  scopeReply,
  telegramLinkConsent,
  telegramLinkTitle,
  type BotMessageKey,
} from '../../src/server/i18n/bot.js';
import {
  createI18nInstance,
  translateWith,
  type TranslationResources,
} from '../../src/shared/i18n/engine.js';
import {
  SUPPORTED_LANGUAGES,
  displayLocale,
  isSupportedLanguage,
  localeForLanguage,
  normalizeLanguage,
  normalizeLanguageOrName,
  type LanguageCode,
} from '../../src/shared/i18n/languages.js';

const EXPECTED_ORDER: readonly LanguageCode[] = [
  'en',
  'zh',
  'es',
  'fr',
  'pt',
  'ru',
  'de',
  'ja',
  'it',
  'uk',
];

const EXPECTED_LOCALES: Readonly<Record<LanguageCode, string>> = {
  en: 'en-GB',
  zh: 'zh-CN',
  es: 'es-ES',
  fr: 'fr-FR',
  pt: 'pt-PT',
  ru: 'ru-RU',
  de: 'de-DE',
  ja: 'ja-JP',
  it: 'it-IT',
  uk: 'uk-UA',
};

const BOT_KEYS: readonly BotMessageKey[] = [
  'acceptTermsShort',
  'signInTitle',
  'siteLabel',
  'requestedAtLabel',
  'locationLabel',
  'ipLabel',
  'networkLabel',
  'deviceLabel',
  'platformLabel',
  'browserTimezoneLabel',
  'networkTimezoneLabel',
  'languageLabel',
  'screenLabel',
  'unavailable',
  'signInWarning',
  'approveSignIn',
  'declineSignIn',
  'signInApproved',
  'signInDeclined',
  'signInAlreadyApproved',
  'signInAlreadyDeclined',
  'activityHelp',
  'requestFailed',
  'rateLimited',
  'signInExpired',
];

function placeholders(text: string): string[] {
  return [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!).sort();
}

function memoryStorage(initial: Record<string, string> = {}): {
  storage: LanguageStorage;
  entries: Map<string, string>;
} {
  const entries = new Map<string, string>(Object.entries(initial));
  return {
    entries,
    storage: {
      getItem: (key) => entries.get(key) ?? null,
      setItem: (key, value) => {
        entries.set(key, value);
      },
    },
  };
}

function fakeDocument(): DocumentLike {
  return { documentElement: { lang: '' }, title: '' };
}

function isComponentChildren(value: unknown): value is ComponentChildren {
  return (
    value === null ||
    value === undefined ||
    typeof value === 'boolean' ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    Array.isArray(value) ||
    isValidElement(value)
  );
}

function flattenText(node: ComponentChildren): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map((child: ComponentChildren) => flattenText(child)).join('');
  }
  if (isValidElement(node)) {
    const rawProps: unknown = node.props;
    if (rawProps && typeof rawProps === 'object' && 'children' in rawProps) {
      const children: unknown = rawProps.children;
      if (isComponentChildren(children)) {
        return flattenText(children);
      }
    }
  }
  return '';
}

describe('i18n engine, snapshots, rich-text helper, and error normalization', () => {
  test('regional point formats keep account codes and calendar dates independent', async () => {
    for (const [language, points, date] of [
      ['en', '1,234.5', '14 December'],
      ['pt', '1.234,5', '14 de dezembro'],
    ] as const) {
      const client = await createClientI18n({ search: `?lang=${language}` });
      assert.equal(client.getLanguage(), language);
      assert.equal(new Intl.NumberFormat(displayLocale(language)).format(1234.5), points);
      const format = new Intl.DateTimeFormat(client.getLocale(), {
        day: 'numeric',
        month: 'long',
        timeZone: 'UTC',
      });
      assert.equal(format.format(new Date('2026-12-14')), date);
    }
  });

  test('prefers stable application codes over changed server wording', () => {
    assert.equal(
      responseError({ code: 'INVALID_CREDENTIALS', error: 'New backend diagnostic' }, 'fallback'),
      'Email or password is incorrect.',
    );
    assert.equal(
      responseError({ code: 'UNKNOWN', error: 'unexpected diagnostic' }, 'fallback'),
      'fallback',
    );
    assert.equal(
      responseError({ code: '__proto__', error: 'Email is invalid.' }, 'fallback'),
      'fallback',
    );
  });
  test('maintains language ordering, bootstrap copy, locale metadata, and normalization', () => {
    for (const language of SUPPORTED_LANGUAGES) {
      assert.deepEqual(Object.keys(bootstrapCopy[language]), Object.keys(bootstrapCopy.en));
      assert.ok(bootstrapCopy[language].updating.trim());
      assert.ok(bootstrapCopy[language].updateFailed.trim());
    }

    assert.deepEqual(Object.keys(languages), [...EXPECTED_ORDER]);
    assert.deepEqual([...SUPPORTED_LANGUAGES], [...EXPECTED_ORDER]);
    assert.deepEqual(Object.keys(serverCatalogs), [...EXPECTED_ORDER]);
    for (const code of EXPECTED_ORDER) {
      assert.equal(isSupportedLanguage(code), true);
      assert.equal(localeForLanguage(code), EXPECTED_LOCALES[code]);
      assert.equal(languages[code]?.[1], EXPECTED_LOCALES[code]);
    }
    assert.equal(isSupportedLanguage('xx'), false);
    assert.equal(isSupportedLanguage('cimode'), false);
    assert.equal(isSupportedLanguage('__proto__'), false);
    assert.equal(normalizeLanguage('RU-ru'), 'ru');
    assert.equal(normalizeLanguage('zh_Hans_CN'), 'zh');
    assert.equal(normalizeLanguage('es,en;q=0.8'), 'es');
    assert.equal(normalizeLanguage('  pt-BR '), 'pt');
    assert.equal(normalizeLanguage('unsupported'), 'en');
    assert.equal(normalizeLanguage(null), 'en');
    assert.equal(normalizeLanguage(42), 'en');
    assert.equal(normalizeLanguage('ja-JP'), 'ja');
    assert.equal(normalizeLanguage('__proto__'), 'en');

    const englishLanguageNames: Readonly<Record<string, LanguageCode>> = {
      English: 'en',
      Chinese: 'zh',
      Spanish: 'es',
      French: 'fr',
      Portuguese: 'pt',
      Russian: 'ru',
      German: 'de',
      Japanese: 'ja',
      Italian: 'it',
      Ukrainian: 'uk',
    };
    for (const [name, code] of Object.entries(englishLanguageNames)) {
      assert.equal(normalizeLanguageOrName(name), code);
      assert.equal(normalizeLanguageOrName(name.toLowerCase()), code);
      assert.equal(scopeReply(name), scopeReply(code));
    }
    assert.equal(scopeReply('Klingon'), scopeReply('en'));
  });

  test('preserves readable catalog snapshots across UI, bot, and email copy for all 10 locales', async () => {
    const clientForSnapshot = await createClientI18n();
    const enKeyOrder = Object.keys(catalogs.en);
    const enKeys = [...enKeyOrder].sort();
    assert.equal(Object.keys(catalogs).length, SUPPORTED_LANGUAGES.length);
    assert.ok(!catalogs.ja['Points for the week']!.includes('今週'));
    assert.ok(!catalogs.zh['Points for the month']!.includes('本月'));

    for (const code of EXPECTED_ORDER) {
      clientForSnapshot.setLanguage(code);
      assert.equal(clientForSnapshot.getLanguage(), code);
      assert.equal(clientForSnapshot.getLocale(), EXPECTED_LOCALES[code]);

      const catalog = catalogs[code];
      assert.deepEqual(Object.keys(catalog).sort(), enKeys, `UI key mismatch for ${code}`);

      const renderedUi: Record<string, string> = {};
      for (const key of enKeys) {
        const value = clientForSnapshot.t(key);
        assert.ok(value.trim().length > 0, `Empty UI value for ${code}:${key}`);
        assert.equal(value, catalog[key], `Runtime mismatch for ${code}:${key}`);
        assert.deepEqual(
          placeholders(value),
          placeholders(catalogs.en[key]!),
          `UI placeholder mismatch for ${code}:${key}`,
        );
        renderedUi[key] = value;
      }
      expect(renderedUi).toMatchSnapshot(`ui-${code}`);

      const renderedBot: Record<string, string> = {};
      for (const key of BOT_KEYS) {
        const value = botText(code, key);
        assert.ok(value.length > 0, `Empty bot value for ${code}:${key}`);
        assert.deepEqual(placeholders(value), [], `Unexpected bot placeholder in ${code}:${key}`);
        renderedBot[key] = value;
      }
      renderedBot.linkTitle = telegramLinkTitle(code);
      renderedBot.scopeReply = scopeReply(code);
      renderedBot.linkConsentSample = telegramLinkConsent(code, '{email}');
      assert.deepEqual(placeholders(renderedBot.linkConsentSample), ['email']);
      expect(renderedBot).toMatchSnapshot(`bot-${code}`);

      const verify = emailCopy(code, 'verify');
      const reset = emailCopy(code, 'reset');
      for (const part of [
        verify.subject,
        verify.intro,
        verify.footer,
        reset.subject,
        reset.intro,
      ]) {
        assert.ok(part.length > 0, `Empty email copy in ${code}`);
        assert.deepEqual(placeholders(part), [], `Unexpected email placeholder in ${code}`);
      }
      assert.equal(verify.footer, reset.footer);
      const locale = serverCatalogs[code];
      assert.deepEqual(Object.keys(locale).sort(), Object.keys(serverCatalogs.en).sort());
      for (const group of [
        locale.discord,
        locale.introduction,
        locale.units.entries,
        locale.units.points,
      ]) {
        for (const message of Object.values(group)) {
          assert.ok(message.trim(), `Empty backend translation in ${code}`);
        }
      }
      for (const [section, values] of Object.entries(serverCatalogs.en)) {
        const actual = Object.entries(serverCatalogs[code]).find(([key]) => key === section);
        assert.ok(actual);
        assert.deepEqual(
          Object.keys(actual[1]).sort(),
          Object.keys(values).sort(),
          `${code}.${section}`,
        );
      }
      expect({ verify, reset, identity: serverCatalogs[code].identity }).toMatchSnapshot(
        `email-${code}`,
      );
    }

    // Verify frontend catalog does not pull in backend-only keys.
    for (const serverOnlyKey of ['signInTitle', 'verifySubject', 'resetIntro', 'linkConsent']) {
      assert.equal(Object.hasOwn(catalogs.en, serverOnlyKey), false);
    }
  });

  test('falls back cleanly for unknown keys, flat punctuation keys, and partial catalogs', async () => {
    const fallbackClient = await createClientI18n();
    fallbackClient.setLanguage('de');
    assert.equal(fallbackClient.t('No entries yet.'), 'Noch keine Einträge.');
    assert.equal(fallbackClient.t('On the web, open this menu:'), 'Öffne im Browser dieses Menü:');
    assert.equal(
      fallbackClient.t('Unknown: server.error — please retry?'),
      'Unknown: server.error — please retry?',
    );

    const partialCatalogs = Object.fromEntries(
      EXPECTED_ORDER.map((code) => [
        code,
        code === 'en' ? { 'Only in English.': 'Only in English.', Shared: 'Shared EN' } : {},
      ]),
    ) as TranslationResources;
    const partialInstance = await createI18nInstance(partialCatalogs, 'ja');
    assert.equal(translateWith(partialInstance.t, 'Only in English.'), 'Only in English.');
    assert.equal(translateWith(partialInstance.t, 'Missing: key.name'), 'Missing: key.name');
  });

  test('interpolates literal values safely without i18next option hijacking', async () => {
    const interpClient = await createClientI18n();
    interpClient.setLanguage('en');
    assert.equal(interpClient.t('Per {unit}', { unit: 'walk' }), 'Per walk');
    assert.equal(interpClient.t('Per {unit}'), 'Per {unit}');
    assert.equal(
      interpClient.t('Target · {points} / {period}', { points: 7, period: 'week' }),
      'Target · 7 / week',
    );
    assert.equal(interpClient.t('Open {assistant}', { assistant: 'Claude' }), 'Open Claude');
    assert.equal(
      interpClient.t('Password strength: {strength}', { strength: 'Strong' }),
      'Password strength: Strong',
    );

    const untrustedValues = [
      'owner$&@example.test',
      "a$'b$`c$$d$1",
      '{unit}{version}{email}',
      '$t(Month)',
      '$t(signInTitle)',
      '<script>alert("x&y\'z")</script>',
    ];
    for (const payload of untrustedValues) {
      assert.equal(interpClient.t('Per {unit}', { unit: payload }), `Per ${payload}`);
      assert.equal(
        interpClient.t('Password strength: {strength}', { strength: payload }),
        `Password strength: ${payload}`,
      );
      for (const code of EXPECTED_ORDER) {
        const consent = telegramLinkConsent(code, payload);
        assert.ok(
          consent.includes(payload),
          `Literal payload corrupted in telegramLinkConsent(${code}): ${payload}`,
        );
        assert.equal(
          consent.includes('{email}'),
          payload.includes('{email}'),
          `Unexpected placeholder state for ${code}`,
        );
      }
    }

    interpClient.setLanguage('en');
    assert.equal(
      interpClient.t('Month', { lng: 'ru', defaultValue: 'Hijacked', count: 2, context: 'alt' }),
      'Month',
    );
    assert.equal(
      interpClient.t('{points} points', {
        points: '+1',
        count: 1,
        lng: 'ru',
        defaultValue: 'Hijacked',
        context: 'alt',
      }),
      '+1 point',
    );
    assert.equal(
      interpClient.t('{points} points', {
        points: '+2',
        count: 2,
        lng: 'ru',
        defaultValue: 'Hijacked',
        context: 'alt',
      }),
      '+2 points',
    );
  });

  test('manages client storage, document sync, subscriptions, instance isolation, ?lang= preview, and signal reactivity', async () => {
    {
      const { storage, entries } = memoryStorage({ 'ritm-language': 'fr' });
      const doc = fakeDocument();
      const client = await createClientI18n({ storage, navigatorLanguage: 'de-DE', document: doc });
      assert.equal(client.getLanguage(), 'fr');
      assert.equal(client.getLocale(), 'fr-FR');
      client.syncDocumentLanguage();
      assert.equal(doc.documentElement.lang, 'fr');
      assert.equal(doc.title, catalogs.fr['Daymerit — activity calendar']);

      const received: string[] = [];
      const observedDocLangs: string[] = [];
      const unsubscribe = client.subscribeLanguage((code) => {
        received.push(code);
        observedDocLangs.push(doc.documentElement.lang);
      });

      client.setLanguage('ja');
      assert.equal(client.getLanguage(), 'ja');
      assert.equal(client.getLocale(), 'ja-JP');
      assert.equal(entries.get('ritm-language'), 'ja');
      assert.equal(doc.documentElement.lang, 'ja');
      assert.equal(doc.title, catalogs.ja['Daymerit — activity calendar']);
      assert.deepEqual(received, ['ja']);
      assert.deepEqual(observedDocLangs, ['ja']);

      for (const invalid of ['', 'xx', 'en-GB', 'cimode', '__proto__']) {
        client.setLanguage(invalid);
      }
      assert.equal(client.getLanguage(), 'ja');
      assert.equal(entries.get('ritm-language'), 'ja');
      assert.equal(doc.documentElement.lang, 'ja');
      assert.deepEqual(received, ['ja']);

      unsubscribe();
      client.setLanguage('es');
      assert.equal(client.getLanguage(), 'es');
      assert.equal(entries.get('ritm-language'), 'es');
      assert.equal(doc.documentElement.lang, 'es');
      assert.deepEqual(received, ['ja']);
    }

    {
      const fromNavigator = await createClientI18n({ navigatorLanguage: 'uk-UA' });
      assert.equal(fromNavigator.getLanguage(), 'uk');

      const invalidStored = await createClientI18n({
        storage: memoryStorage({ 'ritm-language': 'invalid' }).storage,
        navigatorLanguage: 'de-DE',
      });
      assert.equal(invalidStored.getLanguage(), 'en');

      const blockedStorage: LanguageStorage = {
        getItem() {
          throw new Error('Storage blocked');
        },
        setItem() {
          throw new Error('Storage blocked');
        },
      };
      const resilient = await createClientI18n({
        storage: blockedStorage,
        navigatorLanguage: 'pt-BR',
      });
      assert.equal(resilient.getLanguage(), 'pt');
      resilient.setLanguage('it');
      assert.equal(resilient.getLanguage(), 'it');
    }

    {
      const first = await createClientI18n({ navigatorLanguage: 'de-DE' });
      const second = await createClientI18n({ navigatorLanguage: 'zh-CN' });
      first.setLanguage('ru');
      assert.equal(first.getLanguage(), 'ru');
      assert.equal(second.getLanguage(), 'zh');
    }

    {
      const { storage, entries } = memoryStorage({ 'ritm-language': 'fr' });
      const doc = fakeDocument();
      const previewClient = await createClientI18n({
        storage,
        navigatorLanguage: 'de-DE',
        document: doc,
        search: '?lang=ja',
      });
      assert.equal(previewClient.getLanguage(), 'ja');
      assert.equal(previewClient.getLocale(), 'ja-JP');
      assert.equal(entries.get('ritm-language'), 'fr');

      const reactiveMonth = computed(() => previewClient.t('Month'));
      const reactiveLocale = computed(() => previewClient.getLocale());
      assert.equal(reactiveMonth.value, catalogs.ja.Month);
      assert.equal(reactiveLocale.value, 'ja-JP');

      previewClient.setLanguage('de', { persist: false });
      assert.equal(previewClient.getLanguage(), 'de');
      assert.equal(entries.get('ritm-language'), 'fr');
      assert.equal(doc.documentElement.lang, 'de');
      assert.equal(reactiveMonth.value, catalogs.de.Month);
      assert.equal(reactiveLocale.value, 'de-DE');

      previewClient.setLanguage('es');
      assert.equal(entries.get('ritm-language'), 'es');
      assert.equal(reactiveMonth.value, catalogs.es.Month);
      assert.equal(reactiveLocale.value, 'es-ES');

      const invalidPreview = await createClientI18n({
        storage,
        navigatorLanguage: 'uk-UA',
        search: '?lang=xx',
      });
      assert.equal(invalidPreview.getLanguage(), 'es');
    }
  });

  test('executes concurrent fixed-locale backend calls without cross-request interference', async () => {
    const requests: Array<{
      input: string;
      expected: LanguageCode;
      email: string;
      kind: 'reset' | 'verify';
    }> = [
      { input: 'en-US', expected: 'en', email: 'a+en@example.test', kind: 'verify' },
      { input: 'zh-CN', expected: 'zh', email: 'a+zh@example.test', kind: 'reset' },
      { input: 'es-ES', expected: 'es', email: 'a+es@example.test', kind: 'verify' },
      { input: 'fr-FR', expected: 'fr', email: 'a+fr@example.test', kind: 'reset' },
      { input: 'pt_BR', expected: 'pt', email: 'a+pt@example.test', kind: 'verify' },
      { input: 'ru-RU', expected: 'ru', email: 'a+ru@example.test', kind: 'reset' },
      { input: 'de-DE', expected: 'de', email: 'a+de@example.test', kind: 'verify' },
      { input: 'ja-JP', expected: 'ja', email: 'a+ja@example.test', kind: 'reset' },
      { input: 'it-IT', expected: 'it', email: 'a+it@example.test', kind: 'verify' },
      { input: 'uk-UA', expected: 'uk', email: 'a+uk@example.test', kind: 'reset' },
      { input: 'unknown-XX', expected: 'en', email: 'a+fallback@example.test', kind: 'verify' },
    ];

    const rounds = Array.from({ length: 5 }, (_, round) =>
      requests.map(async (item, index) => {
        await Promise.resolve();
        if ((round + index) % 2 === 0) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        const title = botText(item.input, 'signInTitle');
        const linkTitle = telegramLinkTitle(item.input);
        const consent = telegramLinkConsent(item.input, item.email);
        const scope = scopeReply(item.input);
        const mail = emailCopy(item.input, item.kind);

        assert.equal(title, botText(item.expected, 'signInTitle'));
        assert.equal(linkTitle, telegramLinkTitle(item.expected));
        assert.equal(consent, telegramLinkConsent(item.expected, item.email));
        assert.ok(consent.includes(item.email));
        assert.equal(scope, scopeReply(item.expected));
        assert.deepEqual(mail, emailCopy(item.expected, item.kind));
      }),
    ).flat();

    await Promise.all(rounds);
  });

  test('verifies copy regressions and obsolete fragment removal across all 10 locales', () => {
    for (const obsoleteKey of ['I agree to the', 'and', 'and have read the']) {
      for (const code of EXPECTED_ORDER) {
        assert.equal(
          Object.hasOwn(catalogs[code], obsoleteKey),
          false,
          `Obsolete fragment ${obsoleteKey} still present in ${code}`,
        );
      }
    }

    assert.equal(bootstrapCopy.pt.updating, 'Atualizando…');
    assert.ok(bootstrapCopy.pt.updateFailed.includes('Verifique sua conexão'));

    assert.equal(catalogs.zh['Account and data'], '账户与数据');
    assert.ok(
      catalogs.zh[
        "Before closing Daymerit or deleting an account for inactivity, we will give at least one month's notice so you can download your data."
      ]?.includes('以便您下载数据'),
    );
    assert.equal(catalogs.zh.Email, '邮箱');
    assert.equal(
      catalogs.es['Agree to the Terms of use and Privacy notice to register.'],
      'Acepta las Condiciones de uso y confirma que has leído el Aviso de privacidad para registrarte.',
    );
    assert.equal(catalogs.fr.Strong, 'Forte');
    assert.equal(catalogs.fr['Very strong'], 'Très forte');
    assert.ok(
      catalogs.fr['Your calendar stays yours. Disconnect any time in Connections.']?.includes(
        'à tout moment',
      ),
    );
    assert.ok(
      catalogs.fr[
        'The assistant should show your events, or say there are none. Manage or disconnect it in Connections → AI connections.'
      ]?.includes('déconnectez-le'),
    );
    assert.ok(catalogs.fr['Verify your email']?.includes('e\u2011mail'));
    assert.equal(catalogs.pt['Paste the connection URL'], 'Cole a URL de conexão');
    assert.ok(
      catalogs.pt['Activities and scoring guide as Markdown files in a ZIP.']?.includes(
        'o guia de pontos',
      ),
    );
    assert.ok(
      catalogs.ru[
        'The assistant should show your events, or say there are none. Manage or disconnect it in Connections → AI connections.'
      ]?.includes('Подключения → ИИ-подключения'),
    );
    assert.equal(catalogs.ru['Very strong'], 'Очень высокая');
    assert.equal(catalogs.ru.to, '…');
    assert.equal(
      catalogs.de['Waiting for approval. Reconnecting…'],
      'Warten auf Bestätigung. Verbindung wird wiederhergestellt…',
    );
    assert.equal(catalogs.de['Back to Connections'], 'Zurück zu den Verbindungen');
    assert.ok(
      catalogs.ja[
        'The assistant should show your events, or say there are none. Manage or disconnect it in Connections → AI connections.'
      ]?.includes('接続 → AIとの接続'),
    );
    assert.equal(catalogs.ja['Create your account'], 'アカウントを作成');
    assert.ok(
      catalogs.ja['If asked, choose Automatic registration (DCR).']?.includes(
        'Automatic registration (DCR)',
      ),
    );
    assert.ok(
      catalogs.it['Your calendar stays yours. Disconnect any time in Connections.']?.includes(
        'in qualsiasi momento',
      ),
    );
    assert.equal(catalogs.it['Welcome back'], 'Ciao di nuovo');
    assert.ok(
      catalogs.uk[
        'The assistant should show your events, or say there are none. Manage or disconnect it in Connections → AI connections.'
      ]?.includes('Підключення → ШІ-підключення'),
    );
    assert.equal(catalogs.uk['Daily points and target'], 'Бали й ціль за днями');
    assert.equal(catalogs.uk['Very strong'], 'Дуже висока');
    assert.ok(
      catalogs.uk[
        'Open the bot and approve this browser. Your calendar will open here automatically.'
      ]?.includes('у цьому браузері'),
    );
  });

  test('renders Preact LocalizedText templates in a single safe pass without prototype lookup', async () => {
    const consentKey = 'I agree to the {terms} and have read the {privacy}.';
    const expectedConsent: Readonly<Record<LanguageCode, string>> = {
      en: 'I agree to the Terms of use and have read the Privacy notice.',
      zh: '我同意使用条款并已阅读隐私声明。',
      es: 'Acepto las Condiciones de uso y he leído el Aviso de privacidad.',
      fr: 'J’accepte les Conditions d’utilisation et j’ai lu la Notice de confidentialité.',
      pt: 'Aceito os Termos de uso e li o Aviso de privacidade.',
      ru: 'Я принимаю Условия использования и подтверждаю ознакомление с Политикой конфиденциальности.',
      de: 'Ich akzeptiere die Nutzungsbedingungen und habe die Datenschutzhinweise gelesen.',
      ja: '利用規約に同意し、プライバシー通知を確認しました。',
      it: 'Accetto i Termini di utilizzo e ho letto l’Informativa sulla privacy.',
      uk: 'Я приймаю Умови використання та підтверджую ознайомлення з Політикою конфіденційності.',
    };

    const richClient = await createClientI18n();
    for (const code of EXPECTED_ORDER) {
      richClient.setLanguage(code);
      const rendered = LocalizedText({
        message: consentKey,
        translate: richClient.t,
        slots: {
          terms: h('a', { href: '/terms' }, richClient.t('Terms of use')),
          privacy: h('a', { href: '/privacy' }, richClient.t('Privacy notice')),
        },
      });
      assert.equal(flattenText(rendered), expectedConsent[code], `Consent mismatch for ${code}`);

      const actionRendered = LocalizedText({
        message: 'Then click {action}.',
        translate: richClient.t,
        slots: { action: h('strong', null, 'Create as plugin') },
      });
      assert.ok(
        flattenText(actionRendered).includes('Create as plugin'),
        `Action label missing for ${code}`,
      );

      const pointsText = richClient.t('{min} to {max} points', { min: '+5', max: '+10' });
      assert.ok(
        pointsText.includes('+5') && pointsText.includes('+10'),
        `Range placeholder missing for ${code}`,
      );
      assert.ok(richClient.t('Legal').length > 0, `Empty Legal label for ${code}`);
    }

    const injected = formatLocalizedText('Before {first} middle {second} after', {
      first: '{second}<script>alert(1)</script>',
      second: h('a', { href: '/safe' }, 'SAFE'),
    });
    assert.equal(
      flattenText(injected),
      'Before {second}<script>alert(1)</script> middle SAFE after',
    );

    const protoSafe = formatLocalizedText('Keep {toString} and {constructor} literal.', {
      terms: 'Terms',
    });
    assert.equal(flattenText(protoSafe), 'Keep {toString} and {constructor} literal.');
  });

  test('translates every application code through the transport in all ten languages', async () => {
    const clients = await Promise.all(
      EXPECTED_ORDER.map(async (language) => ({
        language,
        client: await createClientI18n({ search: `?lang=${language}` }),
      })),
    );
    const fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal('fetch', fetch);
    try {
      for (const [code, key] of Object.entries(applicationErrors)) {
        fetch.mockResolvedValueOnce(
          Response.json({ code, error: 'Untranslated internal detail' }, { status: 409 }),
        );
        const failure: unknown = await requestJson('/api/profile').catch((error: unknown) => error);
        assert.ok(failure instanceof ApiError);
        assert.equal(failure.applicationCode, code);
        const expected = ['GUIDE_CHANGED', 'EVENT_CHANGED', 'EVENT_MISSING'].includes(code)
          ? applicationErrors.CALENDAR_CHANGED
          : key;
        assert.equal(errorMessage(failure), expected);
        for (const { language, client } of clients) {
          const message = client.t(errorMessage(failure));
          assert.equal(message, catalogs[language][expected], `${language} missing ${code}`);
          if (language !== 'en') {
            assert.notEqual(message, catalogs.en[expected], `${language} untranslated ${code}`);
          }
        }
      }
    } finally {
      vi.unstubAllGlobals();
    }
  });

  test('uses OAuth identifiers and safe fallbacks regardless of diagnostic text', () => {
    for (const [error, expected] of Object.entries({
      invalid_request: applicationErrors.CONNECTION_INVALID,
      invalid_grant: applicationErrors.CONNECTION_INVALID,
      invalid_scope: applicationErrors.OAUTH_SCOPE_INVALID,
      unauthorized_client: applicationErrors.OAUTH_CLIENT_INVALID,
      server_error: applicationErrors.REQUEST_FAILED,
      constructor: 'fallback',
      toString: 'fallback',
    })) {
      assert.equal(
        responseError({ error, error_description: 'Untranslated private detail' }, 'fallback'),
        expected,
      );
    }
    assert.equal(responseError({ error: 'Email is invalid.' }, 'fallback'), 'fallback');
    assert.equal(
      errorMessage(new TypeError('Failed to fetch')),
      'Could not connect to the server.',
    );
    assert.equal(
      errorMessage(new SyntaxError('Unexpected token <')),
      'Could not connect to the server.',
    );
    assert.equal(
      errorMessage(new DOMException('The operation timed out', 'TimeoutError')),
      'Could not connect to the server.',
    );
    const zodFailure = z.object({ id: z.string() }).safeParse({ id: 42 });
    assert.equal(zodFailure.success, false);
    assert.equal(errorMessage(zodFailure.error), 'Could not connect to the server.');
  });
});
