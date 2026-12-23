export type NativeBindingName = 'RL_BURST_20M' | 'RL_BURST_60M' | 'RL_BURST_120M';
export type ScopeKind = 'ip' | 'user' | 'mcpUser' | 'shortcutUser';

interface D1WindowSpec {
  prefix: string;
  limit: number;
  seconds: number;
}

export interface RoutePolicySpec {
  scope: ScopeKind;
  native?: { binding: NativeBindingName; policyKey: string };
  d1?: readonly D1WindowSpec[];
}

export const ROUTE_POLICIES = {
  visit: { scope: 'ip', native: { binding: 'RL_BURST_20M', policyKey: 'visit' } },
  visitSteps: { scope: 'ip', native: { binding: 'RL_BURST_120M', policyKey: 'visitSteps' } },
  browserPreAuth: {
    scope: 'ip',
    native: { binding: 'RL_BURST_120M', policyKey: 'browserPreAuth' },
  },
  browserWrite: {
    scope: 'user',
    native: { binding: 'RL_BURST_120M', policyKey: 'browserWrite' },
    d1: [{ prefix: 'browser-write', limit: 120, seconds: 60 }],
  },
  mcpPreAuth: {
    scope: 'ip',
    native: { binding: 'RL_BURST_120M', policyKey: 'mcpPreAuth' },
  },
  mcpUser: {
    scope: 'mcpUser',
    native: { binding: 'RL_BURST_120M', policyKey: 'mcpUser' },
    d1: [{ prefix: 'mcp-user', limit: 120, seconds: 60 }],
  },
  oauthRegister: {
    scope: 'ip',
    native: { binding: 'RL_BURST_20M', policyKey: 'oauthRegister' },
    d1: [{ prefix: 'oauth-register', limit: 20, seconds: 3600 }],
  },
  oauthAuthorize: {
    scope: 'ip',
    native: { binding: 'RL_BURST_60M', policyKey: 'oauthAuthorize' },
  },
  oauthToken: {
    scope: 'ip',
    native: { binding: 'RL_BURST_60M', policyKey: 'oauthToken' },
    d1: [{ prefix: 'oauth-token-ip', limit: 60, seconds: 60 }],
  },
  oauthConsent: {
    scope: 'user',
    native: { binding: 'RL_BURST_20M', policyKey: 'oauthConsent' },
    d1: [{ prefix: 'oauth-consent-user', limit: 20, seconds: 60 }],
  },
  emailToken: {
    scope: 'ip',
    native: { binding: 'RL_BURST_60M', policyKey: 'emailToken' },
    d1: [{ prefix: 'email-token-ip', limit: 60, seconds: 60 }],
  },
  passwordInit: {
    scope: 'ip',
    native: { binding: 'RL_BURST_60M', policyKey: 'passwordInit' },
    d1: [{ prefix: 'salt-ip', limit: 60, seconds: 900 }],
  },
  authLoginBurst: {
    scope: 'ip',
    native: { binding: 'RL_BURST_60M', policyKey: 'authLogin' },
  },
  mailSendBurst: {
    scope: 'ip',
    native: { binding: 'RL_BURST_20M', policyKey: 'mailSend' },
  },
  emailAttachBurst: {
    scope: 'ip',
    native: { binding: 'RL_BURST_20M', policyKey: 'emailAttach' },
  },
  telegramLogin: {
    scope: 'ip',
    native: { binding: 'RL_BURST_20M', policyKey: 'telegramLogin' },
    d1: [{ prefix: 'telegram-login', limit: 20, seconds: 900 }],
  },
  authStatusPoll: {
    scope: 'ip',
    native: { binding: 'RL_BURST_120M', policyKey: 'authStatusPoll' },
  },
  telegramLink: {
    scope: 'user',
    native: { binding: 'RL_BURST_20M', policyKey: 'telegramLink' },
    d1: [{ prefix: 'telegram-link', limit: 5, seconds: 600 }],
  },
  shortcutTokenManage: {
    scope: 'user',
    native: { binding: 'RL_BURST_20M', policyKey: 'shortcutTokenManage' },
    d1: [{ prefix: 'shortcut-token', limit: 10, seconds: 600 }],
  },
  shortcutPreAuth: {
    scope: 'ip',
    native: { binding: 'RL_BURST_60M', policyKey: 'shortcutPreAuth' },
  },
  shortcutUser: {
    scope: 'shortcutUser',
    native: { binding: 'RL_BURST_20M', policyKey: 'shortcutUser' },
  },
} as const satisfies Record<string, RoutePolicySpec>;

export const SHORTCUT_USAGE = [
  { prefix: 'shortcut-user-min', limit: 12, seconds: 60 },
  { prefix: 'shortcut-user-hour', limit: 60, seconds: 3600 },
  { prefix: 'shortcut-user-day', limit: 240, seconds: 86_400 },
];

export const ATTACH_PREFIX = 'email-attach-user';

export function accountQuotaKeys(owner: string) {
  const policies: RoutePolicySpec[] = Object.values(ROUTE_POLICIES);
  const routes = policies.flatMap((policy) => (policy.scope === 'ip' ? [] : (policy.d1 ?? [])));
  return [...routes, ...SHORTCUT_USAGE, { prefix: ATTACH_PREFIX }].map(
    ({ prefix }) => `${prefix}:${owner}`,
  );
}
