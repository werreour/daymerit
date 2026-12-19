import * as z from 'zod';

// Meta's test sender supports five verified recipients, including the original tester.
const recipients = z
  .array(
    z
      .string()
      .trim()
      .regex(/^[1-9]\d{6,14}$/),
  )
  .min(1)
  .max(5);

export function previewWhatsAppPhones(value: string | undefined) {
  const parsed = recipients.safeParse(value?.split(','));
  return parsed.success ? parsed.data : null;
}
