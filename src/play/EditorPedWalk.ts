import * as THREE from 'three';
import { CollisionWorld } from './CollisionWorld';
import { RapierCharacter } from './RapierCharacter';
import { SpritePed } from './SpritePed';
import { PED_SCALE } from './pedScale';

interface WalkOptions {
  camera: THREE.PerspectiveCamera;
  dom: HTMLCanvasElement;
  avatar: SpritePed;
  collision: CollisionWorld;
  character: RapierCharacter;
}

/**
 * Controla o ped dentro do editor, sem rede/HUD de partida. Usa a mesma
 * colisão BVH e o mesmo step-up do jogo para servir de teste de portas,
 * escadas e passagens antes de começar a sala.
 */
export class EditorPedWalk {
  private readonly camera: THREE.PerspectiveCamera;
  private readonly dom: HTMLCanvasElement;
  private readonly avatar: SpritePed;
  private readonly collision: CollisionWorld;
  private readonly character: RapierCharacter;

  private readonly position = new THREE.Vector3();
  private readonly cameraFocus = new THREE.Vector3();
  private readonly desiredFocus = new THREE.Vector3();
  private readonly moveDirection = new THREE.Vector3();
  private readonly keys = new Set<string>();
  private readonly savedFov: number;

  private localYaw = 0;
  private cameraYaw = 0;
  private cameraPitch = 0.22;
  private cameraDistance = 5.6 * PED_SCALE;
  private grounded = false;
  private jumpQueued = false;
  private looking = false;
  private lookPointerId: number | null = null;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private disposed = false;

  constructor(options: WalkOptions) {
    this.camera = options.camera;
    this.dom = options.dom;
    this.avatar = options.avatar;
    this.collision = options.collision;
    this.character = options.character;

    this.position.copy(this.character.position);
    this.localYaw = this.avatar.root.rotation.y;
    this.cameraYaw = this.localYaw;
    this.cameraDistance = 5.6 * PED_SCALE;
    this.grounded = this.character.grounded;

    this.cameraFocus.set(
      this.position.x,
      this.position.y + 1.25 * PED_SCALE,
      this.position.z,
    );
    this.savedFov = this.camera.fov;
    this.camera.fov = this.camera.aspect < 1 ? 66 : 52;
    this.camera.updateProjectionMatrix();
    this.bindEvents();
    this.updateCamera();
  }

  update(delta: number): void {
    if (this.disposed) return;

    const forwardInput =
      (this.keys.has('KeyW') || this.keys.has('ArrowUp') ? 1 : 0) -
      (this.keys.has('KeyS') || this.keys.has('ArrowDown') ? 1 : 0);
    const strafeInput =
      (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) -
      (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0);

    let length = Math.hypot(strafeInput, forwardInput);
    if (length > 1) length = 1;
    const moving = length > 0.08;
    const running = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const focusHeight = 1.25 * PED_SCALE;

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
      this.localYaw = this.dampAngle(this.localYaw, targetYaw, 14, delta);
      const speed =
        (running ? 5.6 : 3.3) * PED_SCALE * Math.min(1, length);
      velocityX = this.moveDirection.x * speed;
      velocityZ = this.moveDirection.z * speed;
    }

    this.character.move(velocityX, velocityZ, this.jumpQueued, delta);
    this.jumpQueued = false;
    this.position.copy(this.character.position);
    this.grounded = this.character.grounded;

    this.avatar.root.position.copy(this.position);
    this.avatar.update();

    this.desiredFocus.set(
      this.position.x,
      this.position.y + focusHeight,
      this.position.z,
    );
    this.cameraFocus.lerp(this.desiredFocus, 1 - Math.exp(-18 * delta));
    this.updateCamera();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unbindEvents();
    this.keys.clear();
    this.camera.fov = this.savedFov;
    this.camera.updateProjectionMatrix();
  }

  private updateCamera(): void {
    const horizontal = Math.cos(this.cameraPitch) * this.cameraDistance;
    this.camera.position.set(
      this.cameraFocus.x - Math.sin(this.cameraYaw) * horizontal,
      Math.max(0.4, this.cameraFocus.y + Math.sin(this.cameraPitch) * this.cameraDistance),
      this.cameraFocus.z - Math.cos(this.cameraYaw) * horizontal,
    );
    this.collision.clipCamera(this.cameraFocus, this.camera.position);
    this.camera.lookAt(this.cameraFocus);
  }

  private dampAngle(current: number, target: number, lambda: number, delta: number): number {
    const diff = Math.atan2(Math.sin(target - current), Math.cos(target - current));
    return current + diff * (1 - Math.exp(-lambda * delta));
  }

  private bindEvents(): void {
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    this.dom.addEventListener('pointerdown', this.handlePointerDown);
    this.dom.addEventListener('pointermove', this.handlePointerMove);
    this.dom.addEventListener('pointerup', this.handlePointerUp);
    this.dom.addEventListener('pointercancel', this.handlePointerUp);
    this.dom.addEventListener('wheel', this.handleWheel, { passive: false });
  }

  private unbindEvents(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    this.dom.removeEventListener('pointerdown', this.handlePointerDown);
    this.dom.removeEventListener('pointermove', this.handlePointerMove);
    this.dom.removeEventListener('pointerup', this.handlePointerUp);
    this.dom.removeEventListener('pointercancel', this.handlePointerUp);
    this.dom.removeEventListener('wheel', this.handleWheel);
  }

  private handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') return;
    if (
      event.code === 'Space' ||
      event.code.startsWith('Arrow') ||
      event.code === 'KeyW' ||
      event.code === 'KeyA' ||
      event.code === 'KeyS' ||
      event.code === 'KeyD'
    ) {
      event.preventDefault();
    }
    this.keys.add(event.code);
    if (event.code === 'Space' && !event.repeat) this.jumpQueued = true;
  };

  private handleKeyUp = (event: KeyboardEvent): void => {
    this.keys.delete(event.code);
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.jumpQueued = false;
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
      // sem captura em alguns ambientes
    }
  };

  private handlePointerMove = (event: PointerEvent): void => {
    if (!this.looking || this.lookPointerId !== event.pointerId) return;
    const dx = event.clientX - this.lastPointerX;
    const dy = event.clientY - this.lastPointerY;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
    this.cameraYaw -= dx * 0.0042;
    this.cameraPitch = THREE.MathUtils.clamp(
      this.cameraPitch + dy * 0.0035,
      0.06,
      1.05,
    );
  };

  private handlePointerUp = (event: PointerEvent): void => {
    if (this.lookPointerId !== null && event.pointerId !== this.lookPointerId) return;
    this.looking = false;
    this.lookPointerId = null;
  };

  private handleWheel = (event: WheelEvent): void => {
    event.preventDefault();
    this.cameraDistance = THREE.MathUtils.clamp(
      this.cameraDistance * (event.deltaY > 0 ? 1.1 : 0.9),
      2.5 * PED_SCALE,
      14 * PED_SCALE,
    );
  };
}
