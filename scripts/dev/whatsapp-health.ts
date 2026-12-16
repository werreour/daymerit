import { z } from 'zod';

const label = z.string().regex(/^[A-Z_]{1,48}$/);
const result = z.object({
  health_status: z.object({
    can_send_message: label,
    entities: z.array(
      z.object({
        entity_type: label,
        can_send_message: label,
        errors: z.array(z.object({ error_code: z.int() })).optional(),
      }),
    ),
  }),
});
const token = process.env.WHATSAPP_ACCESS_TOKEN;
const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
if (!token || !phoneId || !/^\d+$/.test(phoneId)) {
  throw Error('Set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID in .env.');
}
const response = await fetch(`https://graph.facebook.com/v27.0/${phoneId}?fields=health_status`, {
  headers: { Authorization: `Bearer ${token}` },
  redirect: 'error',
  signal: AbortSignal.timeout(15000),
});
const body: unknown = await response.json();
if (!response.ok) {
  const code = z.object({ error: z.object({ code: z.int() }) }).safeParse(body);
  throw Error(
    `Meta health check failed (HTTP ${response.status}, code ${code.data?.error.code ?? 'unknown'}).`,
  );
}
const health = result.parse(body).health_status;
console.log('WhatsApp messaging', health.can_send_message);
for (const entity of health.entities) {
  const codes = entity.errors?.map((e) => e.error_code).join(', ');
  console.log(entity.entity_type, entity.can_send_message, codes ?? '');
}
if (health.can_send_message === 'BLOCKED') {
  process.exitCode = 1;
}
