import * as THREE from 'three';
import type {
  GroundBrush,
  GroundPaintData,
  GroundShape,
  GroundStroke,
} from './types';

const TILE_SIZE = 48;
const TILE_RES = 512;
const TILE_PX_PER_UNIT = TILE_RES / TILE_SIZE;
const LOCAL_Y = 0.05;
const PREVIEW_Y = 0.075;

export const GROUND_BRUSHES: {
  id: GroundBrush;
  label: string;
  color: string;
}[] = [
  { id: 'grass', label: 'grama', color: '#5f8f3e' },
  { id: 'street', label: 'rua', color: '#4b4f4c' },
  { id: 'tile', label: 'ladrilho', color: '#d6cfc0' },
  { id: 'dirt', label: 'terra', color: '#7b5b3b' },
  { id: 'stone', label: 'pedra', color: '#8b8c84' },
  { id: 'sand', label: 'areia', color: '#cbb37f' },
  { id: 'river', label: 'rio', color: '#3d819f' },
  { id: 'erase', label: 'apagar', color: '#1b1f1b' },
];

export const GROUND_SHAPES: { id: GroundShape; label: string }[] = [
  { id: 'round', label: 'redondo' },
  { id: 'square', label: 'quadrado' },
];

function brushPattern(brush: GroundBrush): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  let seed = 17;
  const random = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };

  if (brush === 'grass') {
    ctx.fillStyle = '#5d8b3d';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 900; i += 1) {
      const x = random() * 128;
      const y = random() * 128;
      const shade = random();
      ctx.strokeStyle =
        shade < 0.33 ? '#4a7431' : shade < 0.66 ? '#6f9d4a' : '#7fae57';
      ctx.lineWidth = random() < 0.2 ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (random() - 0.5) * 2, y - 2 - random() * 3);
      ctx.stroke();
    }
  } else if (brush === 'street') {
    ctx.fillStyle = '#4a4e4b';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 700; i += 1) {
      const shade = random();
      ctx.fillStyle = shade < 0.4 ? '#3f4340' : shade < 0.75 ? '#565a56' : '#666a65';
      ctx.fillRect(random() * 128, random() * 128, 1 + random() * 2, 1 + random() * 2);
    }
    ctx.strokeStyle = 'rgba(30, 33, 31, 0.4)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 5; i += 1) {
      const y = random() * 128;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(128, y + (random() - 0.5) * 8);
      ctx.stroke();
    }
  } else if (brush === 'tile') {
    const size = 32;
    for (let y = 0; y < 128; y += size) {
      for (let x = 0; x < 128; x += size) {
        const even = (x / size + y / size) % 2 === 0;
        ctx.fillStyle = even ? '#d8d0bf' : '#c9c1b1';
        ctx.fillRect(x, y, size, size);
        ctx.strokeStyle = '#9b9487';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1, y + 1, size - 2, size - 2);
      }
    }
    for (let i = 0; i < 260; i += 1) {
      ctx.fillStyle = 'rgba(120, 112, 100, 0.12)';
      ctx.fillRect(random() * 128, random() * 128, 1 + random() * 3, 1 + random() * 3);
    }
  } else if (brush === 'dirt') {
    ctx.fillStyle = '#785838';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 900; i += 1) {
      const shade = random();
      ctx.fillStyle = shade < 0.4 ? '#684a2d' : shade < 0.75 ? '#896642' : '#9a754c';
      ctx.fillRect(random() * 128, random() * 128, 1 + random() * 4, 1 + random() * 3);
    }
  } else if (brush === 'stone') {
    ctx.fillStyle = '#888981';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 450; i += 1) {
      const shade = random();
      ctx.fillStyle = shade < 0.5 ? '#7c7d75' : shade < 0.8 ? '#97988f' : '#a6a79e';
      ctx.fillRect(random() * 128, random() * 128, 2 + random() * 8, 1 + random() * 4);
    }
    ctx.strokeStyle = 'rgba(65, 67, 62, 0.55)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 9; i += 1) {
      const x = random() * 128;
      const y = random() * 128;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (random() - 0.5) * 34, y + (random() - 0.5) * 34);
      ctx.stroke();
    }
  } else if (brush === 'sand') {
    ctx.fillStyle = '#c9b17c';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 800; i += 1) {
      const shade = random();
      ctx.fillStyle = shade < 0.45 ? '#bca471' : shade < 0.8 ? '#d8c18c' : '#e2cd9d';
      ctx.fillRect(random() * 128, random() * 128, 1 + random() * 2, 1 + random() * 2);
    }
  } else if (brush === 'river') {
    ctx.fillStyle = '#3d819f';
    ctx.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 14; i += 1) {
      const y = random() * 128;
      const amp = 2 + random() * 5;
      ctx.strokeStyle =
        i % 3 === 0 ? '#78b7cb' : i % 3 === 1 ? '#2f6f89' : '#5da2b9';
      ctx.lineWidth = 1 + random() * 2;
      ctx.beginPath();
      for (let x = -8; x <= 136; x += 8) {
        const wave = Math.sin(x * 0.09 + i) * amp;
        if (x === -8) ctx.moveTo(x, y + wave);
        else ctx.lineTo(x, y + wave);
      }
      ctx.stroke();
    }
    for (let i = 0; i < 90; i += 1) {
      ctx.fillStyle = 'rgba(190, 229, 238, 0.45)';
      ctx.fillRect(random() * 128, random() * 128, 2 + random() * 5, 1);
    }
  }
  return canvas;
}

interface GroundTile {
  tx: number;
  tz: number;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  mesh: THREE.Mesh;
  patterns: Map<GroundBrush, CanvasPattern>;
  dirty: boolean;
  lastUpload: number;
}

/**
 * Camada de pintura em tiles. Cada tile cobre TILE_SIZE × TILE_SIZE do mundo
 * com uma textura 512²; só existem tiles onde há pintura. Isso permite pintar
 * a qualquer distância sem uma área fixa e sem reenviar uma textura gigante.
 */
export class GroundPaint {
  private readonly scene: THREE.Scene;
  private readonly patternCanvases = new Map<GroundBrush, HTMLCanvasElement>();
  private readonly maskCanvas = document.createElement('canvas');
  private readonly maskCtx: CanvasRenderingContext2D;
  private readonly stampCanvas = document.createElement('canvas');
  private readonly stampCtx: CanvasRenderingContext2D;
  private maskKey = '';
  private readonly tiles = new Map<string, GroundTile>();
  private readonly callbacks: { onBaseColor?: (color: string | null) => void };
  private baseBrush: GroundBrush | null = null;
  private visible = true;
  private readonly strokes: GroundStroke[] = [];
  private current: GroundStroke | null = null;
  private preview: THREE.LineLoop | null = null;
  private previewShape: GroundShape | null = null;
  private previewSize = 0;

  constructor(
    scene: THREE.Scene,
    callbacks: { onBaseColor?: (color: string | null) => void } = {},
  ) {
    this.scene = scene;
    this.callbacks = callbacks;
    for (const brush of GROUND_BRUSHES) {
      if (brush.id === 'erase') continue;
      this.patternCanvases.set(brush.id, brushPattern(brush.id));
    }
    const maskCtx = this.maskCanvas.getContext('2d');
    const stampCtx = this.stampCanvas.getContext('2d');
    if (!maskCtx || !stampCtx) {
      throw new Error('Canvas 2D indisponível para o pincel do chão.');
    }
    this.maskCtx = maskCtx;
    this.stampCtx = stampCtx;
  }

  getData(): GroundPaintData {
    return {
      baseBrush: this.baseBrush,
      strokes: this.strokes.map((stroke) => ({
        brush: stroke.brush,
        shape: stroke.shape,
        size: stroke.size,
        softness: stroke.softness,
        points: stroke.points.map((point) => [...point] as [number, number]),
      })),
    };
  }

  setData(data: GroundPaintData | undefined): void {
    this.strokes.length = 0;
    this.current = null;
    if (data?.strokes?.length) {
      for (const stroke of data.strokes) {
        this.strokes.push({
          brush: stroke.brush,
          shape: stroke.shape,
          size: stroke.size,
          softness: stroke.softness,
          points: stroke.points.map((point) => [...point] as [number, number]),
        });
      }
    }
    this.applyBase(data?.baseBrush ?? null);
    this.rebuildTiles();
    this.hidePreview();
  }

  setBaseBrush(brush: GroundBrush | null): void {
    this.applyBase(brush);
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    for (const tile of this.tiles.values()) tile.mesh.visible = visible;
  }

  beginStroke(
    brush: GroundBrush,
    shape: GroundShape,
    size: number,
    softness: number,
    x: number,
    z: number,
  ): void {
    this.current = {
      brush,
      shape,
      size: Math.min(10, Math.max(0.2, size)),
      softness: Math.min(1, Math.max(0, softness)),
      points: [],
    };
    this.addPoint(x, z, true);
  }

  extendTo(x: number, z: number): void {
    if (!this.current) return;
    const last = this.current.points[this.current.points.length - 1];
    if (!last) {
      this.addPoint(x, z, true);
      return;
    }
    const dx = x - last[0];
    const dz = z - last[1];
    const distance = Math.hypot(dx, dz);
    const step = Math.max(0.08, this.current.size * 0.18);
    if (distance < step * 0.35) return;
    const count = Math.ceil(distance / step);
    for (let i = 1; i <= count; i += 1) {
      this.addPoint(last[0] + (dx * i) / count, last[1] + (dz * i) / count, true);
    }
  }

  endStroke(): boolean {
    if (!this.current) return false;
    if (this.current.points.length) {
      this.strokes.push(this.current);
      if (this.strokes.length > 600) this.strokes.splice(0, this.strokes.length - 600);
    }
    this.current = null;
    return true;
  }

  undo(): void {
    if (!this.strokes.length) return;
    this.strokes.pop();
    this.rebuildTiles();
  }

  clear(): void {
    if (!this.strokes.length && !this.baseBrush) return;
    this.strokes.length = 0;
    this.current = null;
    this.applyBase(null);
    this.rebuildTiles();
  }

  update(): void {
    const now = performance.now();
    for (const tile of this.tiles.values()) {
      if (!tile.dirty) continue;
      if (now - tile.lastUpload < 50) continue;
      tile.lastUpload = now;
      tile.dirty = false;
      tile.texture.needsUpdate = true;
    }
  }

  showPreview(
    point: THREE.Vector3,
    shape: GroundShape,
    size: number,
    brush: GroundBrush,
  ): void {
    if (!this.preview || this.previewShape !== shape || this.previewSize !== size) {
      this.disposePreview();
      const points: THREE.Vector3[] = [];
      if (shape === 'round') {
        const segments = 64;
        for (let i = 0; i < segments; i += 1) {
          const angle = (i / segments) * Math.PI * 2;
          points.push(
            new THREE.Vector3(
              Math.cos(angle) * size * 0.5,
              0,
              Math.sin(angle) * size * 0.5,
            ),
          );
        }
      } else {
        const half = size * 0.5;
        points.push(
          new THREE.Vector3(-half, 0, -half),
          new THREE.Vector3(half, 0, -half),
          new THREE.Vector3(half, 0, half),
          new THREE.Vector3(-half, 0, half),
        );
      }
      const geometry = new THREE.BufferGeometry().setFromPoints(points);
      const material = new THREE.LineBasicMaterial({
        color: brush === 'erase' ? 0xff8d7e : 0xf3c669,
        transparent: true,
        opacity: 0.95,
        depthTest: false,
        depthWrite: false,
      });
      this.preview = new THREE.LineLoop(geometry, material);
      this.preview.position.y = PREVIEW_Y;
      this.preview.renderOrder = 30;
      this.preview.frustumCulled = false;
      this.previewShape = shape;
      this.previewSize = size;
      this.scene.add(this.preview);
    }
    (this.preview.material as THREE.LineBasicMaterial).color.set(
      brush === 'erase' ? 0xff8d7e : 0xf3c669,
    );
    this.preview.position.x = point.x;
    this.preview.position.z = point.z;
    this.preview.visible = true;
  }

  hidePreview(): void {
    if (this.preview) this.preview.visible = false;
  }

  pick(ray: THREE.Ray): THREE.Vector3 | null {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -LOCAL_Y);
    const point = new THREE.Vector3();
    return ray.intersectPlane(plane, point) ? point : null;
  }

  dispose(): void {
    this.disposePreview();
    this.disposeTiles();
  }

  private applyBase(brush: GroundBrush | null): void {
    const next = brush && brush !== 'erase' ? brush : null;
    if (this.baseBrush === next) return;
    this.baseBrush = next;
    const color = next
      ? GROUND_BRUSHES.find((entry) => entry.id === next)?.color ?? null
      : null;
    this.callbacks.onBaseColor?.(color);
  }

  private rebuildTiles(): void {
    this.disposeTiles();
    for (const stroke of this.strokes) {
      for (const [x, z] of stroke.points) this.paintPoint(stroke, x, z);
    }
  }

  private addPoint(x: number, z: number, paint: boolean): void {
    const stroke = this.current;
    if (!stroke) return;
    stroke.points.push([x, z]);
    if (paint) this.paintPoint(stroke, x, z);
  }

  private paintPoint(stroke: GroundStroke, x: number, z: number): void {
    const radius = stroke.size * 0.5;
    const minTx = Math.floor((x - radius) / TILE_SIZE);
    const maxTx = Math.floor((x + radius) / TILE_SIZE);
    const minTz = Math.floor((z - radius) / TILE_SIZE);
    const maxTz = Math.floor((z + radius) / TILE_SIZE);
    for (let tx = minTx; tx <= maxTx; tx += 1) {
      for (let tz = minTz; tz <= maxTz; tz += 1) {
        const tile = this.getTile(tx, tz);
        const px = (x - tx * TILE_SIZE) * TILE_PX_PER_UNIT;
        const py = (z - tz * TILE_SIZE) * TILE_PX_PER_UNIT;
        const radiusPx = radius * TILE_PX_PER_UNIT;
        this.stamp(tile, stroke, px, py, radiusPx);
      }
    }
  }

  private getTile(tx: number, tz: number): GroundTile {
    const key = `${tx},${tz}`;
    const existing = this.tiles.get(key);
    if (existing) return existing;
    const canvas = document.createElement('canvas');
    canvas.width = TILE_RES;
    canvas.height = TILE_RES;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D indisponível para o tile do chão.');
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    // Mipmaps evitam o shimmer do tile quando a câmera se afasta.
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.anisotropy = 4;
    const material = new THREE.MeshStandardMaterial({
      map: texture,
      transparent: true,
      alphaTest: 0.08,
      roughness: 0.94,
      metalness: 0,
      // Tile é só decalque visual; o sprite é desenhado depois e fica por cima.
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(TILE_SIZE, TILE_SIZE),
      material,
    );
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(
      tx * TILE_SIZE + TILE_SIZE / 2,
      LOCAL_Y,
      tz * TILE_SIZE + TILE_SIZE / 2,
    );
    mesh.receiveShadow = true;
    // Antes dos sprites transparentes do personagem; senão a pintura cobre ele.
    mesh.renderOrder = 1;
    mesh.visible = this.visible;
    this.scene.add(mesh);
    const tile: GroundTile = {
      tx,
      tz,
      canvas,
      ctx,
      texture,
      mesh,
      patterns: new Map(),
      dirty: true,
      lastUpload: 0,
    };
    this.tiles.set(key, tile);
    return tile;
  }

  private tilePattern(tile: GroundTile, brush: GroundBrush): CanvasPattern | null {
    if (brush === 'erase') return null;
    const cached = tile.patterns.get(brush);
    if (cached) return cached;
    const canvas = this.patternCanvases.get(brush);
    if (!canvas) return null;
    const pattern = tile.ctx.createPattern(canvas, 'repeat');
    if (pattern) tile.patterns.set(brush, pattern);
    return pattern;
  }

  private stamp(
    tile: GroundTile,
    stroke: GroundStroke,
    px: number,
    py: number,
    radius: number,
  ): void {
    const pattern = this.tilePattern(tile, stroke.brush);
    if (stroke.softness > 0.001) {
      this.stampSoft(tile, stroke, pattern, px, py, radius);
    } else {
      this.stampHard(tile.ctx, stroke, pattern, px, py, radius);
    }
    tile.dirty = true;
  }

  private stampHard(
    ctx: CanvasRenderingContext2D,
    stroke: GroundStroke,
    pattern: CanvasPattern | null,
    px: number,
    py: number,
    radius: number,
  ): void {
    ctx.save();
    if (stroke.shape === 'round') {
      ctx.beginPath();
      ctx.arc(px, py, radius, 0, Math.PI * 2);
    } else {
      ctx.beginPath();
      ctx.rect(px - radius, py - radius, radius * 2, radius * 2);
    }
    ctx.clip();
    if (stroke.brush === 'erase') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = '#000';
    } else {
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = pattern ?? '#5f8f3e';
    }
    ctx.fillRect(px - radius, py - radius, radius * 2, radius * 2);
    ctx.restore();
  }

  private stampSoft(
    tile: GroundTile,
    stroke: GroundStroke,
    pattern: CanvasPattern | null,
    px: number,
    py: number,
    radius: number,
  ): void {
    const diameter = Math.max(2, Math.ceil(radius * 2 + 2));
    const left = px - diameter / 2;
    const top = py - diameter / 2;
    const mask = this.getMask(stroke.shape, radius, stroke.softness, diameter);

    if (stroke.brush === 'erase') {
      tile.ctx.save();
      tile.ctx.globalCompositeOperation = 'destination-out';
      tile.ctx.drawImage(mask, left, top);
      tile.ctx.restore();
      return;
    }

    const stamp = this.stampCanvas;
    if (stamp.width !== diameter || stamp.height !== diameter) {
      stamp.width = diameter;
      stamp.height = diameter;
    }
    const sctx = this.stampCtx;
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.clearRect(0, 0, diameter, diameter);
    sctx.save();
    sctx.translate(-left, -top);
    sctx.beginPath();
    if (stroke.shape === 'round') {
      sctx.arc(px, py, radius, 0, Math.PI * 2);
    } else {
      sctx.rect(px - radius, py - radius, radius * 2, radius * 2);
    }
    sctx.clip();
    sctx.fillStyle = pattern ?? '#5f8f3e';
    sctx.fillRect(px - radius, py - radius, radius * 2, radius * 2);
    sctx.restore();
    sctx.save();
    sctx.globalCompositeOperation = 'destination-in';
    sctx.drawImage(mask, 0, 0);
    sctx.restore();

    tile.ctx.save();
    tile.ctx.globalCompositeOperation = 'source-over';
    tile.ctx.drawImage(stamp, left, top);
    tile.ctx.restore();
  }

  private getMask(
    shape: GroundShape,
    radius: number,
    softness: number,
    diameter: number,
  ): HTMLCanvasElement {
    const key = `${shape}:${radius.toFixed(2)}:${softness.toFixed(3)}:${diameter}`;
    if (this.maskKey === key) return this.maskCanvas;
    this.maskKey = key;
    if (this.maskCanvas.width !== diameter || this.maskCanvas.height !== diameter) {
      this.maskCanvas.width = diameter;
      this.maskCanvas.height = diameter;
    }
    const ctx = this.maskCtx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, diameter, diameter);
    const image = ctx.createImageData(diameter, diameter);
    const data = image.data;
    const center = diameter / 2;
    const feather = softness * 0.8;
    for (let y = 0; y < diameter; y += 1) {
      for (let x = 0; x < diameter; x += 1) {
        const dx = (x - center) / radius;
        const dy = (y - center) / radius;
        const distance =
          shape === 'round'
            ? Math.sqrt(dx * dx + dy * dy)
            : Math.max(Math.abs(dx), Math.abs(dy));
        if (distance >= 1) continue;
        let alpha = 1;
        if (feather > 0.001) {
          const t = Math.min(1, Math.max(0, (1 - distance) / feather));
          alpha = t * t * (3 - 2 * t);
        }
        const index = (y * diameter + x) * 4;
        data[index] = 255;
        data[index + 1] = 255;
        data[index + 2] = 255;
        data[index + 3] = Math.round(alpha * 255);
      }
    }
    ctx.putImageData(image, 0, 0);
    return this.maskCanvas;
  }

  private disposeTiles(): void {
    for (const tile of this.tiles.values()) {
      this.scene.remove(tile.mesh);
      tile.texture.dispose();
      tile.mesh.geometry.dispose();
      (tile.mesh.material as THREE.Material).dispose();
    }
    this.tiles.clear();
  }

  private disposePreview(): void {
    if (!this.preview) return;
    this.scene.remove(this.preview);
    this.preview.geometry.dispose();
    (this.preview.material as THREE.Material).dispose();
    this.preview = null;
    this.previewShape = null;
    this.previewSize = 0;
  }
}
