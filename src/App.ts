import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Environment } from './Environment';
import { GroundPaint } from './GroundPaint';
import { Editor } from './Editor';
import type { EditorObject } from './Editor';
import { UI } from './UI';
import { AssetStore } from './AssetStore';
import { loadModelFromBuffer, isModelFile, isResourceFile } from './Importer';
import {
  clearStoredWorld,
  defaultWorld,
  loadStoredWorld,
  normalizeWorld,
  persistWorld,
} from './WorldStore';
import { WEATHER_PRESETS } from './Weather';
import {
  extractModelArchive,
  isArchiveFile,
  preferTexturedModels,
} from './ImportArchive';
import { CollisionWorld } from './play/CollisionWorld';
import { EditorPedWalk } from './play/EditorPedWalk';
import { RapierCharacter } from './play/RapierCharacter';
import { Lobby } from './play/Lobby';
import { MultiplayerSession } from './play/MultiplayerSession';
import { RoomUI } from './play/RoomUI';
import { SpritePed } from './play/SpritePed';
import { PED_SCALE } from './play/pedScale';
import type {
  ExportedAsset,
  NetPlayer,
  RoomWorldPayload,
  SharePayload,
} from './play/protocol';
import {
  blobToDataURL,
  clamp,
  dataURLToArrayBuffer,
  downloadBlob,
  fileBaseName,
  extensionOf,
  nextFrame,
  safeFileName,
} from './util';
import type {
  AssetSidecar,
  CollisionCut,
  EnvSettings,
  GroundBrush,
  GroundShape,
  ObjectRecord,
  PrimitiveShape,
  TransformMode,
  WorldData,
} from './types';

const CAMERA_START = new THREE.Vector3(11.6, 3.6, -2.4);
const CAMERA_TARGET = new THREE.Vector3(0, 2.4, 0);

interface FocusTween {
  fromPosition: THREE.Vector3;
  toPosition: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  elapsed: number;
  duration: number;
}

interface PrePlayState {
  cameraPosition: THREE.Vector3;
  cameraTarget: THREE.Vector3;
  grid: boolean;
}

export class App {
  private readonly canvas: HTMLCanvasElement;
  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private orbit!: OrbitControls;
  private environment!: Environment;
  private editor!: Editor;
  private ui!: UI;
  private lobby!: Lobby;
  private roomUI!: RoomUI;
  private readonly assets = new AssetStore();

  private settings: EnvSettings = defaultWorld().env;
  private worldName = 'meu mundo';
  private pedPreview: SpritePed | null = null;
  private pedWalk: EditorPedWalk | null = null;
  private pedWalkCollision: CollisionWorld | null = null;
  private pedWalkCharacter: RapierCharacter | null = null;
  private pedWalkActive = false;
  private pedWalkPreparing = false;
  private pedWalkRequest = 0;
  private pedWalkCamera: {
    position: THREE.Vector3;
    target: THREE.Vector3;
    fov: number;
  } | null = null;
  private groundPaint!: GroundPaint;
  private groundToolActive = false;
  private groundBrush: GroundBrush = 'grass';
  private groundShape: GroundShape = 'round';
  private groundSize = 3;
  private groundSoftness = 0.35;
  private groundPainting = false;
  private groundPointerId: number | null = null;
  private groundLastPoint: THREE.Vector3 | null = null;
  private readonly groundRaycaster = new THREE.Raycaster();
  private collisionCuts: CollisionCut[] = [];
  private texturedCollisionOnly = false;
  private collisionCutMode = false;
  private readonly collisionRaycaster = new THREE.Raycaster();
  private collisionDebugEnabled = false;
  private collisionDebugWorld: CollisionWorld | null = null;
  private collisionDebugMesh: THREE.Mesh | null = null;
  private collisionIgnoredMesh: THREE.Mesh | null = null;
  private collisionDebugTimer = 0;
  private ready = false;
  private importing = false;
  private exporting = false;
  private persistenceSuspended = false;
  private roomSession: MultiplayerSession | null = null;
  private roomPhase: 'setup' | 'waiting' | 'playing' | null = null;
  private playState: PrePlayState | null = null;
  private previousWorld: WorldData | null = null;
  private guestWorldLoaded = false;
  private restoringPlay = false;
  private leavePromptOpen = false;

  private elapsed = 0;
  private lastFrame = performance.now();
  private saveTimer = 0;
  private focusTween: FocusTween | null = null;

  private past: string[] = [];
  private future: string[] = [];
  private historyLocked = false;

  private fpsFrames = 0;
  private fpsLast = performance.now();
  private nextFrameAt = 0;
  private static readonly FRAME_MS = 1000 / 60;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
  }

  async init(): Promise<void> {
    const startedAt = performance.now();
    const world = loadStoredWorld() ?? defaultWorld();

    this.setupRenderer();
    this.setupScene();
    this.environment = new Environment(this.scene, this.renderer);
    this.groundPaint = new GroundPaint(this.scene, {
      onBaseColor: (color) => this.environment.setBaseGroundColor(color),
    });

    this.editor = new Editor(this.scene, this.camera, this.canvas, this.orbit, {
      onSelectionChange: (object) => this.ui?.setSelection(object?.record ?? null),
      onObjectsChange: () => {
        if (this.pedWalkActive) this.exitPedWalk();
        this.refreshSceneUI();
        this.scheduleCollisionDebugRebuild();
      },
      onObjectTransform: (object) => {
        this.ui.updateInspector(object.record);
        this.scheduleSave();
        this.scheduleCollisionDebugRebuild();
      },
      onBeforeChange: () => this.pushHistory(),
      onChangeCommitted: () => {
        this.scheduleSave();
        this.scheduleCollisionDebugRebuild();
      },
      onFocusBounds: (center, radius) => this.focusBounds(center, radius),
      onToast: (message, tone) => this.ui?.toast(message, tone),
    });

    this.ui = new UI({
      onFilesSelected: (files, point) => {
        void this.importFiles(files, point);
      },
      onSceneFileSelected: (file) => {
        void this.importSceneFile(file);
      },
      onAddPrimitive: (shape) => this.addPrimitive(shape),
      onTimeChange: (time) => {
        this.settings.time = time;
        this.environment.setTime(time);
        this.scheduleSave();
      },
      onWeatherChange: (weather) => {
        this.settings.weather = weather;
        this.environment.setWeather(weather);
        this.ui.setEnv(this.settings);
        this.scheduleSave();
      },
      onToggleGrid: (value) => {
        this.settings.grid = value;
        this.environment.setGrid(value);
        this.scheduleSave();
      },
      onToggleShadows: (value) => {
        this.settings.shadows = value;
        this.environment.setShadows(value);
        this.scheduleSave();
      },
      onSelectObject: (id) => this.editor.select(id),
      onDeleteObject: (id) => {
        this.editor.select(id);
        this.editor.deleteSelected();
      },
      onFocusObject: (id) => {
        this.editor.select(id);
        this.editor.focusSelected();
      },
      onDeleteSelected: () => this.editor.deleteSelected(),
      onDuplicateSelected: () => this.editor.duplicateSelected(),
      onFocusSelected: () => this.editor.focusSelected(),
      onFrameWorld: () => this.frameWorld(),
      onSetMode: (mode) => this.setMode(mode),
      onToggleSnap: () => {
        this.editor.setSnap(!this.editor.snapEnabled);
        this.ui.setSnap(this.editor.snapEnabled);
      },
      onUndo: () => this.undo(),
      onRedo: () => this.redo(),
      onNewWorld: () => {
        void this.newWorld();
      },
      onSaveNow: () => this.saveNow(),
      onExportWorld: () => {
        void this.exportWorld();
      },
      onRenameWorld: (name) => {
        this.worldName = name;
        this.ui.setWorldName(name);
        this.scheduleSave();
      },
      onRenameObject: (id, name) => this.editor.rename(id, name),
      onToggleVisible: (id, visible) => this.editor.setVisible(id, visible),
      onFieldChange: (id, field, axis, value) => {
        this.editor.setField(id, field, axis, value);
      },
      onFieldFocus: () => this.pushHistory(),
      onColorChange: (id, color) => {
        this.pushHistory();
        this.editor.setColor(id, color);
      },
      onControlPed: () => this.togglePedWalk(),
      onToggleCollision: (value) => this.setCollisionDebug(value),
      onToggleCollisionCut: (value) => this.setCollisionCutMode(value),
      onClearCollisionCuts: () => this.clearCollisionCuts(),
      onToggleTexturedCollision: (value) => this.setTexturedCollisionOnly(value),
      onToggleGroundTool: (value) => this.setGroundTool(value),
      onGroundBrushChange: (brush) => this.setGroundBrush(brush),
      onGroundShapeChange: (shape) => this.setGroundShape(shape),
      onGroundSizeChange: (size) => this.setGroundSize(size),
      onGroundSoftnessChange: (softness) => this.setGroundSoftness(softness),
      onGroundWorldBase: () => this.applyGroundWorldBase(),
      onGroundUndo: () => this.undoGroundPaint(),
      onGroundClear: () => this.clearGroundPaint(),
    });

    this.lobby = new Lobby({
      onCreate: (name, avatar) => {
        void this.createRoom(name, avatar);
      },
      onJoin: (name, avatar, code) => {
        void this.joinRoom(name, avatar, code);
      },
      onClose: () => {
        if (!this.roomSession) this.clearRoomFromUrl();
      },
    });

    this.roomUI = new RoomUI({
      onStart: () => {
        void this.startRoomGame();
      },
      onCloseRoom: () => {
        void this.requestLeaveRoom();
      },
      onLeaveWaiting: () => {
        void this.requestLeaveRoom();
      },
      onToast: (message, tone) => this.ui.toast(message, tone),
    });

    this.ui.setWorldName(this.worldName);
    this.ui.setObjects([], null);
    this.ui.setSelection(null);
    this.ui.setHistory(false, false);
    this.ui.setMode('translate');
    this.ui.setSnap(false);
    this.ui.setFps(0);

    this.applyWorld(world);
    this.bindWindowEvents();
    this.ready = true;

    try {
      await this.restoreObjects(world.objects);
    } catch (error) {
      console.error('[caixa] falha ao restaurar o mundo', error);
      this.ui.toast('O mundo foi aberto, mas alguns modelos falharam.', 'error');
    }

    this.resetHistory();
    this.startLoop();

    // Um pequeno respiro de marca antes de revelar o mundo.
    const remaining = 780 - (performance.now() - startedAt);
    if (remaining > 0) {
      await new Promise((resolve) => window.setTimeout(resolve, remaining));
    }
    // O app abre no lobby de entrada: nick, ped e sala. O editor fica a um
    // clique de distância pelo link "abrir o editor".
    this.lobby.open(this.roomCodeFromUrl());
    await nextFrame();
    this.ui.hideBoot();
    this.ui.setSaveState('saved');
    await nextFrame();
    this.persistNow();
  }

  // --------------------------------- setup -----------------------------------

  private setupRenderer(): void {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
  }

  private setupScene(): void {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      42,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.1,
      2200,
    );
    this.camera.position.copy(CAMERA_START);
    this.applyCameraProjection();

    this.orbit = new OrbitControls(this.camera, this.canvas);
    this.orbit.target.copy(CAMERA_TARGET);
    this.orbit.enableDamping = true;
    this.orbit.dampingFactor = 0.065;
    this.orbit.minDistance = 2;
    this.orbit.maxDistance = 110;
    this.orbit.minPolarAngle = 0.08;
    this.orbit.maxPolarAngle = Math.PI / 2 - 0.015;
    this.orbit.zoomToCursor = true;
    this.orbit.screenSpacePanning = false;
    this.orbit.update();

    this.orbit.addEventListener('start', () => {
      this.focusTween = null;
    });
    this.orbit.addEventListener('end', () => {
      if (this.ready) this.scheduleSave();
    });
  }

  private bindWindowEvents(): void {
    window.addEventListener('resize', this.handleResize);
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('beforeunload', this.handleBeforeUnload);
    this.canvas.addEventListener('pointerdown', this.handleCollisionCutPointer);
    this.canvas.addEventListener('pointerdown', this.handleGroundPointerDown);
    this.canvas.addEventListener('pointermove', this.handleGroundPointerMove);
    this.canvas.addEventListener('pointerup', this.handleGroundPointerUp);
    this.canvas.addEventListener('pointercancel', this.handleGroundPointerUp);
    this.canvas.addEventListener('pointerleave', () => {
      if (!this.groundPainting) this.groundPaint.hidePreview();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.persistNow();
    });
  }

  private startLoop(): void {
    this.lastFrame = performance.now();
    this.renderer.setAnimationLoop(this.tick);
  }

  private tick = (): void => {
    const now = performance.now();
    if (now < this.nextFrameAt) return;
    this.nextFrameAt = now + App.FRAME_MS;

    const delta = Math.min((now - this.lastFrame) / 1000, 0.05);
    this.lastFrame = now;
    this.elapsed += delta;

    if (this.pedWalkActive && this.pedWalk) {
      this.pedWalk.update(delta);
    } else if (this.roomPhase === 'playing' && this.roomSession) {
      this.roomSession.update(delta);
    } else if (this.roomPhase !== 'waiting') {
      this.updateFocus(delta);
      this.orbit.update();
    }
    if (this.roomPhase === 'setup' && !this.pedWalkActive && this.pedPreview) {
      this.pedPreview.update();
    }
    this.groundPaint.update();
    this.environment.update(delta, this.camera, this.elapsed);
    this.renderer.render(this.scene, this.camera);
    this.updateFps();
  };

  private updateFocus(delta: number): void {
    if (!this.focusTween) return;
    const tween = this.focusTween;
    tween.elapsed += delta;
    const t = clamp(tween.elapsed / tween.duration, 0, 1);
    const eased = 1 - (1 - t) ** 3;
    this.camera.position.lerpVectors(tween.fromPosition, tween.toPosition, eased);
    this.orbit.target.lerpVectors(tween.fromTarget, tween.toTarget, eased);
    if (t >= 1) {
      this.focusTween = null;
      this.scheduleSave();
    }
  }

  // --------------------------------- mundo -----------------------------------

  private applyWorld(world: WorldData): void {
    this.worldName = world.name?.trim() || 'meu mundo';
    const fallback = defaultWorld().env;
    const env: EnvSettings = {
      time: Number.isFinite(world.env.time) ? world.env.time : fallback.time,
      weather:
        world.env.weather && world.env.weather in WEATHER_PRESETS
          ? world.env.weather
          : 'clear',
      grid: world.env.grid !== false,
      shadows: world.env.shadows !== false,
    };
    this.settings = env;
    this.collisionCuts = (world.collisionCuts ?? []).map((cut) => ({
      position: [...cut.position] as [number, number, number],
      radius: cut.radius,
    }));
    this.texturedCollisionOnly = world.texturedCollisionOnly === true;
    this.ui.setTexturedCollisionOnly(this.texturedCollisionOnly);
    this.setCollisionCutMode(false);
    this.environment.setTime(env.time);
    this.environment.setWeather(env.weather);
    this.environment.setGrid(env.grid);
    this.environment.setShadows(env.shadows);
    this.groundPaint?.setData(world.groundPaint);

    this.ui.setWorldName(this.worldName);
    this.ui.setEnv(env);

    if (
      world.camera &&
      Array.isArray(world.camera.position) &&
      world.camera.position.length === 3 &&
      Array.isArray(world.camera.target) &&
      world.camera.target.length === 3
    ) {
      this.focusTween = null;
      this.camera.position.fromArray(world.camera.position);
      this.orbit.target.fromArray(world.camera.target);
      this.orbit.update();
    } else {
      this.resetCamera();
    }
  }

  private resetCamera(): void {
    this.focusTween = null;
    this.camera.position.copy(CAMERA_START);
    this.orbit.target.copy(CAMERA_TARGET);
    this.orbit.update();
  }

  private async restoreObjects(records: ObjectRecord[]): Promise<void> {
    if (!records.length) {
      this.editor.loadRecords([]);
      return;
    }

    await this.prepareTemplates(records, false);
    this.editor.loadRecords(records, null);
    this.refreshSceneUI();
  }

  private async prepareTemplates(
    records: ObjectRecord[],
    force: boolean,
  ): Promise<number> {
    const ids = [
      ...new Set(
        records
          .filter((record) => record.kind === 'model' && record.assetId)
          .map((record) => record.assetId as string),
      ),
    ];
    let missing = 0;

    for (let index = 0; index < ids.length; index += 1) {
      const id = ids[index];
      if (!force && this.editor.hasTemplate(id)) continue;
      const asset = await this.assets.get(id);
      if (!asset) {
        missing += 1;
        continue;
      }
      try {
        this.ui.setLoading(
          true,
          'abrindo o mundo',
          `modelo ${index + 1} de ${ids.length}`,
        );
        const template = await loadModelFromBuffer(
          asset.data,
          asset.name,
          asset.sidecars ?? [],
        );
        this.editor.cacheTemplate(id, template);
      } catch (error) {
        console.error(`[caixa] não foi possível restaurar o asset ${id}`, error);
        missing += 1;
      }
    }

    if (ids.length) this.ui.setLoading(false);
    return missing;
  }

  private refreshSceneUI(): void {
    if (!this.ui) return;
    const records = this.editor.getRecords();
    const selected = this.editor.getSelected();
    this.ui.setObjects(records, selected?.id ?? null);
  }

  // -------------------------------- placement --------------------------------

  private groundTarget(): THREE.Vector3 {
    return new THREE.Vector3(this.orbit.target.x, 0, this.orbit.target.z);
  }

  private placement(base: THREE.Vector3 | null, index: number): THREE.Vector3 {
    if (base) {
      return new THREE.Vector3(base.x + index * 1.1, 0, base.z + index * 1.1);
    }
    const center = this.groundTarget();
    const count = this.editor.count + index;
    if (count === 0) return center;
    const angle = count * 2.39996;
    const radius = 2.4;
    return new THREE.Vector3(
      center.x + Math.cos(angle) * radius,
      0,
      center.z + Math.sin(angle) * radius,
    );
  }

  private addPrimitive(shape: PrimitiveShape): void {
    const position = this.placement(null, 0);
    this.editor.addPrimitive(shape, position);
    this.scheduleSave();
  }

  private setMode(mode: TransformMode): void {
    this.editor.setMode(mode);
    this.ui.setMode(mode);
  }

  // --------------------------------- import ----------------------------------

  private async importFiles(
    files: File[],
    point?: { x: number; y: number },
  ): Promise<void> {
    if (this.importing) {
      this.ui.toast('Aguarde a importação atual terminar.', 'info');
      return;
    }

    let incoming = files;
    if (files.some(isArchiveFile)) {
      this.importing = true;
      this.ui.setLoading(true, 'abrindo pacote', 'extraindo modelo e texturas…');
      try {
        const expanded: File[] = [];
        for (const file of files) {
          if (isArchiveFile(file)) {
            expanded.push(...(await extractModelArchive(file)));
          } else {
            expanded.push(file);
          }
        }
        incoming = expanded;
        this.ui.setLoading(
          true,
          'abrindo pacote',
          `${incoming.filter(isModelFile).length} modelo(s), ${incoming.filter(isResourceFile).length} textura(s)`,
        );
      } catch (error) {
        console.error('[caixa] falha ao extrair o pacote', error);
        this.importing = false;
        this.ui.setLoading(false);
        this.ui.toast(
          error instanceof Error ? error.message : 'Não foi possível abrir o pacote.',
          'error',
        );
        return;
      }
    }

    incoming = preferTexturedModels(incoming);
    const models = incoming.filter(isModelFile);
    const resourceFiles = incoming.filter(isResourceFile);
    if (!models.length) {
      this.importing = false;
      this.ui.setLoading(false);
      this.ui.toast(
        resourceFiles.length
          ? 'Selecione também o arquivo do modelo (FBX, OBJ, glTF…).'
          : 'Formato não suportado. Use GLB, glTF, OBJ, STL, FBX, PLY ou um .zip com o modelo.',
        'error',
      );
      return;
    }

    this.importing = true;
    this.ui.setLoading(
      true,
      models.length === 1 ? 'importando modelo' : `importando ${models.length} modelos`,
      resourceFiles.length
        ? `${models[0].name} + ${resourceFiles.length} textura(s)`
        : models[0].name,
    );

    const sidecars: AssetSidecar[] = [];
    const seenSidecars = new Set<string>();
    for (const file of resourceFiles) {
      const name = file.webkitRelativePath || file.name;
      const key = name.replace(/\\/g, '/').toLowerCase();
      if (seenSidecars.has(key)) continue;
      seenSidecars.add(key);
      try {
        sidecars.push({
          name,
          type: file.type,
          data: await file.arrayBuffer(),
        });
      } catch (error) {
        console.warn(`[caixa] não foi possível ler a textura ${file.name}`, error);
      }
    }

    const dropPoint = point ? this.editor.groundPoint(point.x, point.y) : null;
    let added = 0;
    let firstObject: EditorObject | null = null;
    const errors: string[] = [];
    const missingTextures = new Set<string>();
    const appliedTextures = new Set<string>();
    let textureMapTotal = 0;

    for (let index = 0; index < models.length; index += 1) {
      const file = models[index];
      this.ui.setLoading(
        true,
        'importando modelo',
        models.length > 1
          ? `${index + 1} de ${models.length} · ${file.name}`
          : file.name,
      );
      try {
        const buffer = await file.arrayBuffer();
        const template = await loadModelFromBuffer(buffer, file.name, sidecars);
        const applied = template.userData.appliedTextures;
        const usedSidecarNames = new Set<string>();
        if (Array.isArray(applied)) {
          for (const texture of applied) {
            if (typeof texture !== 'string') continue;
            appliedTextures.add(texture);
            usedSidecarNames.add(texture);
          }
        }
        // Guarda só as texturas que o modelo realmente usou, mais os .mtl
        // necessários para reconstruir materiais OBJ. Isso evita levar dezenas
        // de imagens não usadas para o IndexedDB e para a sala.
        const usedSidecars = sidecars.filter(
          (sidecar) =>
            usedSidecarNames.has(sidecar.name) ||
            extensionOf(sidecar.name) === 'mtl',
        );
        const meta = await this.assets.put(
          buffer,
          file.name,
          file.type,
          usedSidecars,
        );
        const position = this.placement(dropPoint, index);
        const object = this.editor.addModel(
          meta.id,
          template,
          fileBaseName(file.name),
          position,
        );
        const missing = template.userData.missingTextures;
        if (Array.isArray(missing)) {
          for (const texture of missing) {
            if (typeof texture === 'string') missingTextures.add(texture);
          }
        }
        if (typeof template.userData.textureMapCount === 'number') {
          textureMapTotal += template.userData.textureMapCount;
        }
        firstObject ??= object;
        added += 1;
      } catch (error) {
        console.error(`[caixa] falha ao importar ${file.name}`, error);
        errors.push(error instanceof Error ? error.message : file.name);
      }
    }

    this.ui.setLoading(false);
    this.importing = false;

    if (added > 0) {
      const textureNote = appliedTextures.size
        ? ` com ${appliedTextures.size} textura(s)`
        : '';
      this.ui.toast(
        added === 1
          ? `Modelo adicionado ao mundo${textureNote}.`
          : `${added} modelos adicionados ao mundo${textureNote}.`,
        'success',
      );
      if (missingTextures.size) {
        const list = [...missingTextures];
        const sample = list.slice(0, 3).join(', ');
        this.ui.toast(
          `${list.length} textura(s) não encontrada(s): ${sample}${
            list.length > 3 ? '…' : ''
          }. Importe o modelo junto com a pasta de texturas ou o .zip completo.`,
          'error',
        );
      } else if (
        textureMapTotal === 0 &&
        appliedTextures.size === 0 &&
        models.some((file) =>
          ['gltf', 'glb', 'fbx', 'obj'].includes(extensionOf(file.name)),
        )
      ) {
        this.ui.toast(
          'O modelo entrou sem texturas. Se o pacote tiver uma versão "_Textured", importe essa versão.',
          'info',
        );
      }
      if (firstObject) this.focusObject(firstObject);
      this.persistNow();
      this.scheduleCollisionDebugRebuild();
    }
    if (errors.length) {
      this.ui.toast(errors[0], 'error');
    }
  }

  private focusObject(object: EditorObject): void {
    const box = new THREE.Box3().setFromObject(object.root);
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const radius = box.getSize(new THREE.Vector3()).length() * 0.5;
    this.focusBounds(center, Math.max(radius, 0.8));
  }

  private frameWorld(): void {
    const bounds = this.editor.getWorldBounds();
    if (!bounds) {
      this.resetCamera();
      this.scheduleSave();
      return;
    }
    const center = bounds.getCenter(new THREE.Vector3());
    const radius = Math.max(bounds.getSize(new THREE.Vector3()).length() * 0.5, 1.2);
    this.focusBounds(center, radius);
  }

  private focusBounds(center: THREE.Vector3, radius: number): void {
    const direction = this.camera.position.clone().sub(this.orbit.target);
    if (direction.lengthSq() < 0.0001) direction.set(0.7, 0.5, 0.9);
    direction.normalize();
    if (direction.y < 0.2) {
      direction.y = 0.2;
      direction.normalize();
    }

    const distance = clamp(radius * 2.8 + 1.8, 4.5, 75);
    const toTarget = center.clone();
    const toPosition = center.clone().addScaledVector(direction, distance);
    toPosition.y = Math.max(toPosition.y, 1.5);

    this.focusTween = {
      fromPosition: this.camera.position.clone(),
      toPosition,
      fromTarget: this.orbit.target.clone(),
      toTarget,
      elapsed: 0,
      duration: 0.55,
    };
  }

  // ------------------------------- scene file --------------------------------

  private async importSceneFile(file: File): Promise<void> {
    if (this.importing) return;
    let payload: SharePayload;
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== 'object') throw new Error('Arquivo inválido.');
      const candidate = parsed as Partial<SharePayload>;
      if (candidate.app !== 'caixa' || !candidate.world) {
        throw new Error('Este arquivo não é uma cena do caixa.');
      }
      const world = normalizeWorld(candidate.world);
      if (!world) throw new Error('A cena está corrompida ou em outro formato.');
      payload = {
        app: 'caixa',
        version: 1,
        exportedAt: candidate.exportedAt ?? '',
        world,
        assets: Array.isArray(candidate.assets) ? candidate.assets : [],
      };
    } catch (error) {
      this.ui.toast(
        error instanceof Error ? error.message : 'Não foi possível abrir a cena.',
        'error',
      );
      return;
    }

    const confirmed = await this.ui.confirm({
      title: 'Abrir esta cena?',
      body: `O mundo atual será substituído por <strong>${escapeHtml(payload.world.name)}</strong>. Se quiser guardar o que existe agora, exporte a cena antes.`,
      confirmLabel: 'abrir cena',
    });
    if (!confirmed) return;

    this.importing = true;
    this.ui.setLoading(true, 'abrindo a cena', 'restaurando modelos…');

    try {
      for (const asset of payload.assets) {
        if (
          !asset?.id ||
          typeof asset.data !== 'string' ||
          !asset.data.startsWith('data:')
        ) {
          continue;
        }
        try {
          const data = await dataURLToArrayBuffer(asset.data);
          const sidecars: AssetSidecar[] = [];
          for (const sidecar of asset.sidecars ?? []) {
            if (
              !sidecar?.name ||
              typeof sidecar.data !== 'string' ||
              !sidecar.data.startsWith('data:')
            ) {
              continue;
            }
            try {
              sidecars.push({
                name: sidecar.name,
                type: sidecar.type || 'application/octet-stream',
                data: await dataURLToArrayBuffer(sidecar.data),
              });
            } catch (error) {
              console.warn(
                `[caixa] textura inválida na cena: ${asset.id}/${sidecar.name}`,
                error,
              );
            }
          }
          await this.assets.putWithId(
            asset.id,
            data,
            asset.name || asset.id,
            asset.type || 'application/octet-stream',
            sidecars,
          );
        } catch (error) {
          console.warn(`[caixa] asset inválido na cena: ${asset.id}`, error);
        }
      }

      this.editor.select(null);
      await this.prepareTemplates(payload.world.objects, true);
      this.ui.setLoading(true, 'abrindo a cena', 'montando o mundo…');
      this.applyWorld(payload.world);
      this.editor.loadRecords(payload.world.objects, null);
      this.refreshSceneUI();
      this.resetHistory();
      this.ui.setLoading(false);
      this.ui.toast('Cena aberta.', 'success');
      this.persistNow();
      this.scheduleCollisionDebugRebuild();
    } catch (error) {
      console.error('[caixa] falha ao abrir cena', error);
      this.ui.setLoading(false);
      this.ui.toast('Não foi possível abrir a cena.', 'error');
    } finally {
      this.importing = false;
    }
  }

  private async buildRoomWorld(): Promise<{
    payload: RoomWorldPayload;
    missing: number;
  }> {
    const world = this.buildWorld();
    const usedIds = [
      ...new Set(
        world.objects
          .filter((record) => record.kind === 'model' && record.assetId)
          .map((record) => record.assetId as string),
      ),
    ];
    const exportedAssets: ExportedAsset[] = [];
    let missing = 0;

    for (const id of usedIds) {
      const asset = await this.assets.get(id);
      if (!asset) {
        missing += 1;
        continue;
      }
      const blob = new Blob([asset.data], {
        type: asset.type || 'application/octet-stream',
      });
      const sidecars: NonNullable<ExportedAsset['sidecars']> = [];
      for (const sidecar of asset.sidecars ?? []) {
        const sidecarBlob = new Blob([sidecar.data], {
          type: sidecar.type || 'application/octet-stream',
        });
        sidecars.push({
          name: sidecar.name,
          type: sidecar.type || 'application/octet-stream',
          data: await blobToDataURL(sidecarBlob),
        });
      }
      exportedAssets.push({
        id,
        name: asset.name,
        type: asset.type,
        data: await blobToDataURL(blob),
        sidecars: sidecars.length ? sidecars : undefined,
      });
    }

    return { payload: { world, assets: exportedAssets }, missing };
  }

  private async exportWorld(): Promise<void> {
    if (this.exporting) return;
    this.exporting = true;
    this.ui.setLoading(true, 'preparando a exportação', 'reunindo modelos…');

    try {
      await nextFrame();
      const { payload: roomWorld, missing } = await this.buildRoomWorld();
      const payload: SharePayload = {
        app: 'caixa',
        version: 1,
        exportedAt: new Date().toISOString(),
        world: roomWorld.world,
        assets: roomWorld.assets,
      };
      const blob = new Blob([JSON.stringify(payload)], {
        type: 'application/json',
      });
      downloadBlob(blob, `${safeFileName(roomWorld.world.name)}.caixa.json`);
      this.ui.setLoading(false);
      this.ui.toast(
        missing
          ? `Cena exportada, mas ${missing} modelo(s) não estavam no navegador.`
          : 'Cena exportada com os modelos.',
        missing ? 'error' : 'success',
      );
    } catch (error) {
      console.error('[caixa] falha ao exportar', error);
      this.ui.setLoading(false);
      this.ui.toast('Não foi possível exportar a cena.', 'error');
    } finally {
      this.exporting = false;
    }
  }

  private async newWorld(): Promise<void> {
    const confirmed = await this.ui.confirm({
      title: 'Começar um novo mundo?',
      body: 'O mundo atual será apagado deste navegador. Exporte a cena antes se quiser guardá-la.',
      confirmLabel: 'novo mundo',
      danger: true,
    });
    if (!confirmed) return;

    clearStoredWorld();
    this.editor.select(null);
    this.editor.loadRecords([]);
    const fresh = defaultWorld();
    this.worldName = fresh.name;
    this.settings = fresh.env;
    this.environment.setTime(fresh.env.time);
    this.environment.setWeather(fresh.env.weather);
    this.environment.setGrid(fresh.env.grid);
    this.environment.setShadows(fresh.env.shadows);
    this.groundPaint.clear();
    this.ui.setWorldName(this.worldName);
    this.ui.setEnv(fresh.env);
    this.ui.setMode('translate');
    this.ui.setSnap(false);
    this.editor.setMode('translate');
    this.editor.setSnap(false);
    this.resetCamera();
    this.resetHistory();
    this.refreshSceneUI();
    this.persistNow();
    this.scheduleCollisionDebugRebuild();
    this.ui.toast('Novo mundo, caixa vazia.', 'success');
  }

  // -------------------------------- multiplayer ------------------------------

  private collisionObjects(): THREE.Object3D[] {
    return this.editor
      .getRecords()
      .map((record) => this.editor.getObject(record.id)?.root)
      .filter((root): root is THREE.Group => !!root);
  }

  private showPedPreview(session: MultiplayerSession): void {
    this.clearPedPreview();
    const self = session.getPlayers().find((player) => player.id === session.youIdValue);
    if (!self) return;
    const avatar = new SpritePed({
      image: self.avatar,
      name: self.name,
      local: true,
      scale: self.scale,
    });
    avatar.root.position.set(self.state.x, self.state.y, self.state.z);
    this.scene.add(avatar.root);
    this.pedPreview = avatar;
  }

  private clearPedPreview(): void {
    this.pedPreview?.dispose();
    this.pedPreview = null;
  }

  private setGroundTool(active: boolean): void {
    if (active && (this.roomPhase !== 'setup' || !this.pedPreview)) return;
    if (this.groundToolActive === active) {
      this.ui.setGroundTool(active);
      return;
    }
    if (active) {
      if (this.pedWalkActive) this.exitPedWalk();
      if (this.collisionCutMode) this.setCollisionCutMode(false);
      this.groundToolActive = true;
      this.editor.setInteractive(false);
      this.orbit.enabled = true;
      this.orbit.mouseButtons.LEFT = null;
      this.orbit.mouseButtons.MIDDLE = THREE.MOUSE.DOLLY;
      this.orbit.mouseButtons.RIGHT = THREE.MOUSE.ROTATE;
      document.body.classList.add('ground-tool');
      this.ui.setGroundTool(true);
      this.ui.setGroundOptions(
        this.groundBrush,
        this.groundShape,
        this.groundSize,
        this.groundSoftness,
      );
    } else {
      if (this.groundPainting) this.finishGroundStroke();
      this.groundToolActive = false;
      this.groundPaint.hidePreview();
      this.editor.setInteractive(this.roomPhase === 'setup' && !this.pedWalkActive);
      this.orbit.enabled = this.roomPhase === 'setup' && !this.pedWalkActive;
      this.orbit.mouseButtons.LEFT = THREE.MOUSE.ROTATE;
      this.orbit.mouseButtons.MIDDLE = THREE.MOUSE.DOLLY;
      this.orbit.mouseButtons.RIGHT = THREE.MOUSE.PAN;
      document.body.classList.remove('ground-tool');
      this.ui.setGroundTool(false);
    }
  }

  private applyGroundWorldBase(): void {
    const brush = this.groundBrush === 'erase' ? null : this.groundBrush;
    this.groundPaint.setBaseBrush(brush);
    this.scheduleSave();
    this.ui.toast(
      brush
        ? 'Terreno aplicado no mundo todo.'
        : 'Terreno do mundo removido; voltou o chão padrão.',
      'success',
    );
  }

  private setGroundBrush(brush: GroundBrush): void {
    this.groundBrush = brush;
    this.ui.setGroundOptions(
      this.groundBrush,
      this.groundShape,
      this.groundSize,
      this.groundSoftness,
    );
    this.refreshGroundPreview();
  }

  private setGroundShape(shape: GroundShape): void {
    this.groundShape = shape;
    this.ui.setGroundOptions(
      this.groundBrush,
      this.groundShape,
      this.groundSize,
      this.groundSoftness,
    );
    this.refreshGroundPreview();
  }

  private setGroundSize(size: number): void {
    this.groundSize = Math.min(10, Math.max(0.5, size));
    this.ui.setGroundOptions(
      this.groundBrush,
      this.groundShape,
      this.groundSize,
      this.groundSoftness,
    );
    this.refreshGroundPreview();
  }

  private setGroundSoftness(softness: number): void {
    this.groundSoftness = Math.min(1, Math.max(0, softness));
    this.ui.setGroundOptions(
      this.groundBrush,
      this.groundShape,
      this.groundSize,
      this.groundSoftness,
    );
    this.refreshGroundPreview();
  }

  private undoGroundPaint(): void {
    this.groundPaint.undo();
    this.scheduleSave();
  }

  private clearGroundPaint(): void {
    this.groundPaint.clear();
    this.scheduleSave();
    this.ui.toast('Pintura do chão limpa.', 'info');
  }

  private refreshGroundPreview(): void {
    if (!this.groundToolActive || !this.groundLastPoint) return;
    this.groundPaint.showPreview(
      this.groundLastPoint,
      this.groundShape,
      this.groundSize,
      this.groundBrush,
    );
  }

  private handleGroundPointerDown = (event: PointerEvent): void => {
    if (!this.groundToolActive || event.button !== 0) return;
    const point = this.groundPointFromEvent(event);
    if (!point) return;
    event.preventDefault();
    event.stopPropagation();
    this.groundPainting = true;
    this.groundPointerId = event.pointerId;
    this.groundLastPoint = point;
    this.groundPaint.beginStroke(
      this.groundBrush,
      this.groundShape,
      this.groundSize,
      this.groundSoftness,
      point.x,
      point.z,
    );
    this.groundPaint.showPreview(
      point,
      this.groundShape,
      this.groundSize,
      this.groundBrush,
    );
    try {
      this.canvas.setPointerCapture(event.pointerId);
    } catch {
      // sem captura em alguns ambientes
    }
  };

  private handleGroundPointerMove = (event: PointerEvent): void => {
    if (!this.groundToolActive) return;
    const point = this.groundPointFromEvent(event);
    if (!point) {
      this.groundPaint.hidePreview();
      return;
    }
    this.groundLastPoint = point;
    this.groundPaint.showPreview(
      point,
      this.groundShape,
      this.groundSize,
      this.groundBrush,
    );
    if (!this.groundPainting || this.groundPointerId !== event.pointerId) return;
    event.preventDefault();
    event.stopPropagation();
    this.groundPaint.extendTo(point.x, point.z);
  };

  private handleGroundPointerUp = (event: PointerEvent): void => {
    if (
      this.groundPointerId !== null &&
      event.pointerId !== this.groundPointerId
    ) {
      return;
    }
    this.finishGroundStroke();
  };

  private finishGroundStroke(): void {
    if (!this.groundPainting) return;
    this.groundPainting = false;
    this.groundPointerId = null;
    if (this.groundPaint.endStroke()) this.scheduleSave();
  }

  private groundPointFromEvent(event: PointerEvent): THREE.Vector3 | null {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const ndc = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.groundRaycaster.setFromCamera(ndc, this.camera);
    return this.groundPaint.pick(this.groundRaycaster.ray);
  }

  private togglePedWalk(): void {
    if (this.groundToolActive) this.setGroundTool(false);
    if (this.pedWalkActive) {
      this.exitPedWalk();
      return;
    }
    void this.enterPedWalk();
  }

  private async enterPedWalk(): Promise<void> {
    if (
      this.pedWalkActive ||
      this.pedWalkPreparing ||
      this.roomPhase !== 'setup' ||
      !this.pedPreview
    ) {
      return;
    }
    this.setCollisionCutMode(false);
    if (this.groundToolActive) this.setGroundTool(false);
    const request = ++this.pedWalkRequest;
    this.pedWalkPreparing = true;
    this.ui.setLoading(true, 'preparando o ped', 'iniciando a física…');
    const savedCamera = {
      position: this.camera.position.clone(),
      target: this.orbit.target.clone(),
      fov: this.camera.fov,
    };
    let collision: CollisionWorld | null = null;
    let character: RapierCharacter | null = null;
    try {
      collision = new CollisionWorld(
        this.collisionObjects(),
        this.collisionCuts,
        this.texturedCollisionOnly,
      );
      character = await RapierCharacter.create({
        collision,
        spawn: this.pedPreview.root.position,
        scale: PED_SCALE,
      });
      if (
        request !== this.pedWalkRequest ||
        this.roomPhase !== 'setup' ||
        !this.pedPreview ||
        !this.roomSession
      ) {
        character.dispose();
        collision.dispose();
        this.ui.setLoading(false);
        return;
      }

      this.pedWalkCollision = collision;
      this.pedWalkCharacter = character;
      this.pedWalkCamera = savedCamera;
      this.pedWalk = new EditorPedWalk({
        camera: this.camera,
        dom: this.canvas,
        avatar: this.pedPreview,
        collision,
        character,
      });
      this.pedWalkActive = true;
      this.pedWalkPreparing = false;
      this.focusTween = null;
      this.editor.setInteractive(false);
      this.orbit.enabled = false;
      this.ui.setPedCameraMode(true);
      this.ui.setLoading(false);
    } catch (error) {
      console.error('[caixa] falha ao iniciar o teste do ped', error);
      character?.dispose();
      collision?.dispose();
      if (request === this.pedWalkRequest) {
        this.pedWalkPreparing = false;
        this.ui.setLoading(false);
        this.ui.toast(
          error instanceof Error
            ? error.message
            : 'Não foi possível iniciar a física do ped.',
          'error',
        );
      }
    }
  }

  private exitPedWalk(): void {
    const wasPreparing = this.pedWalkPreparing;
    this.pedWalkRequest += 1;
    this.pedWalkPreparing = false;
    if (!this.pedWalkActive && !this.pedWalk && !this.pedWalkCharacter) {
      if (wasPreparing) this.ui.setLoading(false);
      this.ui.setPedCameraMode(false);
      return;
    }
    this.pedWalk?.dispose();
    this.pedWalk = null;
    this.pedWalkCharacter?.dispose();
    this.pedWalkCharacter = null;
    this.pedWalkCollision?.dispose();
    this.pedWalkCollision = null;
    this.pedWalkActive = false;

    if (this.pedWalkCamera) {
      this.camera.position.copy(this.pedWalkCamera.position);
      this.orbit.target.copy(this.pedWalkCamera.target);
      this.camera.fov = this.pedWalkCamera.fov;
      this.camera.updateProjectionMatrix();
      this.orbit.update();
      this.pedWalkCamera = null;
    }
    this.focusTween = null;
    this.editor.setInteractive(true);
    this.orbit.enabled = true;
    this.ui.setPedCameraMode(false);
  }

  private setCollisionDebug(enabled: boolean): void {
    this.collisionDebugEnabled = enabled;
    if (!enabled) this.setCollisionCutMode(false);
    window.clearTimeout(this.collisionDebugTimer);
    this.clearCollisionDebugRendering();
    if (!enabled) {
      this.ui.setCollisionDebug(false);
      return;
    }

    this.ui.setCollisionDebug(true, 'montando a malha de colisão…');
    this.rebuildCollisionDebug(true);
  }

  private setCollisionCutMode(active: boolean): void {
    if (active && this.groundToolActive) this.setGroundTool(false);
    if (
      active &&
      (!this.collisionDebugEnabled ||
        this.roomPhase !== 'setup' ||
        this.pedWalkActive ||
        !this.pedPreview)
    ) {
      if (active && this.pedWalkActive) {
        this.ui.toast('Use a câmera livre para cortar a colisão.', 'info');
      }
      return;
    }
    if (this.collisionCutMode === active) {
      this.ui.setCollisionCutMode(active);
      return;
    }
    this.collisionCutMode = active;
    document.body.classList.toggle('cutting-collision', active);
    if (active) {
      this.editor.setInteractive(false);
      this.orbit.enabled = false;
    } else if (this.roomPhase === 'setup' && !this.pedWalkActive) {
      this.editor.setInteractive(true);
      this.orbit.enabled = true;
    }
    this.ui.setCollisionCutMode(active);
  }

  private clearCollisionCuts(): void {
    if (this.pedWalkActive) this.exitPedWalk();
    if (!this.collisionCuts.length) return;
    this.collisionCuts = [];
    this.rebuildCollisionDebug(false);
    this.scheduleSave();
    this.ui.toast('Cortes de colisão removidos.', 'info');
  }

  private setTexturedCollisionOnly(value: boolean): void {
    if (this.pedWalkActive) this.exitPedWalk();
    this.texturedCollisionOnly = value;
    this.ui.setTexturedCollisionOnly(value);
    this.scheduleSave();
    if (this.collisionDebugEnabled) {
      this.rebuildCollisionDebug(false);
    }
    this.ui.toast(
      value
        ? 'Colisão restrita a malhas com textura.'
        : 'Colisão voltou a usar todas as malhas.',
      'info',
    );
  }

  private handleCollisionCutPointer = (event: PointerEvent): void => {
    if (
      !this.collisionCutMode ||
      !this.collisionDebugEnabled ||
      !this.collisionDebugMesh ||
      this.roomPhase !== 'setup'
    ) {
      return;
    }
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const ndc = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.collisionRaycaster.setFromCamera(ndc, this.camera);
    const hits = this.collisionRaycaster.intersectObject(
      this.collisionDebugMesh,
      false,
    );
    const hit = hits[0];
    if (!hit) {
      this.ui.toast('Clique em cima das linhas ciano para abrir a passagem.', 'info');
      return;
    }
    this.collisionCuts.push({
      position: [hit.point.x, hit.point.y, hit.point.z],
      radius: 1,
    });
    this.collisionCuts = this.collisionCuts.slice(-200);
    this.rebuildCollisionDebug(false);
    this.scheduleSave();
    this.ui.toast('Passagem aberta na colisão.', 'success');
  };

  private scheduleCollisionDebugRebuild(): void {
    if (!this.collisionDebugEnabled || this.roomPhase !== 'setup') return;
    window.clearTimeout(this.collisionDebugTimer);
    this.ui.setCollisionDebug(true, 'recalculando a malha de colisão…');
    this.collisionDebugTimer = window.setTimeout(() => {
      this.rebuildCollisionDebug(false);
    }, 320);
  }

  private rebuildCollisionDebug(announce: boolean): void {
    if (!this.collisionDebugEnabled) return;
    this.clearCollisionDebugRendering();

    const world = new CollisionWorld(
      this.collisionObjects(),
      this.collisionCuts,
      this.texturedCollisionOnly,
    );
    const geometry = world.debugGeometry;
    const stats = world.stats;
    this.collisionDebugWorld = world;

    if (!geometry || stats.triangles === 0) {
      this.ui.setCollisionDebug(true, 'sem malhas de colisão — só o chão base y=0');
      if (announce) this.ui.toast('Nenhuma malha de colisão no mundo.', 'info');
      return;
    }

    const material = new THREE.MeshBasicMaterial({
      color: 0x62ddff,
      wireframe: true,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      depthTest: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
      toneMapped: false,
      fog: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = 40;
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.collisionDebugMesh = mesh;

    const ignoredGeometry = world.ignoredDebugGeometry;
    if (ignoredGeometry) {
      const ignoredMaterial = new THREE.MeshBasicMaterial({
        color: 0xff6ad5,
        wireframe: true,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
        depthTest: true,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        toneMapped: false,
        fog: false,
      });
      const ignoredMesh = new THREE.Mesh(ignoredGeometry, ignoredMaterial);
      ignoredMesh.renderOrder = 41;
      ignoredMesh.frustumCulled = false;
      this.scene.add(ignoredMesh);
      this.collisionIgnoredMesh = ignoredMesh;
    }

    const triangles = stats.triangles.toLocaleString('pt-BR');
    const meshes = stats.meshes.toLocaleString('pt-BR');
    const ignored = stats.ignored.toLocaleString('pt-BR');
    const ignoredNote = stats.ignored
      ? `\n${ignored} malhas ignoradas (porta/janela/vidro/sem textura)`
      : '';
    const cutsNote = this.collisionCuts.length
      ? `\n${this.collisionCuts.length} corte(s) de passagem`
      : '';
    this.ui.setCollisionDebug(
      true,
      `${triangles} triângulos · ${meshes} malhas${ignoredNote}${cutsNote}\nciano = colisão · rosa = passável`,
    );
    if (announce) {
      this.ui.toast(
        `Colisões visíveis: ${triangles} triângulos em ${meshes} malhas.`,
        'info',
      );
    }
  }

  private clearCollisionDebugRendering(): void {
    window.clearTimeout(this.collisionDebugTimer);
    if (this.collisionDebugMesh) {
      this.scene.remove(this.collisionDebugMesh);
      (this.collisionDebugMesh.material as THREE.Material).dispose();
      this.collisionDebugMesh = null;
    }
    if (this.collisionIgnoredMesh) {
      this.scene.remove(this.collisionIgnoredMesh);
      (this.collisionIgnoredMesh.material as THREE.Material).dispose();
      this.collisionIgnoredMesh = null;
    }
    this.collisionDebugWorld?.dispose();
    this.collisionDebugWorld = null;
  }

  private disableCollisionDebug(): void {
    this.collisionDebugEnabled = false;
    this.setCollisionCutMode(false);
    this.clearCollisionDebugRendering();
    this.ui.setCollisionDebug(false);
  }

  private createRoomSession(): MultiplayerSession {
    return new MultiplayerSession({
      scene: this.scene,
      camera: this.camera,
      dom: this.canvas,
      callbacks: {
        onToast: (message, tone) => this.ui.toast(message, tone),
        onRequestExit: () => {
          void this.requestLeaveRoom();
        },
        onEnded: (reason) => {
          void this.handleRoomEnded(reason);
        },
        onPlayersChanged: (players, youId) => {
          this.handlePlayersChanged(players, youId);
        },
        onRoomStarted: (world) => {
          void this.handleGuestRoomStarted(world);
        },
      },
    });
  }

  private beginPlay(session: MultiplayerSession): void {
    this.playState = {
      cameraPosition: this.camera.position.clone(),
      cameraTarget: this.orbit.target.clone(),
      grid: this.settings.grid,
    };
    this.focusTween = null;
    this.editor.setInteractive(false);
    this.orbit.enabled = false;
    this.environment.setGrid(false);
    this.environment.setMarkerVisible(false);
    this.persistenceSuspended = true;
    this.ui.closePanels();
  }

  private async createRoom(name: string, avatar: string): Promise<void> {
    if (this.roomSession || this.restoringPlay) return;
    let session: MultiplayerSession | null = null;

    try {
      this.lobby.setBusy(true, 'criando a sala…');
      session = this.createRoomSession();
      const joined = await session.connectHost(name, avatar);

      this.roomSession = session;
      this.roomPhase = 'setup';
      this.playState = null;
      this.previousWorld = null;
      this.guestWorldLoaded = false;
      this.persistenceSuspended = false;

      this.lobby.close();
      this.roomUI.showAdminBar(joined.code, session.getPlayers(), session.youIdValue);
      document.body.classList.add('in-room-setup');
      this.editor.setInteractive(true);
      this.orbit.enabled = true;
      this.environment.setMarkerVisible(true);
      this.environment.setGrid(this.settings.grid);
      this.applyCameraProjection();
      this.setRoomInUrl(joined.code);
      this.showPedPreview(session);
      this.ui.setPedCameraMode(false);
      void this.enterPedWalk();

      this.ui.toast(
        `Sala ${joined.code} criada. WASD controla o ped; use câmera livre para editar.`,
        'success',
      );
    } catch (error) {
      console.error('[caixa] falha ao criar a sala', error);
      session?.dispose();
      this.clearPedPreview();
      this.roomSession = null;
      this.roomPhase = null;
      this.roomUI.hideAdminBar();
      document.body.classList.remove('in-room-setup');
      this.lobby.open();
      this.lobby.showError(
        error instanceof Error ? error.message : 'Não foi possível criar a sala.',
      );
    }
  }

  private async joinRoom(name: string, avatar: string, code: string): Promise<void> {
    if (this.roomSession || this.restoringPlay) return;
    const previousWorld = this.buildWorld();
    let session: MultiplayerSession | null = null;
    let joinedRoom = false;

    try {
      this.lobby.setBusy(true, 'entrando na sala…');
      session = this.createRoomSession();
      const joined = await session.connectGuest(name, avatar, code);
      joinedRoom = true;

      this.roomSession = session;
      this.roomPhase = joined.state === 'playing' ? 'playing' : 'waiting';
      this.previousWorld = previousWorld;
      this.guestWorldLoaded = false;
      this.playState = null;
      this.lobby.close();
      this.setRoomInUrl(joined.code);

      if (joined.state === 'playing') {
        if (!joined.world) throw new Error('A partida não enviou o mundo.');
        this.persistenceSuspended = true;
        document.body.classList.add('in-waiting');
        await this.enterGuestPlay(joined.world);
      } else {
        this.persistenceSuspended = true;
        this.editor.setInteractive(false);
        this.orbit.enabled = false;
        document.body.classList.add('in-waiting');
        const admin = session.getPlayers().find((player) => player.host);
        this.roomUI.showWaiting(
          joined.code,
          session.getPlayers(),
          session.youIdValue,
          admin?.name ?? 'admin',
        );
        this.ui.toast(
          `Você entrou na sala ${joined.code}. Aguardando o admin.`,
          'success',
        );

        // O admin pode ter iniciado entre a resposta de join e a montagem da espera.
        if (session.state === 'playing' && session.joinedWorld) {
          void this.handleGuestRoomStarted(session.joinedWorld);
        }
      }
    } catch (error) {
      console.error('[caixa] falha ao entrar na sala', error);
      await this.abortGuestEntry(
        session,
        joinedRoom,
        code,
        error instanceof Error ? error.message : 'Não foi possível entrar na sala.',
      );
    }
  }

  private async enterGuestPlay(world: RoomWorldPayload): Promise<void> {
    const session = this.roomSession;
    if (!session) throw new Error('A sala foi encerrada.');

    this.roomUI.hideWaiting();
    document.body.classList.remove('in-waiting');
    this.ui.setLoading(true, 'carregando o mundo da sala', 'preparando modelos…');
    this.guestWorldLoaded = true;

    await this.loadSharedWorld(world);
    session.setCollisionObjects(
      this.collisionObjects(),
      this.collisionCuts,
      this.texturedCollisionOnly,
    );
    this.persistenceSuspended = true;
    this.roomPhase = 'playing';
    this.beginPlay(session);
    await session.start();
    this.ui.setLoading(false);
    this.ui.toast('Partida iniciada.', 'success');
  }

  private async handleGuestRoomStarted(world: RoomWorldPayload): Promise<void> {
    if (!this.roomSession || this.roomPhase !== 'waiting') return;
    this.roomPhase = 'playing';
    try {
      await this.enterGuestPlay(world);
    } catch (error) {
      console.error('[caixa] falha ao carregar a partida', error);
      await this.abortGuestEntry(
        this.roomSession,
        true,
        '',
        'O admin iniciou, mas não foi possível carregar o mundo.',
      );
    }
  }

  private async abortGuestEntry(
    session: MultiplayerSession | null,
    joinedRoom: boolean,
    code: string,
    message: string,
  ): Promise<void> {
    this.ui.setLoading(false);
    if (session) {
      if (joinedRoom) session.abort();
      else session.dispose();
    }
    this.roomSession = null;
    this.roomPhase = null;
    this.leavePromptOpen = false;
    this.roomUI.hideWaiting();
    this.roomUI.hideAdminBar();
    document.body.classList.remove('in-waiting', 'in-room-setup');

    let restored = true;
    if (this.guestWorldLoaded && this.previousWorld) {
      try {
        await this.restoreWorldData(this.previousWorld);
      } catch (error) {
        console.error('[caixa] falha ao restaurar o mundo anterior', error);
        restored = false;
      }
    }
    this.guestWorldLoaded = false;
    this.previousWorld = null;
    this.playState = null;
    this.editor.setInteractive(true);
    this.orbit.enabled = true;
    this.environment.setMarkerVisible(true);
    this.applyCameraProjection();
    if (restored) {
      this.persistenceSuspended = false;
      this.persistNow();
    }
    this.ui.setLoading(false);
    if (!code) this.clearRoomFromUrl();
    this.lobby.open(code);
    this.lobby.showError(
      restored
        ? message
        : 'Não foi possível restaurar seu mundo anterior. Recarregue a página para voltar a ele.',
    );
  }

  private async loadSharedWorld(roomWorld: RoomWorldPayload): Promise<void> {
    const world = normalizeWorld(roomWorld.world);
    if (!world) throw new Error('O mundo da sala está corrompido.');

    for (const asset of roomWorld.assets) {
      if (
        !asset?.id ||
        typeof asset.data !== 'string' ||
        !asset.data.startsWith('data:')
      ) {
        continue;
      }
      try {
        const data = await dataURLToArrayBuffer(asset.data);
        const sidecars: AssetSidecar[] = [];
        for (const sidecar of asset.sidecars ?? []) {
          if (
            !sidecar?.name ||
            typeof sidecar.data !== 'string' ||
            !sidecar.data.startsWith('data:')
          ) {
            continue;
          }
          try {
            sidecars.push({
              name: sidecar.name,
              type: sidecar.type || 'application/octet-stream',
              data: await dataURLToArrayBuffer(sidecar.data),
            });
          } catch (error) {
            console.warn(
              `[caixa] textura inválida na sala: ${asset.id}/${sidecar.name}`,
              error,
            );
          }
        }
        await this.assets.putWithId(
          asset.id,
          data,
          asset.name || asset.id,
          asset.type || 'application/octet-stream',
          sidecars,
        );
      } catch (error) {
        console.warn(`[caixa] asset inválido na sala: ${asset.id}`, error);
      }
    }

    this.editor.select(null);
    await this.prepareTemplates(world.objects, true);
    this.ui.setLoading(true, 'carregando o mundo da sala', 'montando o cenário…');
    this.applyWorld(world);
    this.editor.loadRecords(world.objects, null);
    this.refreshSceneUI();
    this.resetHistory();
  }

  private async restoreWorldData(world: WorldData): Promise<void> {
    this.ui.setLoading(true, 'voltando ao seu mundo', 'restaurando modelos…');
    this.editor.select(null);
    await this.prepareTemplates(world.objects, false);
    this.applyWorld(world);
    this.editor.loadRecords(world.objects, null);
    this.refreshSceneUI();
    this.resetHistory();
  }

  private handlePlayersChanged(players: NetPlayer[], youId: string): void {
    if (!this.roomSession) return;
    if (this.roomPhase === 'setup' || this.roomPhase === 'waiting') {
      this.roomUI.updatePlayers(players, youId);
    }
  }

  private async startRoomGame(): Promise<void> {
    const session = this.roomSession;
    if (!session || this.roomPhase !== 'setup' || !session.isHost) return;
    if (this.pedWalkActive) this.exitPedWalk();
    if (this.groundToolActive) this.setGroundTool(false);
    if (this.importing) {
      this.ui.toast('Aguarde a importação atual terminar para começar.', 'info');
      return;
    }

    this.roomUI.setStartBusy(true);
    this.ui.setLoading(true, 'preparando a partida', 'reunindo o mundo…');
    try {
      const { payload, missing } = await this.buildRoomWorld();
      if (missing > 0) {
        throw new Error(
          `${missing} modelo(s) da cena não estão no navegador. Abra a cena novamente antes de começar.`,
        );
      }
      await session.startGame(payload);
    } catch (error) {
      console.error('[caixa] falha ao começar a partida', error);
      this.ui.setLoading(false);
      this.roomUI.setStartBusy(false);
      this.ui.toast(
        error instanceof Error ? error.message : 'Não foi possível começar a partida.',
        'error',
      );
      return;
    }

    this.roomUI.hideAdminBar();
    this.clearPedPreview();
    this.disableCollisionDebug();
    document.body.classList.remove('in-room-setup');
    this.roomPhase = 'playing';
    try {
      session.setCollisionObjects(
        this.collisionObjects(),
        this.collisionCuts,
        this.texturedCollisionOnly,
      );
      this.beginPlay(session);
      await session.start();
      this.ui.setLoading(false);
      this.ui.toast('Partida começou.', 'success');
    } catch (error) {
      console.error('[caixa] falha ao entrar na partida', error);
      this.ui.setLoading(false);
      this.ui.toast('Não foi possível entrar na partida. A sala será encerrada.', 'error');
      session.leave();
    }
  }

  private async requestLeaveRoom(): Promise<void> {
    const session = this.roomSession;
    if (!session || this.restoringPlay || this.leavePromptOpen) return;
    const host = session.isHost;
    const phase = this.roomPhase;
    const setup = phase === 'setup';
    const title = host
      ? setup
        ? 'Fechar a sala?'
        : 'Encerrar a partida?'
      : phase === 'waiting'
        ? 'Sair da sala?'
        : 'Sair da partida?';
    const body = host
      ? setup
        ? 'O mundo continua salvo. A sala será fechada e os convidados voltam à entrada.'
        : 'A sala será encerrada para todos e vocês voltam à entrada.'
      : 'Você volta para a entrada do caixa.';
    this.leavePromptOpen = true;
    const confirmed = await this.ui.confirm({
      title,
      body,
      confirmLabel: host ? (setup ? 'fechar sala' : 'encerrar') : 'sair',
      danger: host,
    });
    this.leavePromptOpen = false;
    if (!confirmed || this.roomSession !== session) return;
    session.leave();
  }

  private async handleRoomEnded(reason: string): Promise<void> {
    const session = this.roomSession;
    if (!session) return;
    const wasHost = session.isHost;
    const wasPlaying = this.roomPhase === 'playing';
    const loadedHostWorld = this.guestWorldLoaded;
    const previous = this.previousWorld;

    this.exitPedWalk();
    if (this.groundToolActive) this.setGroundTool(false);
    this.roomSession = null;
    this.roomPhase = null;
    this.leavePromptOpen = false;
    this.clearPedPreview();
    this.disableCollisionDebug();
    session.dispose();
    this.roomUI.hideAdminBar();
    this.roomUI.hideWaiting();
    this.roomUI.setStartBusy(false);
    document.body.classList.remove('in-room-setup', 'in-waiting');

    this.restoringPlay = true;
    try {
      if (wasHost) {
        this.finishHostRoom(wasPlaying, reason);
      } else {
        await this.finishGuestRoom(loadedHostWorld, previous, reason);
      }
    } finally {
      this.restoringPlay = false;
    }
  }

  private finishHostRoom(wasPlaying: boolean, reason: string): void {
    this.editor.setInteractive(true);
    this.orbit.enabled = true;
    this.environment.setMarkerVisible(true);
    this.environment.setGrid(this.playState?.grid ?? this.settings.grid);
    if (wasPlaying && this.playState) {
      this.camera.position.copy(this.playState.cameraPosition);
      this.orbit.target.copy(this.playState.cameraTarget);
      this.orbit.update();
    }
    this.applyCameraProjection();
    this.persistenceSuspended = false;
    this.playState = null;
    this.previousWorld = null;
    this.guestWorldLoaded = false;
    this.clearRoomFromUrl();
    this.persistNow();
    this.lobby.open();
    const message =
      reason === 'Você saiu da sala.'
        ? 'Sala encerrada. Crie outra para voltar ao editor.'
        : reason;
    if (message) this.ui.toast(message);
  }

  private async finishGuestRoom(
    loadedHostWorld: boolean,
    previous: WorldData | null,
    reason: string,
  ): Promise<void> {
    this.editor.setInteractive(false);
    this.orbit.enabled = false;
    let restored = true;

    if (loadedHostWorld && previous) {
      try {
        await this.restoreWorldData(previous);
      } catch (error) {
        restored = false;
        console.error('[caixa] falha ao voltar ao mundo anterior', error);
      }
    }

    this.environment.setMarkerVisible(true);
    this.editor.setInteractive(true);
    this.orbit.enabled = true;
    this.applyCameraProjection();
    this.previousWorld = null;
    this.playState = null;
    this.guestWorldLoaded = false;
    this.ui.setLoading(false);
    this.clearRoomFromUrl();

    if (restored) {
      this.persistenceSuspended = false;
      this.persistNow();
    } else {
      this.ui.toast(
        'Não foi possível restaurar seu mundo anterior. Recarregue a página para voltar a ele.',
        'error',
      );
    }

    this.lobby.open();
    if (restored && reason) this.ui.toast(reason);
  }

  private roomCodeFromUrl(): string {
    try {
      const value = new URL(window.location.href).searchParams.get('sala') ?? '';
      const clean = value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
      return clean.length === 4 ? clean : '';
    } catch {
      return '';
    }
  }

  private setRoomInUrl(code: string): void {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('sala', code);
      window.history.replaceState(null, '', url);
    } catch {
      // sem URL compartilhável
    }
  }

  private clearRoomFromUrl(): void {
    try {
      const url = new URL(window.location.href);
      if (!url.searchParams.has('sala')) return;
      url.searchParams.delete('sala');
      window.history.replaceState(null, '', url);
    } catch {
      // ignora
    }
  }

  // --------------------------------- history ---------------------------------

  private pushHistory(): void {
    if (!this.ready || this.historyLocked || !this.editor) return;
    const snapshot = JSON.stringify(this.editor.serialize());
    if (this.past[this.past.length - 1] === snapshot) return;
    this.past.push(snapshot);
    if (this.past.length > 50) this.past.shift();
    this.future = [];
    this.ui.setHistory(this.past.length > 0, false);
  }

  private undo(): void {
    if (!this.past.length || !this.editor) return;
    const selectedId = this.editor.getSelected()?.id ?? null;
    const current = JSON.stringify(this.editor.serialize());
    const previous = this.past.pop() as string;
    this.future.push(current);
    this.restoreSnapshot(previous, selectedId);
  }

  private redo(): void {
    if (!this.future.length || !this.editor) return;
    const selectedId = this.editor.getSelected()?.id ?? null;
    const current = JSON.stringify(this.editor.serialize());
    const next = this.future.pop() as string;
    this.past.push(current);
    this.restoreSnapshot(next, selectedId);
  }

  private restoreSnapshot(snapshot: string, selectedId: string | null): void {
    try {
      const records = JSON.parse(snapshot) as ObjectRecord[];
      this.focusTween = null;
      this.historyLocked = true;
      this.editor.loadRecords(records, selectedId);
      this.historyLocked = false;
    } catch (error) {
      console.error('[caixa] falha ao restaurar histórico', error);
      this.historyLocked = false;
      this.ui.toast('Não foi possível desfazer esta ação.', 'error');
    }
    this.ui.setHistory(this.past.length > 0, this.future.length > 0);
    this.scheduleSave();
  }

  private resetHistory(): void {
    this.past = [];
    this.future = [];
    this.historyLocked = false;
    this.ui.setHistory(false, false);
  }

  // ---------------------------------- persist --------------------------------

  private buildWorld(): WorldData {
    return {
      version: 1,
      name: this.worldName,
      env: {
        time: this.environment.time,
        weather: this.environment.weatherKind,
        grid: this.environment.grid,
        shadows: this.environment.shadows,
      },
      objects: this.editor.serialize(),
      groundPaint: this.groundPaint?.getData(),
      collisionCuts: this.collisionCuts.map((cut) => ({
        position: [...cut.position] as [number, number, number],
        radius: cut.radius,
      })),
      texturedCollisionOnly: this.texturedCollisionOnly,
      camera: {
        position: [
          round(this.camera.position.x),
          round(this.camera.position.y),
          round(this.camera.position.z),
        ],
        target: [
          round(this.orbit.target.x),
          round(this.orbit.target.y),
          round(this.orbit.target.z),
        ],
      },
    };
  }

  private scheduleSave(): void {
    if (!this.ready || !this.ui || this.persistenceSuspended) return;
    this.ui.setSaveState('saving');
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => this.persistNow(), 480);
  }

  private persistNow(): void {
    if (!this.ready || !this.editor || !this.environment) return;
    if (this.persistenceSuspended) return;
    window.clearTimeout(this.saveTimer);
    const ok = persistWorld(this.buildWorld());
    this.ui.setSaveState('saved');
    if (!ok) {
      this.ui.toast(
        'O navegador não está permitindo salvar. Exporte a cena para não perder o mundo.',
        'error',
      );
    }
  }

  private saveNow(): void {
    this.persistNow();
    this.ui.toast('Mundo salvo neste navegador.', 'success');
  }

  // ---------------------------------- events ---------------------------------

  private handleResize = (): void => {
    const width = window.innerWidth;
    const height = Math.max(1, window.innerHeight);
    if (this.pedWalkActive) {
      this.camera.aspect = width / height;
      this.camera.fov = width / height < 1 ? 66 : 52;
      this.camera.updateProjectionMatrix();
    } else if (this.roomPhase === 'playing' && this.roomSession) {
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
    } else {
      this.applyCameraProjection();
    }
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(width, height, false);
  };

  /**
   * Em telas verticais o FOV vertical cresce para preservar uma janela
   * horizontal mínima — sem isso um celular vê só uma fatia do mundo.
   */
  private applyCameraProjection(): void {
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    this.camera.aspect = aspect;
    if (aspect < 1) {
      const minHorizontal = THREE.MathUtils.degToRad(54);
      const vertical = 2 * Math.atan(Math.tan(minHorizontal / 2) / aspect);
      this.camera.fov = clamp(THREE.MathUtils.radToDeg(vertical), 42, 72);
    } else {
      this.camera.fov = 42;
    }
    this.camera.updateProjectionMatrix();
  }

  private handleBeforeUnload = (): void => {
    if (this.ready && !this.persistenceSuspended) persistWorld(this.buildWorld());
  };

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (this.pedWalkActive) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.exitPedWalk();
      }
      return;
    }
    if (this.collisionCutMode) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.setCollisionCutMode(false);
      }
      return;
    }
    if (this.groundToolActive) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.setGroundTool(false);
      }
      return;
    }
    if (
      this.roomPhase === 'playing' ||
      this.roomPhase === 'waiting' ||
      this.lobby?.isOpen ||
      this.restoringPlay
    ) {
      return;
    }
    const target = event.target as HTMLElement | null;
    const typing =
      !!target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable);

    if (event.key === 'Escape') {
      if (typing) {
        target?.blur();
        return;
      }
      if (this.ui?.isModalOpen()) return;
      this.editor?.select(null);
      return;
    }

    if (typing || !this.ready || this.importing || this.exporting) return;
    if (this.persistenceSuspended) return;
    if (this.ui?.isModalOpen()) return;

    const mod = event.ctrlKey || event.metaKey;

    if (mod && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) this.redo();
      else this.undo();
      return;
    }
    if (mod && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      this.editor.duplicateSelected();
      return;
    }
    if (mod && event.key.toLowerCase() === 's') {
      event.preventDefault();
      this.saveNow();
      return;
    }
    if (mod) return;

    switch (event.key.toLowerCase()) {
      case 'w':
        event.preventDefault();
        this.setMode('translate');
        break;
      case 'e':
        event.preventDefault();
        this.setMode('rotate');
        break;
      case 'r':
        event.preventDefault();
        this.setMode('scale');
        break;
      case 'f':
        if (this.editor.getSelected()) {
          event.preventDefault();
          this.editor.focusSelected();
        }
        break;
      case 'g':
        event.preventDefault();
        this.editor.setSnap(!this.editor.snapEnabled);
        this.ui.setSnap(this.editor.snapEnabled);
        break;
      case 'h':
        event.preventDefault();
        this.frameWorld();
        break;
      case 'delete':
      case 'backspace':
        if (this.editor.getSelected()) {
          event.preventDefault();
          this.editor.deleteSelected();
        }
        break;
      default:
        break;
    }
  };

  private updateFps(): void {
    this.fpsFrames += 1;
    const now = performance.now();
    const elapsed = now - this.fpsLast;
    if (elapsed < 650) return;
    this.ui.setFps((this.fpsFrames * 1000) / elapsed);
    this.fpsFrames = 0;
    this.fpsLast = now;
  }
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
