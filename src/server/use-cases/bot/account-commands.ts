import type { DirectClient } from '../../integrations/messenger.js';
import { z } from 'zod';
import { linkCopy } from '../../../shared/i18n/bot-links.js';
import { HttpError } from '../../../shared/errors.js';
import { hash } from '../../core/crypto.js';
import { randomSecret } from '../../core/passwords.js';
import type { Env } from '../../core/types.js';
import {
  advanceRemoval,
  botLinkState,
  cancelAction,
  finishBotAction,
  pendingMerge,
  prepareMerge,
  startUnlink,
} from '../../models/bot-links.js';
import { findUserIdForTelegram } from '../../models/linking.js';
import { approveTelegramLink } from '../auth/link-telegram.js';
import { identityCopy } from '../../i18n/catalogs.js';
import { botText, telegramLinkConsent, telegramAuthCopy } from '../../i18n/bot.js';
import type { TelegramAuthInspectResult } from '../auth/telegram-approval.js';

function formatBrowserDetails(info: Record<string, string>, language: string): string {
  const fields: [string, string | undefined][] = [
    [
      botText(language, 'locationLabel'),
      [info.city, info.region, info.country].filter(Boolean).join(', '),
    ],
    [botText(language, 'ipLabel'), info.ip],
    [identityCopy(language, 'browser'), info.browser],
    [identityCopy(language, 'os'), info.os],
  ];
  const unavailable = botText(language, 'unavailable');
  return fields.map(([label, value]) => `${label} · ${value || unavailable}`).join('\n');
}

export function formatAuthPrompt(result: TelegramAuthInspectResult, language: string): string {
  const info = result.metadata;
  const linking = result.purpose === 'link';
  const copy = telegramAuthCopy(language, result.purpose);
  const consent =
    linking && info.targetEmail ? `\n\n${telegramLinkConsent(language, info.targetEmail)}` : '';
  const details = formatBrowserDetails(info, language);
  const destination = info.dashboard ? `Daymerit · ${info.dashboard}\n` : '';
  return `${destination}${copy.title}${consent}\n\n${details}\n\n${copy.warning}`;
}

export const accountCommand = /^\/(unlink|merge)(?:@\w+)?\s*$/i;
export const accountButton = /^dm:(detach|remove|erase|cancel|dismiss|merge):([\w-]{43})$/;
type Copy = ReturnType<typeof linkCopy>;
export interface CommandReply {
  text: string;
  buttons?: { title: string; id: string }[];
}
interface Binding {
  env: Env;
  sender: string;
  owner: string;
  copy: Copy;
  language: string;
}

export async function sendCommand(
  client: Pick<DirectClient, 'text' | 'buttons'>,
  reply: CommandReply,
) {
  if (reply.buttons) {
    await client.buttons(reply.text, reply.buttons);
  } else {
    await client.text(reply.text);
  }
}

function confirm(
  copy: Copy,
  action: 'merge' | 'detach' | 'remove' | 'erase',
  token: string,
  text: string,
): CommandReply {
  const title = { merge: copy.merge, detach: copy.unlink, remove: copy.next, erase: copy.delete }[
    action
  ];
  return {
    text,
    buttons: [
      { title, id: `dm:${action}:${token}` },
      { title: copy.cancel, id: `dm:${action === 'merge' ? 'dismiss' : 'cancel'}:${token}` },
    ],
  };
}

const metadata = z
  .object({
    choice: z.enum(['keepWeb', 'keepBot', 'bothFull', 'separate']),
    targetEmail: z.string(),
  })
  .catchall(z.string());
async function merge(binding: Binding, proof?: string): Promise<CommandReply> {
  const { env, owner, sender, copy, language } = binding;
  const link = await pendingMerge(env, owner, sender, proof);
  if (!link?.target_user_id) {
    return { text: proof ? copy.expired : copy.noMerge };
  }
  const info = metadata.parse({ ...JSON.parse(link.metadata), choice: link.choice });
  if (info.choice === 'bothFull' || info.choice === 'separate') {
    return { text: copy[info.choice] };
  }
  if (!proof) {
    const token = randomSecret();
    await prepareMerge(env, link, sender, await hash(`unlink:${token}`));
    const details = formatBrowserDetails(info, language);
    const warning = info.choice === 'keepWeb' ? copy.confirmWeb : copy.confirmBot;
    return confirm(
      copy,
      'merge',
      token,
      [warning, info.targetEmail, details].filter(Boolean).join('\n\n'),
    );
  }
  if (info.choice === 'keepWeb') {
    const done = await finishBotAction(env, owner, sender, proof, {
      web: link.target_user_id,
      linkHash: link.request_hash,
    });
    return { text: done ? copy.merged : copy.expired };
  }
  try {
    await approveTelegramLink(env, link, sender, proof);
    return { text: copy.merged };
  } catch (error) {
    if (error instanceof HttpError && error.status === 409) {
      return { text: copy.expired };
    }
    throw error;
  }
}

async function answer(binding: Binding, action: string, token: string): Promise<CommandReply> {
  const { env, owner, sender, copy } = binding;
  const proof = await hash(`unlink:${token}`);
  if (action === 'merge') {
    return merge(binding, proof);
  }
  if (action === 'cancel' || action === 'dismiss') {
    const done = await cancelAction(env, owner, sender, proof, action === 'dismiss');
    return { text: done ? copy.cancelled : copy.expired };
  }
  if (action === 'remove') {
    const next = await advanceRemoval(env, owner, sender, proof);
    return next ? confirm(copy, 'erase', next, copy.erase) : { text: copy.expired };
  }
  if (action !== 'erase' && action !== 'detach') {
    return { text: copy.expired };
  }
  const done = await finishBotAction(env, owner, sender, proof, action);
  return { text: done ? (action === 'erase' ? copy.removed : copy.unlinked) : copy.expired };
}

export async function accountReply(
  env: Env,
  sender: string,
  command: string,
  fallback = 'en',
): Promise<CommandReply> {
  const owner = await findUserIdForTelegram(env, sender);
  const state = owner ? await botLinkState(env, owner, sender) : null;
  const language = state?.language ?? fallback;
  const copy = linkCopy(language);
  const click = accountButton.exec(command);
  if (!owner || !state) {
    return { text: click ? copy.expired : copy.missing };
  }
  const binding = { env, owner, sender, copy, language };
  if (click?.[1] && click[2]) {
    return answer(binding, click[1], click[2]);
  }
  const operation = accountCommand.exec(command)?.[1]?.toLowerCase();
  if (operation === 'merge') {
    return merge(binding);
  }
  if (operation !== 'unlink') {
    return { text: copy.expired };
  }
  if (!state.alternate && !state.removable) {
    return { text: copy.addLogin };
  }
  const action = state.alternate ? 'detach' : 'remove';
  const token = await startUnlink(env, owner, sender, action);
  return token ? confirm(copy, action, token, copy[action]) : { text: copy.expired };
}
