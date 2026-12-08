import { ConfigService } from '@nestjs/config';
import { FightReactionLogRepository } from './fight-reaction-log.repository';
import { FightReactionLogService, toCsv } from './fight-reaction-log.service';

describe('FightReactionLogService', () => {
  const row = {
    id: 'row-1',
    matchId: 'match-1',
    userId: 'user-1',
    promptId: 'prompt-1',
    promptIndex: 3,
    promptKey: 'Q',
    pressedKey: 'Q',
    result: 'hit',
    attempt: 1,
    reactionMs: 412,
    clientReactionMs: 371,
    input: 'key',
    comboBefore: 2,
    hpSelf: 30,
    hpEnemy: 12,
    stakeType: 'aura',
    stakeAmount: 50,
    pressedAt: new Date('2026-12-08T10:00:00.000Z'),
  };
  const stats = {
    presses: 10,
    hits: 8,
    wrongKey: 1,
    tooFast: 1,
    accuracyPct: 80,
    firstTryHits: 7,
    meanReactionMs: 401.5,
    medianReactionMs: 390,
    sdReactionMs: 55.2,
    minReactionMs: 310,
    maxReactionMs: 520,
    meanClientReactionMs: null,
  };
  let repository: {
    deleteOlderThan: jest.Mock;
    findForExport: jest.Mock;
    summaryByPlayer: jest.Mock;
    summaryBySymbol: jest.Mock;
  };
  let service: FightReactionLogService;

  beforeEach(() => {
    repository = {
      deleteOlderThan: jest.fn().mockResolvedValue(undefined),
      findForExport: jest.fn().mockResolvedValue([]),
      summaryByPlayer: jest.fn().mockResolvedValue([]),
      summaryBySymbol: jest.fn().mockResolvedValue([]),
    };
    service = new FightReactionLogService(
      repository as unknown as FightReactionLogRepository,
      { get: () => 2 } as unknown as ConfigService,
    );
  });

  it('prunes rows older than the configured TTL and survives a failed delete', async () => {
    await service.prune(10 * 3_600_000);
    expect(repository.deleteOlderThan).toHaveBeenCalledWith(
      new Date(8 * 3_600_000),
    );
    repository.deleteOlderThan.mockRejectedValue(new Error('db down'));
    await expect(service.prune()).resolves.toBeUndefined();
  });

  it('exports a header-only CSV when there is nothing logged', async () => {
    expect(await service.exportCsv()).toBe(
      'match_id,user_id,prompt_index,prompt_id,prompt_key,pressed_key,result,attempt,reaction_ms,client_reaction_ms,input,combo_before,hp_self,hp_enemy,stake_type,stake_amount,pressed_at,ms_into_match,hand,keyboard_row,score_state,is_clean,after_error\r\n',
    );
  });

  it('exports one line per key press and neutralises unsafe pressed keys', async () => {
    repository.findForExport.mockResolvedValue([
      row,
      {
        ...row,
        promptIndex: 4,
        promptKey: 'P',
        pressedKey: ',',
        result: 'wrong_key',
        hpSelf: 5,
        pressedAt: new Date('2026-12-08T10:00:01.500Z'),
      },
      { ...row, promptIndex: 5, promptKey: 'M', hpSelf: 12 },
      {
        ...row,
        pressedKey: '=',
        result: 'wrong_key',
        clientReactionMs: null,
        input: null,
      },
    ]);
    const lines = (await service.exportCsv('match-1')).trimEnd().split('\r\n');
    expect(repository.findForExport).toHaveBeenCalledWith('match-1');
    expect(lines[1]).toBe(
      'match-1,user-1,3,prompt-1,Q,Q,hit,1,412,371,key,2,30,12,aura,50,2026-12-08T10:00:00.000Z,0,left,top,winning,1,0',
    );
    expect(lines[2]).toContain(',P,",",wrong_key,');
    expect(lines[2]).toMatch(/,1500,right,top,losing,0,0$/);
    // The symbol right after a missed one is flagged for post-error analysis.
    expect(lines[3]).toMatch(/,M,Q,hit,.*,right,bottom,level,1,1$/);
    expect(lines[4]).toContain(",Q,'=,wrong_key,1,412,,,2,");
  });

  it('summarises per symbol and per player', async () => {
    repository.summaryBySymbol.mockResolvedValue([
      { promptKey: 'Q', ...stats },
    ]);
    repository.summaryByPlayer.mockResolvedValue([
      {
        matchId: 'match-1',
        userId: 'user-1',
        input: 'touch',
        stakeType: 'debt',
        stakeAmount: 5,
        ...stats,
      },
    ]);
    const symbols = (await service.summaryCsv('symbol')).split('\r\n');
    expect(symbols[0]).toBe(
      'prompt_key,presses,hits,wrong_key,too_fast,accuracy_pct,first_try_hits,mean_reaction_ms,median_reaction_ms,sd_reaction_ms,min_reaction_ms,max_reaction_ms,mean_client_reaction_ms',
    );
    expect(symbols[1]).toBe('Q,10,8,1,1,80,7,401.5,390,55.2,310,520,');
    const players = (await service.summaryCsv('player')).split('\r\n');
    expect(players[1]).toBe(
      'match-1,user-1,touch,debt,5,10,8,1,1,80,7,401.5,390,55.2,310,520,',
    );
  });

  it('writes an Excel-friendly variant: BOM, semicolons, decimal commas', () => {
    expect(toCsv(['a', 'b'], [['x;y', 1.5]], true)).toBe(
      '﻿a;b\r\n"x;y";1,5\r\n',
    );
  });
});
