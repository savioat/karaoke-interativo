import type { Server as HttpsServer } from 'node:https';
import type { Server as HttpServer } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { ConnectedMobileMic, RoomStateSnapshot, WsMessage } from '../../../shared/types.js';
import type { QueueManager } from './queueManager.js';
import type { KaraokeDatabase } from './database.js';

interface ClientMeta {
  ws: WebSocket;
  role: 'host' | 'mobile';
  peerId: string;
  userId: string | null;
  userName: string;
  connectedAt: string;
  latencyMs: number;
  micActive: boolean;
}

export class RealtimeHub {
  private readonly wss: WebSocketServer;
  private readonly clients = new Map<string, ClientMeta>();

  constructor(
    server: HttpsServer | HttpServer,
    private readonly queueManager: QueueManager,
    private readonly db: KaraokeDatabase,
  ) {
    this.wss = new WebSocketServer({ server, path: '/ws' });
    this.wss.on('connection', (ws) => this.handleConnection(ws));
  }

  private handleConnection(ws: WebSocket): void {
    let registeredPeerId: string | null = null;

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as WsMessage;
        if (msg.type === 'register') {
          registeredPeerId = msg.peerId;
          this.clients.set(msg.peerId, {
            ws,
            role: msg.role,
            peerId: msg.peerId,
            userId: msg.userId ?? null,
            userName: msg.userName ?? (msg.role === 'host' ? 'Computador' : 'Smartphone'),
            connectedAt: new Date().toISOString(),
            latencyMs: 60,
            micActive: false,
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
        }
      } catch {
        // Ignora mensagem invalida
      }
    });

    ws.on('close', () => {
      if (registeredPeerId) {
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

  public getRoomState(): RoomStateSnapshot {
    return {
      currentItem: this.queueManager.getCurrentItem(),
      queue: this.queueManager.getQueue(),
      nextUpUserId: this.queueManager.getNextUpUserId(),
      isPlaying: this.queueManager.getIsPlaying(),
      connectedMics: this.getConnectedMics(),
      ranking: this.db.getRanking(),
      activeChampionship: this.db.getActiveChampionship(),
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
    this.wss.close();
  }
}
