import {
  shortcutIssueSchema,
  shortcutStatusSchema,
  type ShortcutIssued,
  type ShortcutStatus,
} from '../../shared/shortcut-api.js';
import { requestJson } from './transport.js';

export type { ShortcutIssued, ShortcutStatus };

export function issueShortcutToken(params: {
  expectedAccount: string;
  signal?: AbortSignal | undefined;
}): Promise<ShortcutIssued> {
  return requestJson('/api/account/shortcut', {
    method: 'POST',
    schema: shortcutIssueSchema,
    expectedAccount: params.expectedAccount,
    signal: params.signal,
  });
}

export function revokeShortcutToken(params: {
  expectedAccount: string;
  signal?: AbortSignal | undefined;
}): Promise<ShortcutStatus> {
  return requestJson('/api/account/shortcut', {
    method: 'DELETE',
    schema: shortcutStatusSchema,
    expectedAccount: params.expectedAccount,
    signal: params.signal,
  });
}
