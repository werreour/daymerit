import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { computed } from '@preact/signals';
import { h, isValidElement, type ComponentChildren } from 'preact';
import { describe, test } from 'vitest';
import { z } from 'zod';
import {
  ApiError,
  errorMessage,
  normalizeApiError,
  responseError,
} from '../src/client/api/transport.js';
import {
  LocalizedText,
  catalogs,
  createClientI18n,
  formatLocalizedText,
  languages,
  type DocumentLike,
  type LanguageStorage,
} from '../src/client/i18n/register.js';
import { languageCode, languages as serverLanguages } from '../src/server/models/users.js';
import { emailCopy } from '../src/server/use-cases/auth/email-copy.js';
import bootstrapCopy from '../src/shared/i18n/bootstrap.json' with { type: 'json' };
import {
  botText,
  scopeReply,
  telegramLinkConsent,
  telegramLinkTitle,
  type BotMessageKey,
} from '../src/server/use-cases/bot/language.js';
import {
  createI18nInstance,
  translateWith,
  type TranslationResources,
} from '../src/shared/i18n/engine.js';
import {
  SUPPORTED_LANGUAGES,
  isSupportedLanguage,
  localeForLanguage,
  normalizeLanguage,
  normalizeLanguageOrName,
  type LanguageCode,
} from '../src/shared/i18n/languages.js';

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

const SNAPSHOT_DIGESTS: Readonly<{
  ui: Readonly<Record<LanguageCode, string>>;
  bot: Readonly<Record<LanguageCode, string>>;
  email: Readonly<Record<LanguageCode, string>>;
}> = {
  ui: {
    en: 'e24c3fd48e6505dfa2f523c8dd22c61e4ddbd7ea8894949f99ee38f48804673a',
    zh: 'd647474d7975d2cde7af870ed13befd6f00d9f8adb24da4d27c3619ba9d3c7fe',
    es: '8a8dce3070787cadcb6f02a1ef2b7f4f50dff42d9d2a9c2021f3b36212a9bb9a',
    fr: 'f6526531e0944da00904830fb910cc71e95b349c89ebc809e77d9664d6946f64',
    pt: '1d3db5a28196ede95f1586622f78a247dd3121337dcdd70928182fcbd5341b38',
    ru: '62ccc4e1d534379762ca45b3bcb84c5ee39fb6b89b19de32c90d6b87e27edda5',
    de: '6cc8870ccf20a5396365ed7a53c6eadee5db09baaf248c70937aac1aa225c626',
    ja: '30b1eb7af3b8c1ecfe57281e27a7195860fa0bb45a4862b438c5ad1869e4b84e',
    it: 'ac85efd0bb37ad0cf922721cf46a46d93b3f2b53c72b85bf5b4a9e83e9f98920',
    uk: 'ca4eb52d49bb1c18050dde0541d7c25828bd15a5fbdf738a1d5df40c604a15a7',
  },
  bot: {
    en: '36ac76c460c2a5c01a8928b1d032fbbc0b13613ab62f1f7cd2f7096c15fbded6',
    zh: 'b24ce36afbf445ed55fb3b5286252cbceaeedd2999a95af01155f7dc6e511ef5',
    es: '5f3da0abcb030ce93523957010735d47899dc1e1a451d1935a2e3a4280459624',
    fr: '15e952360e0640d737ebe2ac63cacd0fbc9fd70785a836c32287f79c463f2652',
    pt: '2f5de54a88975405f44476e0984c83214f9f7cca4a12f152f041dae6f83bb44f',
    ru: 'b9fa542b86fcd05fe6624d272a066e26667fbb859fb5a3d3dd82517a2c068858',
    de: 'd9420f388f885150e3df76c1597601b6435acbfc8ffdc83c128827963e407ed5',
    ja: 'bffbbc5efd393e4b873fc208a0aa4038d9ab75869b8543a4c97cc43e48654c30',
    it: '8165f23095a4a58bf1b410e2eca1cc91bb59f4b8f0ca99f3bbccc2a3fa05207a',
    uk: '4a6925cca362bf20d58130fc1a218189538f5b2e52f6ae348dad54b1b1885346',
  },
  email: {
    en: '2a1dadc5296c81ee14cd0b2a58e8e280c26ed8f2cd7493102c53116740a2a2bf',
    zh: '2735767dd613eb85c190bddbd80b8fa0ae4c2ceabb5d2d822faa91c48d31234c',
    es: '594917fbf59569cc1545a83d7bc4f15a77b879d651b53e10e0e0975eb971723d',
    fr: 'eeeb7b9f8b45aa1eae66218b72f09321ee1fa925371a590a176d816e743bb4a3',
    pt: 'bf79711e4f52bd81835479f95171570b337defe83a1ea66c17665b2bb642e448',
    ru: '8a0c5499bf6d37d129eb93d3a949cd312f4d95a8594b3c68cdf9b9aedd94c0c6',
    de: '07aa95600cec982e7d8ed52eb6acb5482f25479f3cbff994b415df860bb6f3ad',
    ja: 'ef7f658796873357ad876d65560a2ce490082896a6c4198bedafa1d549688d65',
    it: 'efdb52572de568ed98c8a189b9aa1bf426c04743f3a01efb663d80e4bbda9f7e',
    uk: '0b808135036d518ab73fa47a0b9faf6604ca702bf71c01488c0ae9db361940bf',
  },
};

function canonicalDigest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function sortRecord(record: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
}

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
  test('maintains language ordering, bootstrap copy, locale metadata, and normalization', () => {
    for (const language of SUPPORTED_LANGUAGES) {
      assert.deepEqual(Object.keys(bootstrapCopy[language]), Object.keys(bootstrapCopy.en));
      assert.ok(bootstrapCopy[language].updating.trim());
      assert.ok(bootstrapCopy[language].updateFailed.trim());
    }

    assert.deepEqual(Object.keys(languages), [...EXPECTED_ORDER]);
    assert.deepEqual([...SUPPORTED_LANGUAGES], [...EXPECTED_ORDER]);
    assert.deepEqual([...serverLanguages], [...EXPECTED_ORDER]);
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
    assert.equal(languageCode('ja-JP'), 'ja');
    assert.equal(languageCode('__proto__'), 'en');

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

  test('preserves exact catalog digests across UI, bot, and email copy for all 10 locales', async () => {
    const clientForSnapshot = await createClientI18n();
    const enKeyOrder = Object.keys(catalogs.en);
    const enKeys = [...enKeyOrder].sort();
    assert.equal(enKeys.length, 324);
    assert.equal(Object.keys(catalogs).length, 10);

    for (const code of EXPECTED_ORDER) {
      clientForSnapshot.setLanguage(code);
      assert.equal(clientForSnapshot.getLanguage(), code);
      assert.equal(clientForSnapshot.getLocale(), EXPECTED_LOCALES[code]);

      const catalog = catalogs[code];
      assert.deepEqual(Object.keys(catalog), enKeyOrder, `UI key order mismatch for ${code}`);
      assert.deepEqual(Object.keys(catalog).sort(), enKeys, `UI key mismatch for ${code}`);

      const renderedUi: Record<string, string> = {};
      for (const key of enKeys) {
        const value = clientForSnapshot.t(key);
        assert.ok(value.length > 0, `Empty UI value for ${code}:${key}`);
        assert.equal(value, catalog[key], `Runtime mismatch for ${code}:${key}`);
        assert.deepEqual(
          placeholders(value),
          placeholders(catalogs.en[key]!),
          `UI placeholder mismatch for ${code}:${key}`,
        );
        renderedUi[key] = value;
      }
      assert.equal(canonicalDigest(sortRecord(renderedUi)), SNAPSHOT_DIGESTS.ui[code]);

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
      assert.equal(canonicalDigest(sortRecord(renderedBot)), SNAPSHOT_DIGESTS.bot[code]);

      const verify = emailCopy(code, false);
      const reset = emailCopy(code, true);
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
      assert.equal(canonicalDigest({ verify, reset }), SNAPSHOT_DIGESTS.email[code]);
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
      interpClient.t('Version {version} · Edit via Telegram or MCP', { version: 7 }),
      'Version 7 · Edit via Telegram or MCP',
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
      reset: boolean;
    }> = [
      { input: 'en-US', expected: 'en', email: 'a+en@example.test', reset: false },
      { input: 'zh-CN', expected: 'zh', email: 'a+zh@example.test', reset: true },
      { input: 'es-ES', expected: 'es', email: 'a+es@example.test', reset: false },
      { input: 'fr-FR', expected: 'fr', email: 'a+fr@example.test', reset: true },
      { input: 'pt_BR', expected: 'pt', email: 'a+pt@example.test', reset: false },
      { input: 'ru-RU', expected: 'ru', email: 'a+ru@example.test', reset: true },
      { input: 'de-DE', expected: 'de', email: 'a+de@example.test', reset: false },
      { input: 'ja-JP', expected: 'ja', email: 'a+ja@example.test', reset: true },
      { input: 'it-IT', expected: 'it', email: 'a+it@example.test', reset: false },
      { input: 'uk-UA', expected: 'uk', email: 'a+uk@example.test', reset: true },
      { input: 'unknown-XX', expected: 'en', email: 'a+fallback@example.test', reset: false },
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
        const mail = emailCopy(item.input, item.reset);

        assert.equal(title, botText(item.expected, 'signInTitle'));
        assert.equal(linkTitle, telegramLinkTitle(item.expected));
        assert.equal(consent, telegramLinkConsent(item.expected, item.email));
        assert.ok(consent.includes(item.email));
        assert.equal(scope, scopeReply(item.expected));
        assert.deepEqual(mail, emailCopy(item.expected, item.reset));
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

    assert.equal(bootstrapCopy.pt.updating, 'A atualizar…');
    assert.ok(bootstrapCopy.pt.updateFailed.includes('Verifica a tua ligação'));

    assert.equal(catalogs.zh['Your data'], '您的数据');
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
    assert.equal(catalogs.pt['Paste the connection URL'], 'Cola o URL de ligação');
    assert.ok(
      catalogs.pt[
        'Download your activity log and scoring guide as Markdown files in a ZIP archive.'
      ]?.includes('o guia de pontos'),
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
    assert.equal(catalogs.uk['Daily target · 20'], 'Денна ціль · 20');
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
      pt: 'Aceito os Termos de utilização e li o Aviso de privacidade.',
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

      const pointsText = richClient.t('{range} points', { range: '+5 to +10' });
      assert.ok(pointsText.includes('+5 to +10'), `Range placeholder missing for ${code}`);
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

  test('normalizes browser-reachable API and OAuth errors with 10-locale translation coverage', () => {
    const oauthCases: ReadonlyArray<{ body: unknown; expectedKey: string }> = [
      {
        body: { error: 'invalid_request', error_description: 'Unknown app or invalid return URL.' },
        expectedKey: 'Unknown app or invalid return URL.',
      },
      {
        body: {
          error: 'invalid_request',
          error_description: 'Verify your email before connecting an assistant.',
        },
        expectedKey: 'Verify your email before connecting an assistant.',
      },
      {
        body: {
          error: 'invalid_request',
          error_description: 'A secure authorization code flow with PKCE S256 is required.',
        },
        expectedKey: 'This connection request is invalid or has expired.',
      },
      {
        body: { error: 'invalid_request', error_description: 'Unsupported permission.' },
        expectedKey: 'Unsupported permission.',
      },
      {
        body: { error: 'invalid_request', error_description: 'Invalid resource.' },
        expectedKey: 'This connection request is invalid or has expired.',
      },
      {
        body: { error: 'invalid_request', error_description: 'OAuth state is required.' },
        expectedKey: 'This connection request is invalid or has expired.',
      },
      {
        body: { error: 'invalid_request' },
        expectedKey: 'This connection request is invalid or has expired.',
      },
      {
        body: { error: 'invalid_scope' },
        expectedKey: 'Unsupported permission.',
      },
      {
        body: { error: 'server_error', error_description: 'Authorization failed.' },
        expectedKey: 'Could not process the request.',
      },
    ];

    for (const testCase of oauthCases) {
      const resolved = responseError(testCase.body, 'Could not process the request.');
      assert.equal(resolved, testCase.expectedKey);
      assert.notEqual(resolved, 'invalid_request');
      for (const code of EXPECTED_ORDER) {
        assert.equal(
          Object.hasOwn(catalogs[code], resolved),
          true,
          `Missing OAuth translation key "${resolved}" in ${code}`,
        );
      }
    }

    const standardCases: ReadonlyArray<{ raw: string; expectedKey: string }> = [
      {
        raw: 'This Telegram account already has a calendar. Sign in with Telegram and add email in Settings; existing calendars are not merged.',
        expectedKey:
          'This Telegram account already has a calendar. Sign in with Telegram and add email in Settings; existing calendars are not merged.',
      },
      {
        raw: 'An email is already linked. Sign in with that email instead.',
        expectedKey: 'An email is already linked. Sign in with that email instead.',
      },
      {
        raw: 'Disconnect your current Telegram account first.',
        expectedKey: 'Disconnect your current Telegram account first.',
      },
      {
        raw: 'The account changed. Start linking again.',
        expectedKey: 'The account changed. Start linking again.',
      },
      {
        raw: 'Sign in with Telegram again before updating this legacy account.',
        expectedKey: 'Sign in with Telegram again before updating this legacy account.',
      },
      {
        raw: 'Email delivery is not configured.',
        expectedKey: 'Email delivery is not configured.',
      },
      {
        raw: 'Email sign-in is not configured.',
        expectedKey: 'Email sign-in is not configured.',
      },
      {
        raw: 'Telegram is not configured.',
        expectedKey: 'Telegram is not configured.',
      },
      {
        raw: 'Telegram sign-in is not configured.',
        expectedKey: 'Telegram is not configured.',
      },
      {
        raw: 'This link is invalid or has expired. Request a new link.',
        expectedKey: 'This link is invalid or has expired.',
      },
      {
        raw: 'This email is already linked. Sign in instead.',
        expectedKey: 'An account already uses this email. Sign in instead.',
      },
      {
        raw: 'Account is unavailable.',
        expectedKey: 'Account is not available.',
      },
      {
        raw: 'Invalid export pagination.',
        expectedKey: 'Calendar changed. Refresh and try again.',
      },
      {
        raw: 'Sign in to your account.',
        expectedKey: 'Sign in to your account.',
      },
      {
        raw: 'The signed-in account changed. Refresh and try again.',
        expectedKey: 'The signed-in account changed. Refresh and try again.',
      },
      {
        raw: 'Email is invalid.',
        expectedKey: 'Enter a valid email address.',
      },
      {
        raw: 'Link is invalid.',
        expectedKey: 'This link is invalid or has expired.',
      },
      {
        raw: 'Object required.',
        expectedKey: 'Could not process the request.',
      },
      {
        raw: 'This link request has expired.',
        expectedKey: 'This link request has expired.',
      },
      {
        raw: 'Linking was declined in Telegram.',
        expectedKey: 'Linking was declined in Telegram.',
      },
      {
        raw: 'Link Telegram before removing your email.',
        expectedKey: 'Link Telegram before removing your email.',
      },
      {
        raw: 'Verify an email before changing it.',
        expectedKey: 'Verify an email before changing it.',
      },
      {
        raw: 'Enter a different email address.',
        expectedKey: 'Enter a different email address.',
      },
      {
        raw: 'Sign in again before deleting your account.',
        expectedKey: 'Sign in again before deleting your account.',
      },
      {
        raw: 'Type the confirmation phrase to delete your account.',
        expectedKey: 'Type the confirmation phrase to delete your account.',
      },
    ];

    for (const testCase of standardCases) {
      const resolved = responseError({ error: testCase.raw }, 'Could not process the request.');
      assert.equal(resolved, testCase.expectedKey);
      assert.equal(errorMessage(new ApiError(testCase.raw, 409)), testCase.expectedKey);
      for (const code of EXPECTED_ORDER) {
        assert.equal(
          Object.hasOwn(catalogs[code], resolved),
          true,
          `Missing API error translation key "${resolved}" in ${code}`,
        );
        if (code !== 'en') {
          assert.notEqual(
            catalogs[code][resolved],
            catalogs.en[resolved],
            `Untranslated error key "${resolved}" in ${code}`,
          );
        }
      }
    }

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

    assert.equal(normalizeApiError('toString'), 'toString');
    assert.equal(responseError({ error: 'constructor' }, 'fallback'), 'constructor');
  });
});
