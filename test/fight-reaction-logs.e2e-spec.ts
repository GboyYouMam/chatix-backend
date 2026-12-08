import { INestApplication } from '@nestjs/common';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import request from 'supertest';
import { createTestApp, makeAdmin, registerAndLogin } from './utils/test-app';

type TestApp = Awaited<ReturnType<typeof createTestApp>>;
type Prompt = { promptId: string; key: string };
type Prompts = Record<string, Prompt>;
type Update = { prompts: Prompts; hp: Record<string, number> };

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const once = <T>(socket: Socket, event: string) =>
  new Promise<T>((resolve) => socket.once(event, resolve));

describe('fight reaction logs (e2e)', () => {
  let ctx: TestApp;
  let app: INestApplication;
  let baseUrl: string;
  const sockets: Socket[] = [];

  const connect = async (token: string) => {
    const socket = io(`${baseUrl}/fight-club`, {
      auth: { token },
      transports: ['websocket'],
      reconnection: false,
    });
    sockets.push(socket);
    await once(socket, 'connect');
    return socket;
  };

  beforeAll(async () => {
    ctx = await createTestApp();
    app = ctx.app;
    await app.listen(0);
    const { port } = (app.getHttpServer() as Server).address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  beforeEach(() => ctx.reset());
  afterEach(() => sockets.splice(0).forEach((socket) => socket.disconnect()));
  afterAll(() => ctx.close());

  it('logs a duel with separate prompt streams and exports it to admins', async () => {
    const one = await registerAndLogin(app, 'duel_one', 'StrongPass1!');
    const two = await registerAndLogin(app, 'duel_two', 'StrongPass1!');
    const admin = await registerAndLogin(app, 'duel_admin', 'StrongPass1!');
    await makeAdmin(ctx.db, admin.userId);
    const s1 = await connect(one.token);
    const s2 = await connect(two.token);

    const created = once<{ id: string }>(s1, 'fight:challenge_created');
    s1.emit('fight:create', {
      title: 'thesis',
      stakeType: 'aura',
      stakeAmount: 5,
    });
    const matchId = (await created).id;
    const started = once<{ prompts: Prompts }>(s1, 'fight:start');
    s1.emit('fight:join', { matchId });
    await once(s1, 'fight:state');
    s2.emit('fight:join', { matchId });
    const { prompts } = await started;
    expect(prompts[one.userId].promptId).not.toBe(prompts[two.userId].promptId);

    // Player two misses: a short stun, and their prompt stays theirs.
    await wait(160);
    const stun = once<{ stunDuration: number }>(s2, 'fight:stun');
    s2.emit('fight:hit', {
      matchId,
      promptId: prompts[two.userId].promptId,
      k: prompts[two.userId].key === 'A' ? 'B' : 'A',
      src: 'touch',
      rt: 150,
    });
    expect((await stun).stunDuration).toBe(400);

    // Player one hits until the knockout, always on their own prompt.
    const gameOver = once<{ winnerId: string }>(s1, 'fight:game_over');
    let mine = prompts[one.userId];
    let hits = 0;
    for (;;) {
      await wait(160);
      const update = once<Update>(s1, 'fight:update');
      s1.emit('fight:hit', {
        matchId,
        promptId: mine.promptId,
        k: mine.key.toLowerCase(),
        src: 'key',
        rt: 140,
      });
      const next = await update;
      hits += 1;
      expect(next.prompts[two.userId]).toEqual(prompts[two.userId]);
      expect(next.prompts[one.userId].promptId).not.toBe(mine.promptId);
      mine = next.prompts[one.userId];
      if (next.hp[two.userId] === 0) break;
    }
    expect((await gameOver).winnerId).toBe(one.userId);

    const adminGet = (path: string) =>
      request(app.getHttpServer())
        .get(path)
        .set('Authorization', `Bearer ${admin.token}`);
    let matches: { matchId: string; presses: number; players: string[] }[] = [];
    for (let attempt = 0; attempt < 40 && matches.length === 0; attempt += 1) {
      await wait(50);
      matches = (await adminGet('/admin/fight-logs/matches').expect(200))
        .body as typeof matches;
    }
    expect(matches).toEqual([
      expect.objectContaining({
        matchId,
        presses: hits + 1,
        hits,
        players: ['duel_one', 'duel_two'],
      }),
    ]);

    const csv = await adminGet(
      `/admin/fight-logs/export.csv?matchId=${matchId}`,
    ).expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.headers['content-disposition']).toContain('attachment');
    const lines = csv.text.trimEnd().split('\r\n');
    expect(lines).toHaveLength(hits + 2);
    const header = lines[0].split(',');
    const rows = lines
      .slice(1)
      .map((line) =>
        Object.fromEntries(line.split(',').map((cell, i) => [header[i], cell])),
      );
    expect(rows[0]).toMatchObject({
      user_id: two.userId,
      result: 'wrong_key',
      input: 'touch',
      client_reaction_ms: '150',
      hp_self: '40',
      stake_type: 'aura',
      stake_amount: '5',
    });
    expect(rows[1]).toMatchObject({
      user_id: one.userId,
      result: 'hit',
      input: 'key',
      prompt_index: '1',
      attempt: '1',
      hp_enemy: '40',
    });
    expect(Number(rows[1].reaction_ms)).toBeGreaterThanOrEqual(120);
    expect(rows.at(-1)?.prompt_index).toBe(String(hits));

    const symbols = await adminGet(
      '/admin/fight-logs/summary.csv?by=symbol&excel=true',
    ).expect(200);
    expect(symbols.text.startsWith('﻿prompt_key;presses;hits;')).toBe(true);
    const players = await adminGet(
      '/admin/fight-logs/summary.csv?by=player',
    ).expect(200);
    const playerLines = players.text.trimEnd().split('\r\n');
    expect(playerLines).toHaveLength(3);
    expect(
      playerLines.some((line) =>
        line.includes(`${one.userId},key,aura,5,${hits},${hits},0,0,100,`),
      ),
    ).toBe(true);

    await adminGet('/admin/fight-logs/summary.csv?by=nope').expect(400);
    await adminGet('/admin/fight-logs/export.csv?matchId=nope').expect(400);
    await request(app.getHttpServer())
      .get('/admin/fight-logs/export.csv')
      .set('Authorization', `Bearer ${one.token}`)
      .expect(403);
    await request(app.getHttpServer())
      .get('/admin/fight-logs/matches')
      .expect(401);
  }, 30_000);
});
