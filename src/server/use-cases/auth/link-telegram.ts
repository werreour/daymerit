import { botLinkState, recordLinkChoice, type LinkChoice } from '../../models/bot-links.js';
import { messengerFor } from '../../core/messenger.js';
import { failCode } from '../../../shared/errors.js';
import type { Env, AuthRequest } from '../../core/types.js';
import {
  approveDirectTelegramLink,
  approveEmptyAccountAdoption,
  canAdoptEmptyAccount,
  findTelegramIdForUser,
  findUserIdForTelegram,
  isTelegramLinkApproved,
} from '../../models/linking.js';

// The signed-in browser and the messenger approval must both identify the link request.
export async function approveTelegramLink(
  env: Env,
  link: AuthRequest,
  telegramId: string,
  mergeProof?: string,
): Promise<string> {
  const targetUserId = link.target_user_id;
  if (link.purpose !== 'link' || !targetUserId) {
    failCode('CONNECTION_INVALID', 400, undefined, 'Invalid linking request.');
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
    failCode('TELEGRAM_ALREADY_LINKED', 409);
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
    failCode('LINK_ACCOUNT_CHANGED', 409);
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
      failCode('MESSENGER_CALENDAR_CONFLICT', 409);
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
    failCode('MESSENGER_CALENDAR_CONFLICT', 409);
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
  link: AuthRequest,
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
