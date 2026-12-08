import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FightReactionLogRepository } from './fight-reaction-log.repository';

const PRUNE_INTERVAL_MS = 10 * 60_000;

const CSV_COLUMNS = [
  'match_id',
  'user_id',
  'prompt_index',
  'prompt_id',
  'prompt_key',
  'pressed_key',
  'result',
  'attempt',
  'reaction_ms',
  'combo_before',
  'pressed_at',
] as const;

@Injectable()
export class FightReactionLogService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FightReactionLogService.name);
  private readonly ttlMs: number;
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly repository: FightReactionLogRepository,
    config: ConfigService,
  ) {
    this.ttlMs = (config.get<number>('FIGHT_LOG_TTL_HOURS') ?? 48) * 3_600_000;
  }

  onModuleInit() {
    this.timer = setInterval(() => void this.prune(), PRUNE_INTERVAL_MS);
    this.timer.unref();
    void this.prune();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async prune(now = Date.now()) {
    try {
      await this.repository.deleteOlderThan(new Date(now - this.ttlMs));
    } catch (error: unknown) {
      this.logger.error({
        event: 'fight.reaction_log.prune_failed',
        err: error,
      });
    }
  }

  listMatches() {
    return this.repository.listMatches();
  }

  async exportCsv(matchId?: string): Promise<string> {
    const rows = await this.repository.findForExport(matchId);
    const lines = rows.map((row) =>
      [
        row.matchId,
        row.userId,
        row.promptIndex,
        row.promptId,
        row.promptKey,
        csvCell(row.pressedKey),
        row.result,
        row.attempt,
        row.reactionMs,
        row.comboBefore,
        row.pressedAt.toISOString(),
      ].join(','),
    );
    return [CSV_COLUMNS.join(','), ...lines].join('\r\n') + '\r\n';
  }
}

// pressed_key is the only free-form value: any single character the client sent.
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
