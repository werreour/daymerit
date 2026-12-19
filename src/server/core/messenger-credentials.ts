import { discordId } from '../../shared/discord-auth.js';
import { z } from 'zod';

// Use the same credential requirements in the publisher and the Worker.
export const discordCredentials = z.object({
  DISCORD_APPLICATION_ID: discordId,
  DISCORD_BOT_TOKEN: z.string().min(1),
  DISCORD_PUBLIC_KEY: z.string().regex(/^[a-f0-9]{64}$/i),
});

export const whatsappCredentials = z.object({
  WHATSAPP_PHONE_NUMBER_ID: z.string().regex(/^\d+$/),
  WHATSAPP_PHONE_NUMBER: z.string().regex(/^\d{7,15}$/),
  WHATSAPP_BUSINESS_ACCOUNT_ID: z.string().regex(/^\d+$/),
  WHATSAPP_ACCESS_TOKEN: z.string().min(1),
  WHATSAPP_APP_SECRET: z.string().min(1),
  WHATSAPP_VERIFY_TOKEN: z.string().min(32),
});
