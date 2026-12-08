// IDs are mapped to their real HTML tags so callers cannot accidentally use input APIs on a div.
export function element<K extends keyof Elements>(id: K): Elements[K];
export function element(id: string): HTMLElement;
export function element(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (!node) throw Error('Missing interface element: ' + id);
  return node;
}
export function message(error: unknown): string {
  return error instanceof Error ? error.message : 'Could not connect to the server.';
}

export interface Elements {
  'verify-account-email': HTMLButtonElement;
  'account-email-status': HTMLParagraphElement;
  'boot-styles': HTMLElementTagNameMap['style'];
  'calendar-screen': HTMLElementTagNameMap['div'];
  'settings-trigger': HTMLElementTagNameMap['button'];
  'rubric-link': HTMLElementTagNameMap['a'];
  'calendar-widget': HTMLElementTagNameMap['section'];
  'month-link': HTMLElementTagNameMap['a'];
  'pick-month': HTMLElementTagNameMap['button'];
  range: HTMLElementTagNameMap['span'];
  'range-year': HTMLElementTagNameMap['span'];
  prev: HTMLElementTagNameMap['button'];
  next: HTMLElementTagNameMap['button'];
  dates: HTMLElementTagNameMap['div'];
  'assistant-screen': HTMLElementTagNameMap['section'];
  'side-panel': HTMLElementTagNameMap['section'];
  back: HTMLElementTagNameMap['button'];
  'panel-content': HTMLElementTagNameMap['div'];
  'connection-state': HTMLElementTagNameMap['section'];
  'login-language': HTMLElementTagNameMap['button'];
  'login-language-value': HTMLElementTagNameMap['span'];
  'auth-heading': HTMLElementTagNameMap['h1'];
  'email-auth-form': HTMLElementTagNameMap['form'];
  'auth-email': HTMLElementTagNameMap['input'];
  'auth-password-label': HTMLElementTagNameMap['label'];
  'auth-password': HTMLElementTagNameMap['input'];
  'password-help': HTMLElementTagNameMap['p'];
  'registration-agreement': HTMLInputElement;
  'registration-agreement-row': HTMLLabelElement;
  'email-auth-submit': HTMLElementTagNameMap['button'];
  'auth-forgot': HTMLElementTagNameMap['button'];
  'auth-resend': HTMLElementTagNameMap['button'];
  'connection-message': HTMLElementTagNameMap['p'];
  'auth-mode': HTMLElementTagNameMap['button'];
  'auth-divider': HTMLElementTagNameMap['div'];
  'telegram-start': HTMLElementTagNameMap['button'];
  'telegram-login': HTMLElementTagNameMap['a'];
  'retry-connection': HTMLElementTagNameMap['button'];
  'month-picker': HTMLElementTagNameMap['dialog'];
  'month-form': HTMLElementTagNameMap['form'];
  'month-picker-title': HTMLElementTagNameMap['h2'];
  'month-select': HTMLElementTagNameMap['div'];
  'month-label': HTMLElementTagNameMap['label'];
  'month-input': HTMLElementTagNameMap['input'];
  'month-trigger': HTMLElementTagNameMap['button'];
  'month-value': HTMLElementTagNameMap['span'];
  'month-options': HTMLElementTagNameMap['div'];
  'settings-dialog': HTMLElementTagNameMap['dialog'];
  'settings-title': HTMLElementTagNameMap['h2'];
  'settings-close': HTMLElementTagNameMap['button'];
  'language-options': HTMLElementTagNameMap['div'];
  'account-settings': HTMLElementTagNameMap['section'];
  'account-email-value': HTMLElementTagNameMap['p'];
  'email-link-settings': HTMLDetailsElement;
  'add-email-form': HTMLElementTagNameMap['form'];
  'account-email': HTMLElementTagNameMap['input'];
  'account-password': HTMLElementTagNameMap['input'];
  'telegram-account-state': HTMLElementTagNameMap['small'];
  'link-telegram': HTMLElementTagNameMap['button'];
  'telegram-link-open': HTMLElementTagNameMap['a'];
  'mcp-settings': HTMLElementTagNameMap['section'];
  'mcp-endpoint': HTMLElementTagNameMap['input'];
  'copy-endpoint': HTMLElementTagNameMap['button'];
  'connection-guide-link': HTMLElementTagNameMap['a'];
  'connection-list': HTMLElementTagNameMap['ul'];
  'source-link': HTMLElementTagNameMap['a'];
  'settings-error': HTMLElementTagNameMap['p'];
  'sign-out': HTMLElementTagNameMap['button'];
  'oauth-dialog': HTMLElementTagNameMap['dialog'];
  'oauth-title': HTMLElementTagNameMap['h2'];
  'oauth-app-name': HTMLElementTagNameMap['p'];
  'oauth-account': HTMLElementTagNameMap['p'];
  'oauth-permissions': HTMLElementTagNameMap['ul'];
  'oauth-return-host': HTMLElementTagNameMap['p'];
  'oauth-error': HTMLElementTagNameMap['p'];
  'oauth-deny': HTMLElementTagNameMap['button'];
  'oauth-approve': HTMLElementTagNameMap['button'];
}

export function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}
