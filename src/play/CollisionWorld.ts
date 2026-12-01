import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { CollisionCut } from '../types';

const PLAYER_RADIUS = 0.26;
// Modelos arquitetônicos costumam ter degraus mais altos que um step de FPS.
// Um limite generoso evita que a escada inteira vire parede.
const STEP_HEIGHT = 0.8;
const SNAP_DOWN = 0.5;
const WALL_CENTERS = [0.42, 0.92, 1.42];
const MAX_FLOOR_PROBE = 200;

const NON_COLLIDING_MATERIAL =
  /(door|porta|window|janela|glass|vidro|curtain|cortina|shutter|persiana)/i;

function isNonCollidingMaterial(material: THREE.Material | null | undefined): boolean {
  if (!material) return false;
  if (NON_COLLIDING_MATERIAL.test(material.name || '')) return true;
  return material.transparent && (material.opacity ?? 1) < 0.9;
}

function hasAlbedoTexture(material: THREE.Material | null | undefined): boolean {
  if (!material) return false;
  return !!(material as THREE.MeshStandardMaterial).map;
}

/**
 * Colisão estática contra a geometria real do mundo.
 *
 * Todas as malhas visíveis dos objetos do editor são fundidas em uma única
 * geometria world-space e passam por uma BVH. O jogador é uma cápsula
 * aproximada por esferas verticais; o chão é encontrado por raycast para baixo,
 * o que permite subir escadas e andar em pisos elevados. Nada de um AABB único
 * envolvendo a casa inteira.
 */
export class CollisionWorld {
  private bvh: MeshBVH | null = null;
  private geometry: THREE.BufferGeometry | null = null;
  private ignoredGeometry: THREE.BufferGeometry | null = null;
  private triangleCount = 0;
  private vertexCount = 0;
  private meshCount = 0;
  private ignoredMeshCount = 0;
  private cuts: CollisionCut[] = [];
  private texturedOnly = false;

  private readonly sphere = new THREE.Sphere();
  private readonly closest = new THREE.Vector3();
  private readonly normal = new THREE.Vector3();
  private readonly ray = new THREE.Ray();
  private readonly down = new THREE.Vector3(0, -1, 0);
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly cameraDirection = new THREE.Vector3();

  constructor(
    objects: THREE.Object3D[] = [],
    cuts: CollisionCut[] = [],
    texturedOnly = false,
  ) {
    this.cuts = cuts;
    this.texturedOnly = texturedOnly;
    this.build(objects);
  }

  get ready(): boolean {
    return !!this.bvh;
  }

  get debugGeometry(): THREE.BufferGeometry | null {
    return this.geometry;
  }

  get ignoredDebugGeometry(): THREE.BufferGeometry | null {
    return this.ignoredGeometry;
  }

  /**
   * Malha world-space para o colisor de física (Rapier). É a mesma malha
   * mostrada em ciano no diagnóstico.
   */
  get trimeshData(): { vertices: Float32Array; indices: Uint32Array } | null {
    if (!this.geometry) return null;
    const position = this.geometry.getAttribute('position');
    const index = this.geometry.getIndex();
    if (!position || !index || position.count < 3 || index.count < 3) {
      return null;
    }
    return {
      vertices: new Float32Array(position.array as ArrayLike<number>),
      indices: new Uint32Array(index.array as ArrayLike<number>),
    };
  }

  get stats(): {
    triangles: number;
    vertices: number;
    meshes: number;
    ignored: number;
  } {
    return {
      triangles: this.triangleCount,
      vertices: this.vertexCount,
      meshes: this.meshCount,
      ignored: this.ignoredMeshCount,
    };
  }

  setObjects(
    objects: THREE.Object3D[],
    cuts: CollisionCut[] = [],
    texturedOnly = false,
  ): void {
    this.dispose();
    this.cuts = cuts;
    this.texturedOnly = texturedOnly;
    this.build(objects);
  }

  /**
   * Empurra a cápsula do jogador para fora de paredes e outros obstáculos
   * verticais. Superfícies horizontais são tratadas pelo floorHeight.
   */
  resolveCapsule(position: THREE.Vector3, scale = 1): boolean {
    if (!this.bvh) return false;
    let corrected = false;
    const radius = PLAYER_RADIUS * scale;
    const wallCenters = WALL_CENTERS.map((offset) => offset * scale);
    const stepHeight = STEP_HEIGHT * scale;

    for (let iteration = 0; iteration < 3; iteration += 1) {
      let pushX = 0;
      let pushZ = 0;

      for (const offset of wallCenters) {
        this.sphere.center.set(position.x, position.y + offset, position.z);
        this.sphere.radius = radius;

        this.bvh.shapecast({
          intersectsBounds: (box) => box.intersectsSphere(this.sphere),
          intersectsTriangle: (triangle) => {
            triangle.closestPointToPoint(this.sphere.center, this.closest);
            let dx = this.sphere.center.x - this.closest.x;
            let dy = this.sphere.center.y - this.closest.y;
            let dz = this.sphere.center.z - this.closest.z;
            let distance = Math.hypot(dx, dy, dz);

            if (distance >= radius - 0.001 * scale) return false;
            if (distance < 1e-5) {
              triangle.getNormal(this.normal);
              dx = this.normal.x;
              dy = this.normal.y;
              dz = this.normal.z;
              distance = 0;
            }

            const vertical = distance > 1e-5 ? Math.abs(dy) / distance : Math.abs(dy);
            if (vertical > 0.65) return false;

            const horizontal = Math.hypot(dx, dz);
            if (horizontal < 1e-5) return false;

            // Degraus baixos não devem virar parede: o floorHeight cuida do
            // step-up; contatos abaixo da altura do passo são ignorados.
            if (this.closest.y < position.y + stepHeight - 0.02 * scale) {
              return false;
            }

            const penetration = radius - distance + 0.001 * scale;
            pushX += (dx / horizontal) * penetration;
            pushZ += (dz / horizontal) * penetration;
            return false;
          },
        });
      }

      const length = Math.hypot(pushX, pushZ);
      if (length < 0.0001) break;
      const limit = radius * 2;
      const factor = length > limit ? limit / length : 1;
      position.x += pushX * factor;
      position.z += pushZ * factor;
      corrected = true;
    }

    return corrected;
  }

  /**
   * Altura da superfície mais alta abaixo de fromY. Retorna 0 (chão base) se
   * não houver nenhuma malha, o que mantém o comportamento do editor.
   */
  floorHeight(x: number, z: number, fromY: number): number {
    if (!this.bvh) return 0;
    this.ray.origin.set(x, fromY, z);
    this.ray.direction.copy(this.down);
    const hit = this.bvh.raycastFirst(
      this.ray,
      THREE.DoubleSide,
      0,
      MAX_FLOOR_PROBE,
    );
    return hit ? hit.point.y : 0;
  }

  ceilingHeight(x: number, z: number, fromY: number, distance = 3): number | null {
    if (!this.bvh) return null;
    this.ray.origin.set(x, fromY, z);
    this.ray.direction.copy(this.up);
    const hit = this.bvh.raycastFirst(
      this.ray,
      THREE.DoubleSide,
      0,
      distance,
    );
    return hit ? hit.point.y : null;
  }

  /** Evita que a câmera em terceira pessoa entre dentro de uma parede. */
  clipCamera(focus: THREE.Vector3, camera: THREE.Vector3): void {
    if (!this.bvh) return;
    this.cameraDirection.copy(camera).sub(focus);
    const distance = this.cameraDirection.length();
    if (distance < 0.2) return;
    this.cameraDirection.multiplyScalar(1 / distance);

    this.ray.origin.copy(focus);
    this.ray.direction.copy(this.cameraDirection);
    const hit = this.bvh.raycastFirst(
      this.ray,
      THREE.DoubleSide,
      0.05,
      distance,
    );
    if (!hit) return;

    const clipped = Math.max(0.45, hit.distance - 0.22);
    camera.copy(focus).addScaledVector(this.cameraDirection, clipped);
  }

  dispose(): void {
    this.bvh = null;
    this.geometry?.dispose();
    this.geometry = null;
    this.ignoredGeometry?.dispose();
    this.ignoredGeometry = null;
    this.triangleCount = 0;
    this.vertexCount = 0;
    this.meshCount = 0;
    this.ignoredMeshCount = 0;
  }

  private build(objects: THREE.Object3D[]): void {
    this.triangleCount = 0;
    this.vertexCount = 0;
    this.meshCount = 0;
    this.ignoredMeshCount = 0;
    const positions: number[] = [];
    const indices: number[] = [];
    const ignoredPositions: number[] = [];
    const ignoredIndices: number[] = [];
    const vertex = new THREE.Vector3();
    const instanceMatrix = new THREE.Matrix4();
    const worldMatrix = new THREE.Matrix4();

    const appendGeometry = (
      geometry: THREE.BufferGeometry,
      matrix: THREE.Matrix4,
      targetPositions: number[],
      targetIndices: number[],
      countMesh: boolean,
    ): void => {
      const position = geometry.getAttribute('position');
      if (!position || position.count < 3) return;
      if (countMesh) this.meshCount += 1;
      const base = targetPositions.length / 3;

      for (let index = 0; index < position.count; index += 1) {
        vertex.fromBufferAttribute(position, index).applyMatrix4(matrix);
        targetPositions.push(vertex.x, vertex.y, vertex.z);
      }

      const index = geometry.getIndex();
      if (index) {
        for (let i = 0; i < index.count; i += 1) {
          targetIndices.push(base + index.getX(i));
        }
      } else {
        for (let i = 0; i < position.count; i += 1) {
          targetIndices.push(base + i);
        }
      }
    };

    const makeGeometry = (
      targetPositions: number[],
      targetIndices: number[],
    ): THREE.BufferGeometry | null => {
      if (!targetIndices.length) return null;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        'position',
        new THREE.Float32BufferAttribute(targetPositions, 3),
      );
      geometry.setIndex(targetIndices);
      geometry.computeBoundingBox();
      return geometry;
    };

    for (const root of objects) {
      if (!root.visible) continue;
      root.updateWorldMatrix(true, true);
      root.traverseVisible((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.isMesh || !mesh.geometry) return;

        const materials = Array.isArray(mesh.material)
          ? mesh.material
          : [mesh.material];
        const ignoredByMaterial =
          materials.length > 0 &&
          materials.every((material) => isNonCollidingMaterial(material));
        const hasTextureUv = !!mesh.geometry.getAttribute('uv');
        const ignoredByTexture =
          this.texturedOnly &&
          materials.length > 0 &&
          !(hasTextureUv && materials.some((material) => hasAlbedoTexture(material)));
        const ignored = ignoredByMaterial || ignoredByTexture;
        if (ignored) this.ignoredMeshCount += 1;

        const targetPositions = ignored ? ignoredPositions : positions;
        const targetIndices = ignored ? ignoredIndices : indices;
        mesh.updateWorldMatrix(true, false);

        if ((mesh as THREE.InstancedMesh).isInstancedMesh) {
          const instanced = mesh as THREE.InstancedMesh;
          for (let instance = 0; instance < instanced.count; instance += 1) {
            instanced.getMatrixAt(instance, instanceMatrix);
            worldMatrix.multiplyMatrices(mesh.matrixWorld, instanceMatrix);
            appendGeometry(
              mesh.geometry,
              worldMatrix,
              targetPositions,
              targetIndices,
              !ignored,
            );
          }
          return;
        }

        appendGeometry(
          mesh.geometry,
          mesh.matrixWorld,
          targetPositions,
          targetIndices,
          !ignored,
        );
      });
    }

    const filteredIndices = this.applyCollisionCuts(positions, indices);
    this.vertexCount = positions.length / 3;
    this.triangleCount = filteredIndices.length / 3;
    this.geometry = makeGeometry(positions, filteredIndices);
    this.ignoredGeometry = makeGeometry(ignoredPositions, ignoredIndices);
    if (this.geometry) {
      this.bvh = new MeshBVH(this.geometry, { targetLeafSize: 10 });
    }
  }

  /**
   * Remove triângulos de parede/porta dentro dos cortes do editor. Pisos e
   * degraus (normais para cima) são preservados para não abrir buracos no chão.
   */
  private applyCollisionCuts(positions: number[], indices: number[]): number[] {
    if (!this.cuts.length) return indices;
    const result: number[] = [];
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    const normal = new THREE.Vector3();
    const triangle = new THREE.Triangle();
    const closestPoint = new THREE.Vector3();
    const cutCenter = new THREE.Vector3();

    for (let i = 0; i < indices.length; i += 3) {
      const ia = indices[i] * 3;
      const ib = indices[i + 1] * 3;
      const ic = indices[i + 2] * 3;
      a.set(positions[ia], positions[ia + 1], positions[ia + 2]);
      b.set(positions[ib], positions[ib + 1], positions[ib + 2]);
      c.set(positions[ic], positions[ic + 1], positions[ic + 2]);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      normal.crossVectors(ab, ac);
      const length = normal.length();
      const upward = length > 0 && normal.y / length > 0.8;
      if (upward) {
        result.push(indices[i], indices[i + 1], indices[i + 2]);
        continue;
      }

      triangle.set(a, b, c);
      let cut = false;
      for (const hole of this.cuts) {
        cutCenter.set(hole.position[0], hole.position[1], hole.position[2]);
        triangle.closestPointToPoint(cutCenter, closestPoint);
        if (closestPoint.distanceToSquared(cutCenter) <= hole.radius * hole.radius) {
          cut = true;
          break;
        }
      }
      if (!cut) {
        result.push(indices[i], indices[i + 1], indices[i + 2]);
      }
    }
    return result;
  }
}

export const COLLISION = {
  radius: PLAYER_RADIUS,
  stepHeight: STEP_HEIGHT,
  snapDown: SNAP_DOWN,
};
