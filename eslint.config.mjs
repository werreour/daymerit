import reactHooks from 'eslint-plugin-react-hooks';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const awaitConditionGuard = {
  selector: 'IfStatement > *.test:matches(AwaitExpression, :has(AwaitExpression))',
  message: 'Await a named result before the condition.',
};

const sourceRules = {
  rules: {
    'english-text': {
      meta: {
        type: 'problem',
        schema: [],
        messages: { english: 'Keep source text in English; put translations in catalogs.' },
      },
      create(context) {
        return {
          Program(node) {
            if (/\p{Script=Cyrillic}/u.test(context.sourceCode.text)) {
              context.report({ node, messageId: 'english' });
            }
          },
        };
      },
    },
  },
};
export default tseslint.config(
  {
    ignores: [
      'vendor/**',
      '**/node_modules/**',
      'docs-site/**',
      'dist/**',
      'output/**',
      'tutorial-videos/**',
      '.wrangler/**',
      '.playwright/**',
      'playwright-report/**',
      'test-results/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      curly: ['error', 'all'],
      'prefer-template': 'error',
      'one-var': ['error', 'never'],
      'no-else-return': 'error',
      'no-restricted-syntax': ['error', awaitConditionGuard],
      '@typescript-eslint/no-floating-promises': 'error',
      // Implementations and test doubles share Promise-returning interfaces, even when a branch is synchronous.
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { arguments: false } },
      ],
      '@typescript-eslint/ban-ts-comment': [
        'error',
        {
          'ts-ignore': true,
          'ts-nocheck': true,
          'ts-expect-error': 'allow-with-description',
          minimumDescriptionLength: 10,
        },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      'id-match': ['error', '^[^\\p{Script=Cyrillic}]+$', { properties: true }],
      'max-depth': ['error', 3],
      'max-lines-per-function': ['error', { max: 90, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      'src/client/i18n/**',
      'src/server/use-cases/bot/language.ts',
      'src/server/use-cases/auth/email-copy.ts',
    ],
    plugins: { source: sourceRules },
    rules: { 'source/english-text': 'error' },
  },
  {
    files: ['src/server/**/*.ts'],
    ignores: ['src/server/routes.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        awaitConditionGuard,
        {
          selector: 'NewExpression[callee.name="Hono"]',
          message: 'Declare HTTP routes in src/server/routes.ts.',
        },
      ],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'hono',
              importNames: ['Hono'],
              allowTypeImports: true,
              message: 'Declare HTTP routes in src/server/routes.ts.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['scripts/**/*.ts', 'tests/server/**/*.ts'],
    rules: {
      'no-nested-ternary': 'error',
      'max-depth': ['error', 3],
      'max-lines-per-function': ['error', { max: 90, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    files: ['src/client/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  { files: ['**/*.mjs'], extends: [tseslint.configs.disableTypeChecked] },
);
