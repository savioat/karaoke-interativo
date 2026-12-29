import type { Server as HttpsServer } from 'node:https';
import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  AudienceVoteSummary,
  ConnectedMobileMic,
  RoomStateSnapshot,
  WsMessage,
} from '../../../shared/types.js';
import type { QueueManager } from './queueManager.js';
import type { KaraokeDatabase } from './database.js';

interface ClientMeta {
  ws: WebSocket;
  role: 'host' | 'mobile' | 'tv';
  peerId: string;
  userId: string | null;
  userName: string;
  connectedAt: string;
  latencyMs: number;
  micActive: boolean;
}

const HEARTBEAT_INTERVAL_MS = 15_000;

export class RealtimeHub {
  private readonly wss: WebSocketServer;
  private readonly clients = new Map<string, ClientMeta>();
  private audienceVotes: AudienceVoteSummary | null = null;
  private readonly aliveSockets = new WeakSet<WebSocket>();
  private readonly heartbeatTimer: NodeJS.Timeout;

  constructor(
    server: HttpsServer | HttpServer,
    private readonly queueManager: QueueManager,
    private readonly db: KaraokeDatabase,
  ) {
    this.wss = new WebSocketServer({ server, path: '/ws' });
    this.wss.on('connection', (ws) => this.handleConnection(ws));

    // Heartbeat: celulares que bloqueiam a tela ou saem do Wi-Fi nao enviam "close".
    // Sem isso o microfone continuaria listado como conectado indefinidamente.
    this.heartbeatTimer = setInterval(() => {
      for (const ws of this.wss.clients) {
        if (!this.aliveSockets.has(ws)) {
          ws.terminate();
          continue;
        }
        this.aliveSockets.delete(ws);
        try {
          ws.ping();
        } catch {
          ws.terminate();
        }
      }
    }, HEARTBEAT_INTERVAL_MS);
    this.heartbeatTimer.unref?.();
  }

  private handleConnection(ws: WebSocket): void {
    let registeredPeerId: string | null = null;

    this.aliveSockets.add(ws);
    ws.on('pong', () => this.aliveSockets.add(ws));
    ws.on('error', () => {
      // Erros de socket (ex.: reset de conexao) resultam em "close"; evita excecao nao tratada
    });

    ws.on('message', (raw) => {
      this.aliveSockets.add(ws);
      try {
        const msg = JSON.parse(raw.toString()) as WsMessage;
        if (msg.type === 'register') {
          registeredPeerId = msg.peerId;
          const previous = this.clients.get(msg.peerId);
          if (previous && previous.ws !== ws) {
            // Reconexao do mesmo aparelho: o socket antigo esta morto ou prestes a fechar
            previous.ws.terminate();
          }
          this.clients.set(msg.peerId, {
            ws,
            role: msg.role,
            peerId: msg.peerId,
            userId: msg.userId ?? null,
            userName: msg.userName ?? (msg.role === 'host' ? 'Computador' : 'Smartphone'),
            // Re-registro (troca de perfil ou reconexao) preserva o estado do microfone
            connectedAt: previous?.connectedAt ?? new Date().toISOString(),
            latencyMs: previous?.latencyMs ?? 60,
            micActive: previous?.micActive ?? false,
          });
          this.broadcastRoomState();
          return;
        }

        if (msg.type === 'mobile:mic-status') {
          const client = this.clients.get(msg.payload.peerId);
          if (client) {
            client.micActive = msg.payload.micActive;
            if (msg.payload.latencyMs !== undefined) client.latencyMs = msg.payload.latencyMs;
            if (msg.payload.userId !== undefined) client.userId = msg.payload.userId;
            if (msg.payload.userName !== undefined) client.userName = msg.payload.userName;
            this.broadcastRoomState();
          }
          return;
        }

        if (msg.type === 'rtc:ping') {
          this.sendToPeer(msg.from, {
            type: 'rtc:pong',
            to: msg.from,
            sentAt: msg.sentAt,
            serverTime: Date.now(),
          });
          return;
        }

        // Roteamento de sinalizacao WebRTC (smartphone <-> host)
        if (msg.type === 'rtc:offer' || msg.type === 'rtc:answer' || msg.type === 'rtc:ice') {
          if (msg.to === 'host') {
            for (const client of this.clients.values()) {
              if (client.role === 'host') {
                this.safeSend(client.ws, msg);
              }
            }
          } else {
            this.sendToPeer(msg.to, msg);
          }
          return;
        }

        if (msg.type === 'playback:sync') {
          this.queueManager.setPlaying(msg.payload.isPlaying);
          this.broadcast(msg);
          this.broadcastRoomState();
          return;
        }

        if (msg.type === 'stage:reaction' || msg.type === 'tv:pitch' || msg.type === 'tv:score-modal') {
          this.broadcast(msg);
          return;
        }
      } catch {
        // Ignora mensagem invalida
      }
    });

    ws.on('close', () => {
      // So remove se este socket ainda for o dono do registro: numa reconexao rapida o novo
      // socket registra o mesmo peerId antes do "close" do antigo chegar.
      if (registeredPeerId && this.clients.get(registeredPeerId)?.ws === ws) {
        this.clients.delete(registeredPeerId);
        this.broadcastRoomState();
      }
    });
  }

  private safeSend(ws: WebSocket, message: WsMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message));
    }
  }

  private sendToPeer(peerId: string, message: WsMessage): void {
    const client = this.clients.get(peerId);
    if (client) {
      this.safeSend(client.ws, message);
    }
  }

  public sendToHosts(message: WsMessage): void {
    for (const client of this.clients.values()) {
      if (client.role === 'host') {
        this.safeSend(client.ws, message);
      }
    }
  }

  public broadcast(message: WsMessage): void {
    for (const client of this.clients.values()) {
      this.safeSend(client.ws, message);
    }
  }

  public getConnectedMics(): ConnectedMobileMic[] {
    return Array.from(this.clients.values())
      .filter((c) => c.role === 'mobile')
      .map((c) => ({
        peerId: c.peerId,
        userId: c.userId,
        userName: c.userName,
        connectedAt: c.connectedAt,
        latencyMs: c.latencyMs,
        micActive: c.micActive,
      }));
  }

  public recordAudienceVote(queueItemId: string, voterKey: string, score: number): AudienceVoteSummary {
    const clamped = Math.max(0, Math.min(100, Math.round(score)));
    if (!this.audienceVotes || this.audienceVotes.queueItemId !== queueItemId) {
      this.audienceVotes = {
        queueItemId,
        voteCount: 0,
        avgScore: 0,
        votesByVoter: {},
      };
    }
    this.audienceVotes.votesByVoter[voterKey] = clamped;
    const values = Object.values(this.audienceVotes.votesByVoter);
    this.audienceVotes.voteCount = values.length;
    this.audienceVotes.avgScore =
      values.length > 0
        ? Math.round((values.reduce((acc, v) => acc + v, 0) / values.length) * 10) / 10
        : 0;

    this.broadcast({ type: 'audience:votes', payload: this.audienceVotes });
    return this.audienceVotes;
  }

  public clearAudienceVotes(): void {
    this.audienceVotes = null;
  }

  public getAudienceVotes(): AudienceVoteSummary | null {
    const cur = this.queueManager.getCurrentItem();
    if (!cur || !this.audienceVotes || this.audienceVotes.queueItemId !== cur.id) {
      return null;
    }
    return this.audienceVotes;
  }

  public getRoomState(): RoomStateSnapshot {
    return {
      currentItem: this.queueManager.getCurrentItem(),
      queue: this.queueManager.getQueue(),
      nextUpUserId: this.queueManager.getNextUpUserId(),
      isPlaying: this.queueManager.getIsPlaying(),
      connectedMics: this.getConnectedMics(),
      ranking: this.db.getRanking(),
      activeChampionship: this.db.getActiveChampionship(),
      audienceVotes: this.getAudienceVotes(),
    };
  }

  public broadcastRoomState(): void {
    this.broadcast({
      type: 'room:state',
      payload: this.getRoomState(),
    });
  }

  public notifyTurnAlerts(): void {
    const current = this.queueManager.getCurrentItem();
    if (current) {
      this.broadcast({
        type: 'turn:alert',
        payload: {
          userId: current.userId,
          userName: current.userName,
          songTitle: current.title,
          position: 0,
          isNow: true,
        },
      });
      if (current.duetUserId && current.duetUserName) {
        this.broadcast({
          type: 'turn:alert',
          payload: {
            userId: current.duetUserId,
            userName: current.duetUserName,
            songTitle: `${current.title} (Dueto com ${current.userName})`,
            position: 0,
            isNow: true,
          },
        });
      }
    }

    const next = this.queueManager.getQueue()[0];
    if (next) {
      this.broadcast({
        type: 'turn:alert',
        payload: {
          userId: next.userId,
          userName: next.userName,
          songTitle: next.title,
          position: 1,
          isNow: false,
        },
      });
      if (next.duetUserId && next.duetUserName) {
        this.broadcast({
          type: 'turn:alert',
          payload: {
            userId: next.duetUserId,
            userName: next.duetUserName,
            songTitle: `${next.title} (Dueto com ${next.userName})`,
            position: 1,
            isNow: false,
          },
        });
      }
    }
  }

  public close(): void {
    clearInterval(this.heartbeatTimer);
    for (const ws of this.wss.clients) {
      ws.terminate();
    }
    this.wss.close();
  }
}
