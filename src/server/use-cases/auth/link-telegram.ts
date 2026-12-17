import { botLinkState, recordLinkChoice, type LinkChoice } from '../../models/bot-links.js';
import { messengerFor } from '../../core/messenger.js';
import { fail } from '../../../shared/errors.js';
import type { Env, Session } from '../../core/types.js';
import {
  approveDirectTelegramLink,
  approveEmptyAccountAdoption,
  canAdoptEmptyAccount,
  findTelegramIdForUser,
  findUserIdForTelegram,
  isTelegramLinkApproved,
} from '../../models/linking.js';

export const calendarConflict =
  'This Telegram account already has a calendar. Sign in with Telegram and add email in Settings; existing calendars are not merged.';
// The signed-in browser and the messenger approval must both identify the link request.
export async function approveTelegramLink(
  env: Env,
  link: Session,
  telegramId: string,
  mergeProof?: string,
): Promise<string> {
  const targetUserId = link.target_user_id;
  if (link.purpose !== 'link' || !targetUserId) {
    fail('Invalid linking request.', 400);
  }
  if (link.status === 'approved' && link.user_id) {
    const alreadyApproved = await isTelegramLinkApproved(
      env,
      telegramId,
      link.request_hash,
      link.user_id,
    );
    if (alreadyApproved) {
      return link.user_id;
    }
  }
  const existingTelegramId = await findTelegramIdForUser(
    env,
    targetUserId,
    messengerFor(telegramId),
  );
  if (existingTelegramId && existingTelegramId !== telegramId) {
    fail('Disconnect your current Telegram account first.', 409);
  }
  const telegramOwnerId = await findUserIdForTelegram(env, telegramId);
  const canonicalUserId = await executeTelegramLinkApproval(
    env,
    link.request_hash,
    targetUserId,
    telegramOwnerId,
    telegramId,
    mergeProof,
  );
  const approved = await isTelegramLinkApproved(
    env,
    telegramId,
    link.request_hash,
    canonicalUserId,
  );
  if (!approved) {
    fail('The account changed. Start linking again.', 409);
  }
  return canonicalUserId;
}

async function executeTelegramLinkApproval(
  env: Env,
  requestHash: string,
  targetUserId: string,
  telegramOwnerId: string | null,
  telegramId: string,
  mergeProof?: string,
): Promise<string> {
  if (!telegramOwnerId || telegramOwnerId === targetUserId) {
    if (mergeProof) {
      fail(calendarConflict, 409);
    }
    await approveDirectTelegramLink(env, requestHash, targetUserId, telegramId);
    return targetUserId;
  }
  const adoptable = await canAdoptEmptyAccount(env, targetUserId, telegramOwnerId);
  if (!adoptable || !mergeProof) {
    const alreadyApproved = await isTelegramLinkApproved(
      env,
      telegramId,
      requestHash,
      telegramOwnerId,
    );
    if (alreadyApproved) {
      return telegramOwnerId;
    }
    fail(calendarConflict, 409);
  }
  await approveEmptyAccountAdoption(
    env,
    requestHash,
    targetUserId,
    telegramOwnerId,
    telegramId,
    mergeProof,
  );
  return telegramOwnerId;
}

export async function inspectLinkChoice(
  env: Env,
  link: Session,
  sender: string,
): Promise<LinkChoice | undefined> {
  const web = link.target_user_id;
  const owner = await findUserIdForTelegram(env, sender);
  if (!web || !owner || web === owner) {
    return;
  }
  const state = await botLinkState(env, owner, sender, web);
  const targetLink = await findTelegramIdForUser(env, web, messengerFor(sender));
  let choice: LinkChoice = 'separate';
  if (state && !state.empty && !state.webEmpty) {
    choice = 'bothFull';
  } else if (state && !targetLink) {
    const adoptable = state.webEmpty && (await canAdoptEmptyAccount(env, web, owner));
    if (adoptable) {
      choice = 'keepBot';
    } else if (state.removable) {
      choice = 'keepWeb';
    }
  }
  await recordLinkChoice(env, link, owner, sender, choice);
  return choice;
}
