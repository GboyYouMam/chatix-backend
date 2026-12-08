import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { RequestUser } from '../auth/dto/request-user.dto';
import type { Server, Socket } from 'socket.io';
import { FightClubRepository } from './fight-club.repository';
import { FightReactionLogRepository } from './fight-reaction-log.repository';
import { FightClubService } from './fight-club.service';
import type { MatchState } from './types/types';
import { AchievementsService } from '../achievements/achievements.service';

describe('FightClubService', () => {
  let service: FightClubService;
  let repo: {
    settle: jest.Mock;
    countRecentFights: jest.Mock;
    isClown: jest.Mock;
    recordCancelled: jest.Mock;
  };
  let reactionLogs: { insertMany: jest.Mock };
  let roomEmit: jest.Mock;
  let serverEmit: jest.Mock;
  let fetchSockets: jest.Mock;
  let matches: Map<string, MatchState>;

  const creator: RequestUser = {
    userId: 'p1',
    username: 'one',
    role: 'user',
  };
  const challenger: RequestUser = {
    userId: 'p2',
    username: 'two',
    role: 'user',
  };
  const makeSocket = (id: string) =>
    ({ id, emit: jest.fn(), join: jest.fn() }) as unknown as Socket;

  const createChallenge = () => {
    const challenge = service.createMatch(creator, 's-lobby', {
      title: 'basement duel',
      stakeType: 'aura',
      stakeAmount: 7,
    });
    return { matchId: challenge.id };
  };

  const createLobby = () => {
    const { matchId } = createChallenge();
    const state = service.joinMatch(creator, 's-duel-1', {
      matchId,
    });
    return { matchId, state };
  };

  const makeFight = () => {
    const { matchId } = createLobby();
    service.joinMatch(challenger, 's-duel-2', { matchId });
    service.startMatch(matchId, 1000);
    const match = matches.get(matchId);
    if (!match) throw new Error('expected match');
    return { matchId, creatorSocket: makeSocket(match.player1.socketId) };
  };

  beforeEach(async () => {
    repo = {
      settle: jest.fn(),
      countRecentFights: jest.fn().mockResolvedValue(0),
      isClown: jest.fn().mockResolvedValue(false),
      recordCancelled: jest.fn().mockResolvedValue(undefined),
    };
    reactionLogs = { insertMany: jest.fn().mockResolvedValue(undefined) };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FightClubService,
        { provide: FightClubRepository, useValue: repo },
        { provide: FightReactionLogRepository, useValue: reactionLogs },
        {
          provide: AchievementsService,
          useValue: {
            evaluate: jest.fn().mockResolvedValue(undefined),
            grantSafely: jest.fn().mockResolvedValue(false),
          },
        },
      ],
    }).compile();

    service = module.get<FightClubService>(FightClubService);
    roomEmit = jest.fn();
    serverEmit = jest.fn();
    fetchSockets = jest.fn().mockResolvedValue([]);
    service.server = {
      to: jest.fn().mockReturnValue({ emit: roomEmit }),
      in: jest.fn().mockReturnValue({ fetchSockets }),
      emit: serverEmit,
    } as unknown as Server;
    matches = (service as unknown as { activeMatches: Map<string, MatchState> })
      .activeMatches;
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('damages, crits, and settles a knockout', async () => {
    const { matchId, creatorSocket } = makeFight();
    const match = matches.get(matchId);
    if (!match) throw new Error('expected match');
    match.player2.hp = 5;

    for (let index = 0; index < 3; index += 1) {
      const prompt = match.player1.prompt;
      const result = await service.handleHit(
        creator.userId,
        creatorSocket.id,
        { matchId, promptId: prompt.promptId, k: prompt.key.toLowerCase() },
        prompt.sentAt + 150,
      );
      expect(result.kind).toBe(index < 2 ? 'hit' : 'ko');
    }

    expect(repo.settle).toHaveBeenCalledWith(
      'p1',
      'p2',
      'aura',
      7,
      { player1Id: 'p1', player2Id: 'p2' },
      'ko',
    );
    expect(matches.has(matchId)).toBe(false);
  });

  it('buffers every key press and saves them in one batch when the match ends', async () => {
    const { matchId, creatorSocket } = makeFight();
    const match = matches.get(matchId);
    if (!match) throw new Error('expected match');
    match.player2.hp = 1;
    const prompt = match.player1.prompt;
    const wrongKey = prompt.key === 'A' ? 'B' : 'A';
    const hit = (k: string, at: number) =>
      service.handleHit(
        creator.userId,
        creatorSocket.id,
        { matchId, promptId: prompt.promptId, k },
        at,
      );

    await hit(prompt.key, prompt.sentAt + 50);
    await hit(wrongKey, prompt.sentAt + 500);
    expect(reactionLogs.insertMany).not.toHaveBeenCalled();
    await hit(prompt.key, prompt.sentAt + 2200);

    expect(reactionLogs.insertMany).toHaveBeenCalledTimes(1);
    const base = {
      matchId,
      userId: 'p1',
      promptId: prompt.promptId,
      promptIndex: 1,
      promptKey: prompt.key,
      clientReactionMs: null,
      input: null,
      comboBefore: 0,
      hpSelf: 40,
      hpEnemy: 1,
      stakeType: 'aura',
      stakeAmount: 7,
    };
    expect(reactionLogs.insertMany).toHaveBeenCalledWith([
      {
        ...base,
        pressedKey: prompt.key,
        result: 'too_fast',
        attempt: 1,
        reactionMs: 50,
        pressedAt: prompt.sentAt + 50,
      },
      {
        ...base,
        pressedKey: wrongKey,
        result: 'wrong_key',
        attempt: 2,
        reactionMs: 500,
        pressedAt: prompt.sentAt + 500,
      },
      {
        ...base,
        pressedKey: prompt.key,
        result: 'hit',
        attempt: 3,
        reactionMs: 2200,
        pressedAt: prompt.sentAt + 2200,
      },
    ]);
  });

  it('gives each player their own prompt that only their own hit advances', async () => {
    const { matchId, creatorSocket } = makeFight();
    const match = matches.get(matchId);
    if (!match) throw new Error('expected match');
    expect(roomEmit).toHaveBeenCalledWith('fight:start', {
      matchId,
      prompts: {
        p1: {
          promptId: match.player1.prompt.promptId,
          key: match.player1.prompt.key,
        },
        p2: {
          promptId: match.player2.prompt.promptId,
          key: match.player2.prompt.key,
        },
      },
    });
    const mine = match.player1.prompt;
    const theirs = match.player2.prompt;
    expect(mine.promptId).not.toBe(theirs.promptId);

    const result = await service.handleHit(
      creator.userId,
      creatorSocket.id,
      { matchId, promptId: mine.promptId, k: mine.key },
      mine.sentAt + 300,
    );

    expect(match.player1.prompt.promptId).not.toBe(mine.promptId);
    expect(match.player2.prompt).toBe(theirs);
    expect(result).toMatchObject({
      kind: 'hit',
      update: {
        prompts: { p2: { promptId: theirs.promptId, key: theirs.key } },
      },
    });
    await expect(
      service.handleHit(
        challenger.userId,
        match.player2.socketId,
        { matchId, promptId: theirs.promptId, k: theirs.key },
        theirs.sentAt + 400,
      ),
    ).resolves.toMatchObject({ kind: 'hit' });
  });

  it('keeps a streak through enemy hits and breaks it only on an own miss', async () => {
    const { matchId, creatorSocket } = makeFight();
    const match = matches.get(matchId);
    if (!match) throw new Error('expected match');
    const press = (who: 'player1' | 'player2', at: number, wrong = false) => {
      const player = match[who];
      return service.handleHit(
        player.id,
        who === 'player1' ? creatorSocket.id : player.socketId,
        {
          matchId,
          promptId: player.prompt.promptId,
          k: wrong ? '!' : player.prompt.key,
        },
        at,
      );
    };
    const t0 = match.player1.prompt.sentAt;

    await press('player1', t0 + 300);
    await press('player2', t0 + 350);
    await press('player1', t0 + 600);
    expect(match.player1.combo).toBe(2);
    expect(await press('player1', t0 + 900)).toMatchObject({
      kind: 'hit',
      update: { isCrit: true, damage: 3 },
    });
    expect(match.player2.hp).toBe(35);
    expect(match.player1.combo).toBe(0);

    await press('player2', t0 + 950);
    expect(match.player2.combo).toBe(2);
    await press('player2', t0 + 1300, true);
    expect(match.player2.combo).toBe(0);
    expect(match.player1.hp).toBe(38);
  });

  it('keeps one open challenge per creator', () => {
    const first = createChallenge();
    const second = createChallenge();
    expect(second.matchId).toBe(first.matchId);
    expect(service.listChallenges()).toHaveLength(1);
  });

  it('pulls an absent creator in and cancels if they never arrive', async () => {
    jest.useFakeTimers();
    const { matchId } = createChallenge();
    const toRoom = (service.server as unknown as { to: jest.Mock }).to;

    service.joinMatch(challenger, 's-duel-2', { matchId });
    service.startMatch(matchId);

    expect(matches.get(matchId)?.status).toBe('LOBBY');
    expect(toRoom).toHaveBeenCalledWith('user:p1');
    expect(roomEmit).toHaveBeenCalledWith('fight:opponent_joined', { matchId });
    expect(service.listChallenges()).toHaveLength(0);

    await jest.advanceTimersByTimeAsync(15_000);
    expect(matches.has(matchId)).toBe(false);
    expect(roomEmit).toHaveBeenCalledWith('fight:cancelled', {
      reason: 'opponent_left',
    });
    expect(repo.recordCancelled).toHaveBeenCalledTimes(1);
  });

  it('starts once the pulled-in creator joins, with no late cancel', async () => {
    jest.useFakeTimers();
    const { matchId } = createChallenge();
    service.joinMatch(challenger, 's-duel-2', { matchId });
    service.joinMatch(creator, 's-duel-1', { matchId });
    service.startMatch(matchId);
    expect(matches.get(matchId)?.status).toBe('FIGHTING');
    await jest.advanceTimersByTimeAsync(15_000);
    expect(matches.get(matchId)?.status).toBe('FIGHTING');
    expect(repo.recordCancelled).not.toHaveBeenCalled();
  });

  it('puts the challenge back on the board when the challenger leaves before the bell', async () => {
    const { matchId } = createChallenge();
    service.joinMatch(challenger, 's-duel-2', { matchId });
    expect(service.listChallenges()).toHaveLength(0);

    await service.handlePlayerDisconnect(challenger.userId, 's-duel-2');

    expect(service.listChallenges()).toEqual([
      expect.objectContaining({ id: matchId, creatorId: 'p1' }),
    ]);
    expect(serverEmit).toHaveBeenCalledWith(
      'fight:challenge_created',
      expect.objectContaining({ id: matchId }),
    );
    expect(matches.get(matchId)?.player2.id).toBe('');
  });

  it('rejects stale prompts, including a prompt after it was used', async () => {
    const { matchId, creatorSocket } = makeFight();
    const match = matches.get(matchId);
    if (!match) throw new Error('expected match');
    const oldPromptId = match.player1.prompt.promptId;
    await service.handleHit(
      creator.userId,
      creatorSocket.id,
      { matchId, promptId: oldPromptId, k: match.player1.prompt.key },
      1150,
    );
    const currentPrompt = match.player1.prompt;
    expect(currentPrompt.promptId).not.toBe(oldPromptId);
    const result = await service.handleHit(
      creator.userId,
      creatorSocket.id,
      { matchId, promptId: oldPromptId, k: currentPrompt.key },
      1300,
    );
    expect(result).toEqual({ kind: 'rejected', reason: 'stale_prompt' });
  });

  it('treats a hit before 120 ms as a miss and a hit at 120 ms as valid', async () => {
    const earlyFight = makeFight();
    const earlyPrompt = matches.get(earlyFight.matchId)?.player1.prompt;
    if (!earlyPrompt) throw new Error('expected prompt');
    expect(
      await service.handleHit(
        creator.userId,
        earlyFight.creatorSocket.id,
        {
          matchId: earlyFight.matchId,
          promptId: earlyPrompt.promptId,
          k: earlyPrompt.key,
        },
        earlyPrompt.sentAt + 119,
      ),
    ).toEqual({ kind: 'miss', stunMs: 400 });

    const validFight = makeFight();
    const validPrompt = matches.get(validFight.matchId)?.player1.prompt;
    if (!validPrompt) throw new Error('expected prompt');
    expect(
      await service.handleHit(
        creator.userId,
        validFight.creatorSocket.id,
        {
          matchId: validFight.matchId,
          promptId: validPrompt.promptId,
          k: validPrompt.key,
        },
        validPrompt.sentAt + 120,
      ),
    ).toMatchObject({ kind: 'hit' });
  });

  it('rejects a non-player, foreign socket, and stunned player', async () => {
    const { matchId, creatorSocket } = makeFight();
    const prompt = matches.get(matchId)?.player1.prompt;
    if (!prompt) throw new Error('expected prompt');
    const dto = { matchId, promptId: prompt.promptId, k: prompt.key };
    await expect(
      service.handleHit('other', creatorSocket.id, dto, 1200),
    ).resolves.toEqual({ kind: 'rejected', reason: 'not_player' });
    await expect(
      service.handleHit(creator.userId, 'foreign', dto, 1200),
    ).resolves.toEqual({ kind: 'rejected', reason: 'foreign_socket' });
    await service.handleHit(
      creator.userId,
      creatorSocket.id,
      { ...dto, k: '!' },
      1200,
    );
    await expect(
      service.handleHit(creator.userId, creatorSocket.id, dto, 1201),
    ).resolves.toEqual({ kind: 'rejected', reason: 'stunned' });
  });

  it('logs suspicious cadence once per player per match', async () => {
    const { matchId, creatorSocket } = makeFight();
    const match = matches.get(matchId);
    if (!match) throw new Error('expected match');
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();

    for (let index = 0; index < 13; index += 1) {
      const prompt = match.player1.prompt;
      await service.handleHit(
        creator.userId,
        creatorSocket.id,
        { matchId, promptId: prompt.promptId, k: prompt.key },
        prompt.sentAt + 200,
      );
    }

    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith({
      event: 'fight.suspicious_cadence',
      matchId,
      userId: creator.userId,
    });
  });

  it('starts only after both players join from their match sockets', () => {
    const { matchId } = createChallenge();
    service.joinMatch(challenger, 's2', { matchId });
    service.startMatch(matchId, 1000);
    expect(matches.get(matchId)?.status).toBe('LOBBY');

    service.joinMatch(creator, 's1-duel', { matchId });
    service.startMatch(matchId, 1000);
    expect(matches.get(matchId)?.status).toBe('FIGHTING');
  });

  it('keeps the creator lobby alive when they rejoin with a new socket', async () => {
    jest.useFakeTimers();
    const { matchId } = createChallenge();
    await service.handlePlayerDisconnect(creator.userId, 's-lobby');
    await jest.advanceTimersByTimeAsync(3_000);
    service.joinMatch(creator, 's-reconnected', { matchId });
    await jest.advanceTimersByTimeAsync(7_000);

    expect(matches.get(matchId)?.player1.socketId).toBe('s-reconnected');
    expect(service.getFightState(creator.userId, matchId)).toMatchObject({
      matchId,
      status: 'lobby',
    });
    expect(fetchSockets).not.toHaveBeenCalled();
  });

  it('removes a creator challenge after 10 seconds with no live namespace sockets', async () => {
    jest.useFakeTimers();
    const { matchId } = createChallenge();
    await service.handlePlayerDisconnect(creator.userId, 's-lobby');
    await jest.advanceTimersByTimeAsync(10_000);

    expect(service.getFightState(creator.userId, matchId)).toBeUndefined();
    expect(serverEmit).toHaveBeenCalledWith('fight:challenge_removed', {
      matchId,
    });
  });

  it('keeps a lobby challenge while another user socket is alive', async () => {
    jest.useFakeTimers();
    fetchSockets.mockResolvedValue([{ id: 's-other' }]);
    const { matchId } = createLobby();
    await service.handlePlayerDisconnect(creator.userId, 's-lobby');
    await jest.advanceTimersByTimeAsync(10_000);

    expect(service.getFightState(creator.userId, matchId)).toBeDefined();
  });

  it('rejects nonexistent matches and full lobbies', () => {
    expect(() =>
      service.joinMatch(creator, 's1', {
        matchId: '00000000-0000-4000-8000-000000000000',
      }),
    ).toThrow('match not found. it got cooked.');
    const { matchId } = createLobby();
    service.joinMatch(challenger, 's2', { matchId });
    expect(() =>
      service.joinMatch(
        { userId: 'p3', username: 'three', role: 'user' },
        's3',
        { matchId },
      ),
    ).toThrow('fight is full');
  });

  it('returns the creator as the challenger opponent and rage quits on fight disconnect', async () => {
    const { matchId } = createLobby();
    const state = service.joinMatch(challenger, 's2', { matchId });
    expect(state).toMatchObject({
      role: 'challenger',
      opponent: { id: creator.userId, username: creator.username },
    });
    service.startMatch(matchId, 1000);

    await service.handlePlayerDisconnect(challenger.userId, 's2');

    expect(roomEmit).toHaveBeenCalledWith(
      'fight:rage_quit',
      expect.objectContaining({ leaverId: challenger.userId }),
    );
  });

  it('reports settlement failure to the match and removes the match', async () => {
    const { matchId, creatorSocket } = makeFight();
    const match = matches.get(matchId);
    if (!match) throw new Error('expected match');
    match.player2.hp = 1;
    repo.settle.mockRejectedValue(new Error('database unavailable'));
    const prompt = match.player1.prompt;

    const result = await service.handleHit(
      creator.userId,
      creatorSocket.id,
      { matchId, promptId: prompt.promptId, k: prompt.key },
      prompt.sentAt + 120,
    );

    expect(result).toEqual({ kind: 'settlement_failed' });
    expect(roomEmit).toHaveBeenCalledWith('fight:error', {
      message: 'the soap cartel crashed. result not saved, try again.',
    });
    expect(matches.has(matchId)).toBe(false);
    expect(roomEmit).not.toHaveBeenCalledWith(
      'fight:game_over',
      expect.anything(),
    );
  });
});
