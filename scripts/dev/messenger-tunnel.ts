import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { spawn } from 'node:child_process';
import { parseEnv } from 'node:util';
import { timingSafeEqual } from 'node:crypto';

// Keep the public tunnel away from Wrangler's preview, auth and debugging routes.
// Answer Meta's challenge here so the query secret never reaches dev access logs.
const messenger = process.argv[2];
if (messenger !== 'whatsapp' && messenger !== 'discord') {
  throw Error('Choose a messenger.');
}
const discord = messenger === 'discord';
const path = `/webhook/${messenger}`;
const port = discord ? 8769 : 8768;
const verify = Buffer.from(parseEnv(await readFile('.env', 'utf8')).WHATSAPP_VERIFY_TOKEN ?? '');
if (!discord && verify.length < 32) {
  throw Error('Set WHATSAPP_VERIFY_TOKEN in .env first.');
}
function reply(res: ServerResponse, status: number, body = '') {
  res.writeHead(status, {
    'Content-Type': discord ? 'application/json' : 'text/plain',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}
function signatureHeaders(req: IncomingMessage): Record<string, string> | null {
  if (discord) {
    const sig = req.headers['x-signature-ed25519'];
    const time = req.headers['x-signature-timestamp'];
    if (
      typeof sig !== 'string' ||
      !/^[a-f0-9]{128}$/i.test(sig) ||
      typeof time !== 'string' ||
      !/^\d{10}$/.test(time)
    ) {
      return null;
    }
    return { 'x-signature-ed25519': sig, 'x-signature-timestamp': time };
  }
  const sig = req.headers['x-hub-signature-256'];
  return typeof sig === 'string' && /^sha256=[a-f0-9]{64}$/.test(sig)
    ? { 'x-hub-signature-256': sig }
    : null;
}
async function forward(req: IncomingMessage, res: ServerResponse) {
  const url = req.url ?? '';
  if (url.split('?')[0] !== path) {
    return reply(res, 404);
  }
  if (!discord && req.method === 'GET') {
    const params = new URL(url, 'http://localhost').searchParams;
    const token = Buffer.from(params.get('hub.verify_token') ?? '');
    const challenge = params.get('hub.challenge');
    if (
      params.get('hub.mode') !== 'subscribe' ||
      !challenge ||
      challenge.length > 256 ||
      token.length !== verify.length ||
      !timingSafeEqual(verify, token)
    ) {
      return reply(res, 403);
    }
    return reply(res, 200, challenge);
  }
  const headers = signatureHeaders(req);
  if (req.method !== 'POST' || !headers) {
    return reply(res, 403);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const part of req) {
    if (!Buffer.isBuffer(part)) {
      return reply(res, 400);
    }
    size += part.length;
    if (size > (discord ? 65536 : 256000)) {
      return reply(res, 413);
    }
    chunks.push(part);
  }
  const response = await fetch(`http://127.0.0.1:8766${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: new Uint8Array(Buffer.concat(chunks)),
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  });
  if (discord && response.ok) {
    return reply(res, response.status, await response.text());
  }
  await response.body?.cancel();
  console.log('Webhook POST', response.status);
  reply(res, response.status, response.ok ? 'OK' : '');
}
const server = createServer({ requestTimeout: 30000 }, (req, res) => {
  forward(req, res).catch(() => reply(res, 502));
});
server.listen(port, '127.0.0.1', () => {
  console.log(`Append ${path} to the tunnel URL.`);
  const tunnel = spawn(
    'cloudflared',
    ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', `http://127.0.0.1:${port}`],
    { stdio: 'inherit', env: { HOME: process.env.HOME, PATH: process.env.PATH } },
  );
  tunnel.on('exit', () => server.close());
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      tunnel.kill(signal);
      server.close();
    });
  }
});
