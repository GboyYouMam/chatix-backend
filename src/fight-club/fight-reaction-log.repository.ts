import { Inject, Injectable } from '@nestjs/common';
import { asc, eq, lt, sql } from 'drizzle-orm';
import type { PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { DB_CONNECTION } from '../database/database.module';
import * as scheme from '../database/scheme';
import type { ReactionEntry } from './types/types';

// Caps what one admin request can pull into memory on a small instance.
const MAX_MATCHES_LISTED = 500;
const MAX_EXPORT_ROWS = 50_000;

@Injectable()
export class FightReactionLogRepository {
  constructor(
    @Inject(DB_CONNECTION)
    private readonly db: PostgresJsDatabase<typeof scheme>,
  ) {}

  async insertMany(entries: ReactionEntry[]): Promise<void> {
    if (entries.length === 0) return;
    await this.db.insert(scheme.fightReactionLogs).values(
      entries.map((entry) => ({
        ...entry,
        pressedAt: new Date(entry.pressedAt),
      })),
    );
  }

  async deleteOlderThan(cutoff: Date): Promise<void> {
    await this.db
      .delete(scheme.fightReactionLogs)
      .where(lt(scheme.fightReactionLogs.pressedAt, cutoff));
  }

  listMatches() {
    const logs = scheme.fightReactionLogs;
    return this.db
      .select({
        matchId: logs.matchId,
        startedAt: sql<Date>`min(${logs.pressedAt})`.mapWith(logs.pressedAt),
        endedAt: sql<Date>`max(${logs.pressedAt})`.mapWith(logs.pressedAt),
        presses: sql<number>`count(*)::int`,
        hits: sql<number>`(count(*) filter (where ${logs.result} = 'hit'))::int`,
        // First attempts only: retries after a miss include the stun time.
        meanHitReactionMs: sql<
          number | null
        >`round(avg(${logs.reactionMs}) filter (where ${logs.result} = 'hit' and ${logs.attempt} = 1))::int`,
        players: sql<
          string[]
        >`array_agg(distinct ${scheme.users.username} order by ${scheme.users.username})`,
      })
      .from(logs)
      .innerJoin(scheme.users, eq(scheme.users.id, logs.userId))
      .groupBy(logs.matchId)
      .orderBy(sql`min(${logs.pressedAt}) desc`)
      .limit(MAX_MATCHES_LISTED);
  }

  summaryByPlayer() {
    const logs = scheme.fightReactionLogs;
    return this.db
      .select({
        matchId: logs.matchId,
        userId: logs.userId,
        input: sql<string | null>`max(${logs.input})`,
        stakeType: sql<string>`max(${logs.stakeType})`,
        stakeAmount: sql<number>`max(${logs.stakeAmount})::int`,
        ...this.stats(),
      })
      .from(logs)
      .groupBy(logs.matchId, logs.userId)
      .orderBy(sql`min(${logs.pressedAt})`, asc(logs.userId))
      .limit(MAX_EXPORT_ROWS);
  }

  summaryBySymbol() {
    const logs = scheme.fightReactionLogs;
    return this.db
      .select({ promptKey: logs.promptKey, ...this.stats() })
      .from(logs)
      .groupBy(logs.promptKey)
      .orderBy(asc(logs.promptKey));
  }

  // Reaction-time statistics use first-try hits only: a retry after a miss
  // includes the stun, so it is not a reaction to a fresh symbol.
  private stats() {
    const logs = scheme.fightReactionLogs;
    const clean = sql`${logs.result} = 'hit' and ${logs.attempt} = 1`;
    const num = (expression: ReturnType<typeof sql>) =>
      sql<number | null>`round((${expression})::numeric, 1)::float8`;
    return {
      presses: sql<number>`count(*)::int`,
      hits: sql<number>`(count(*) filter (where ${logs.result} = 'hit'))::int`,
      wrongKey: sql<number>`(count(*) filter (where ${logs.result} = 'wrong_key'))::int`,
      tooFast: sql<number>`(count(*) filter (where ${logs.result} = 'too_fast'))::int`,
      accuracyPct: num(
        sql`100.0 * count(*) filter (where ${logs.result} = 'hit') / count(*)`,
      ),
      firstTryHits: sql<number>`(count(*) filter (where ${clean}))::int`,
      meanReactionMs: num(sql`avg(${logs.reactionMs}) filter (where ${clean})`),
      medianReactionMs: num(
        sql`percentile_cont(0.5) within group (order by ${logs.reactionMs}) filter (where ${clean})`,
      ),
      sdReactionMs: num(
        sql`stddev_samp(${logs.reactionMs}) filter (where ${clean})`,
      ),
      minReactionMs: sql<
        number | null
      >`(min(${logs.reactionMs}) filter (where ${clean}))::int`,
      maxReactionMs: sql<
        number | null
      >`(max(${logs.reactionMs}) filter (where ${clean}))::int`,
      meanClientReactionMs: num(
        sql`avg(${logs.clientReactionMs}) filter (where ${clean})`,
      ),
    };
  }

  findForExport(matchId?: string) {
    const logs = scheme.fightReactionLogs;
    return this.db
      .select()
      .from(logs)
      .where(matchId ? eq(logs.matchId, matchId) : undefined)
      .orderBy(asc(logs.matchId), asc(logs.pressedAt))
      .limit(MAX_EXPORT_ROWS);
  }
}
