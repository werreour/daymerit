import { insertWhen } from './orm/insert-when.js';
import { and, eq, isNull, or, sql } from 'drizzle-orm';
import type { Env } from '../core/types.js';
import { database, prepareSql } from './orm/client.js';
import type { Messenger } from '../core/messenger.js';
import { botTurns, messengerIntroductions as introductions } from './orm/schema.js';

export type IntroDecision = NonNullable<typeof introductions.$inferSelect.decision>;

export class IntroductionStore {
  private readonly db;
  constructor(
    private readonly env: Pick<Env, 'DB'>,
    private readonly owner: string,
    private readonly provider: Messenger | 'shortcuts',
    private readonly deliveryId?: string,
  ) {
    this.db = database(env);
  }
  private channel(): Messenger {
    if (this.provider === 'shortcuts') {
      throw Error('Shortcuts has no messenger introduction.');
    }
    return this.provider;
  }
  private owned() {
    return and(eq(introductions.user_id, this.owner), eq(introductions.provider, this.channel()));
  }
  async read() {
    return this.db.select().from(introductions).where(this.owned()).get();
  }

  // A welcome without a task closes on its own turn, so the next message
  // goes directly to scoring even if delivery is retried.
  async claim(turnId: string, pending = true) {
    await this.db
      .insert(introductions)
      .values({
        user_id: this.owner,
        provider: this.channel(),
        turn_id: turnId,
        answer_id: pending ? null : turnId,
        decision: pending ? null : 'replace',
      })
      .onConflictDoNothing()
      .run();
    const row = await this.read();
    if (!row) {
      throw Error('Introduction unavailable.');
    }
    return row;
  }

  // A retry may resume its own answer. A different update can never consume
  // the same pending request, even if it also contains an affirmative reply.
  async decide(
    turnId: string,
    answerId: string,
    decision: Exclude<IntroDecision, 'confirm'> | { text: string; chatId: string },
  ) {
    const update = this.db
      .update(introductions)
      .set({ answer_id: answerId, decision: typeof decision === 'string' ? decision : 'confirm' })
      .where(and(this.owned(), eq(introductions.turn_id, turnId), isNull(introductions.answer_id)));
    if (typeof decision === 'string') {
      await update.run();
    } else {
      // Only the winning confirmation can create a turn. Save the exact
      // request including amendments in the same transaction as the claim.
      await this.env.DB.batch([
        prepareSql(this.env, update),
        prepareSql(
          this.env,
          insertWhen(
            botTurns,
            {
              id: answerId,
              chat_id: decision.chatId,
              user_id: this.owner,
              user_text: decision.text,
              channel: this.channel(),
              delivery_id: this.deliveryId ?? null,
            },
            sql`changes()=1`,
          ),
        ),
      ]);
    }
    return this.read();
  }

  async release(turnId: string) {
    await this.db
      .delete(introductions)
      .where(
        and(
          this.owned(),
          eq(introductions.turn_id, turnId),
          or(isNull(introductions.answer_id), eq(introductions.answer_id, turnId)),
        ),
      )
      .run();
  }
}
