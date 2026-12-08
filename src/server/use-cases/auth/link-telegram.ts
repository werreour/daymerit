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

// A Telegram approval proves ownership of both the signed-in email account and Telegram.
export async function approveTelegramLink(
  env: Env,
  link: Session,
  telegramId: string,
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
  const existingTelegramId = await findTelegramIdForUser(env, targetUserId);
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
): Promise<string> {
  if (!telegramOwnerId || telegramOwnerId === targetUserId) {
    await approveDirectTelegramLink(env, requestHash, targetUserId, telegramId);
    return targetUserId;
  }
  const adoptable = await canAdoptEmptyAccount(env, targetUserId, telegramOwnerId);
  if (!adoptable) {
    const alreadyApproved = await isTelegramLinkApproved(
      env,
      telegramId,
      requestHash,
      telegramOwnerId,
    );
    if (alreadyApproved) {
      return telegramOwnerId;
    }
    fail(
      'This Telegram account already has a calendar. Sign in with Telegram and add email in Settings; existing calendars are not merged.',
      409,
    );
  }
  await approveEmptyAccountAdoption(env, requestHash, targetUserId, telegramOwnerId, telegramId);
  return telegramOwnerId;
}
