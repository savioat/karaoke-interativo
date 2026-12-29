import type { WsMessage } from '../../../shared/types';

type MessageListener = (msg: WsMessage) => void;

export class KaraokeWsClient {
  private ws: WebSocket | null = null;
  private reconnectTimer: number | null = null;
  private closedManually = false;
  private listeners = new Set<MessageListener>();
  private connectionListeners = new Set<(connected: boolean) => void>();

  constructor(
    private readonly role: 'host' | 'mobile' | 'tv',
    public readonly peerId: string,
    private userInfo: { userId?: string; userName?: string } = {},
  ) {}

  public updateUserInfo(info: { userId?: string; userName?: string }): void {
    this.userInfo = info;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.send({
        type: 'register',
        role: this.role,
        peerId: this.peerId,
        userId: this.userInfo.userId,
        userName: this.userInfo.userName,
      });
    }
  }

  public connect(): void {
    this.closedManually = false;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      if (this.ws !== ws) return;
      // Registra antes de avisar os ouvintes, para o servidor ja conhecer este peer
      this.send({
        type: 'register',
        role: this.role,
        peerId: this.peerId,
        userId: this.userInfo.userId,
        userName: this.userInfo.userName,
      });
      this.connectionListeners.forEach((cb) => cb(true));
    };

    ws.onmessage = (event) => {
      if (this.ws !== ws) return;
      try {
        const msg = JSON.parse(String(event.data)) as WsMessage;
        this.listeners.forEach((cb) => cb(msg));
      } catch {
        // Ignora payload malformado
      }
    };

    ws.onclose = () => {
      // Um socket antigo (ja substituido) nao pode derrubar nem reagendar a conexao atual
      if (this.ws !== ws) return;
      this.ws = null;
      this.connectionListeners.forEach((cb) => cb(false));
      if (!this.closedManually) {
        this.reconnectTimer = window.setTimeout(() => this.connect(), 1800);
      }
    };

    ws.onerror = () => {
      ws.close();
    };
  }

  /**
   * Descarta o socket atual e abre outro imediatamente. Usado quando o socket parece
   * "zumbi" (celular voltou do bloqueio de tela e a conexao TCP morreu sem evento close).
   */
  public reconnectNow(): void {
    if (this.closedManually) return;
    const old = this.ws;
    this.ws = null;
    if (old) {
      this.connectionListeners.forEach((cb) => cb(false));
      try {
        old.close();
      } catch {
        // Socket ja encerrado
      }
    }
    this.connect();
  }

  public isOpen(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public send(msg: WsMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  public onMessage(listener: MessageListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public onConnectionChange(listener: (connected: boolean) => void): () => void {
    this.connectionListeners.add(listener);
    return () => this.connectionListeners.delete(listener);
  }

  public close(): void {
    this.closedManually = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const ws = this.ws;
    this.ws = null;
    ws?.close();
  }
}
