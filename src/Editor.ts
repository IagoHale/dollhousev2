import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { clone as cloneObject } from 'three/addons/utils/SkeletonUtils.js';
import type { ObjectRecord, PrimitiveShape, TransformMode } from './types';
import { makeId } from './util';

export interface EditorObject {
  id: string;
  record: ObjectRecord;
  root: THREE.Group;
  content: THREE.Object3D;
  helper: THREE.BoxHelper;
}

export interface EditorCallbacks {
  onSelectionChange: (object: EditorObject | null) => void;
  onObjectsChange: () => void;
  onObjectTransform: (object: EditorObject) => void;
  onBeforeChange: () => void;
  onChangeCommitted: () => void;
  onFocusBounds: (center: THREE.Vector3, radius: number) => void;
  onToast: (message: string, tone?: 'info' | 'error' | 'success') => void;
}

export const SHAPE_LABELS: Record<PrimitiveShape, string> = {
  box: 'Cubo',
  sphere: 'Esfera',
  cylinder: 'Cilindro',
  plane: 'Placa',
};

export const PRIMITIVE_PALETTE = [
  '#cdb58b',
  '#93a17e',
  '#c17d5f',
  '#7d8d9c',
  '#d9cdbb',
  '#68766b',
];

const snapValue = (value: number): number => Math.round(value * 1000) / 1000;

export class Editor {
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly dom: HTMLElement;
  private readonly orbit: OrbitControls;
  private readonly callbacks: EditorCallbacks;

  private readonly objects = new Map<string, EditorObject>();
  private readonly order: string[] = [];
  private readonly templates = new Map<string, THREE.Object3D>();

  private readonly transform: TransformControls;
  private readonly transformHelper: THREE.Object3D;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();
  private readonly groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

  private selectedId: string | null = null;
  private mode: TransformMode = 'translate';
  private snap = false;
  private interactive = true;
  private pointerStart = { x: 0, y: 0, valid: false, attempted: false };
  private draggedGizmo = false;
  private colorIndex = 0;

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    dom: HTMLElement,
    orbit: OrbitControls,
    callbacks: EditorCallbacks,
  ) {
    this.scene = scene;
    this.camera = camera;
    this.dom = dom;
    this.orbit = orbit;
    this.callbacks = callbacks;

    this.transform = new TransformControls(camera, dom);
    this.transform.setSize(0.75);
    this.transform.setSpace('world');
    this.transform.setMode('translate');

    const maybeHelper = (
      this.transform as unknown as { getHelper?: () => THREE.Object3D }
    ).getHelper;
    this.transformHelper =
      typeof maybeHelper === 'function'
        ? maybeHelper.call(this.transform)
        : (this.transform as unknown as THREE.Object3D);
    this.transformHelper.name = 'gizmo';
    scene.add(this.transformHelper);

    this.transform.addEventListener('dragging-changed', (event) => {
      const dragging = Boolean((event as unknown as { value?: boolean }).value);
      this.orbit.enabled = !dragging;
      if (dragging) {
        this.draggedGizmo = true;
        this.callbacks.onBeforeChange();
      } else {
        const selected = this.getSelected();
        if (selected) {
          this.writeTransform(selected);
          this.selectedHelperUpdate(selected);
          this.callbacks.onObjectTransform(selected);
        }
        this.callbacks.onChangeCommitted();
      }
    });

    this.transform.addEventListener('objectChange', () => {
      const selected = this.getSelected();
      if (!selected) return;
      this.writeTransform(selected);
      this.selectedHelperUpdate(selected);
      this.callbacks.onObjectTransform(selected);
    });

    // Em fase de captura para registrar o clique antes que o TransformControls
    // comece a arrastar o gizmo.
    this.dom.addEventListener('pointerdown', this.handlePointerDown, true);
    this.dom.addEventListener('pointerup', this.handlePointerUp, true);
    this.dom.addEventListener('contextmenu', this.handleContextMenu);
  }

  get count(): number {
    return this.objects.size;
  }

  setInteractive(enabled: boolean): void {
    this.interactive = enabled;
    if (!enabled) this.select(null);
  }

  getObstacleBoxes(): THREE.Box3[] {
    const boxes: THREE.Box3[] = [];
    for (const object of this.objects.values()) {
      if (!object.root.visible) continue;
      const box = new THREE.Box3().setFromObject(object.root);
      if (!box.isEmpty()) boxes.push(box);
    }
    return boxes;
  }

  get transformMode(): TransformMode {
    return this.mode;
  }

  get snapEnabled(): boolean {
    return this.snap;
  }

  getSelected(): EditorObject | null {
    if (!this.selectedId) return null;
    return this.objects.get(this.selectedId) ?? null;
  }

  getObject(id: string | null): EditorObject | null {
    if (!id) return null;
    return this.objects.get(id) ?? null;
  }

  getRecords(): ObjectRecord[] {
    return this.order
      .map((id) => this.objects.get(id)?.record)
      .filter((record): record is ObjectRecord => !!record);
  }

  serialize(): ObjectRecord[] {
    return structuredClone(this.getRecords());
  }

  cacheTemplate(assetId: string, content: THREE.Object3D): void {
    this.templates.set(assetId, content);
  }

  hasTemplate(assetId: string): boolean {
    return this.templates.has(assetId);
  }

  addModel(
    assetId: string,
    template: THREE.Object3D,
    name: string,
    position: THREE.Vector3,
  ): EditorObject {
    this.templates.set(assetId, template);
    const record: ObjectRecord = {
      id: makeId('model'),
      kind: 'model',
      name,
      assetId,
      position: [snapValue(position.x), 0, snapValue(position.z)],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      visible: true,
    };
    this.callbacks.onBeforeChange();
    const content = cloneObject(template);
    const object = this.register(record, content);
    this.finishAdd(object);
    return object;
  }

  addPrimitive(shape: PrimitiveShape, position: THREE.Vector3): EditorObject {
    const color = PRIMITIVE_PALETTE[this.colorIndex % PRIMITIVE_PALETTE.length];
    this.colorIndex += 1;
    const record: ObjectRecord = {
      id: makeId(shape),
      kind: 'primitive',
      name: SHAPE_LABELS[shape],
      shape,
      color,
      position: [snapValue(position.x), 0, snapValue(position.z)],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      visible: true,
    };
    this.callbacks.onBeforeChange();
    const content = buildPrimitiveContent(shape, color);
    const object = this.register(record, content);
    this.finishAdd(object);
    return object;
  }

  private finishAdd(object: EditorObject): void {
    this.callbacks.onObjectsChange();
    this.select(object.id);
    this.callbacks.onChangeCommitted();
  }

  private register(record: ObjectRecord, content: THREE.Object3D): EditorObject {
    const root = new THREE.Group();
    root.name = record.name;
    root.userData.editorId = record.id;
    root.position.fromArray(record.position);
    root.rotation.fromArray(record.rotation);
    root.scale.fromArray(record.scale);
    root.visible = record.visible;
    root.add(content);

    const helper = new THREE.BoxHelper(root, 0xffce6d);
    helper.material.depthTest = false;
    helper.material.transparent = true;
    helper.material.opacity = 0.85;
    helper.renderOrder = 950;
    helper.visible = false;
    helper.name = `seleção:${record.id}`;

    this.scene.add(root, helper);
    const object: EditorObject = { id: record.id, record, root, content, helper };
    this.objects.set(record.id, object);
    this.order.push(record.id);
    return object;
  }

  select(id: string | null): void {
    if (id === this.selectedId) {
      const current = this.getSelected();
      if (current) this.selectedHelperUpdate(current);
      this.callbacks.onSelectionChange(current);
      return;
    }

    const previous = this.getSelected();
    if (previous) {
      previous.helper.visible = false;
    }
    this.transform.detach();
    this.selectedId = null;

    const next = id ? this.objects.get(id) ?? null : null;
    if (!next) {
      this.callbacks.onSelectionChange(null);
      return;
    }

    this.selectedId = next.id;
    next.helper.visible = next.root.visible;
    this.selectedHelperUpdate(next);
    this.transform.attach(next.root);
    this.transform.setMode(this.mode);
    this.applySnap();
    this.callbacks.onSelectionChange(next);
  }

  setMode(mode: TransformMode): void {
    this.mode = mode;
    this.transform.setMode(mode);
  }

  setSnap(enabled: boolean): void {
    this.snap = enabled;
    this.applySnap();
  }

  private applySnap(): void {
    this.transform.setTranslationSnap(this.snap ? 0.25 : null);
    this.transform.setRotationSnap(this.snap ? THREE.MathUtils.degToRad(15) : null);
    this.transform.setScaleSnap(this.snap ? 0.1 : null);
  }

  setField(
    id: string,
    field: 'position' | 'rotation' | 'scale',
    axis: 0 | 1 | 2,
    value: number,
  ): void {
    const object = this.objects.get(id);
    if (!object) return;
    if (!Number.isFinite(value)) return;

    if (field === 'rotation') {
      object.root.rotation[axis === 0 ? 'x' : axis === 1 ? 'y' : 'z'] =
        THREE.MathUtils.degToRad(value);
    } else {
      object.root[field][axis === 0 ? 'x' : axis === 1 ? 'y' : 'z'] = value;
    }

    this.writeTransform(object);
    if (this.selectedId === id) {
      this.selectedHelperUpdate(object);
      this.callbacks.onObjectTransform(object);
    }
    this.callbacks.onObjectsChange();
    this.callbacks.onChangeCommitted();
  }

  rename(id: string, name: string): void {
    const object = this.objects.get(id);
    const clean = name.trim().slice(0, 60);
    if (!object || !clean) return;
    object.record.name = clean;
    object.root.name = clean;
    this.callbacks.onObjectsChange();
    this.callbacks.onChangeCommitted();
  }

  setVisible(id: string, visible: boolean): void {
    const object = this.objects.get(id);
    if (!object) return;
    object.record.visible = visible;
    object.root.visible = visible;
    if (!visible && this.selectedId === id) {
      this.select(null);
    } else if (this.selectedId === id) {
      this.selectedHelperUpdate(object);
    }
    this.callbacks.onObjectsChange();
    this.callbacks.onChangeCommitted();
  }

  setColor(id: string, color: string): void {
    const object = this.objects.get(id);
    if (!object || object.record.kind !== 'primitive') return;
    object.record.color = color;
    object.content.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      const material = mesh.material as THREE.MeshStandardMaterial;
      if (material && 'color' in material) material.color.set(color);
    });
    this.callbacks.onObjectTransform(object);
    this.callbacks.onObjectsChange();
    this.callbacks.onChangeCommitted();
  }

  duplicateSelected(): EditorObject | null {
    const selected = this.getSelected();
    if (!selected) return null;
    const record: ObjectRecord = structuredClone(selected.record);
    record.id = makeId(record.kind);
    record.name = `${record.name} cópia`;
    record.position = [
      snapValue(record.position[0] + 0.6),
      record.position[1],
      snapValue(record.position[2] + 0.6),
    ];

    let content: THREE.Object3D | null = null;
    if (record.kind === 'primitive' && record.shape) {
      content = buildPrimitiveContent(record.shape, record.color ?? PRIMITIVE_PALETTE[0]);
    } else if (record.assetId) {
      const template = this.templates.get(record.assetId);
      if (template) content = cloneObject(template);
    }
    if (!content) {
      this.callbacks.onToast('Não encontrei o arquivo deste modelo para duplicar.', 'error');
      return null;
    }

    this.callbacks.onBeforeChange();
    const object = this.register(record, content);
    this.callbacks.onObjectsChange();
    this.select(object.id);
    this.callbacks.onChangeCommitted();
    return object;
  }

  deleteSelected(): void {
    const selected = this.getSelected();
    if (!selected) return;
    this.callbacks.onBeforeChange();
    this.select(null);
    this.objects.delete(selected.id);
    const index = this.order.indexOf(selected.id);
    if (index >= 0) this.order.splice(index, 1);
    this.scene.remove(selected.root, selected.helper);
    selected.helper.geometry.dispose();
    selected.helper.material.dispose();
    this.callbacks.onObjectsChange();
    this.callbacks.onChangeCommitted();
  }

  /** Reconstrói a cena a partir de records (usado por abrir mundo e desfazer). */
  loadRecords(records: ObjectRecord[], selectedId: string | null = null): void {
    this.transform.detach();
    if (this.selectedId) {
      const current = this.objects.get(this.selectedId);
      if (current) current.helper.visible = false;
    }
    this.selectedId = null;

    for (const object of this.objects.values()) {
      this.scene.remove(object.root, object.helper);
      object.helper.geometry.dispose();
      object.helper.material.dispose();
    }
    this.objects.clear();
    this.order.length = 0;

    let missing = 0;
    for (const record of records) {
      let content: THREE.Object3D | null = null;
      if (record.kind === 'primitive' && record.shape) {
        content = buildPrimitiveContent(
          record.shape,
          record.color ?? PRIMITIVE_PALETTE[0],
        );
      } else if (record.kind === 'model' && record.assetId) {
        const template = this.templates.get(record.assetId);
        if (template) content = cloneObject(template);
        else missing += 1;
      }
      if (content) this.register(record, content);
    }

    if (missing > 0) {
      this.callbacks.onToast(
        `${missing} modelo(s) não puderam ser restaurados nesta sessão.`,
        'error',
      );
    }

    this.callbacks.onObjectsChange();
    if (selectedId && this.objects.has(selectedId)) this.select(selectedId);
    else this.select(null);
  }

  focusSelected(): void {
    const selected = this.getSelected();
    if (!selected) return;
    const box = new THREE.Box3().setFromObject(selected.root);
    if (box.isEmpty()) return;
    const center = box.getCenter(new THREE.Vector3());
    const radius = box.getSize(new THREE.Vector3()).length() * 0.5;
    this.callbacks.onFocusBounds(center, Math.max(radius, 0.6));
  }

  getSelectedBounds(): THREE.Box3 | null {
    const selected = this.getSelected();
    if (!selected) return null;
    const box = new THREE.Box3().setFromObject(selected.root);
    return box.isEmpty() ? null : box;
  }

  getWorldBounds(): THREE.Box3 | null {
    const box = new THREE.Box3();
    let hasContent = false;
    for (const object of this.objects.values()) {
      if (!object.root.visible) continue;
      box.expandByObject(object.root);
      hasContent = true;
    }
    return hasContent && !box.isEmpty() ? box : null;
  }

  groundPoint(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.dom.getBoundingClientRect();
    this.pointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const hit = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.groundPlane, hit) ? hit : null;
  }

  dispose(): void {
    this.dom.removeEventListener('pointerdown', this.handlePointerDown, true);
    this.dom.removeEventListener('pointerup', this.handlePointerUp, true);
    this.dom.removeEventListener('contextmenu', this.handleContextMenu);
    this.transform.detach();
    this.transform.dispose();
  }

  private selectedHelperUpdate(object: EditorObject): void {
    if (this.selectedId !== object.id) return;
    object.helper.visible = object.root.visible;
    object.helper.update();
  }

  private writeTransform(object: EditorObject): void {
    const { root, record } = object;
    record.position = [
      snapValue(root.position.x),
      snapValue(root.position.y),
      snapValue(root.position.z),
    ];
    record.rotation = [
      snapValue(root.rotation.x),
      snapValue(root.rotation.y),
      snapValue(root.rotation.z),
    ];
    record.scale = [
      snapValue(root.scale.x),
      snapValue(root.scale.y),
      snapValue(root.scale.z),
    ];
    record.visible = root.visible;
  }

  private handlePointerDown = (event: PointerEvent): void => {
    if (!this.interactive) return;
    if (event.button !== 0) return;
    this.pointerStart = {
      x: event.clientX,
      y: event.clientY,
      valid: true,
      attempted: false,
    };
    this.draggedGizmo = false;
  };

  private handlePointerUp = (event: PointerEvent): void => {
    if (!this.interactive) {
      this.pointerStart.valid = false;
      return;
    }
    if (!this.pointerStart.valid || event.button !== 0) {
      this.pointerStart.valid = false;
      return;
    }
    const distance = Math.hypot(
      event.clientX - this.pointerStart.x,
      event.clientY - this.pointerStart.y,
    );
    this.pointerStart.valid = false;
    if (distance > 6 || this.draggedGizmo) {
      this.draggedGizmo = false;
      return;
    }

    const rect = this.dom.getBoundingClientRect();
    this.pointer.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const roots = this.order
      .map((id) => this.objects.get(id))
      .filter((object): object is EditorObject => !!object && object.root.visible)
      .map((object) => object.root);
    const hits = this.raycaster.intersectObjects(roots, true);

    if (hits.length === 0) {
      this.select(null);
      return;
    }

    let node: THREE.Object3D | null = hits[0].object;
    while (node && !node.userData.editorId) node = node.parent;
    const id = node?.userData.editorId as string | undefined;
    this.select(id ?? null);
  };

  private handleContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
  };
}

function buildPrimitiveContent(shape: PrimitiveShape, color: string): THREE.Group {
  const group = new THREE.Group();
  const material = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.58,
    metalness: 0.05,
  });

  let geometry: THREE.BufferGeometry;
  let height = 0;

  switch (shape) {
    case 'sphere':
      geometry = new THREE.SphereGeometry(0.95, 48, 32);
      height = 0.95;
      break;
    case 'cylinder':
      geometry = new THREE.CylinderGeometry(0.8, 0.8, 1.8, 48);
      height = 0.9;
      break;
    case 'plane':
      geometry = new THREE.BoxGeometry(2.4, 0.12, 2.4);
      height = 0.06;
      break;
    case 'box':
    default:
      geometry = new THREE.BoxGeometry(1.6, 1.6, 1.6);
      height = 0.8;
      break;
  }

  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.y = height;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return group;
}
