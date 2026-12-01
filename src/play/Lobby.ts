interface LobbyCallbacks {
  onCreate: (name: string, avatar: string) => void;
  onJoin: (name: string, avatar: string, code: string) => void;
  onClose: () => void;
}

const NAME_KEY = 'caixa.playerName';
const AVATAR_KEY = 'caixa.playerAvatar';

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Elemento ausente: ${id}`);
  return element as T;
}

function readStorage(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Sem espaço: o avatar continua nesta sessão.
  }
}

export class Lobby {
  private readonly callbacks: LobbyCallbacks;
  private readonly root = byId<HTMLElement>('lobby');
  private readonly card = byId<HTMLElement>('lobby-card');
  private readonly nameInput = byId<HTMLInputElement>('lobby-name');
  private readonly codeInput = byId<HTMLInputElement>('room-code');
  private readonly avatarInput = byId<HTMLInputElement>('lobby-avatar-file');
  private readonly avatarPreview = byId<HTMLImageElement>('lobby-avatar-preview');
  private readonly avatarPlaceholder = byId<HTMLElement>('lobby-avatar-placeholder');
  private readonly createButton = byId<HTMLButtonElement>('btn-create-room');
  private readonly joinButton = byId<HTMLButtonElement>('btn-join-room');
  private readonly errorElement = byId<HTMLElement>('lobby-error');
  private readonly statusElement = byId<HTMLElement>('lobby-status');

  private avatar = '';
  private busy = false;

  constructor(callbacks: LobbyCallbacks) {
    this.callbacks = callbacks;
    this.nameInput.value = readStorage(NAME_KEY, '');
    this.avatar = readStorage(AVATAR_KEY, '');
    this.applyAvatarPreview();
    this.bindEvents();
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  get isBusy(): boolean {
    return this.busy;
  }

  open(prefillCode = ''): void {
    this.root.hidden = false;
    document.body.classList.add('in-lobby');
    this.setBusy(false);
    this.errorElement.textContent = '';
    this.statusElement.textContent = '';
    this.nameInput.value = readStorage(NAME_KEY, '');
    this.codeInput.value = prefillCode.toUpperCase().slice(0, 4);
    this.avatar = readStorage(AVATAR_KEY, this.avatar);
    this.applyAvatarPreview();

    window.requestAnimationFrame(() => {
      if (!this.nameInput.value) {
        this.nameInput.focus();
      } else if (prefillCode) {
        this.codeInput.focus();
        this.codeInput.select();
      } else {
        this.nameInput.focus();
        this.nameInput.select();
      }
    });
  }

  close(): void {
    if (this.root.contains(document.activeElement)) {
      (document.activeElement as HTMLElement | null)?.blur();
    }
    this.root.hidden = true;
    document.body.classList.remove('in-lobby');
    this.callbacks.onClose();
  }

  setBusy(busy: boolean, message = ''): void {
    this.busy = busy;
    this.createButton.disabled = busy;
    this.joinButton.disabled = busy;
    this.nameInput.disabled = busy;
    this.codeInput.disabled = busy;
    this.avatarInput.disabled = busy;
    this.card.classList.toggle('is-busy', busy);
    this.statusElement.textContent = message;
    if (busy) this.errorElement.textContent = '';
  }

  showError(message: string): void {
    this.errorElement.textContent = message;
    this.statusElement.textContent = '';
    this.setBusy(false);
  }

  private bindEvents(): void {
    this.nameInput.addEventListener('input', () => {
      writeStorage(NAME_KEY, this.nameInput.value.trim().slice(0, 20));
      this.errorElement.textContent = '';
    });

    this.avatarInput.addEventListener('change', () => {
      const file = this.avatarInput.files?.[0];
      if (file) void this.loadAvatar(file);
    });

    this.createButton.addEventListener('click', () => this.submitCreate());
    this.joinButton.addEventListener('click', () => this.submitJoin());
    this.codeInput.addEventListener('input', () => {
      this.codeInput.value = this.codeInput.value
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '')
        .slice(0, 4);
    });
    this.codeInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.submitJoin();
    });
    this.nameInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.createButton.focus();
    });
  }

  private async loadAvatar(file: File): Promise<void> {
    if (!file.type.startsWith('image/')) {
      this.errorElement.textContent = 'Escolha um arquivo PNG, JPG ou WebP.';
      return;
    }
    try {
      const bitmap = await createImageBitmap(file);
      // Só reduz; nunca aumenta uma imagem pequena e perde nitidez.
      const targetHeight = Math.min(1024, bitmap.height);
      const proportionalWidth = Math.max(
        1,
        Math.round(bitmap.width * (targetHeight / bitmap.height)),
      );
      const scale = Math.min(1, 1536 / proportionalWidth);
      const width = Math.max(1, Math.round(proportionalWidth * scale));
      const height = Math.max(1, Math.round(targetHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas indisponível.');
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);
      bitmap.close();
      let avatar = canvas.toDataURL('image/png');
      if (avatar.length > 1_400_000) {
        avatar = canvas.toDataURL('image/webp', 0.95);
      }
      this.avatar = avatar;
      writeStorage(AVATAR_KEY, this.avatar);
      this.errorElement.textContent = '';
      this.applyAvatarPreview();
    } catch {
      this.errorElement.textContent = 'Não foi possível ler essa imagem.';
    }
  }

  private applyAvatarPreview(): void {
    if (this.avatar) {
      this.avatarPreview.src = this.avatar;
      this.avatarPreview.hidden = false;
      this.avatarPlaceholder.hidden = true;
    } else {
      this.avatarPreview.removeAttribute('src');
      this.avatarPreview.hidden = true;
      this.avatarPlaceholder.hidden = false;
    }
  }

  private profile(): { name: string; avatar: string } | null {
    const name = this.nameInput.value.trim().slice(0, 20);
    if (!name) {
      this.errorElement.textContent = 'Digite seu nick para continuar.';
      this.nameInput.focus();
      return null;
    }
    if (!this.avatar) {
      this.errorElement.textContent = 'Envie um PNG para ser seu personagem.';
      this.avatarInput.click();
      return null;
    }
    this.nameInput.value = name;
    writeStorage(NAME_KEY, name);
    writeStorage(AVATAR_KEY, this.avatar);
    return { name, avatar: this.avatar };
  }

  private submitCreate(): void {
    if (this.busy) return;
    const profile = this.profile();
    if (!profile) return;
    this.setBusy(true, 'preparando o mundo da sala…');
    this.callbacks.onCreate(profile.name, profile.avatar);
  }

  private submitJoin(): void {
    if (this.busy) return;
    const code = this.codeInput.value.trim().toUpperCase();
    if (code.length !== 4) {
      this.errorElement.textContent = 'Digite o código de 4 caracteres da sala.';
      this.codeInput.focus();
      return;
    }
    const profile = this.profile();
    if (!profile) return;
    this.setBusy(true, 'entrando na sala…');
    this.callbacks.onJoin(profile.name, profile.avatar, code);
  }
}
