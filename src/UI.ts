import { PRIMITIVE_PALETTE, SHAPE_LABELS } from './Editor';
import { hydrateIcons, icon } from './icons';
import { GROUND_BRUSHES, GROUND_SHAPES } from './GroundPaint';
import type { GroundBrush, GroundShape } from './types';
import { ARCHIVE_ACCEPT, isArchiveFile } from './ImportArchive';
import { IMPORT_ACCEPT, isModelFile, isResourceFile } from './Importer';
import { dayPeriod, extensionOf, formatClock } from './util';
import { WEATHER_LABELS } from './types';
import type {
  EnvSettings,
  ObjectRecord,
  PrimitiveShape,
  TransformMode,
  WeatherKind,
} from './types';

type TransformField = 'position' | 'rotation' | 'scale';

export interface UICallbacks {
  onFilesSelected: (files: File[], point?: { x: number; y: number }) => void;
  onSceneFileSelected: (file: File) => void;
  onAddPrimitive: (shape: PrimitiveShape) => void;
  onTimeChange: (time: number) => void;
  onWeatherChange: (weather: WeatherKind) => void;
  onToggleGrid: (value: boolean) => void;
  onToggleShadows: (value: boolean) => void;
  onSelectObject: (id: string | null) => void;
  onDeleteObject: (id: string) => void;
  onFocusObject: (id: string) => void;
  onDeleteSelected: () => void;
  onDuplicateSelected: () => void;
  onFocusSelected: () => void;
  onFrameWorld: () => void;
  onSetMode: (mode: TransformMode) => void;
  onToggleSnap: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onNewWorld: () => void;
  onSaveNow: () => void;
  onExportWorld: () => void;
  onRenameWorld: (name: string) => void;
  onRenameObject: (id: string, name: string) => void;
  onToggleVisible: (id: string, visible: boolean) => void;
  onFieldChange: (
    id: string,
    field: TransformField,
    axis: 0 | 1 | 2,
    value: number,
  ) => void;
  onFieldFocus: () => void;
  onColorChange: (id: string, color: string) => void;
  onControlPed: () => void;
  onToggleCollision: (value: boolean) => void;
  onToggleCollisionCut: (value: boolean) => void;
  onClearCollisionCuts: () => void;
  onToggleTexturedCollision: (value: boolean) => void;
  onToggleGroundTool: (value: boolean) => void;
  onGroundBrushChange: (brush: GroundBrush) => void;
  onGroundShapeChange: (shape: GroundShape) => void;
  onGroundSizeChange: (size: number) => void;
  onGroundSoftnessChange: (softness: number) => void;
  onGroundWorldBase: () => void;
  onGroundUndo: () => void;
  onGroundClear: () => void;
}

export interface ConfirmOptions {
  title: string;
  body: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

const WEATHER_ORDER: WeatherKind[] = ['clear', 'cloudy', 'rain', 'storm', 'snow', 'fog'];
const WEATHER_ICONS: Record<WeatherKind, 'sun' | 'cloud' | 'rain' | 'storm' | 'snow' | 'fog'> = {
  clear: 'sun',
  cloudy: 'cloud',
  rain: 'rain',
  storm: 'storm',
  snow: 'snow',
  fog: 'fog',
};

const SHAPE_ICONS: Record<PrimitiveShape, 'cube' | 'sphere' | 'cylinder' | 'plane'> = {
  box: 'cube',
  sphere: 'sphere',
  cylinder: 'cylinder',
  plane: 'plane',
};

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

function isSceneFile(file: File): boolean {
  const extension = extensionOf(file.name);
  return extension === 'json' || extension === 'caixa';
}

const round = (value: number, digits = 2): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export class UI {
  private readonly callbacks: UICallbacks;
  private readonly canvas = byId<HTMLCanvasElement>('viewport');

  private readonly worldTitle = byId<HTMLInputElement>('world-title');
  private readonly saveState = byId<HTMLElement>('save-state');
  private readonly saveLabel = byId<HTMLElement>('save-label');

  private readonly sceneCount = byId<HTMLElement>('scene-count');
  private readonly objectList = byId<HTMLElement>('object-list');
  private readonly emptyState = byId<HTMLElement>('empty-state');
  private readonly inspector = byId<HTMLElement>('inspector');
  private readonly selKind = byId<HTMLElement>('sel-kind');
  private readonly selName = byId<HTMLInputElement>('sel-name');
  private readonly colorRow = byId<HTMLElement>('color-row');
  private readonly swatches = byId<HTMLElement>('swatches');

  private readonly clockTime = byId<HTMLElement>('clock-time');
  private readonly clockPeriod = byId<HTMLElement>('clock-period');
  private readonly timeSlider = byId<HTMLInputElement>('time-slider');
  private readonly weatherGrid = byId<HTMLElement>('weather-grid');
  private readonly weatherLabel = byId<HTMLElement>('weather-label');
  private readonly toggleGrid = byId<HTMLInputElement>('toggle-grid');
  private readonly toggleShadows = byId<HTMLInputElement>('toggle-shadows');
  private readonly toggleCollision = byId<HTMLInputElement>('toggle-collision');
  private readonly collisionTools = byId<HTMLElement>('collision-tools');
  private readonly cutCollision = byId<HTMLButtonElement>('btn-cut-collision');
  private readonly clearCuts = byId<HTMLButtonElement>('btn-clear-cuts');
  private readonly texturedCollision = byId<HTMLInputElement>(
    'toggle-textured-collision',
  );
  private readonly collisionDebugNote = byId<HTMLElement>('collision-debug-note');
  private readonly fps = byId<HTMLElement>('fps');

  private readonly scenePanel = byId<HTMLElement>('scene-panel');
  private readonly envPanel = byId<HTMLElement>('env-panel');
  private readonly fileInput = byId<HTMLInputElement>('file-input');
  private readonly sceneInput = byId<HTMLInputElement>('scene-input');

  private readonly btnImport = byId<HTMLButtonElement>('btn-import');
  private readonly emptyImport = byId<HTMLButtonElement>('empty-import');
  private readonly btnAdd = byId<HTMLButtonElement>('btn-add');
  private readonly addMenu = byId<HTMLElement>('add-menu');
  private readonly pedCamera = byId<HTMLButtonElement>('btn-ped-camera');
  private readonly pedCameraLabel = byId<HTMLElement>('ped-camera-label');
  private readonly groundButton = byId<HTMLButtonElement>('btn-ground-tool');
  private readonly groundPanel = byId<HTMLElement>('ground-panel');
  private readonly groundBrushes = byId<HTMLElement>('ground-brushes');
  private readonly groundShapes = byId<HTMLElement>('ground-shapes');
  private readonly groundSizeInput = byId<HTMLInputElement>('ground-size');
  private readonly groundSizeValue = byId<HTMLElement>('ground-size-value');
  private readonly groundSoftnessInput = byId<HTMLInputElement>('ground-softness');
  private readonly groundSoftnessValue = byId<HTMLElement>('ground-softness-value');
  private readonly groundWorld = byId<HTMLButtonElement>('btn-ground-world');
  private readonly closeGround = byId<HTMLButtonElement>('btn-close-ground');
  private readonly groundUndo = byId<HTMLButtonElement>('btn-ground-undo');
  private readonly groundClear = byId<HTMLButtonElement>('btn-ground-clear');
  private readonly btnMore = byId<HTMLButtonElement>('btn-more');
  private readonly moreMenu = byId<HTMLElement>('more-menu');
  private readonly btnUndo = byId<HTMLButtonElement>('btn-undo');
  private readonly btnRedo = byId<HTMLButtonElement>('btn-redo');

  private readonly btnFocus = byId<HTMLButtonElement>('btn-focus');
  private readonly btnFrame = byId<HTMLButtonElement>('btn-frame');
  private readonly btnDuplicate = byId<HTMLButtonElement>('btn-duplicate');
  private readonly btnDelete = byId<HTMLButtonElement>('btn-delete');
  private readonly btnSnap = byId<HTMLButtonElement>('btn-snap');
  private readonly selFocus = byId<HTMLButtonElement>('sel-focus');
  private readonly selDuplicate = byId<HTMLButtonElement>('sel-duplicate');
  private readonly selDelete = byId<HTMLButtonElement>('sel-delete');
  private readonly modeButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[data-mode]'),
  );
  private readonly dropOverlay = byId<HTMLElement>('drop-overlay');
  private readonly loadingOverlay = byId<HTMLElement>('loading-overlay');
  private readonly loadingTitle = byId<HTMLElement>('loading-title');
  private readonly loadingDetail = byId<HTMLElement>('loading-detail');
  private readonly boot = byId<HTMLElement>('boot');
  private readonly toasts = byId<HTMLElement>('toasts');
  private readonly hint = byId<HTMLElement>('hint');

  private readonly modal = byId<HTMLElement>('modal');
  private readonly modalTitle = byId<HTMLElement>('modal-title');
  private readonly modalBody = byId<HTMLElement>('modal-body');
  private readonly modalCancel = byId<HTMLButtonElement>('modal-cancel');
  private readonly modalConfirm = byId<HTMLButtonElement>('modal-confirm');

  private readonly fieldInputs: {
    element: HTMLInputElement;
    field: TransformField;
    axis: 0 | 1 | 2;
  }[] = [];

  private records: ObjectRecord[] = [];
  private selectedRecord: ObjectRecord | null = null;
  private modalResolver: ((value: boolean) => void) | null = null;
  private modalPreviousFocus: HTMLElement | null = null;
  private dragDepth = 0;
  private hintTimer = 0;

  constructor(callbacks: UICallbacks) {
    this.callbacks = callbacks;
    hydrateIcons();

    this.buildWeatherGrid();
    this.buildSwatches();
    this.buildGroundTools();
    this.collectFields();
    this.bindEvents();

    this.hintTimer = window.setTimeout(() => this.hint.classList.add('is-faded'), 11000);
  }

  // ---------------------------------- estado ---------------------------------

  setWorldName(name: string): void {
    if (document.activeElement !== this.worldTitle) this.worldTitle.value = name;
    document.title = `${name} — caixa`;
  }

  setCollisionDebug(enabled: boolean, note = ''): void {
    this.toggleCollision.checked = enabled;
    this.collisionTools.hidden = !enabled;
    this.collisionDebugNote.hidden = !enabled;
    this.collisionDebugNote.textContent = enabled ? note : '';
    if (!enabled) this.setCollisionCutMode(false);
  }

  setCollisionCutMode(active: boolean): void {
    this.cutCollision.classList.toggle('is-active', active);
    this.cutCollision.textContent = active ? 'clique no ciano (cancelar)' : 'abrir passagem';
  }

  setTexturedCollisionOnly(value: boolean): void {
    this.texturedCollision.checked = value;
  }

  setGroundTool(active: boolean): void {
    this.groundButton.classList.toggle('active', active);
    this.groundPanel.hidden = !active;
    if (active) {
      this.hint.innerHTML =
        '<span class="kbd">arrastar</span> pintar ' +
        '<span class="dot">·</span> <span class="kbd">direito</span> orbitar ' +
        '<span class="dot">·</span> <span class="kbd">scroll</span> zoom ' +
        '<span class="dot">·</span> <span class="kbd">esc</span> sair';
      this.hint.classList.remove('is-faded');
    } else {
      this.hint.innerHTML =
        '<span class="kbd">arrastar</span> orbitar ' +
        '<span class="dot">·</span> <span class="kbd">scroll</span> zoom ' +
        '<span class="dot">·</span> <span class="kbd">W</span><span class="kbd">E</span><span class="kbd">R</span> transformar';
      this.hint.classList.remove('is-faded');
    }
  }

  setGroundOptions(
    brush: GroundBrush,
    shape: GroundShape,
    size: number,
    softness: number,
  ): void {
    this.groundBrushes
      .querySelectorAll<HTMLButtonElement>('[data-brush]')
      .forEach((button) => {
        button.classList.toggle('active', button.dataset.brush === brush);
      });
    this.groundShapes
      .querySelectorAll<HTMLButtonElement>('[data-shape]')
      .forEach((button) => {
        button.classList.toggle('active', button.dataset.shape === shape);
      });
    this.groundSizeInput.value = String(size);
    this.groundSizeValue.textContent = size.toFixed(1);
    this.groundSoftnessInput.value = String(Math.round(softness * 100));
    this.groundSoftnessValue.textContent = `${Math.round(softness * 100)}%`;
  }

  setPedCameraMode(active: boolean): void {
    this.pedCameraLabel.textContent = active ? 'câmera livre' : 'controlar ped';
    this.pedCamera.title = active
      ? 'Sair do controle do ped e voltar à câmera livre'
      : 'Controlar o ped';
    this.pedCamera.classList.toggle('active', active);
    if (active) {
      this.hint.innerHTML =
        '<span class="kbd">W A S D</span> andar ' +
        '<span class="dot">·</span> <span class="kbd">espaço</span> pular ' +
        '<span class="dot">·</span> <span class="kbd">arrastar</span> olhar ' +
        '<span class="dot">·</span> câmera livre para editar';
    } else {
      this.hint.innerHTML =
        '<span class="kbd">arrastar</span> orbitar ' +
        '<span class="dot">·</span> <span class="kbd">scroll</span> zoom ' +
        '<span class="dot">·</span> <span class="kbd">W</span><span class="kbd">E</span><span class="kbd">R</span> transformar';
    }
    this.hint.classList.remove('is-faded');
  }

  setEnv(env: EnvSettings): void {
    this.timeSlider.value = String(env.time);
    this.paintClock(env.time);
    this.weatherLabel.textContent = WEATHER_LABELS[env.weather];
    this.toggleGrid.checked = env.grid;
    this.toggleShadows.checked = env.shadows;
    this.weatherGrid.querySelectorAll<HTMLButtonElement>('[data-weather]').forEach((button) => {
      const active = button.dataset.weather === env.weather;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
  }

  setTime(time: number): void {
    this.timeSlider.value = String(time);
    this.paintClock(time);
  }

  setObjects(records: ObjectRecord[], selectedId: string | null): void {
    this.records = records;
    const count = records.length;
    this.sceneCount.textContent = count === 0 ? 'vazia' : `${count} ${count === 1 ? 'objeto' : 'objetos'}`;
    this.objectList.hidden = count === 0;
    this.emptyState.hidden = count > 0;
    this.renderObjectList(selectedId);

    if (this.selectedRecord) {
      const updated = records.find((record) => record.id === this.selectedRecord?.id);
      if (updated) {
        this.selectedRecord = updated;
        this.updateInspector(updated);
      }
    }
  }

  setSelection(record: ObjectRecord | null): void {
    this.selectedRecord = record;
    this.inspector.hidden = !record;
    this.updateSelectionControls(!!record);
    this.syncActiveRow();

    if (!record) return;

    this.selName.value = record.name;
    this.selKind.textContent =
      record.kind === 'model'
        ? 'modelo 3d'
        : `${(SHAPE_LABELS[record.shape ?? 'box'] ?? 'forma').toLowerCase()} · primitiva`;
    this.fillFields(record);
    this.colorRow.hidden = record.kind !== 'primitive';
    this.paintSwatch(record.color ?? '');
  }

  updateInspector(record: ObjectRecord): void {
    if (!this.selectedRecord || record.id !== this.selectedRecord.id) return;
    this.selectedRecord = record;
    if (document.activeElement !== this.selName) this.selName.value = record.name;
    this.fillFields(record);
    if (record.kind === 'primitive') this.paintSwatch(record.color ?? '');
  }

  setHistory(canUndo: boolean, canRedo: boolean): void {
    this.btnUndo.disabled = !canUndo;
    this.btnRedo.disabled = !canRedo;
  }

  setSaveState(state: 'saved' | 'saving'): void {
    this.saveState.classList.toggle('saving', state === 'saving');
    this.saveLabel.textContent = state === 'saving' ? 'salvando…' : 'salvo';
  }

  setMode(mode: TransformMode): void {
    this.modeButtons.forEach((button) => {
      button.classList.toggle('active', button.dataset.mode === mode);
    });
  }

  setSnap(enabled: boolean): void {
    this.btnSnap.classList.toggle('active', enabled);
    this.btnSnap.setAttribute('aria-pressed', String(enabled));
  }

  setFps(value: number): void {
    this.fps.textContent = value > 0 ? `${Math.round(value)} fps` : '— fps';
  }

  setLoading(visible: boolean, title?: string, detail?: string): void {
    this.loadingOverlay.hidden = !visible;
    if (title) this.loadingTitle.textContent = title;
    if (detail) this.loadingDetail.textContent = detail;
  }

  hideBoot(): void {
    this.boot.classList.add('is-hidden');
    window.setTimeout(() => {
      this.boot.hidden = true;
    }, 760);
  }

  closePanels(): void {
    this.scenePanel.classList.remove('open');
    this.envPanel.classList.remove('open');
  }

  isModalOpen(): boolean {
    return !this.modal.hidden;
  }

  toast(message: string, tone: 'info' | 'error' | 'success' = 'info'): void {
    while (this.toasts.children.length >= 3) {
      this.toasts.firstElementChild?.remove();
    }
    const element = document.createElement('div');
    element.className = `toast ${tone}`;
    element.textContent = message;
    element.addEventListener('click', () => element.remove());
    this.toasts.appendChild(element);
    window.setTimeout(() => {
      element.classList.add('leaving');
      window.setTimeout(() => element.remove(), 220);
    }, 3800);
  }

  confirm(options: ConfirmOptions): Promise<boolean> {
    return this.openModal(options);
  }

  showHelp(): void {
    void this.openModal({
      title: 'Atalhos e formatos',
      body: `
        <div class="help-list">
          <div class="help-row"><span>Mover / girar / escalar</span><span class="help-keys"><kbd>W</kbd><kbd>E</kbd><kbd>R</kbd></span></div>
          <div class="help-row"><span>Focar no objeto</span><span class="help-keys"><kbd>F</kbd></span></div>
          <div class="help-row"><span>Enquadrar o mundo</span><span class="help-keys"><kbd>H</kbd></span></div>
          <div class="help-row"><span>Duplicar / excluir</span><span class="help-keys"><kbd>Ctrl</kbd><kbd>D</kbd><kbd>Del</kbd></span></div>
          <div class="help-row"><span>Desfazer / refazer</span><span class="help-keys"><kbd>Ctrl</kbd><kbd>Z</kbd><kbd>Shift</kbd><kbd>Z</kbd></span></div>
          <div class="help-row"><span>Salvar mundo</span><span class="help-keys"><kbd>Ctrl</kbd><kbd>S</kbd></span></div>
          <div class="help-row"><span>Ímã de grade</span><span class="help-keys"><kbd>G</kbd></span></div>
          <div class="help-row"><span>Cancelar seleção</span><span class="help-keys"><kbd>Esc</kbd></span></div>
          <div class="help-row"><span>Órbita / zoom</span><span class="help-keys"><kbd>arrastar</kbd><kbd>scroll</kbd></span></div>
        </div>
        <p><strong>Formatos:</strong> GLB, glTF, OBJ (+MTL), FBX, STL, PLY e <strong>.zip</strong> do pacote. Para texturas externas (FBX/OBJ/glTF), arraste o modelo junto da pasta de texturas ou simplesmente o .zip. O importer extrai o .zip e associa as texturas automaticamente pelo nome. RAR precisa ser extraído antes.</p>
        <p><strong>Multiplayer:</strong> na entrada, escolha seu nick e seu ped. Entre com o código de 4 caracteres ou crie uma sala como <strong>admin</strong>: o editor abre para você montar o cenário, enquanto os convidados aguardam. Seu ped já aparece controlável no editor: WASD anda, Shift corre, Espaço pula e arrastar olha. O botão <strong>câmera livre</strong> no rodapé (ou no menu <strong>ped</strong>) volta para a câmera de edição; o menu também ajusta o tamanho (0,5×–2,5×). O botão <strong>chão</strong> abre os pincéis de grama, rua, ladrilho, terra, pedra, areia, rio e apagar, com formato redondo/quadrado, tamanho, maciez nas pontas e <strong>aplicar no mundo todo</strong> para definir o terreno base da cena inteira. A pintura local acompanha qualquer distância. Clique em <strong>começar partida</strong> quando estiver pronto. No jogo: <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> para andar, <kbd>shift</kbd> para correr, <kbd>espaço</kbd> para pular e arraste para olhar.</p>
        <div class="help-note">Texturas PNG/JPG, arquivos .mtl e .bin são guardados junto do modelo, então continuam funcionando ao recarregar, exportar a cena e compartilhar a sala. Em <strong>Atmosfera → Exibição → Colisões</strong>, o editor mostra em ciano a malha exata que bloqueia e em rosa as portas/janelas/vidros/transparentes tratados como passagem. Se uma parede ciano fechar a passagem, use <strong>abrir passagem</strong> e clique nela; o corte fica salvo no mundo. A opção <strong>colisão só onde tem textura</strong> remove de uma vez malhas sem textura (funciona quando o modelo tem fillers sem mapa; modelos com textura em tudo precisam do corte). Cada modelo é normalizado para caber em 3 unidades no maior eixo e apoiado no chão. O mundo é salvo automaticamente neste navegador; use <strong>Exportar cena</strong> para levar os modelos junto em um único arquivo. O editor só fica disponível enquanto você é admin de uma sala; quem entra como convidado espera o admin começar e recupera o próprio mundo ao sair.</div>
      `,
      confirmLabel: 'entendi',
      hideCancel: true,
    });
  }

  // ---------------------------------- eventos --------------------------------

  private bindEvents(): void {
    this.fileInput.accept = `${IMPORT_ACCEPT},${ARCHIVE_ACCEPT}`;
    this.btnImport.addEventListener('click', () => this.fileInput.click());
    this.emptyImport.addEventListener('click', () => this.fileInput.click());

    this.fileInput.addEventListener('change', () => {
      const files = Array.from(this.fileInput.files ?? []);
      this.fileInput.value = '';
      if (files.length) this.callbacks.onFilesSelected(files);
    });

    this.sceneInput.addEventListener('change', () => {
      const file = this.sceneInput.files?.[0];
      this.sceneInput.value = '';
      if (file) this.callbacks.onSceneFileSelected(file);
    });

    this.btnAdd.addEventListener('click', (event) => {
      event.stopPropagation();
      this.toggleMenu(this.addMenu, this.btnAdd);
    });

    this.toggleCollision.addEventListener('change', () => {
      this.callbacks.onToggleCollision(this.toggleCollision.checked);
    });

    this.cutCollision.addEventListener('click', () => {
      this.callbacks.onToggleCollisionCut(!this.cutCollision.classList.contains('is-active'));
    });

    this.clearCuts.addEventListener('click', () => {
      this.callbacks.onClearCollisionCuts();
    });

    this.texturedCollision.addEventListener('change', () => {
      this.callbacks.onToggleTexturedCollision(this.texturedCollision.checked);
    });

    this.pedCamera.addEventListener('click', () => {
      this.callbacks.onControlPed();
    });

    this.btnMore.addEventListener('click', (event) => {
      event.stopPropagation();
      this.toggleMenu(this.moreMenu, this.btnMore);
    });

    this.addMenu.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-shape]');
      if (!button) return;
      const shape = button.dataset.shape as PrimitiveShape;
      this.closeMenus();
      this.closePanels();
      this.callbacks.onAddPrimitive(shape);
    });

    this.moreMenu.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-action]');
      if (!button) return;
      const action = button.dataset.action;
      this.closeMenus();
      if (action === 'new') this.callbacks.onNewWorld();
      else if (action === 'save') this.callbacks.onSaveNow();
      else if (action === 'export') this.callbacks.onExportWorld();
      else if (action === 'import-scene') this.sceneInput.click();
      else if (action === 'help') this.showHelp();
    });

    document.addEventListener('pointerdown', (event) => {
      const target = event.target as Node;
      if (this.addMenu.hidden && this.moreMenu.hidden) return;
      if ((event.target as HTMLElement).closest('.menu-wrap')) return;
      if (!target.isConnected) return;
      this.closeMenus();
    });

    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (!this.modal.hidden) {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.closeModal(false);
        return;
      }
      if (!this.addMenu.hidden || !this.moreMenu.hidden) {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.closeMenus();
        return;
      }
      if (this.scenePanel.classList.contains('open') || this.envPanel.classList.contains('open')) {
        this.closePanels();
      }
    });

    this.worldTitle.addEventListener('change', () => {
      const name = this.worldTitle.value.trim() || 'meu mundo';
      this.worldTitle.value = name;
      this.callbacks.onRenameWorld(name);
    });
    this.worldTitle.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.worldTitle.blur();
    });

    this.timeSlider.addEventListener('input', () => {
      const time = Number(this.timeSlider.value);
      this.paintClock(time);
      this.callbacks.onTimeChange(time);
    });

    byId<HTMLElement>('time-presets').addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-time]');
      if (!button) return;
      const time = Number(button.dataset.time);
      this.timeSlider.value = String(time);
      this.paintClock(time);
      this.callbacks.onTimeChange(time);
    });

    this.weatherGrid.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-weather]');
      if (!button) return;
      this.callbacks.onWeatherChange(button.dataset.weather as WeatherKind);
    });

    this.toggleGrid.addEventListener('change', () => {
      this.callbacks.onToggleGrid(this.toggleGrid.checked);
    });

    this.toggleShadows.addEventListener('change', () => {
      this.callbacks.onToggleShadows(this.toggleShadows.checked);
    });

    this.modeButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const mode = button.dataset.mode as TransformMode;
        this.setMode(mode);
        this.callbacks.onSetMode(mode);
      });
    });

    this.btnSnap.addEventListener('click', () => {
      const enabled = this.btnSnap.getAttribute('aria-pressed') !== 'true';
      this.setSnap(enabled);
      this.callbacks.onToggleSnap();
    });

    this.groundButton.addEventListener('click', () => {
      this.callbacks.onToggleGroundTool(
        !this.groundButton.classList.contains('active'),
      );
    });
    this.closeGround.addEventListener('click', () => {
      this.callbacks.onToggleGroundTool(false);
    });
    this.groundUndo.addEventListener('click', () => this.callbacks.onGroundUndo());
    this.groundClear.addEventListener('click', () => this.callbacks.onGroundClear());
    this.groundSizeInput.addEventListener('input', () => {
      const size = Number(this.groundSizeInput.value);
      if (!Number.isFinite(size)) return;
      this.groundSizeValue.textContent = size.toFixed(1);
      this.callbacks.onGroundSizeChange(size);
    });
    this.groundSoftnessInput.addEventListener('input', () => {
      const softness = Number(this.groundSoftnessInput.value) / 100;
      if (!Number.isFinite(softness)) return;
      this.groundSoftnessValue.textContent = `${Math.round(softness * 100)}%`;
      this.callbacks.onGroundSoftnessChange(softness);
    });
    this.groundWorld.addEventListener('click', () => {
      this.callbacks.onGroundWorldBase();
    });

    this.btnUndo.addEventListener('click', () => this.callbacks.onUndo());
    this.btnRedo.addEventListener('click', () => this.callbacks.onRedo());
    this.btnFocus.addEventListener('click', () => this.callbacks.onFocusSelected());
    this.btnFrame.addEventListener('click', () => this.callbacks.onFrameWorld());
    this.btnDuplicate.addEventListener('click', () => this.callbacks.onDuplicateSelected());
    this.btnDelete.addEventListener('click', () => this.callbacks.onDeleteSelected());
    this.selFocus.addEventListener('click', () => this.callbacks.onFocusSelected());
    this.selDuplicate.addEventListener('click', () => this.callbacks.onDuplicateSelected());
    this.selDelete.addEventListener('click', () => this.callbacks.onDeleteSelected());

    this.selName.addEventListener('change', () => {
      if (!this.selectedRecord) return;
      const name = this.selName.value.trim();
      if (!name) {
        this.selName.value = this.selectedRecord.name;
        return;
      }
      this.callbacks.onRenameObject(this.selectedRecord.id, name);
    });
    this.selName.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') this.selName.blur();
    });

    this.fieldInputs.forEach(({ element, field, axis }) => {
      element.addEventListener('focus', () => this.callbacks.onFieldFocus());
      element.addEventListener('input', () => {
        if (!this.selectedRecord) return;
        const value = Number(element.value);
        if (!Number.isFinite(value)) return;
        this.callbacks.onFieldChange(this.selectedRecord.id, field, axis, value);
      });
    });

    this.objectList.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      const row = target.closest<HTMLElement>('.object-item');
      if (!row) return;
      const id = row.dataset.id;
      if (!id) return;

      const action = target.closest<HTMLButtonElement>('[data-action]')?.dataset.action;
      if (action === 'visibility') {
        event.stopPropagation();
        const record = this.records.find((item) => item.id === id);
        if (record) this.callbacks.onToggleVisible(id, !record.visible);
        return;
      }
      if (action === 'delete') {
        event.stopPropagation();
        this.callbacks.onDeleteObject(id);
        return;
      }
      this.callbacks.onSelectObject(id);
    });

    this.objectList.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const row = (event.target as HTMLElement).closest<HTMLElement>('.object-item');
      if (!row?.dataset.id) return;
      event.preventDefault();
      this.callbacks.onSelectObject(row.dataset.id);
    });

    this.objectList.addEventListener('dblclick', (event) => {
      if ((event.target as HTMLElement).closest('button')) return;
      const row = (event.target as HTMLElement).closest<HTMLElement>('.object-item');
      if (row?.dataset.id) this.callbacks.onFocusObject(row.dataset.id);
    });

    byId<HTMLButtonElement>('btn-scene-toggle').addEventListener('click', () => {
      const open = !this.scenePanel.classList.contains('open');
      this.closePanels();
      this.scenePanel.classList.toggle('open', open);
    });

    byId<HTMLButtonElement>('btn-env-toggle').addEventListener('click', () => {
      const open = !this.envPanel.classList.contains('open');
      this.closePanels();
      this.envPanel.classList.toggle('open', open);
    });

    document.querySelectorAll<HTMLElement>('[data-close]').forEach((button) => {
      button.addEventListener('click', () => this.closePanels());
    });

    this.canvas.addEventListener('pointerdown', () => {
      if (window.matchMedia('(max-width: 900px)').matches) this.closePanels();
    });

    // Modal
    this.modalConfirm.addEventListener('click', () => this.closeModal(true));
    this.modalCancel.addEventListener('click', () => this.closeModal(false));
    this.modal.querySelectorAll('[data-modal-cancel]').forEach((element) => {
      element.addEventListener('click', () => this.closeModal(false));
    });

    this.bindDragAndDrop();
  }

  private bindDragAndDrop(): void {
    const hasFiles = (event: DragEvent): boolean =>
      Array.from(event.dataTransfer?.types ?? []).includes('Files');

    const acceptsFiles = (): boolean =>
      !document.body.classList.contains('in-play') &&
      document.getElementById('lobby')?.hidden !== false &&
      document.getElementById('loading-overlay')?.hidden !== false;

    window.addEventListener('dragenter', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (!acceptsFiles()) return;
      this.dragDepth += 1;
      this.dropOverlay.hidden = false;
    });

    window.addEventListener('dragover', (event) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer && acceptsFiles()) event.dataTransfer.dropEffect = 'copy';
    });

    window.addEventListener('dragleave', (event) => {
      if (!hasFiles(event) && this.dragDepth === 0) return;
      this.dragDepth = Math.max(0, this.dragDepth - 1);
      if (this.dragDepth === 0) this.dropOverlay.hidden = true;
    });

    window.addEventListener('dragend', () => {
      this.dragDepth = 0;
      this.dropOverlay.hidden = true;
    });

    window.addEventListener('drop', (event) => {
      event.preventDefault();
      this.dragDepth = 0;
      this.dropOverlay.hidden = true;
      if (!acceptsFiles()) return;

      const point = { x: event.clientX, y: event.clientY };
      const transfer = event.dataTransfer;
      if (!transfer) return;

      // Lemos as entradas ainda dentro do evento; depois o DataTransfer é limpo.
      const entries = Array.from(transfer.items ?? [])
        .map((item) => item.webkitGetAsEntry?.() ?? null)
        .filter((entry): entry is FileSystemEntry => !!entry);

      void this.handleDrop(entries, transfer, point);
    });
  }

  private async handleDrop(
    entries: FileSystemEntry[],
    transfer: DataTransfer,
    point: { x: number; y: number },
  ): Promise<void> {
    let files: File[];
    if (entries.some((entry) => entry.isDirectory)) {
      const collected = await Promise.all(entries.map((entry) => this.readEntry(entry)));
      files = collected.flat();
    } else {
      files = Array.from(transfer.files ?? []);
    }
    if (!files.length) return;

    const supported = files.filter(
      (file) => isModelFile(file) || isResourceFile(file) || isArchiveFile(file),
    );
    const sceneFile = files.find(isSceneFile);

    if (sceneFile && supported.length === 0) {
      this.callbacks.onSceneFileSelected(sceneFile);
      return;
    }
    if (supported.length) {
      this.callbacks.onFilesSelected(supported, point);
      return;
    }
    this.toast(
      'Formato não suportado. Solte o modelo, o .zip do pacote ou o modelo junto das texturas.',
      'error',
    );
  }

  private async readEntry(entry: FileSystemEntry): Promise<File[]> {
    if (entry.isFile) {
      return new Promise<File[]>((resolve) => {
        (entry as FileSystemFileEntry).file(
          (file) => resolve([file]),
          () => resolve([]),
        );
      });
    }
    if (!entry.isDirectory) return [];

    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const children: FileSystemEntry[] = [];
    while (true) {
      const batch = await new Promise<FileSystemEntry[]>((resolve) => {
        reader.readEntries(
          (entries) => resolve(entries),
          () => resolve([]),
        );
      });
      if (!batch.length) break;
      children.push(...batch);
    }
    const nested = await Promise.all(children.map((child) => this.readEntry(child)));
    return nested.flat();
  }

  // ---------------------------------- render ---------------------------------

  private renderObjectList(selectedId: string | null): void {
    this.objectList.innerHTML = '';
    for (const record of this.records) {
      const row = document.createElement('div');
      row.className = 'object-item';
      row.dataset.id = record.id;
      row.tabIndex = 0;
      row.setAttribute('role', 'button');
      row.setAttribute('aria-pressed', String(record.id === selectedId));
      if (record.id === selectedId) row.classList.add('active');
      if (!record.visible) row.classList.add('is-hidden');

      const iconName =
        record.kind === 'primitive' && record.shape
          ? SHAPE_ICONS[record.shape]
          : 'model';

      row.innerHTML = `
        <span class="obj-icon">${icon(iconName, 15)}</span>
        <span class="obj-name">${escapeHtml(record.name)}</span>
        <span class="obj-actions">
          <button type="button" class="icon-btn tiny" data-action="visibility" aria-label="${record.visible ? 'Ocultar' : 'Mostrar'} ${escapeHtml(record.name)}" title="${record.visible ? 'Ocultar' : 'Mostrar'}">
            ${icon(record.visible ? 'eye' : 'eyeOff', 13)}
          </button>
          <button type="button" class="icon-btn tiny danger" data-action="delete" aria-label="Excluir ${escapeHtml(record.name)}" title="Excluir">
            ${icon('trash', 13)}
          </button>
        </span>
      `;
      this.objectList.appendChild(row);
    }
  }

  private syncActiveRow(): void {
    this.objectList.querySelectorAll<HTMLElement>('.object-item').forEach((row) => {
      const active = row.dataset.id === this.selectedRecord?.id;
      row.classList.toggle('active', active);
      row.setAttribute('aria-pressed', String(active));
    });
  }

  private updateSelectionControls(hasSelection: boolean): void {
    this.btnFocus.disabled = !hasSelection;
    this.btnDuplicate.disabled = !hasSelection;
    this.btnDelete.disabled = !hasSelection;
    this.selFocus.disabled = !hasSelection;
    this.selDuplicate.disabled = !hasSelection;
    this.selDelete.disabled = !hasSelection;
  }

  private buildGroundTools(): void {
    this.groundBrushes.innerHTML = '';
    for (const brush of GROUND_BRUSHES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ground-brush';
      button.dataset.brush = brush.id;
      button.innerHTML = `<span class="ground-swatch" style="background:${brush.color}"></span><span>${brush.label}</span>`;
      button.addEventListener('click', () => {
        this.callbacks.onGroundBrushChange(brush.id);
      });
      this.groundBrushes.appendChild(button);
    }

    this.groundShapes.innerHTML = '';
    for (const shape of GROUND_SHAPES) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.shape = shape.id;
      button.textContent = shape.label;
      button.addEventListener('click', () => {
        this.callbacks.onGroundShapeChange(shape.id);
      });
      this.groundShapes.appendChild(button);
    }
    this.setGroundOptions('grass', 'round', 3, 0.35);
  }

  private collectFields(): void {
    this.inspector
      .querySelectorAll<HTMLInputElement>('input[data-field]')
      .forEach((element) => {
        const field = element.dataset.field as TransformField;
        const axis = Number(element.dataset.axis) as 0 | 1 | 2;
        this.fieldInputs.push({ element, field, axis });
      });
  }

  private fillFields(record: ObjectRecord): void {
    for (const { element, field, axis } of this.fieldInputs) {
      if (document.activeElement === element) continue;
      let value = record[field][axis];
      if (field === 'rotation') value = (value * 180) / Math.PI;
      element.value = String(round(value, field === 'rotation' ? 1 : 2));
    }
  }

  private paintClock(time: number): void {
    this.clockTime.textContent = formatClock(time);
    this.clockPeriod.textContent = dayPeriod(time);
  }

  private buildWeatherGrid(): void {
    this.weatherGrid.innerHTML = '';
    for (const kind of WEATHER_ORDER) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'weather-tile';
      button.dataset.weather = kind;
      button.setAttribute('aria-pressed', 'false');
      button.title = WEATHER_LABELS[kind];
      button.innerHTML = `<span class="ico">${icon(WEATHER_ICONS[kind], 20)}</span><span>${WEATHER_LABELS[kind]}</span>`;
      this.weatherGrid.appendChild(button);
    }
  }

  private buildSwatches(): void {
    this.swatches.innerHTML = '';
    for (const color of PRIMITIVE_PALETTE) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'swatch';
      button.dataset.color = color;
      button.style.background = color;
      button.title = color;
      button.setAttribute('aria-label', `Cor ${color}`);
      button.addEventListener('click', () => {
        if (!this.selectedRecord) return;
        this.callbacks.onColorChange(this.selectedRecord.id, color);
        this.paintSwatch(color);
      });
      this.swatches.appendChild(button);
    }
  }

  private paintSwatch(color: string): void {
    this.swatches.querySelectorAll<HTMLElement>('.swatch').forEach((swatch) => {
      swatch.classList.toggle('active', swatch.dataset.color === color);
    });
  }

  // ----------------------------------- menus ---------------------------------

  private toggleMenu(menu: HTMLElement, button: HTMLButtonElement): void {
    const willOpen = menu.hidden;
    this.closeMenus();
    if (!willOpen) return;
    menu.hidden = false;
    button.setAttribute('aria-expanded', 'true');
  }

  private closeMenus(): void {
    this.addMenu.hidden = true;
    this.moreMenu.hidden = true;
    this.btnAdd.setAttribute('aria-expanded', 'false');
    this.btnMore.setAttribute('aria-expanded', 'false');
  }

  // ----------------------------------- modal ---------------------------------

  private openModal(options: ConfirmOptions & { hideCancel?: boolean }): Promise<boolean> {
    if (this.modalResolver) this.closeModal(false);
    this.modalPreviousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.modalTitle.textContent = options.title;
    this.modalBody.innerHTML = options.body;
    this.modalConfirm.textContent = options.confirmLabel ?? 'confirmar';
    this.modalCancel.textContent = options.cancelLabel ?? 'cancelar';
    this.modalCancel.hidden = options.hideCancel === true;
    this.modalConfirm.classList.toggle('danger', options.danger === true);
    this.modal.hidden = false;
    this.modalConfirm.focus();

    return new Promise<boolean>((resolve) => {
      this.modalResolver = resolve;
    });
  }

  private closeModal(value: boolean): void {
    if (this.modal.hidden) return;
    this.modal.hidden = true;
    this.modalResolver?.(value);
    this.modalResolver = null;
    this.modalPreviousFocus?.focus();
    this.modalPreviousFocus = null;
  }
}
