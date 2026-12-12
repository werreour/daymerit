// These identifiers are wire contracts. Catalog keys can change independently.
export const applicationErrors = {
  ACCOUNT_CHANGED: 'The signed-in account changed. Refresh and try again.',
  SIGN_IN_REQUIRED: 'Sign in to your account.',
  ACCOUNT_UNAVAILABLE: 'Account is not available.',
  INVALID_CREDENTIALS: 'Email or password is incorrect.',
  EMAIL_UNVERIFIED: 'Verify your email before continuing.',
  INVALID_EMAIL: 'Enter a valid email address.',
  INVALID_APPROVAL_CODE: 'Incorrect code. Try again.',
  APPROVAL_EXPIRED: 'This approval request has expired.',
  INVALID_LINK: 'This link is invalid or has expired.',
  EMAIL_LINKED: 'An email is already linked. Sign in with that email instead.',
  TELEGRAM_MISSING: 'Link Telegram before removing your email.',
  EMAIL_REQUIRED: 'Verify an email before disconnecting Telegram.',
  EMAIL_CHANGE_UNVERIFIED: 'Verify an email before changing it.',
  EMAIL_UNCHANGED: 'Enter a different email address.',
  TELEGRAM_UNAVAILABLE: 'Telegram is not configured.',
  DELETE_CONFIRMATION_REQUIRED: 'Type the confirmation phrase to delete your account.',
  MAIL_SEND_FAILED: 'Could not send email. Please try again.',
  GUIDE_CHANGED: 'Guide has changed. Read it again.',
  EVENT_MISSING: 'Activity not found.',
  EVENT_CHANGED: 'Activity has changed. Read it again.',
  CALENDAR_CHANGED: 'Calendar changed. Refresh and try again.',
  RATE_LIMITED: 'Too many requests. Try again later.',
  RECENT_AUTH_REQUIRED: 'Sign in again before changing linked accounts.',
  TELEGRAM_AUTH_REQUIRED: 'Sign in with Telegram again before updating this legacy account.',
  REQUEST_FAILED: 'Could not process the request.',
} as const;
export type ApplicationCode = keyof typeof applicationErrors;
export function isApplicationCode(value: unknown): value is ApplicationCode {
  return typeof value === 'string' && Object.hasOwn(applicationErrors, value);
}
