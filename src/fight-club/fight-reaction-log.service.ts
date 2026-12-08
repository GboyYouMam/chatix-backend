import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FightReactionLogRepository } from './fight-reaction-log.repository';

const PRUNE_INTERVAL_MS = 10 * 60_000;
const DEFAULT_TTL_HOURS = 720;

const LEFT_HAND = new Set('QWERTASDFGZXCVB');
const KEYBOARD_ROWS: [string, string][] = [
  ['top', 'QWERTYUIOP'],
  ['home', 'ASDFGHJKL'],
  ['bottom', 'ZXCVBNM'],
];
const keyboardRow = (key: string) =>
  KEYBOARD_ROWS.find(([, keys]) => keys.includes(key))?.[0] ?? null;

type Cell = string | number | null;
export type SummaryKind = 'player' | 'symbol';

@Injectable()
export class FightReactionLogService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FightReactionLogService.name);
  private readonly ttlMs: number;
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly repository: FightReactionLogRepository,
    config: ConfigService,
  ) {
    this.ttlMs =
      (config.get<number>('FIGHT_LOG_TTL_HOURS') ?? DEFAULT_TTL_HOURS) *
      3_600_000;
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

  // One row per key press: the raw data set, plus columns derived from it so
  // one file is enough for the analysis. Rows arrive ordered by match and time.
  async exportCsv(matchId?: string, excel = false): Promise<string> {
    const rows = await this.repository.findForExport(matchId);
    const matchStart = new Map<string, number>();
    // "match:user:promptIndex" of every symbol the player got wrong.
    const missed = new Set<string>();
    const derived = rows.map((row) => {
      const at = row.pressedAt.getTime();
      if (!matchStart.has(row.matchId)) matchStart.set(row.matchId, at);
      const player = `${row.matchId}:${row.userId}`;
      if (row.result !== 'hit') missed.add(`${player}:${row.promptIndex}`);
      return {
        msIntoMatch: at - (matchStart.get(row.matchId) ?? at),
        hand: /^[A-Z]$/.test(row.promptKey)
          ? LEFT_HAND.has(row.promptKey)
            ? 'left'
            : 'right'
          : null,
        keyboardRow: keyboardRow(row.promptKey),
        scoreState:
          row.hpSelf > row.hpEnemy
            ? 'winning'
            : row.hpSelf < row.hpEnemy
              ? 'losing'
              : 'level',
        // First-try hit on any symbol but the first, which includes page load.
        isClean:
          row.result === 'hit' && row.attempt === 1 && row.promptIndex > 1
            ? 1
            : 0,
        afterError: missed.has(`${player}:${row.promptIndex - 1}`) ? 1 : 0,
      };
    });
    return toCsv(
      [
        'match_id',
        'user_id',
        'prompt_index',
        'prompt_id',
        'prompt_key',
        'pressed_key',
        'result',
        'attempt',
        'reaction_ms',
        'client_reaction_ms',
        'input',
        'combo_before',
        'hp_self',
        'hp_enemy',
        'stake_type',
        'stake_amount',
        'pressed_at',
        'ms_into_match',
        'hand',
        'keyboard_row',
        'score_state',
        'is_clean',
        'after_error',
      ],
      rows.map((row, index) => [
        row.matchId,
        row.userId,
        row.promptIndex,
        row.promptId,
        row.promptKey,
        row.pressedKey,
        row.result,
        row.attempt,
        row.reactionMs,
        row.clientReactionMs,
        row.input,
        row.comboBefore,
        row.hpSelf,
        row.hpEnemy,
        row.stakeType,
        row.stakeAmount,
        row.pressedAt.toISOString(),
        derived[index].msIntoMatch,
        derived[index].hand,
        derived[index].keyboardRow,
        derived[index].scoreState,
        derived[index].isClean,
        derived[index].afterError,
      ]),
      excel,
    );
  }

  // Ready-made aggregates, so the thesis tables need no extra processing.
  async summaryCsv(kind: SummaryKind, excel = false): Promise<string> {
    const stats = [
      'presses',
      'hits',
      'wrong_key',
      'too_fast',
      'accuracy_pct',
      'first_try_hits',
      'mean_reaction_ms',
      'median_reaction_ms',
      'sd_reaction_ms',
      'min_reaction_ms',
      'max_reaction_ms',
      'mean_client_reaction_ms',
    ];
    if (kind === 'symbol') {
      const rows = await this.repository.summaryBySymbol();
      return toCsv(
        ['prompt_key', ...stats],
        rows.map((row) => [row.promptKey, ...statCells(row)]),
        excel,
      );
    }
    const rows = await this.repository.summaryByPlayer();
    return toCsv(
      ['match_id', 'user_id', 'input', 'stake_type', 'stake_amount', ...stats],
      rows.map((row) => [
        row.matchId,
        row.userId,
        row.input,
        row.stakeType,
        row.stakeAmount,
        ...statCells(row),
      ]),
      excel,
    );
  }
}

interface Stats {
  presses: number;
  hits: number;
  wrongKey: number;
  tooFast: number;
  accuracyPct: number | null;
  firstTryHits: number;
  meanReactionMs: number | null;
  medianReactionMs: number | null;
  sdReactionMs: number | null;
  minReactionMs: number | null;
  maxReactionMs: number | null;
  meanClientReactionMs: number | null;
}

const statCells = (row: Stats): Cell[] => [
  row.presses,
  row.hits,
  row.wrongKey,
  row.tooFast,
  row.accuracyPct,
  row.firstTryHits,
  row.meanReactionMs,
  row.medianReactionMs,
  row.sdReactionMs,
  row.minReactionMs,
  row.maxReactionMs,
  row.meanClientReactionMs,
];

// `excel` writes what a Ukrainian/European Excel opens correctly on double
// click: a UTF-8 BOM, `;` between cells and `,` as the decimal mark.
export function toCsv(header: string[], rows: Cell[][], excel = false): string {
  const delimiter = excel ? ';' : ',';
  const cell = (value: Cell): string => {
    if (value === null) return '';
    if (typeof value === 'number') {
      return excel ? String(value).replace('.', ',') : String(value);
    }
    // Free-form text is only ever pressed_key: any single character.
    const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
    return /[";,\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const lines = [header, ...rows].map((row) => row.map(cell).join(delimiter));
  return (excel ? '﻿' : '') + lines.join('\r\n') + '\r\n';
}
