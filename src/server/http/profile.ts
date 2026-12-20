import { SUPPORTED_LANGUAGES } from '../../shared/i18n/languages.js';
import { calendarFormatSchema } from '../../shared/calendar-format.js';
import { z } from 'zod';
import { failCode, fail } from '../../shared/errors.js';
import { parse } from '../../shared/schemas.js';
import { timeZoneSchema } from '../../shared/time-zone.js';
import { THEMES } from '../../shared/theme.js';
import { pointTargetSchema } from '../../shared/targets.js';
import { profileForUser, updateUserPreferences } from '../models/users.js';
import { json, readBody } from './responses.js';
import type { Env, User } from '../core/types.js';

const profileChange = z.strictObject({
  language: z.enum(SUPPORTED_LANGUAGES).optional(),
  voiceLanguage: z.enum(SUPPORTED_LANGUAGES).nullable().optional(),
  theme: z.enum(THEMES).optional(),
  timeZone: timeZoneSchema.optional(),
  calendarFormat: calendarFormatSchema.optional(),
  initializeCalendar: z.boolean().optional(),
  target: pointTargetSchema.optional(),
});

export async function profileRoute(request: Request, env: Env, user: User) {
  if (request.method === 'GET') {
    return json(await profileForUser(env, user));
  }
  if (request.method !== 'PATCH') {
    fail('Method not allowed.', 405);
  }
  const input = parse(profileChange, await readBody(request));
  if (
    input.voiceLanguage === undefined &&
    !input.language &&
    !input.theme &&
    !input.calendarFormat &&
    !input.timeZone &&
    !input.target
  ) {
    fail('Choose a language, theme, time zone or point target.');
  }
  const changes = {
    ...(input.target ? { target: input.target } : {}),
    ...(input.calendarFormat ? { calendar_format: input.calendarFormat } : {}),
    ...(input.voiceLanguage !== undefined ? { voice_language: input.voiceLanguage } : {}),
    ...(input.language ? { language: input.language } : {}),
    ...(input.theme ? { theme: input.theme } : {}),
    ...(input.timeZone ? { time_zone: input.timeZone } : {}),
  };
  const updated = await updateUserPreferences(env, user.id, changes, input.initializeCalendar);
  if (!updated) {
    if (input.target) {
      failCode('ACCOUNT_CHANGED', 409, undefined, 'Account changed or is unavailable.');
    }
    failCode('ACCOUNT_UNAVAILABLE', 404, undefined, 'Account not found.');
  }
  return json(await profileForUser(env, updated));
}
