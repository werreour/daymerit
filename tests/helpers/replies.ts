import assert from 'node:assert/strict';
import * as z from 'zod';
import { profileSchema } from '../../src/client/api/account.js';
import { guideSchema } from '../../src/client/api/guide.js';
import { eventsPageSchema, activityRecordSchema } from '../../src/shared/calendar-api.js';
import { connectionsPageSchema } from '../../src/shared/connections-api.js';

export async function expectReply<T>(
  response: Response,
  schema: z.ZodType<T>,
  status = 200,
): Promise<T> {
  assert.equal(response.status, status);
  const body: unknown = await response.json();
  return schema.parse(body);
}

const status = z.looseObject({ status: z.string() });
const login = status.extend({ botUrl: z.string(), challenge: z.undefined().optional() });
const signedIn = status.extend({ user: profileSchema });
const event = z.object({ event: activityRecordSchema });
const ok = z.object({ ok: z.literal(true) });

function mcpOutput<T>(schema: z.ZodType<T>) {
  return z.object({
    result: z.object({ structuredContent: schema, isError: z.literal(false).optional() }),
  });
}

export const replies = {
  status,
  login,
  signedIn,
  event,
  ok,
  profile: profileSchema,
  guide: guideSchema,
  events: eventsPageSchema,
  options: z.looseObject({ agreementId: z.string().optional() }),
  challenge: z.looseObject({ challenge: z.string() }),
  approval: status.extend({ challenge: z.string() }),
  link: z.looseObject({ challenge: z.string(), botUrl: z.string() }),
  salt: z.looseObject({ salt: z.string() }),
  error: z.looseObject({ error: z.string() }),
  oauthClient: z.looseObject({ client_id: z.string(), client_name: z.string() }),
  oauthMetadata: z.looseObject({ code_challenge_methods_supported: z.array(z.string()) }),
  redirect: z.looseObject({ redirect: z.string() }),
  tokens: z.looseObject({ access_token: z.string(), refresh_token: z.string(), scope: z.string() }),
  connections: connectionsPageSchema,
  tools: z.object({ result: z.object({ tools: z.array(z.unknown()) }) }),
  mcpResult: z.looseObject({ result: z.looseObject({ isError: z.boolean().optional() }) }),
  mcpError: z.looseObject({ result: z.looseObject({ isError: z.literal(true) }) }),
  mcpEvent: mcpOutput(event),
  mcpOk: mcpOutput(ok),
  mcpPage: mcpOutput(eventsPageSchema),
};
export const toolEvent = z.looseObject({
  event: z.looseObject({
    id: z.string(),
    title: z.string(),
    points: z.number(),
    version: z.number(),
  }),
});
export const toolGuide = z.looseObject({ version: z.number() });
export const toolDeletion = z.looseObject({ deleted: z.looseObject({ id: z.string() }) });
