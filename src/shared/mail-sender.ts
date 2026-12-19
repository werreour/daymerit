import * as z from 'zod';

const address = z.email();

// Resend accepts either a mailbox or a display name followed by a mailbox.
export function mailSender(value: string) {
  const match = /^([^<>\r\n]+)<([^<>]+)>$/.exec(value);
  const parsed = address.safeParse(match?.[2]?.trim() ?? value.trim());
  if (!parsed.success) {
    return null;
  }
  return { name: match?.[1]?.trim() || 'Daymerit', email: parsed.data };
}
