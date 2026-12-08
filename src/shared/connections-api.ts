import { z } from 'zod';
import { encodeCursor, decodeCursor, MAX_CURSOR_LENGTH } from './cursor.js';

export const CONNECTIONS_PAGE_DEFAULT_LIMIT = 100;
export const CONNECTIONS_PAGE_MAX_LIMIT = 100;
export const MAX_CONNECTION_CURSOR_LENGTH = MAX_CURSOR_LENGTH;

const wireConnectionCursorSchema = z.strictObject({
  c: z.int().nonnegative(),
  i: z.string().min(1).max(128),
});

export interface ConnectionCursorKey {
  created_at: number;
  id: string;
}

export function encodeConnectionCursor(key: ConnectionCursorKey): string {
  const payload = wireConnectionCursorSchema.parse({ c: key.created_at, i: key.id });
  return encodeCursor(payload);
}

export function decodeConnectionCursor(value: string): ConnectionCursorKey | null {
  const payload = decodeCursor(value, wireConnectionCursorSchema);
  return payload ? { created_at: payload.c, id: payload.i } : null;
}

export const connectionCursorSchema = z
  .string()
  .min(1)
  .max(MAX_CONNECTION_CURSOR_LENGTH)
  .refine((value) => decodeConnectionCursor(value) !== null, { message: 'Invalid cursor.' });

export const connectionItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  scope: z.string(),
  created_at: z.int().nonnegative(),
});

export const connectionsPageSchema = z.object({
  connections: z.array(connectionItemSchema),
  nextCursor: connectionCursorSchema.nullable(),
});

export const connectionsQuerySchema = z.strictObject({
  limit: z.int().min(1).max(CONNECTIONS_PAGE_MAX_LIMIT).default(CONNECTIONS_PAGE_DEFAULT_LIMIT),
  cursor: connectionCursorSchema.optional(),
});

export type ConnectionItem = z.infer<typeof connectionItemSchema>;
export type ConnectionsPage = z.infer<typeof connectionsPageSchema>;
export type ConnectionsListQuery = z.infer<typeof connectionsQuerySchema>;
