import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startKaraokeServer, type ServerInstance } from '../server/src/index.js';
import type { RoomStateSnapshot, WsMessage } from '../shared/types.js';

interface TestClient {
  ws: WebSocket;
  messages: WsMessage[];
  waitFor: <T extends WsMessage['type']>(
    type: T,
    predicate?: (msg: Extract<WsMessage, { type: T }>) => boolean,
  ) => Promise<Extract<WsMessage, { type: T }>>;
  send: (msg: WsMessage) => void;
  close: () => Promise<void>;
}

async function connectClient(port: number): Promise<TestClient> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const messages: WsMessage[] = [];
  const waiters = new Set<(msg: WsMessage) => void>();
  ws.on('message', (raw) => {
    const msg = JSON.parse(raw.toString()) as WsMessage;
    messages.push(msg);
    waiters.forEach((w) => w(msg));
  });
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });

  return {
    ws,
    messages,
    send: (msg) => ws.send(JSON.stringify(msg)),
    waitFor: (type, predicate) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          waiters.delete(check);
          reject(new Error(`Timeout aguardando mensagem ${type}`));
        }, 3000);
        const check = (msg: WsMessage) => {
          if (msg.type !== type) return;
          const typed = msg as Extract<WsMessage, { type: typeof type }>;
          if (predicate && !predicate(typed)) return;
          clearTimeout(timer);
          waiters.delete(check);
          resolve(typed);
        };
        waiters.add(check);
      }),
    close: () =>
      new Promise<void>((resolve) => {
        if (ws.readyState === WebSocket.CLOSED) {
          resolve();
          return;
        }
        ws.once('close', () => resolve());
        ws.close();
      }),
  };
}

const micsOf = (state: RoomStateSnapshot) => state.connectedMics.map((m) => m.peerId);

describe('Hub em tempo real: estabilidade do microfone do smartphone', () => {
  let srv: ServerInstance | null = null;

  afterEach(async () => {
    await srv?.close();
    srv = null;
  });

  const start = async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'karaoke-ws-test-'));
    srv = await startKaraokeServer({
      port: 0,
      useHttps: false,
      dbPath: path.join(dir, 'test.sqlite'),
      catalogDir: path.join(dir, 'catalog'),
    });
    return srv.port;
  };

  it('mantém o celular registrado quando o socket antigo fecha depois da reconexão', async () => {
    const port = await start();
    const host = await connectClient(port);
    host.send({ type: 'register', role: 'host', peerId: 'host-1' });

    const first = await connectClient(port);
    first.send({ type: 'register', role: 'mobile', peerId: 'mobile-1', userName: 'Ana' });
    await host.waitFor('room:state', (m) => micsOf(m.payload).includes('mobile-1'));

    // Reconexão: o novo socket registra o mesmo peerId antes de o antigo terminar de fechar
    const second = await connectClient(port);
    second.send({ type: 'register', role: 'mobile', peerId: 'mobile-1', userName: 'Ana' });
    await first.close();
    await new Promise((r) => setTimeout(r, 150));

    // A sinalização enviada pelo host ainda precisa chegar ao celular reconectado
    const answer = second.waitFor('rtc:answer');
    host.send({ type: 'rtc:answer', from: 'host-1', to: 'mobile-1', sdp: {}, negId: 'n1' });
    expect((await answer).negId).toBe('n1');

    const res = await fetch(`http://127.0.0.1:${port}/api/room`);
    const state = (await res.json()) as RoomStateSnapshot;
    expect(micsOf(state)).toEqual(['mobile-1']);

    await Promise.all([host.close(), second.close()]);
  });

  it('preserva o estado do microfone quando o celular troca de perfil (re-registro)', async () => {
    const port = await start();
    const host = await connectClient(port);
    host.send({ type: 'register', role: 'host', peerId: 'host-1' });

    const mobile = await connectClient(port);
    mobile.send({ type: 'register', role: 'mobile', peerId: 'mobile-2', userName: 'Ana' });
    mobile.send({
      type: 'mobile:mic-status',
      payload: { peerId: 'mobile-2', micActive: true, latencyMs: 31 },
    });
    await host.waitFor('room:state', (m) =>
      m.payload.connectedMics.some((c) => c.peerId === 'mobile-2' && c.micActive),
    );

    mobile.send({ type: 'register', role: 'mobile', peerId: 'mobile-2', userName: 'Bia' });
    const after = await host.waitFor('room:state', (m) =>
      m.payload.connectedMics.some((c) => c.peerId === 'mobile-2' && c.userName === 'Bia'),
    );
    const mic = after.payload.connectedMics.find((c) => c.peerId === 'mobile-2');
    expect(mic?.micActive).toBe(true);
    expect(mic?.latencyMs).toBe(31);

    await Promise.all([host.close(), mobile.close()]);
  });

  it('encaminha oferta e candidatos com negId do celular para o host e remove o celular ao sair', async () => {
    const port = await start();
    const host = await connectClient(port);
    host.send({ type: 'register', role: 'host', peerId: 'host-1' });
    const mobile = await connectClient(port);
    mobile.send({ type: 'register', role: 'mobile', peerId: 'mobile-3' });
    await host.waitFor('room:state', (m) => micsOf(m.payload).includes('mobile-3'));

    const offer = host.waitFor('rtc:offer');
    const ice = host.waitFor('rtc:ice');
    mobile.send({ type: 'rtc:offer', from: 'mobile-3', to: 'host', sdp: {}, negId: 'abc' });
    mobile.send({ type: 'rtc:ice', from: 'mobile-3', to: 'host', candidate: {}, negId: 'abc' });
    expect((await offer).negId).toBe('abc');
    expect((await ice).negId).toBe('abc');

    const gone = host.waitFor('room:state', (m) => !micsOf(m.payload).includes('mobile-3'));
    await mobile.close();
    await gone;

    await host.close();
  });
});
