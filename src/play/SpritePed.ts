import * as THREE from 'three';
import { PED_HEIGHT, PED_SCALE } from './pedScale';

export interface SpritePedOptions {
  image?: string;
  name: string;
  local?: boolean;
  scale?: number;
}

/**
 * Avatar 2D: um sprite PNG que sempre olha para a câmera, sem animação.
 * A altura é sempre a mesma; a largura segue o aspect ratio da imagem.
 */
export class SpritePed {
  readonly root = new THREE.Group();
  private readonly sprite: THREE.Sprite;
  private readonly material: THREE.SpriteMaterial;
  private readonly nameSprite: THREE.Sprite | null;
  private texture: THREE.Texture | null = null;
  private aspect = 0.65;
  private scale = 1;
  private readonly shadow: THREE.Mesh;
  private readonly ring: THREE.Mesh | null;
  private disposed = false;

  constructor(options: SpritePedOptions) {
    this.root.name = `sprite-ped:${options.name}`;
    this.material = new THREE.SpriteMaterial({
      color: 0xffffff,
      transparent: true,
      alphaTest: 0.02,
      depthWrite: false,
      toneMapped: false,
    });
    this.sprite = new THREE.Sprite(this.material);
    this.sprite.center.set(0.5, 0);
    this.sprite.renderOrder = 10;
    this.root.add(this.sprite);

    const shadowGeometry = new THREE.CircleGeometry(0.38 * PED_SCALE, 24);
    const shadowMaterial = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
      toneMapped: false,
    });
    this.shadow = new THREE.Mesh(shadowGeometry, shadowMaterial);
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.035 * PED_SCALE;
    this.shadow.renderOrder = 2;
    this.root.add(this.shadow);

    if (options.local) {
      const ringGeometry = new THREE.RingGeometry(
        0.3 * PED_SCALE,
        0.36 * PED_SCALE,
        48,
      );
      const ringMaterial = new THREE.MeshBasicMaterial({
        color: '#f3c669',
        transparent: true,
        opacity: 0.3,
        side: THREE.DoubleSide,
        depthWrite: false,
        toneMapped: false,
      });
      this.ring = new THREE.Mesh(ringGeometry, ringMaterial);
      this.ring.rotation.x = -Math.PI / 2;
      this.ring.position.y = 0.036 * PED_SCALE;
      this.ring.renderOrder = 3;
      this.root.add(this.ring);
    } else {
      this.ring = null;
    }

    this.nameSprite = this.createNameTag(options.name);
    if (this.nameSprite) this.root.add(this.nameSprite);

    this.loadImage(options.image?.trim());
    this.setScale(options.scale ?? 1);
  }

  setScale(scale: number): void {
    this.scale = Math.min(2, Math.max(0.5, scale));
    this.sprite.scale.set(
      PED_HEIGHT * this.aspect * this.scale,
      PED_HEIGHT * this.scale,
      1,
    );
    this.shadow.scale.setScalar(this.scale);
    if (this.ring) this.ring.scale.setScalar(this.scale);
    if (this.nameSprite) {
      this.nameSprite.position.y = PED_HEIGHT * this.scale + 0.18 * PED_SCALE;
      this.nameSprite.scale.set(
        0.95 * PED_SCALE * this.scale,
        0.24 * PED_SCALE * this.scale,
        1,
      );
    }
  }

  getSizeScale(): number {
    return this.scale;
  }

  /** Sem animação: o PNG fica estático. */
  update(): void {
    // intencionalmente vazio
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.root.removeFromParent();
    this.texture?.dispose();
    this.material.dispose();
    this.shadow.geometry.dispose();
    (this.shadow.material as THREE.Material).dispose();
    if (this.ring) {
      this.ring.geometry.dispose();
      (this.ring.material as THREE.Material).dispose();
    }
    if (this.nameSprite) {
      this.nameSprite.material.map?.dispose();
      this.nameSprite.material.dispose();
    }
  }

  private loadImage(source: string | undefined): void {
    if (!source) {
      this.applyTexture(this.fallbackTexture(), 0.65);
      return;
    }
    const loader = new THREE.TextureLoader();
    loader.load(
      source,
      (texture) => {
        if (this.disposed) {
          texture.dispose();
          return;
        }
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.minFilter = THREE.LinearMipmapLinearFilter;
        texture.magFilter = THREE.LinearFilter;
        texture.generateMipmaps = true;
        texture.anisotropy = 8;
        const image = texture.image as { width?: number; height?: number } | undefined;
        const width = image?.width ?? 1;
        const height = image?.height ?? 1;
        this.applyTexture(texture, Math.max(0.15, Math.min(2.8, width / height)));
      },
      undefined,
      () => {
        if (!this.disposed) this.applyTexture(this.fallbackTexture(), 0.65);
      },
    );
  }

  private applyTexture(texture: THREE.Texture, aspect: number): void {
    this.texture?.dispose();
    this.texture = texture;
    this.aspect = aspect;
    this.material.map = texture;
    this.material.needsUpdate = true;
    this.setScale(this.scale);
  }

  private fallbackTexture(): THREE.Texture {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 128, 256);
      ctx.fillStyle = '#e6e0d2';
      ctx.beginPath();
      ctx.arc(64, 48, 28, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#87918a';
      ctx.beginPath();
      ctx.roundRect(28, 86, 72, 118, 22);
      ctx.fill();
      ctx.fillStyle = '#4b534e';
      ctx.fillRect(42, 198, 18, 48);
      ctx.fillRect(68, 198, 18, 48);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  }

  private createNameTag(name: string): THREE.Sprite | null {
    if (!name.trim()) return null;
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, 256, 64);
    ctx.font = '500 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 5;
    ctx.strokeStyle = 'rgba(8, 10, 8, 0.9)';
    ctx.strokeText(name.slice(0, 18), 128, 32);
    ctx.fillStyle = '#f7f3e9';
    ctx.fillText(name.slice(0, 18), 128, 32);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const material = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      toneMapped: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.center.set(0.5, 0);
    sprite.position.y = PED_HEIGHT + 0.18 * PED_SCALE;
    sprite.scale.set(0.95 * PED_SCALE, 0.24 * PED_SCALE, 1);
    sprite.renderOrder = 20;
    return sprite;
  }
}
