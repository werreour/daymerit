import { insertWhen } from './orm/insert-when.js';
import { databaseNow } from './orm/dates.js';
import { calendarFields, calendarFormat } from './orm/user-fields.js';
import { liveTurn } from './turn-lifetime.js';
import { IntroductionStore } from './introductions.js';
import { Usage } from './usage.js';
import { guideUpdate, insertWithGuide, eventUpdate, eventDelete } from './calendar-writes.js';
import { and, desc, eq, exists, gte, isNotNull, isNull, ne, notExists, sql } from 'drizzle-orm';
import { fail } from '../../shared/errors.js';
import { parse, guide, type EventInput, type Guide } from '../../shared/schemas.js';
import type { Env, ThreadRow, TurnRow } from '../core/types.js';
import { CalendarReader } from './events-query.js';
import { database, prepareSql } from './orm/client.js';
import { TargetStore } from './targets.js';
import {
  botOperations,
  botThreads,
  botTurns,
  expiredShortcutKeys,
  userRubrics,
  users,
} from './orm/schema.js';

interface Operation {
  id: string;
  turnId: string;
  name: string;
  args: unknown;
}

export interface TurnMessageSummary {
  user_text: string;
  reply: string;
}

export interface WritePlan {
  addition?: boolean;
  mutation: D1PreparedStatement;
  result: unknown;
}

export interface StoredGuide extends Guide {
  version: number;
}

export interface TurnStateUpdate {
  id: string;
  state: unknown[];
  reply?: string | undefined;
  delivered?: boolean | undefined;
  memorySaved?: boolean | undefined;
}

// The authenticated account is bound once at construction.
// Query and mutation methods never accept an account selector from tool or request bodies.
export class BotStore {
  private readonly env: Pick<Env, 'DB'>;
  private readonly orm: ReturnType<typeof database>;

  readonly usage: Usage;
  readonly calendar: CalendarReader;
  readonly introductions: IntroductionStore;
  constructor(
    env: Env,
    private readonly userId: string,
    private readonly channel: 'telegram' | 'whatsapp' | 'discord' | 'shortcuts' = 'telegram',
    private readonly source: { deliveryId?: string; keyed?: boolean } = {},
  ) {
    this.usage = new Usage(env, userId, channel);
    this.introductions = new IntroductionStore(env, userId, channel, source.deliveryId);
    this.env = env;
    this.orm = database(env);
    this.calendar = new CalendarReader(this.orm, userId);
  }

  private operationArguments({ name, args }: Operation): string {
    return JSON.stringify({ userId: this.userId, name, args });
  }
  async readCalendarFormat() {
    const profile = await this.orm
      .select(calendarFields)
      .from(users)
      .where(eq(users.id, this.userId))
      .get();
    return profile ? calendarFormat(profile) : undefined;
  }

  readTarget() {
    return new TargetStore(this.env, this.userId).read();
  }
  updateTargetStatement(target: import('../../shared/targets.js').PointTarget) {
    return new TargetStore(this.env, this.userId).statement(target);
  }

  async readGuide(): Promise<StoredGuide> {
    const row = await this.orm
      .select()
      .from(userRubrics)
      .where(eq(userRubrics.user_id, this.userId))
      .get();
    if (!row) {
      fail('Guide not found.', 404);
    }
    return { version: row.version, ...parse(guide, JSON.parse(row.document) as unknown) };
  }

  async createOrReadTurn(id: string, chatId: string, text: string): Promise<TurnRow> {
    const expiredKey = this.orm
      .select({ one: sql`1` })
      .from(expiredShortcutKeys)
      .where(and(eq(expiredShortcutKeys.id, id), eq(expiredShortcutKeys.user_id, this.userId)));
    const insert = insertWhen(
      botTurns,
      {
        id,
        chat_id: chatId,
        user_id: this.userId,
        user_text: text,
        channel: this.channel,
        delivery_id: this.source.deliveryId ?? null,
        keyed_shortcut: this.source.keyed ?? false,
      },
      and(eq(users.id, this.userId), notExists(expiredKey))!,
      users,
    );
    await this.orm.run(sql`${insert} ON CONFLICT(id) DO NOTHING`);
    const turn = await this.readTurn(id);
    if (!turn) {
      const existing = await this.orm
        .select({ owner: botTurns.user_id })
        .from(botTurns)
        .where(eq(botTurns.id, id))
        .get();
      if (existing && existing.owner !== this.userId) {
        fail('Message conflict.', 409);
      }
      const expired =
        existing ??
        (await this.orm
          .select({ id: expiredShortcutKeys.id })
          .from(expiredShortcutKeys)
          .where(and(eq(expiredShortcutKeys.id, id), eq(expiredShortcutKeys.user_id, this.userId)))
          .get());
      if (expired) {
        fail('The replay window for this request has expired.', 410);
      }
      fail('Account is not available.', 403);
    }
    if (turn.chat_id !== chatId || turn.user_text !== text) {
      fail('Message conflict.', 409);
    }
    return turn;
  }

  async readTurn(id: string): Promise<TurnRow | null> {
    const turn = await this.orm
      .select()
      .from(botTurns)
      .where(and(eq(botTurns.id, id), eq(botTurns.user_id, this.userId), liveTurn()))
      .get();
    return turn ?? null;
  }

  async readLatestRecentThread(chatId: string): Promise<ThreadRow | null> {
    const thread = await this.orm
      .select()
      .from(botThreads)
      .where(
        and(
          eq(botThreads.user_id, this.userId),
          eq(botThreads.chat_id, chatId),
          gte(botThreads.updated_at, Date.now() - 86_400_000),
        ),
      )
      .orderBy(desc(botThreads.updated_at), desc(botThreads.id))
      .limit(1)
      .get();
    return thread ?? null;
  }

  async readRecentReplies(
    threadId: string,
    excludeTurnId: string,
    limit: number,
  ): Promise<TurnMessageSummary[]> {
    const results = await this.orm
      .select({ user_text: botTurns.user_text, reply: botTurns.reply })
      .from(botTurns)
      .where(
        and(
          eq(botTurns.user_id, this.userId),
          eq(botTurns.thread_id, threadId),
          isNotNull(botTurns.reply),
          liveTurn(),
          ne(botTurns.id, excludeTurnId),
        ),
      )
      .orderBy(desc(botTurns.sequence))
      .limit(limit)
      .all();
    return results
      .flatMap((row) =>
        row.reply === null ? [] : [{ user_text: row.user_text, reply: row.reply }],
      )
      .reverse();
  }

  private async resolveThreadId(turn: TurnRow, requestedThreadId: string | null | undefined) {
    if (turn.user_id !== this.userId) {
      fail('Message not found.', 404);
    }
    const targetId = requestedThreadId || turn.id;
    const existing = await this.orm
      .select()
      .from(botThreads)
      .where(eq(botThreads.id, targetId))
      .get();
    if (existing && (existing.chat_id !== turn.chat_id || existing.user_id !== this.userId)) {
      fail('Invalid thread.', 403);
    }
    if (requestedThreadId && !existing) {
      fail('Thread not found.', 404);
    }
    return targetId;
  }

  async bindTurnToThread(
    turn: TurnRow,
    requestedThreadId: string | null | undefined,
    language: string,
    productHelp = false,
    calendarLookup = false,
  ): Promise<void> {
    const targetId = await this.resolveThreadId(turn, requestedThreadId);
    const pendingTurn = and(
      eq(botTurns.id, turn.id),
      eq(botTurns.user_id, this.userId),
      eq(botTurns.chat_id, turn.chat_id),
      isNull(botTurns.thread_id),
      liveTurn(),
    );
    const canBind = exists(
      this.orm
        .select({ one: sql`1` })
        .from(botTurns)
        .where(pendingTurn),
    );
    const routing = JSON.stringify({
      inScope: true,
      threadId: targetId,
      language,
      productHelp,
      calendarLookup,
    });
    const ownedThread = exists(
      this.orm
        .select({ one: sql`1` })
        .from(botThreads)
        .where(
          and(
            eq(botThreads.id, targetId),
            eq(botThreads.user_id, this.userId),
            eq(botThreads.chat_id, turn.chat_id),
          ),
        ),
    );
    const insert = insertWhen(
      botThreads,
      {
        id: targetId,
        chat_id: turn.chat_id,
        language,
        user_id: this.userId,
      },
      canBind,
    );
    const results = await this.env.DB.batch([
      prepareSql(this.env, sql`${insert} ON CONFLICT(id) DO NOTHING`),
      prepareSql(
        this.env,
        this.orm
          .update(botThreads)
          .set({ language, updated_at: databaseNow })
          .where(
            and(
              eq(botThreads.id, targetId),
              eq(botThreads.user_id, this.userId),
              eq(botThreads.chat_id, turn.chat_id),
              canBind,
            ),
          ),
      ),
      prepareSql(
        this.env,
        this.orm
          .update(botTurns)
          .set({ thread_id: targetId, routing })
          .where(and(pendingTurn, ownedThread)),
      ),
    ]);
    if ((results[2]?.meta.changes ?? 0) === 0) {
      const committed = await this.readTurn(turn.id);
      if (!committed) {
        fail('Message not found.', 404);
      }
      if (!committed.thread_id) {
        fail('Invalid thread.', 403);
      }
    }
  }

  async readRoutedThread(turnId: string): Promise<ThreadRow | null> {
    const row = await this.orm
      .select({ thread: botThreads })
      .from(botTurns)
      .innerJoin(
        botThreads,
        and(
          eq(botThreads.id, botTurns.thread_id),
          eq(botThreads.user_id, this.userId),
          eq(botThreads.chat_id, botTurns.chat_id),
        ),
      )
      .where(and(eq(botTurns.id, turnId), eq(botTurns.user_id, this.userId), liveTurn()))
      .get();
    return row?.thread ?? null;
  }

  async updateThreadSummary(threadId: string, summary: string): Promise<void> {
    await this.orm
      .update(botThreads)
      .set({ summary, updated_at: databaseNow })
      .where(and(eq(botThreads.id, threadId), eq(botThreads.user_id, this.userId)))
      .run();
  }

  async updateTurnState(update: TurnStateUpdate): Promise<boolean> {
    const result = await this.orm
      .update(botTurns)
      .set({
        state: JSON.stringify(update.state),
        reply: sql`COALESCE(${update.reply ?? null}, ${botTurns.reply})`,
        delivered: sql`MAX(${botTurns.delivered}, ${update.delivered ? 1 : 0})`,
        memory_saved: sql`MAX(${botTurns.memory_saved}, ${update.memorySaved ? 1 : 0})`,
      })
      .where(and(eq(botTurns.id, update.id), eq(botTurns.user_id, this.userId), liveTurn()))
      .run();
    return result.meta.changes > 0;
  }

  // The ID is globally unique. A collision, including one after a lost
  // write race, must never return the other operation's result.
  async readOperation(key: Operation) {
    const row = await this.orm
      .select()
      .from(botOperations)
      .where(eq(botOperations.id, key.id))
      .get();
    if (!row) {
      return null;
    }
    if (
      row.user_id !== this.userId ||
      row.turn_id !== key.turnId ||
      row.operation !== key.name ||
      row.arguments !== this.operationArguments(key)
    ) {
      fail('Conflicting repeated tool call.', 409);
    }
    return { result: JSON.parse(row.result) as unknown };
  }

  updateGuideStatement(document: Guide, version: number) {
    return prepareSql(this.env, guideUpdate(this.orm, this.userId, document, version));
  }
  insertActivityForGuideStatement(id: string, activity: EventInput, guideVersion: number) {
    return prepareSql(this.env, insertWithGuide(this.orm, this.userId, id, activity, guideVersion));
  }
  updateActivityStatement(id: string, version: number, activity: EventInput, existing: EventInput) {
    return prepareSql(
      this.env,
      eventUpdate(this.orm, this.userId, id, version, activity, existing),
    );
  }
  deleteActivityStatement(id: string, version: number) {
    return prepareSql(this.env, eventDelete(this.orm, this.userId, id, version));
  }

  updateTimeZoneStatement(timeZone: string): D1PreparedStatement {
    return prepareSql(
      this.env,
      this.orm.update(users).set({ time_zone: timeZone }).where(eq(users.id, this.userId)),
    );
  }

  async commitOperation(key: Operation, plan: WritePlan): Promise<unknown> {
    // Mutation and receipt share a transaction, so retrying cannot apply it twice.
    const resultJson = JSON.stringify(plan.result);
    const receipt = prepareSql(
      this.env,
      insertWhen(
        botOperations,
        {
          id: key.id,
          user_id: this.userId,
          turn_id: key.turnId,
          operation: key.name,
          arguments: this.operationArguments(key),
          result: resultJson,
        },
        sql`changes()>0`,
      ),
    );
    try {
      const results = await this.env.DB.batch([
        plan.mutation,
        receipt,
        ...(plan.addition ? this.usage.additions().map((q) => prepareSql(this.env, q)) : []),
      ]);
      if ((results[1]?.meta.changes ?? 0) > 0) {
        return JSON.parse(resultJson) as unknown;
      }
    } catch (error) {
      const winner = await this.readOperation(key);
      if (winner) {
        return winner.result;
      }
      throw error;
    }
    const saved = await this.readOperation(key);
    if (!saved) {
      fail('Data changed. Read the record again before retrying.', 409);
    }
    return saved.result;
  }
}
