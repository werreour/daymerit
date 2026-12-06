import { z } from 'zod';
const user = z.object({ id: z.int().positive(), language_code: z.string().optional() });
const message = z.object({
  chat: z.object({ id: z.int(), type: z.string() }),
  from: user.optional(),
  text: z.string().max(4096).optional(),
  message_id: z.int().optional(),
});
export const telegramUpdate = z.object({
  update_id: z.int(),
  message: message.optional(),
  callback_query: z
    .object({
      id: z.string(),
      from: user,
      message: message.optional(),
      data: z.string().optional(),
    })
    .optional(),
});
export const telegramResult = z.object({
  ok: z.boolean(),
  error_code: z.number().optional(),
  result: z.unknown(),
});
export const authResult = z.object({
  status: z.string(),
  purpose: z.string().optional(),
  createdAt: z.number().optional(),
  metadata: z.record(z.string(), z.string()).optional(),
});
