import type { ExecutionContext } from '@cloudflare/workers-types';
import { app } from './routes.js';
import type { Env } from './core/types.js';

export default {
  fetch: (request: Request, env: Env, ctx?: ExecutionContext) => app.fetch(request, env, ctx),
};
