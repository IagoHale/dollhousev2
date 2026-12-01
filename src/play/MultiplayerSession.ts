import * as THREE from 'three';
import { NetworkClient } from './NetworkClient';
import { CollisionWorld } from './CollisionWorld';
import { RapierCharacter } from './RapierCharacter';
import { SpritePed } from './SpritePed';
import { PED_SCALE } from './pedScale';
import type { CollisionCut } from '../types';
import type {
  JoinedMessage,
  NetPlayer,
  NetPlayerState,
  RoomState,
  RoomWorldPayload,
} from './protocol';

interface SessionConfig {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  dom: HTMLCanvasElement;
  callbacks: SessionCallbacks;
}

interface SessionCallbacks {
  onToast: (message: string, tone?: 'info' | 'error' | 'success') => void;
  onRequestExit: () => void;
  onEnded: (reason: string) => void;
  onPlayersChanged: (players: NetPlayer[], youId: string) => void;
  onRoomStarted: (world: RoomWorldPayload) => void;
}

interface RemoteEntry {
  avatar: SpritePed;
  target: THREE.Vector3;
  targetYaw: number;
  moving: boolean;
  running: boolean;
}

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Elemento #${id} não encontrado`);
  return element as T;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function dampAngle(current: number, target: number, lambda: number, delta: number): number {
  const diff = Math.atan2(Math.sin(target - current), Math.cos(target - current));
  return current + diff * (1 - Math.exp(-lambda * delta));
}

/**
 * Junta rede, avatares e controle em terceira pessoa. A sessão só entra em
 * cena depois que o mundo do anfitrião foi carregado.
 */
export class MultiplayerSession {
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly dom: HTMLCanvasElement;
  private readonly callbacks: SessionCallbacks;
  private readonly collision = new CollisionWorld();
  private readonly network: NetworkClient;
  private readonly players = new Map<string, NetPlayer>();
  private readonly remotes = new Map<string, RemoteEntry>();

  private joined: JoinedMessage | null = null;
  private roomCode = '';
  private youId = '';
  private hostId = '';
  private roomStateValue: RoomState = 'waiting';
  private roomWorld: RoomWorldPayload | null = null;
  private started = false;
  private finished = false;

  private localAvatar: SpritePed | null = null;
  private character: RapierCharacter | null = null;
  private readonly position = new THREE.Vector3();
  private readonly cameraFocus = new THREE.Vector3(0, 1.3 * PED_SCALE, 0);
  private readonly desiredFocus = new THREE.Vector3();
  private readonly moveDirection = new THREE.Vector3();
  private readonly touchInput = new THREE.Vector2();
  private readonly keys = new Set<string>();

  private localYaw = 0;
  private cameraYaw = 0;
  private cameraPitch = 0.3;
  private cameraDistance = 5.6 * PED_SCALE;
  private velocityY = 0;
  private grounded = true;
  private jumpQueued = false;
  private sendAccumulator = 0;
  private looking = false;
  private lookPointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private stickPointerId: number | null = null;
  private savedFov = 0;
  private hintTimer = 0;

  private readonly hud = {
    root: byId<HTMLElement>('play-hud'),
    roomCode: byId<HTMLElement>('play-room-code'),
    role: byId<HTMLElement>('play-role'),
    players: byId<HTMLElement>('play-players'),
    count: byId<HTMLElement>('play-player-count'),
    latency: byId<HTMLElement>('play-latency'),
    copy: byId<HTMLButtonElement>('btn-copy-room'),
    leave: byId<HTMLButtonElement>('btn-leave-room'),
    hint: byId<HTMLElement>('play-hint'),
    stick: byId<HTMLElement>('touch-stick'),
    thumb: byId<HTMLElement>('touch-thumb'),
    jump: byId<HTMLButtonElement>('touch-jump'),
  };

  constructor(config: SessionConfig) {
    this.scene = config.scene;
    this.camera = config.camera;
    this.dom = config.dom;
    this.callbacks = config.callbacks;

    this.network = new NetworkClient({
      onPlayerJoined: (player) => this.handlePlayerJoined(player),
      onPlayerLeft: (id) => this.handlePlayerLeft(id),
      onPlayerMoved: (id, state) => this.handlePlayerMoved(id, state),
      onPlayerScale: (id, scale) => this.handlePlayerScale(id, scale),
      onRoomStarted: (world) => this.handleRoomStarted(world),
      onRoomClosed: (reason) => this.finish(reason),
      onError: (message) => this.callbacks.onToast(message, 'error'),
      onDisconnected: () => {
        if (this.joined) this.finish('A conexão com a sala foi perdida.');
      },
      onLatency: (ms) => this.setLatency(ms),
    });
  }

  get code(): string {
    return this.roomCode;
  }

  get isHost(): boolean {
    return !!this.joined && this.youId === this.hostId;
  }

  get isPlaying(): boolean {
    return this.started;
  }

  get playerCount(): number {
    return this.players.size;
  }

  get youIdValue(): string {
    return this.youId;
  }

  get state(): RoomState {
    return this.roomStateValue;
  }

  get joinedWorld(): RoomWorldPayload | null {
    return this.roomWorld;
  }

  getPlayers(): NetPlayer[] {
    return [...this.players.values()];
  }

  setCollisionObjects(
    objects: THREE.Object3D[],
    cuts: CollisionCut[] = [],
    texturedOnly = false,
  ): void {
    this.character?.dispose();
    this.character = null;
    this.collision.setObjects(objects, cuts, texturedOnly);
  }

  async connectHost(name: string, avatar: string): Promise<JoinedMessage> {
    const joined = await this.network.createRoom(name, avatar);
    this.ingestJoined(joined);
    return joined;
  }

  async connectGuest(name: string, avatar: string, code: string): Promise<JoinedMessage> {
    const joined = await this.network.joinRoom(code, name, avatar);
    this.ingestJoined(joined);
    return joined;
  }

  async startGame(world: RoomWorldPayload): Promise<void> {
    await this.network.startGame(world);
    this.roomStateValue = 'playing';
    this.roomWorld = world;
  }

  private ingestJoined(joined: JoinedMessage): void {
    this.joined = joined;
    this.roomCode = joined.code;
    this.youId = joined.youId;
    this.hostId = joined.hostId;
    this.roomStateValue = joined.state;
    this.roomWorld = joined.world;
    this.players.clear();
    for (const player of joined.players) this.players.set(player.id, player);
    this.callbacks.onPlayersChanged(this.getPlayers(), this.youId);
  }

  private handleRoomStarted(world: RoomWorldPayload): void {
    this.roomStateValue = 'playing';
    this.roomWorld = world;
    this.callbacks.onRoomStarted(world);
  }

  async start(): Promise<void> {
    if (this.started || !this.joined) return;
    if (this.finished) throw new Error('A sala foi encerrada antes do início.');
    if (this.roomStateValue !== 'playing') {
      throw new Error('A partida ainda não começou.');
    }
    if (!this.network.connected) {
      throw new Error('A conexão com a sala foi perdida durante o carregamento.');
    }
    const self = this.players.get(this.youId);
    if (!self) throw new Error('Seu jogador não foi encontrado na sala.');

    this.position.set(self.state.x, self.state.y, self.state.z);
    this.localYaw = self.state.yaw;
    this.cameraYaw = self.state.yaw;
    this.cameraPitch = 0.22;
    this.cameraDistance = 5.6 * PED_SCALE;
    this.grounded = false;

    const character = await RapierCharacter.create({
      collision: this.collision,
      spawn: this.position,
      scale: PED_SCALE,
    });
    if (this.finished) {
      character.dispose();
      throw new Error('A sala foi encerrada antes do início.');
    }
    this.character = character;
    this.position.copy(character.position);
    this.grounded = character.grounded;
    this.cameraFocus.set(
      this.position.x,
      this.position.y + 1.25 * PED_SCALE,
      this.position.z,
    );

    this.localAvatar = new SpritePed({
      image: self.avatar,
      name: self.name,
      local: true,
      scale: self.scale,
    });
    this.localAvatar.root.position.copy(this.position);
    this.scene.add(this.localAvatar.root);

    for (const player of this.players.values()) {
      if (player.id === this.youId) continue;
      this.createRemote(player);
    }

    this.hud.root.hidden = false;
    this.hud.roomCode.textContent = this.roomCode;
    this.hud.role.textContent = this.isHost ? 'anfitrião' : 'convidado';
    this.hud.players.innerHTML = '';
    this.renderPlayers();
    this.setLatency(this.network.latency);
    this.hud.hint.classList.remove('is-faded');
    this.hintTimer = window.setTimeout(() => this.hud.hint.classList.add('is-faded'), 11000);

    document.body.classList.add('in-play');
    this.savedFov = this.camera.fov;
    this.camera.fov = this.camera.aspect < 1 ? 66 : 52;
    this.camera.updateProjectionMatrix();
    this.bindEvents();
    this.startSend();
    this.network.pingNow();

    this.sendAccumulator = 0;
    this.started = true;
    this.sendState();
  }

  update(delta: number): void {
    if (!this.started) return;

    const forwardInput =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0) +
      this.touchInput.y;
    const strafeInput =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0) +
      this.touchInput.x;

    let length = Math.hypot(strafeInput, forwardInput);
    if (length > 1) {
      length = 1;
    }
    const moving = length > 0.08;
    const running =
      this.keys.has('ShiftLeft') ||
      this.keys.has('ShiftRight') ||
      (this.touchInput.lengthSq() > 0.68 && moving);
    const focusHeight = 1.25 * PED_SCALE;
    const character = this.character;
    if (!character) return;

    let velocityX = 0;
    let velocityZ = 0;
    if (moving) {
      const forwardX = Math.sin(this.cameraYaw);
      const forwardZ = Math.cos(this.cameraYaw);
      const rightX = -Math.cos(this.cameraYaw);
      const rightZ = Math.sin(this.cameraYaw);
      this.moveDirection.set(
        forwardX * forwardInput + rightX * strafeInput,
        0,
        forwardZ * forwardInput + rightZ * strafeInput,
      );
      this.moveDirection.normalize();
      const targetYaw = Math.atan2(this.moveDirection.x, this.moveDirection.z);
      this.localYaw = dampAngle(this.localYaw, targetYaw, 14, delta);
      const speed =
        (running ? 5.6 : 3.3) * PED_SCALE * Math.min(1, length);
      velocityX = this.moveDirection.x * speed;
      velocityZ = this.moveDirection.z * speed;
    }

    character.move(velocityX, velocityZ, this.jumpQueued, delta);
    this.jumpQueued = false;
    this.position.copy(character.position);
    this.grounded = character.grounded;

    if (this.localAvatar) {
      this.localAvatar.root.position.copy(this.position);
      this.localAvatar.update();
    }

    this.desiredFocus.set(
      this.position.x,
      this.position.y + focusHeight,
      this.position.z,
    );
    this.cameraFocus.lerp(this.desiredFocus, 1 - Math.exp(-18 * delta));
    const horizontal = Math.cos(this.cameraPitch) * this.cameraDistance;
    this.camera.position.set(
      this.cameraFocus.x - Math.sin(this.cameraYaw) * horizontal,
      Math.max(0.5, this.cameraFocus.y + Math.sin(this.cameraPitch) * this.cameraDistance),
      this.cameraFocus.z - Math.cos(this.cameraYaw) * horizontal,
    );
    this.collision.clipCamera(this.cameraFocus, this.camera.position);
    this.camera.lookAt(this.cameraFocus);

    for (const entry of this.remotes.values()) {
      entry.avatar.root.position.lerp(entry.target, 1 - Math.exp(-14 * delta));
      entry.avatar.update();
    }

    this.sendAccumulator += delta;
    if (this.sendAccumulator >= 0.08) {
      this.sendAccumulator = 0;
      this.sendState();
    }
  }

  requestLeave(): void {
    this.callbacks.onRequestExit();
  }

  leave(): void {
    if (this.finished) return;
    this.network.leave();
    this.finish('Você saiu da sala.', false);
  }

  abort(): void {
    if (this.finished) return;
    this.finished = true;
    this.network.leave();
    this.cleanup();
  }

  dispose(): void {
    if (this.finished) {
      this.cleanup();
      return;
    }
    this.finished = true;
    this.network.dispose();
    this.cleanup();
  }

  private finish(reason: string, disposeNetwork = true): void {
    if (this.finished) return;
    this.finished = true;
    if (disposeNetwork) this.network.dispose();
    this.cleanup();
    this.callbacks.onEnded(reason);
  }

  private cleanup(): void {
    this.started = false;
    this.unbindEvents();
    window.clearTimeout(this.hintTimer);
    this.hud.root.hidden = true;
    this.hud.players.innerHTML = '';
    document.body.classList.remove('in-play');
    this.character?.dispose();
    this.character = null;
    this.collision.dispose();
    this.localAvatar?.dispose();
    this.localAvatar = null;
    for (const entry of this.remotes.values()) entry.avatar.dispose();
    this.remotes.clear();
    this.players.clear();
    this.camera.fov = this.savedFov || this.camera.fov;
    this.camera.updateProjectionMatrix();
  }

  private ingestSelfState(state: NetPlayerState): void {
    this.position.set(state.x, state.y, state.z);
    this.localYaw = state.yaw;
  }

  private sendState(): void {
    if (!this.started) return;
    this.network.sendState({
      x: this.position.x,
      y: this.position.y,
      z: this.position.z,
      yaw: this.localYaw,
      moving:
        this.keys.has('KeyW') ||
        this.keys.has('KeyA') ||
        this.keys.has('KeyS') ||
        this.keys.has('KeyD') ||
        this.touchInput.lengthSq() > 0.01,
      running:
        this.keys.has('ShiftLeft') ||
        this.keys.has('ShiftRight') ||
        this.touchInput.lengthSq() > 0.68,
    });
  }

  private startSend(): void {
    this.sendState();
  }

  private handleWindowResize = (): void => {
    if (!this.started) return;
    this.camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    this.camera.fov = this.camera.aspect < 1 ? 66 : 52;
    this.camera.updateProjectionMatrix();
  };

  // --------------------------------- eventos de rede -------------------------

  private handlePlayerJoined(player: NetPlayer): void {
    if (this.players.has(player.id)) return;
    this.players.set(player.id, player);
    if (this.started) {
      this.createRemote(player);
      this.renderPlayers();
      this.callbacks.onToast(`${player.name} entrou na sala.`, 'success');
    }
    this.callbacks.onPlayersChanged(this.getPlayers(), this.youId);
  }

  private handlePlayerLeft(id: string): void {
    const player = this.players.get(id);
    this.players.delete(id);
    const entry = this.remotes.get(id);
    if (entry) {
      entry.avatar.dispose();
      this.remotes.delete(id);
    }
    if (player && this.started) {
      this.renderPlayers();
      this.callbacks.onToast(`${player.name} saiu da sala.`);
    }
    this.callbacks.onPlayersChanged(this.getPlayers(), this.youId);
  }

  private handlePlayerMoved(id: string, state: NetPlayerState): void {
    const player = this.players.get(id);
    if (!player) return;
    player.state = state;
    const entry = this.remotes.get(id);
    if (!entry) return;
    const distance = entry.target.distanceTo(new THREE.Vector3(state.x, state.y, state.z));
    const target = new THREE.Vector3(state.x, state.y, state.z);
    if (distance > 8) {
      entry.avatar.root.position.copy(target);
    }
    entry.target.copy(target);
    entry.targetYaw = state.yaw;
    entry.moving = state.moving;
    entry.running = state.running;
  }

  private createRemote(player: NetPlayer): void {
    if (this.remotes.has(player.id) || player.id === this.youId) return;
    const avatar = new SpritePed({
      image: player.avatar,
      name: player.name,
      scale: player.scale,
    });
    avatar.root.position.set(player.state.x, player.state.y, player.state.z);
    this.scene.add(avatar.root);
    this.remotes.set(player.id, {
      avatar,
      target: new THREE.Vector3(player.state.x, player.state.y, player.state.z),
      targetYaw: player.state.yaw,
      moving: player.state.moving,
      running: player.state.running,
    });
  }

  private setLatency(ms: number): void {
    this.hud.latency.textContent = ms > 0 ? `${Math.round(ms)} ms` : '—';
  }

  private renderPlayers(): void {
    const list = [...this.players.values()].sort((a, b) => {
      if (a.host !== b.host) return a.host ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    this.hud.count.textContent = `${list.length} ${list.length === 1 ? 'jogador' : 'jogadores'}`;
    this.hud.players.innerHTML = list
      .map((player) => {
        const self = player.id === this.youId;
        const percent = Math.round((player.scale ?? 1) * 100);
        return `
          <div class="play-player${self ? ' is-self' : ''}">
            ${
              player.avatar
                ? `<img class="player-avatar" src="${escapeHtml(player.avatar)}" alt="" />`
                : '<span class="ped-dot"></span>'
            }
            <span class="play-player-name">${escapeHtml(player.name)}</span>
            ${self ? '<span class="player-tag">você</span>' : ''}
            ${player.host ? '<span class="player-tag host">anfitrião</span>' : ''}
            ${
              this.isHost
                ? `<label class="play-player-scale">
                    <input type="range" min="50" max="200" step="5" value="${percent}" data-player-scale="${escapeHtml(player.id)}" />
                    <span>${percent}%</span>
                  </label>`
                : ''
            }
          </div>
        `;
      })
      .join('');
  }

  private handlePlayerScale(id: string, scale: number): void {
    const player = this.players.get(id);
    if (!player) return;
    player.scale = Math.min(2, Math.max(0.5, scale));
    if (id === this.youId) this.localAvatar?.setScale(player.scale);
    else this.remotes.get(id)?.avatar.setScale(player.scale);
    if (this.started) this.renderPlayers();
  }

  private handlePlayerScaleInput = (event: Event): void => {
    const input = (event.target as HTMLElement | null)?.closest<HTMLInputElement>(
      '[data-player-scale]',
    );
    if (!input || !this.isHost) return;
    const id = input.dataset.playerScale;
    if (!id) return;
    const scale = Number(input.value) / 100;
    if (!Number.isFinite(scale)) return;
    const label = input.parentElement?.querySelector('span');
    if (label) label.textContent = `${Math.round(scale * 100)}%`;
    const player = this.players.get(id);
    if (player) {
      player.scale = Math.min(2, Math.max(0.5, scale));
      if (id === this.youId) this.localAvatar?.setScale(player.scale);
      else this.remotes.get(id)?.avatar.setScale(player.scale);
    }
  };

  private handlePlayerScaleCommit = (event: Event): void => {
    const input = (event.target as HTMLElement | null)?.closest<HTMLInputElement>(
      '[data-player-scale]',
    );
    if (!input || !this.isHost) return;
    const id = input.dataset.playerScale;
    if (!id) return;
    const scale = Number(input.value) / 100;
    if (Number.isFinite(scale)) this.network.setPlayerScale(id, scale);
  };

  private copyRoomLink(): void {
    const url = new URL(window.location.href);
    url.searchParams.set('sala', this.roomCode);
    const link = url.toString();
    const done = (): void => this.callbacks.onToast('Link da sala copiado.', 'success');
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(link).then(done).catch(() => this.fallbackCopy(link));
    } else {
      this.fallbackCopy(link);
    }
  }

  private fallbackCopy(link: string): void {
    try {
      const area = document.createElement('textarea');
      area.value = link;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      area.style.pointerEvents = 'none';
      document.body.appendChild(area);
      area.select();
      const copied = document.execCommand('copy');
      area.remove();
      if (copied) {
        this.callbacks.onToast('Link da sala copiado.', 'success');
        return;
      }
    } catch {
      // cai no prompt abaixo
    }
    window.prompt('Copie o link da sala:', link);
  }

  // ----------------------------------- input ---------------------------------

  private bindEvents(): void {
    this.hud.players.addEventListener('input', this.handlePlayerScaleInput);
    this.hud.players.addEventListener('change', this.handlePlayerScaleCommit);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    window.addEventListener('resize', this.handleWindowResize);
    this.dom.addEventListener('pointerdown', this.handlePointerDown);
    this.dom.addEventListener('pointermove', this.handlePointerMove);
    this.dom.addEventListener('pointerup', this.handlePointerUp);
    this.dom.addEventListener('pointercancel', this.handlePointerUp);
    this.dom.addEventListener('wheel', this.handleWheel, { passive: false });
    this.hud.copy.addEventListener('click', this.handleCopy);
    this.hud.leave.addEventListener('click', this.handleLeave);
    this.hud.stick.addEventListener('pointerdown', this.handleStickStart);
    this.hud.stick.addEventListener('pointermove', this.handleStickMove);
    this.hud.stick.addEventListener('pointerup', this.handleStickEnd);
    this.hud.stick.addEventListener('pointercancel', this.handleStickEnd);
    this.hud.jump.addEventListener('pointerdown', this.handleJump);
  }

  private unbindEvents(): void {
    this.hud.players.removeEventListener('input', this.handlePlayerScaleInput);
    this.hud.players.removeEventListener('change', this.handlePlayerScaleCommit);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    window.removeEventListener('resize', this.handleWindowResize);
    this.dom.removeEventListener('pointerdown', this.handlePointerDown);
    this.dom.removeEventListener('pointermove', this.handlePointerMove);
    this.dom.removeEventListener('pointerup', this.handlePointerUp);
    this.dom.removeEventListener('pointercancel', this.handlePointerUp);
    this.dom.removeEventListener('wheel', this.handleWheel);
    this.hud.copy.removeEventListener('click', this.handleCopy);
    this.hud.leave.removeEventListener('click', this.handleLeave);
    this.hud.stick.removeEventListener('pointerdown', this.handleStickStart);
    this.hud.stick.removeEventListener('pointermove', this.handleStickMove);
    this.hud.stick.removeEventListener('pointerup', this.handleStickEnd);
    this.hud.stick.removeEventListener('pointercancel', this.handleStickEnd);
    this.hud.jump.removeEventListener('pointerdown', this.handleJump);
    this.keys.clear();
    this.touchInput.set(0, 0);
    this.hud.thumb.style.transform = 'translate(-50%, -50%)';
  }

  private handleCopy = (): void => {
    this.copyRoomLink();
  };

  private handleLeave = (): void => {
    if (document.getElementById('modal')?.hidden === false) return;
    this.clearMovementInput();
    this.callbacks.onRequestExit();
  };

  private handleJump = (event: PointerEvent): void => {
    event.preventDefault();
    this.jumpQueued = true;
  };

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (document.getElementById('modal')?.hidden === false) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      this.clearMovementInput();
      this.callbacks.onRequestExit();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;

    const movementCodes = new Set([
      'KeyW',
      'KeyA',
      'KeyS',
      'KeyD',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Space',
      'ShiftLeft',
      'ShiftRight',
    ]);
    if (!movementCodes.has(event.code)) return;

    event.preventDefault();
    this.keys.add(event.code);
    if (event.code === 'Space' && !event.repeat) this.jumpQueued = true;
  };

  private handleKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private clearMovementInput(): void {
    this.keys.clear();
    this.touchInput.set(0, 0);
    this.jumpQueued = false;
    this.hud.thumb.style.transform = 'translate(-50%, -50%)';
  }

  private handleBlur = (): void => {
    this.clearMovementInput();
  };

  private handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 && event.pointerType === 'mouse') return;
    this.looking = true;
    this.lookPointerId = event.pointerId;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
    try {
      this.dom.setPointerCapture(event.pointerId);
    } catch {
      // alguns navegadores móveis não permitem captura aqui
    }
  };

  private handlePointerMove = (event: PointerEvent): void => {
    if (!this.looking || this.lookPointerId !== event.pointerId) return;
    const dx = event.clientX - this.lastPointerX;
    const dy = event.clientY - this.lastPointerY;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
    this.cameraYaw -= dx * 0.0042;
    this.cameraPitch = THREE.MathUtils.clamp(this.cameraPitch + dy * 0.0035, 0.06, 1.05);
  };

  private handlePointerUp = (event: PointerEvent): void => {
    if (this.lookPointerId !== null && event.pointerId !== this.lookPointerId) return;
    this.looking = false;
    this.lookPointerId = null;
  };

  private handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    this.cameraDistance = THREE.MathUtils.clamp(
      this.cameraDistance + event.deltaY * 0.0025 * PED_SCALE,
      3.2 * PED_SCALE,
      9.5 * PED_SCALE,
    );
  };

  private handleStickStart = (event: PointerEvent): void => {
    event.preventDefault();
    this.stickPointerId = event.pointerId;
    try {
      this.hud.stick.setPointerCapture(event.pointerId);
    } catch {
      // ignora
    }
    this.updateStick(event);
  };

  private handleStickMove = (event: PointerEvent): void => {
    if (this.stickPointerId !== event.pointerId) return;
    event.preventDefault();
    this.updateStick(event);
  };

  private handleStickEnd = (event: PointerEvent): void => {
    if (this.stickPointerId !== event.pointerId) return;
    this.stickPointerId = null;
    this.touchInput.set(0, 0);
    this.hud.thumb.style.transform = 'translate(-50%, -50%)';
  };

  private updateStick(event: PointerEvent): void {
    const rect = this.hud.stick.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const limit = rect.width * 0.32;
    let dx = event.clientX - centerX;
    let dy = event.clientY - centerY;
    const length = Math.hypot(dx, dy);
    if (length > limit) {
      dx = (dx / length) * limit;
      dy = (dy / length) * limit;
    }
    this.hud.thumb.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    this.touchInput.set(dx / limit, -dy / limit);
  }

}
