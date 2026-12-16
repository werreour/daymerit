import { users } from './schema.js';

// Keep internal reporting flags out of sessions, public profiles and bot context.
export const userFields = {
  id: users.id,
  language: users.language,
  voice_language: users.voice_language,
  time_zone: users.time_zone,
  calendar_format: users.calendar_format,
  created_at: users.created_at,
  theme: users.theme,
};
