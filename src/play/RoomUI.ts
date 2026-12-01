import type { NetPlayer } from './protocol';

interface RoomUICallbacks {
  onStart: () => void;
  onCloseRoom: () => void;
  onLeaveWaiting: () => void;
  onToast: (message: string, tone?: 'info' | 'error' | 'success') => void;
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

export class RoomUI {
  private readonly callbacks: RoomUICallbacks;
  private readonly bar = byId<HTMLElement>('room-bar');
  private readonly barCode = byId<HTMLElement>('room-bar-code');
  private readonly barCopy = byId<HTMLButtonElement>('btn-room-copy');
  private readonly barPlayersButton = byId<HTMLButtonElement>('btn-room-players');
  private readonly barCount = byId<HTMLElement>('room-bar-count');
  private readonly barPlayers = byId<HTMLElement>('room-bar-players');
  private readonly startButton = byId<HTMLButtonElement>('btn-start-room');
  private readonly closeButton = byId<HTMLButtonElement>('btn-close-room');

  private readonly waiting = byId<HTMLElement>('waiting');
  private readonly waitingCode = byId<HTMLElement>('waiting-code');
  private readonly waitingCopy = byId<HTMLButtonElement>('btn-waiting-copy');
  private readonly waitingAdmin = byId<HTMLElement>('waiting-admin');
  private readonly waitingCount = byId<HTMLElement>('waiting-count');
  private readonly waitingPlayers = byId<HTMLElement>('waiting-players');
  private readonly waitingPed = byId<HTMLElement>('waiting-ped');
  private readonly leaveWaiting = byId<HTMLButtonElement>('btn-leave-waiting');

  private code = '';
  private players: NetPlayer[] = [];
  private youId = '';
  private startBusy = false;

  constructor(callbacks: RoomUICallbacks) {
    this.callbacks = callbacks;
    this.bindEvents();
  }

  showAdminBar(code: string, players: NetPlayer[], youId: string): void {
    this.code = code;
    this.youId = youId;
    this.barCode.textContent = code;
    this.bar.hidden = false;
    this.setStartBusy(false);
    this.updatePlayers(players, youId);
  }

  hideAdminBar(): void {
    this.bar.hidden = true;
    this.barPlayers.hidden = true;
    this.barPlayersButton.setAttribute('aria-expanded', 'false');
  }

  showWaiting(
    code: string,
    players: NetPlayer[],
    youId: string,
    adminName: string,
  ): void {
    this.code = code;
    this.youId = youId;
    this.waitingCode.textContent = code;
    this.waitingAdmin.textContent = adminName;
    this.waiting.hidden = false;
    this.updatePlayers(players, youId);
  }

  hideWaiting(): void {
    this.waiting.hidden = true;
  }

  updatePlayers(players: NetPlayer[], youId: string): void {
    this.players = players;
    this.youId = youId;
    this.barCount.textContent = `${players.length} na sala`;
    this.waitingCount.textContent = `${players.length} ${
      players.length === 1 ? 'jogador' : 'jogadores'
    }`;

    const html = this.renderPlayers(players, youId);
    this.barPlayers.innerHTML = html;
    this.waitingPlayers.innerHTML = html;

    this.waitingPed.textContent = 'seu PNG';

    const admin = players.find((player) => player.host);
    if (admin) this.waitingAdmin.textContent = admin.name;
  }

  setStartBusy(busy: boolean): void {
    this.startBusy = busy;
    this.startButton.disabled = busy;
    this.closeButton.disabled = busy;
    this.startButton.textContent = busy ? 'preparando…' : 'começar partida';
  }

  private renderPlayers(players: NetPlayer[], youId: string): string {
    return [...players]
      .sort((a, b) => {
        if (a.host !== b.host) return a.host ? -1 : 1;
        return a.name.localeCompare(b.name);
      })
      .map((player) => {
        const self = player.id === youId;
        return `
          <div class="room-player${self ? ' is-self' : ''}">
            ${
              player.avatar
                ? `<img class="player-avatar" src="${escapeHtml(player.avatar)}" alt="" />`
                : '<span class="ped-dot"></span>'
            }
            <span class="room-player-name">${escapeHtml(player.name)}</span>
            ${self ? '<span class="player-tag">você</span>' : ''}
            ${player.host ? '<span class="player-tag host">admin</span>' : ''}
          </div>
        `;
      })
      .join('');
  }

  private bindEvents(): void {
    this.startButton.addEventListener('click', () => {
      if (this.startBusy) return;
      this.callbacks.onStart();
    });
    this.closeButton.addEventListener('click', () => {
      if (this.startBusy) return;
      this.callbacks.onCloseRoom();
    });
    this.leaveWaiting.addEventListener('click', () => {
      this.callbacks.onLeaveWaiting();
    });
    this.barPlayersButton.addEventListener('click', (event) => {
      event.stopPropagation();
      const open = this.barPlayers.hidden;
      this.barPlayers.hidden = !open;
      this.barPlayersButton.setAttribute('aria-expanded', String(open));
    });
    document.addEventListener('pointerdown', (event) => {
      if (this.barPlayers.hidden) return;
      const target = event.target as HTMLElement;
      if (target.closest('#room-bar-players') || target.closest('#btn-room-players')) return;
      this.barPlayers.hidden = true;
      this.barPlayersButton.setAttribute('aria-expanded', 'false');
    });
    this.barCopy.addEventListener('click', () => this.copyLink());
    this.waitingCopy.addEventListener('click', () => this.copyLink());
  }

  private copyLink(): void {
    if (!this.code) return;
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('sala', this.code);
      const link = url.toString();
      const finish = (): void =>
        this.callbacks.onToast('Link da sala copiado.', 'success');
      if (navigator.clipboard?.writeText) {
        navigator.clipboard
          .writeText(link)
          .then(finish)
          .catch(() => this.fallbackCopy(link, finish));
      } else {
        this.fallbackCopy(link, finish);
      }
    } catch {
      this.callbacks.onToast('Não foi possível copiar o link.', 'error');
    }
  }

  private fallbackCopy(link: string, finish: () => void): void {
    try {
      const area = document.createElement('textarea');
      area.value = link;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      const copied = document.execCommand('copy');
      area.remove();
      if (copied) {
        finish();
        return;
      }
    } catch {
      // cai no prompt
    }
    window.prompt('Copie o link da sala:', link);
  }
}
