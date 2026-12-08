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
