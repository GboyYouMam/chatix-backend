import { ConfigService } from '@nestjs/config';
import { FightReactionLogRepository } from './fight-reaction-log.repository';
import { FightReactionLogService } from './fight-reaction-log.service';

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
    comboBefore: 2,
    pressedAt: new Date('2026-12-08T10:00:00.000Z'),
  };
  let repository: { deleteOlderThan: jest.Mock; findForExport: jest.Mock };
  let service: FightReactionLogService;

  beforeEach(() => {
    repository = {
      deleteOlderThan: jest.fn().mockResolvedValue(undefined),
      findForExport: jest.fn().mockResolvedValue([]),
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
      'match_id,user_id,prompt_index,prompt_id,prompt_key,pressed_key,result,attempt,reaction_ms,combo_before,pressed_at\r\n',
    );
  });

  it('exports one line per key press and neutralises unsafe pressed keys', async () => {
    repository.findForExport.mockResolvedValue([
      row,
      { ...row, pressedKey: ',', result: 'wrong_key' },
      { ...row, pressedKey: '=', result: 'wrong_key' },
    ]);
    const lines = (await service.exportCsv('match-1')).trimEnd().split('\r\n');
    expect(repository.findForExport).toHaveBeenCalledWith('match-1');
    expect(lines[1]).toBe(
      'match-1,user-1,3,prompt-1,Q,Q,hit,1,412,2,2026-12-08T10:00:00.000Z',
    );
    expect(lines[2]).toContain(',Q,",",wrong_key,');
    expect(lines[3]).toContain(",Q,'=,wrong_key,");
  });
});
