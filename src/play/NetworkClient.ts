import type {
  JoinedMessage,
  NetPlayer,
  NetPlayerState,
  RoomWorldPayload,
  ServerMessage,
  ClientMessage,
} from './protocol';

interface NetworkHandlers {
  onPlayerJoined: (player: NetPlayer) => void;
  onPlayerLeft: (id: string) => void;
  onPlayerMoved: (id: string, state: NetPlayerState) => void;
  onPlayerScale: (id: string, scale: number) => void;
  onRoomStarted: (world: RoomWorldPayload) => void;
  onRoomClosed: (reason: string) => void;
  onError: (message: string) => void;
  onDisconnected: () => void;
  onLatency: (ms: number) => void;
}

export class NetworkClient {
  private readonly handlers: NetworkHandlers;
  private ws: WebSocket | null = null;
  private connectPromise: Promise<void> | null = null;
  private connectResolve: (() => void) | null = null;
  private connectReject: ((error: Error) => void) | null = null;
  private connectTimer = 0;
  private pingTimer = 0;
  private pending: {
    resolve: (message: JoinedMessage) => void;
    reject: (error: Error) => void;
    timer: number;
  } | null = null;
  private startPending: {
    resolve: () => void;
    reject: (error: Error) => void;
    timer: number;
  } | null = null;
  private intentionalClose = false;
  private closedByServer = false;
  private opened = false;
  latency = 0;

  constructor(handlers: NetworkHandlers) {
    this.handlers = handlers;
  }

  get connected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  async connect(): Promise<void> {
    if (this.connected) return;
    if (this.connectPromise) return this.connectPromise;

    this.intentionalClose = false;
    this.closedByServer = false;

    this.connectPromise = new Promise<void>((resolve, reject) => {
      this.connectResolve = resolve;
      this.connectReject = reject;
    });

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.connectPromise = null;
      throw new Error('WebSocket indisponível neste navegador.');
    }
    this.ws = socket;

    this.connectTimer = window.setTimeout(() => {
      if (socket.readyState !== WebSocket.OPEN) {
        socket.close();
        this.failConnect(new Error('O servidor de salas demorou para responder.'));
      }
    }, 10000);

    socket.addEventListener('open', () => {
      window.clearTimeout(this.connectTimer);
      this.opened = true;
      this.connectResolve?.();
      this.connectResolve = null;
      this.connectReject = null;
      this.startPing();
    });

    socket.addEventListener('message', (event) => {
      this.handleMessage(event.data);
    });

    socket.addEventListener('error', () => {
      if (!this.connected) {
        this.failConnect(new Error('Não foi possível conectar ao servidor de salas.'));
      }
    });

    socket.addEventListener('close', () => {
      window.clearTimeout(this.connectTimer);
      const wasOpen = this.opened;
      this.opened = false;
      this.stopPing();
      this.connectPromise = null;
      this.ws = null;
      this.rejectPending(new Error('A conexão com a sala foi encerrada.'));
      this.rejectStartPending(new Error('A conexão com a sala foi encerrada.'));
      if (!wasOpen && this.connectReject) {
        this.failConnect(new Error('Não foi possível conectar ao servidor de salas.'));
        return;
      }
      if (wasOpen && !this.intentionalClose && !this.closedByServer) {
        this.handlers.onDisconnected();
      }
    });

    return this.connectPromise;
  }

  async createRoom(name: string, avatar: string): Promise<JoinedMessage> {
    await this.connect();
    return this.request({ type: 'create', name, avatar });
  }

  async joinRoom(code: string, name: string, avatar: string): Promise<JoinedMessage> {
    await this.connect();
    return this.request({ type: 'join', code, name, avatar });
  }

  setPlayerScale(playerId: string, scale: number): void {
    if (!this.connected) return;
    this.send({ type: 'set-scale', playerId, scale });
  }

  startGame(world: RoomWorldPayload): Promise<void> {
    if (!this.connected) {
      return Promise.reject(new Error('Sem conexão com o servidor de salas.'));
    }
    if (this.startPending) {
      return Promise.reject(new Error('A partida já está sendo iniciada.'));
    }

    this.send({ type: 'start', world });

    return new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.startPending = null;
        reject(new Error('A partida demorou demais para começar.'));
      }, 30000);
      this.startPending = { resolve, reject, timer };
    });
  }

  pingNow(): void {
    if (this.connected) this.send({ type: 'ping', t: Date.now() });
  }

  sendState(state: NetPlayerState): void {
    if (!this.connected) return;
    this.send({
      type: 'move',
      state: {
        x: round(state.x),
        y: round(state.y),
        z: round(state.z),
        yaw: round(state.yaw),
        moving: state.moving,
        running: state.running,
      },
    });
  }

  leave(): void {
    if (this.connected) this.send({ type: 'leave' });
    this.intentionalClose = true;
    this.stopPing();
    this.rejectPending(new Error('Você saiu da sala.'));
    this.rejectStartPending(new Error('Você saiu da sala.'));
    this.ws?.close(1000, 'leave');
    this.ws = null;
    this.connectPromise = null;
  }

  dispose(): void {
    this.intentionalClose = true;
    this.stopPing();
    this.rejectPending(new Error('Sessão encerrada.'));
    this.rejectStartPending(new Error('Sessão encerrada.'));
    if (this.ws) {
      this.ws.close(1000, 'dispose');
      this.ws = null;
    }
    this.connectPromise = null;
  }

  private request(message: ClientMessage): Promise<JoinedMessage> {
    if (this.pending) {
      return Promise.reject(new Error('Já existe uma conexão em andamento.'));
    }
    if (!this.connected) {
      return Promise.reject(new Error('Sem conexão com o servidor de salas.'));
    }

    this.send(message);

    return new Promise<JoinedMessage>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending = null;
        reject(new Error('A sala demorou demais para responder.'));
      }, 15000);
      this.pending = { resolve, reject, timer };
    });
  }

  private send(message: ClientMessage): void {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
    }
  }

  private handleMessage(raw: unknown): void {
    if (typeof raw !== 'string') return;
    let message: ServerMessage;
    try {
      message = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }

    switch (message.type) {
      case 'joined':
        if (this.pending) {
          window.clearTimeout(this.pending.timer);
          const pending = this.pending;
          this.pending = null;
          pending.resolve(message);
        }
        break;
      case 'start-ack':
        if (this.startPending) {
          window.clearTimeout(this.startPending.timer);
          const pending = this.startPending;
          this.startPending = null;
          pending.resolve();
        }
        break;
      case 'room-started':
        this.handlers.onRoomStarted(message.world);
        break;
      case 'player-joined':
        this.handlers.onPlayerJoined(message.player);
        break;
      case 'player-left':
        this.handlers.onPlayerLeft(message.id);
        break;
      case 'player-moved':
        this.handlers.onPlayerMoved(message.id, message.state);
        break;
      case 'player-scale':
        this.handlers.onPlayerScale(message.id, message.scale);
        break;
      case 'room-closed':
        this.closedByServer = true;
        this.handlers.onRoomClosed(message.reason);
        break;
      case 'error':
        if (this.startPending) {
          window.clearTimeout(this.startPending.timer);
          const pending = this.startPending;
          this.startPending = null;
          pending.reject(new Error(message.message));
        } else if (this.pending) {
          window.clearTimeout(this.pending.timer);
          const pending = this.pending;
          this.pending = null;
          pending.reject(new Error(message.message));
        } else {
          this.handlers.onError(message.message);
        }
        break;
      case 'pong': {
        const latency = Math.max(0, Date.now() - message.t);
        this.latency = latency;
        this.handlers.onLatency(latency);
        break;
      }
      default:
        break;
    }
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = window.setInterval(() => {
      if (this.connected) this.send({ type: 'ping', t: Date.now() });
    }, 4000);
    if (this.connected) this.send({ type: 'ping', t: Date.now() });
  }

  private stopPing(): void {
    if (this.pingTimer) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = 0;
    }
  }

  private rejectPending(error: Error): void {
    if (!this.pending) return;
    window.clearTimeout(this.pending.timer);
    this.pending.reject(error);
    this.pending = null;
  }

  private rejectStartPending(error: Error): void {
    if (!this.startPending) return;
    window.clearTimeout(this.startPending.timer);
    this.startPending.reject(error);
    this.startPending = null;
  }

  private failConnect(error: Error): void {
    window.clearTimeout(this.connectTimer);
    this.connectReject?.(error);
    this.connectResolve = null;
    this.connectReject = null;
    this.connectPromise = null;
    this.ws?.close();
    this.ws = null;
  }
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
