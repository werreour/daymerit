import { and, eq, isNull, or, sql } from 'drizzle-orm';
import type { Env } from '../core/types.js';
import { database, prepareSql } from './orm/client.js';
import {
  telegramIntroductions,
  whatsappIntroductions,
  discordIntroductions,
} from './orm/schema.js';

export type IntroDecision = NonNullable<typeof telegramIntroductions.$inferSelect.decision>;

export class TelegramIntroductionStore {
  private readonly db;
  private readonly table;
  constructor(
    private readonly env: Pick<Env, 'DB'>,
    private readonly owner: string,
    channel: 'telegram' | 'whatsapp' | 'discord' | 'shortcuts' = 'telegram',
  ) {
    this.table = {
      telegram: telegramIntroductions,
      shortcuts: telegramIntroductions,
      whatsapp: whatsappIntroductions,
      discord: discordIntroductions,
    }[channel];
    this.db = database(env);
  }

  async read() {
    return this.db.select().from(this.table).where(eq(this.table.user_id, this.owner)).get();
  }

  // A welcome without a task closes on its own turn, so the next message
  // goes directly to scoring even if delivery is retried.
  async claim(turnId: string, pending = true) {
    await this.db
      .insert(this.table)
      .values({
        user_id: this.owner,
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
      .update(this.table)
      .set({ answer_id: answerId, decision: typeof decision === 'string' ? decision : 'confirm' })
      .where(
        and(
          eq(this.table.user_id, this.owner),
          eq(this.table.turn_id, turnId),
          isNull(this.table.answer_id),
        ),
      );
    if (typeof decision === 'string') {
      await update.run();
    } else {
      // Only the winning confirmation can create a turn. Save the exact
      // request including amendments in the same transaction as the claim.
      await this.env.DB.batch([
        prepareSql(this.env, update),
        prepareSql(
          this.env,
          sql`
          INSERT INTO bot_turns(id, chat_id, user_id, user_text)
          SELECT ${answerId}, ${decision.chatId}, ${this.owner}, ${decision.text}
          WHERE changes() = 1
        `,
        ),
      ]);
    }
    return this.read();
  }

  async release(turnId: string) {
    await this.db
      .delete(this.table)
      .where(
        and(
          eq(this.table.user_id, this.owner),
          eq(this.table.turn_id, turnId),
          or(isNull(this.table.answer_id), eq(this.table.answer_id, turnId)),
        ),
      )
      .run();
  }
}
