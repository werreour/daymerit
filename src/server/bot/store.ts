import { hash } from '../auth/session.js';
import { fail } from '../http.js';
import { rubricMarkdown, scoreForRule, validateDocument } from '../../shared/rubric.js';
import {
  botInput,
  botToolSchemas,
  guide,
  integer,
  parse,
  type EventInput,
} from '../../shared/schemas.js';
import type { Activity, Env, GuideRow, RouteContext, ThreadRow, TurnRow } from '../types.js';
import { telegramAccount } from '../auth/users.js';

function englishText(text: string, fail: RouteContext['fail']) {
  if (/[\p{Script=Cyrillic}\p{Script=Han}\p{Script=Arabic}]/u.test(text))
    fail('Translate all stored text into English first.');
}
async function rubric(env: Env, userId: string) {
  const row = await env.DB.prepare('SELECT * FROM user_rubrics WHERE user_id=?')
    .bind(userId)
    .first<GuideRow>();
  if (!row) fail('Guide not found.', 404);
  return { version: row.version, ...parse(guide, JSON.parse(row.document)) };
}

export async function botRoute(
  request: Request,
  env: Env,
  {
    url,
    tokenAccess,
    json,
    body,
    validate,
    fields,
  }: RouteContext & {
    validate: (value: unknown) => EventInput;
    fields: readonly (keyof EventInput)[];
  },
) {
  if (!tokenAccess) fail('Недостаточно прав.', 403);
  const input = parse(
    botInput,
    request.method === 'POST' ? await body(request) : { userId: url.searchParams.get('userId') },
  );
  const telegramId = String(input.userId ?? url.searchParams.get('userId') ?? '');
  if (!/^[1-9]\d{0,19}$/.test(telegramId)) fail('Invalid Telegram identity.', 403);
  const profile = await telegramAccount(env, telegramId, input.language);
  const userId = profile.id;
  const path = url.pathname;
  if (path === '/api/bot/profile') return json(profile);
  if (path === '/api/bot/turn' && request.method === 'POST') {
    const { id, chatId, text } = input;
    if (
      typeof id !== 'string' ||
      !/^[\w-]{1,150}$/.test(id) ||
      !/^-?\d+$/.test(String(chatId)) ||
      typeof text !== 'string' ||
      text.length > 30000
    )
      fail('Некорректное сообщение.');
    await env.DB.prepare(
      'INSERT INTO bot_turns(id,chat_id,user_id,user_text) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING',
    )
      .bind(id, String(chatId), userId, text)
      .run();
    const turn = await env.DB.prepare('SELECT * FROM bot_turns WHERE id=?')
      .bind(id)
      .first<TurnRow>();
    if (
      !turn ||
      turn.user_id !== userId ||
      turn.chat_id !== String(chatId) ||
      turn.user_text !== text
    )
      fail('Конфликт сообщения.', 409);
    const { results: threads } = await env.DB.prepare(
      'SELECT * FROM bot_threads WHERE user_id=? AND chat_id=? ORDER BY updated_at DESC,rowid DESC LIMIT 8',
    )
      .bind(userId, String(chatId))
      .all<ThreadRow>();
    const latest = threads[0];
    const { results: recent } = latest
      ? await env.DB.prepare(
          'SELECT user_text,reply FROM bot_turns WHERE user_id=? AND thread_id=? AND reply IS NOT NULL AND id!=? ORDER BY rowid DESC LIMIT 4',
        )
          .bind(userId, latest.id, id)
          .all()
      : { results: [] };
    return json({
      turn: {
        ...turn,
        state: JSON.parse(turn.state) as unknown,
        routing: turn.routing ? (JSON.parse(turn.routing) as unknown) : null,
      },
      threads,
      profile,
      recent: recent.reverse(),
      rubric: await rubric(env, userId),
    });
  }
  if (path === '/api/bot/route' && request.method === 'POST') {
    const turn = await env.DB.prepare('SELECT * FROM bot_turns WHERE id=? AND user_id=?')
      .bind(input.id, userId)
      .first<TurnRow>();
    if (!turn) fail('Message not found.', 404);
    let threadId = turn.thread_id;
    if (!threadId) {
      threadId = input.threadId || turn.id;
      if (typeof input.language !== 'string' || input.language.length > 50)
        fail('Invalid language.');
      const existing = await env.DB.prepare('SELECT * FROM bot_threads WHERE id=?')
        .bind(threadId)
        .first<ThreadRow>();
      if (existing && (existing.chat_id !== turn.chat_id || existing.user_id !== userId))
        fail('Invalid thread.', 403);
      if (input.threadId && !existing) fail('Thread not found.', 404);
      await env.DB.batch([
        env.DB.prepare(
          'INSERT INTO bot_threads(id,chat_id,language,user_id) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING',
        ).bind(threadId, turn.chat_id, input.language, userId),
        env.DB.prepare(
          'UPDATE bot_threads SET language=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=?',
        ).bind(input.language, threadId, userId),
        env.DB.prepare(
          'UPDATE bot_turns SET thread_id=?,routing=? WHERE id=? AND thread_id IS NULL',
        ).bind(threadId, JSON.stringify({ language: input.language }), turn.id),
      ]);
    }
    const committed = await env.DB.prepare(
      'SELECT thread_id FROM bot_turns WHERE id=? AND user_id=?',
    )
      .bind(turn.id, userId)
      .first<{ thread_id: string | null }>();
    if (!committed?.thread_id) fail('Thread not found.', 404);
    threadId = committed.thread_id;
    const thread = await env.DB.prepare('SELECT * FROM bot_threads WHERE id=? AND user_id=?')
      .bind(threadId, userId)
      .first<ThreadRow>();
    const { results: history } = await env.DB.prepare(
      'SELECT user_text,reply FROM bot_turns WHERE user_id=? AND thread_id=? AND reply IS NOT NULL AND id!=? ORDER BY rowid DESC LIMIT 8',
    )
      .bind(userId, threadId, turn.id)
      .all();
    return json({ thread, history: history.reverse() });
  }
  if (path === '/api/bot/summary' && request.method === 'POST') {
    if (typeof input.summary !== 'string' || input.summary.length > 6000) fail('Invalid summary.');
    const turn = await env.DB.prepare('SELECT * FROM bot_turns WHERE id=? AND user_id=?')
      .bind(input.id, userId)
      .first<TurnRow>();
    if (!turn?.thread_id) fail('Thread not found.', 404);
    await env.DB.prepare(
      'UPDATE bot_threads SET summary=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=?',
    )
      .bind(input.summary, turn.thread_id, userId)
      .run();
    return json({ ok: true });
  }
  if (path === '/api/bot/state' && request.method === 'POST') {
    const { id, state, reply, delivered, memorySaved } = input;
    if (!Array.isArray(state) || JSON.stringify(state).length > 100000)
      fail('Слишком длинная история.');
    if (reply !== undefined && (typeof reply !== 'string' || reply.length > 12000))
      fail('Слишком длинный ответ.');
    const result = await env.DB.prepare(
      'UPDATE bot_turns SET state=?,reply=COALESCE(?,reply),delivered=MAX(delivered,?),memory_saved=MAX(memory_saved,?) WHERE id=? AND user_id=?',
    )
      .bind(
        JSON.stringify(state),
        reply ?? null,
        delivered ? 1 : 0,
        memorySaved ? 1 : 0,
        id,
        userId,
      )
      .run();
    if (!result.meta.changes) fail('Сообщение не найдено.', 404);
    return json({ ok: true });
  }
  if (path !== '/api/bot/tool' || request.method !== 'POST') fail('Маршрут не найден.', 404);
  const { turnId, callId, name, args } = input;
  if (
    typeof turnId !== 'string' ||
    typeof callId !== 'string' ||
    callId.length > 200 ||
    !args ||
    typeof args !== 'object'
  )
    fail('Некорректный вызов.');
  const toolSchema = name && Object.hasOwn(botToolSchemas, name) ? botToolSchemas[name] : undefined;
  if (!toolSchema) fail('Unknown tool.');
  parse(toolSchema, args);
  const turn = await env.DB.prepare('SELECT * FROM bot_turns WHERE id=? AND user_id=?')
    .bind(turnId, userId)
    .first<TurnRow>();
  if (!turn || turn.reply) fail('Запрос уже завершён или не найден.', 409);
  const operationId = await hash(turnId + ':' + callId);
  const argumentsText = JSON.stringify({ userId, name, args });
  const previous = await env.DB.prepare('SELECT * FROM bot_operations WHERE id=?')
    .bind(operationId)
    .first<{ arguments: string; result: string }>();
  if (previous) {
    if (previous.arguments !== argumentsText) fail('Конфликт повторного вызова.', 409);
    return json(JSON.parse(previous.result));
  }
  if (name === 'read_rubric') {
    const document = await rubric(env, userId);
    return json({ ...document, markdown: rubricMarkdown(document) });
  }
  if (name === 'find_events') {
    const pattern = '%' + (args.query || '').replace(/[\\%_]/g, '\\$&') + '%';
    const { results } = await env.DB.prepare(
      'SELECT id,date,time,title,points,version,substr(context,1,500) AS context,substr(description,1,1000) AS description FROM events WHERE user_id=? AND date>=? AND date<=? AND (title LIKE ? ESCAPE char(92) OR context LIKE ? ESCAPE char(92) OR description LIKE ? ESCAPE char(92)) ORDER BY date DESC,time DESC LIMIT 20',
    )
      .bind(userId, args.from || '0001-01-01', args.to || '9999-12-31', pattern, pattern, pattern)
      .all();
    return json({ events: results, limit: 20 });
  }
  let mutation;
  let result;

  if (name === 'update_rubric') {
    validateDocument(args.document, fail);
    if (typeof args.version !== 'number' || !Number.isInteger(args.version))
      fail('Укажите версию справочника.');
    mutation = env.DB.prepare(
      'UPDATE user_rubrics SET document=?,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE user_id=? AND version=?',
    ).bind(JSON.stringify(args.document), userId, args.version);
    result = { version: integer(args.version) + 1, ...parse(guide, args.document) };
  } else if (name === 'add_event') {
    const guide = await rubric(env, userId);
    if (guide.version !== args.rubricVersion) fail('Справочник изменился. Перечитайте его.', 409);
    const rule = guide.rules.find(({ id }) => id === args.ruleId);
    if (!rule) fail('Сначала добавьте подходящее правило в справочник.');
    const points = scoreForRule(rule, args.quantity, args.unitPoints, args.scoreReason, fail);
    const data = validate({
      ...args,
      points,
      context: [args.context, args.scoreReason ? 'Scoring: ' + args.scoreReason : '']
        .filter(Boolean)
        .join('\n\n'),
      description: args.description || '',
    });
    englishText(
      [data.title, data.context, data.description, args.scoreReason || ''].join(' '),
      fail,
    );
    const id = 'tg-' + operationId;
    mutation = env.DB.prepare(
      'INSERT INTO events(id,date,time,title,points,context,description,user_id) SELECT ?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM user_rubrics WHERE user_id=? AND version=?)',
    ).bind(id, ...fields.map((field) => data[field]), userId, userId, guide.version);
    result = {
      event: { id, ...Object.fromEntries(fields.map((field) => [field, data[field]])), version: 1 },
      rule: rule.title,
      quantity: args.quantity,
    };
  } else if (name === 'edit_event' || name === 'delete_event') {
    if (typeof args.id !== 'string' || !Number.isInteger(args.version))
      fail('Укажите событие и версию.');
    const existing = await env.DB.prepare('SELECT * FROM events WHERE id=? AND user_id=?')
      .bind(args.id, userId)
      .first<Activity>();
    if (!existing) fail('Событие не найдено.', 404);
    if (existing.version !== args.version) fail('Событие изменилось. Перечитайте его.', 409);
    if (name === 'delete_event') {
      mutation = env.DB.prepare('DELETE FROM events WHERE id=? AND version=? AND user_id=?').bind(
        args.id,
        args.version,
        userId,
      );
      result = { deleted: existing };
    } else {
      const changes = args.changes;
      if (!changes || Object.keys(changes).some((key) => !fields.some((field) => field === key)))
        fail('Некорректные поля события.');
      const data = validate({ ...existing, ...changes });
      englishText(
        [data.title, data.context, data.description, args.scoreReason || ''].join(' '),
        fail,
      );
      mutation = env.DB.prepare(
        'UPDATE events SET date=?,time=?,title=?,points=?,context=?,description=?,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE id=? AND version=? AND user_id=?',
      ).bind(...fields.map((field) => data[field]), args.id, args.version, userId);
      result = {
        event: { id: existing.id, ...data, version: integer(args.version) + 1 },
        previousDate: existing.date,
      };
    }
  } else fail('Неизвестный инструмент.');
  // Mutation and receipt share a transaction, so retrying cannot apply it twice.
  const receipt = env.DB.prepare(
    'INSERT INTO bot_operations(id,arguments,result) SELECT ?,?,? WHERE changes()>0',
  ).bind(operationId, argumentsText, JSON.stringify(result));
  try {
    await env.DB.batch([mutation, receipt]);
  } catch (error) {
    const winner = await env.DB.prepare('SELECT * FROM bot_operations WHERE id=?')
      .bind(operationId)
      .first<{ arguments: string; result: string }>();
    if (winner && winner.arguments === argumentsText) return json(JSON.parse(winner.result));
    throw error;
  }
  const saved = await env.DB.prepare('SELECT result FROM bot_operations WHERE id=?')
    .bind(operationId)
    .first<{ arguments: string; result: string }>();
  if (!saved) fail('Данные изменились. Перечитайте запись и повторите действие.', 409);
  return json(JSON.parse(saved.result));
}
