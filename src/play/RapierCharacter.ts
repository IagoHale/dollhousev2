import * as THREE from 'three';
import type * as Rapier from '@dimforge/rapier3d-compat';
import { CollisionWorld } from './CollisionWorld';

type RapierModule = typeof import('@dimforge/rapier3d-compat');

let rapierPromise: Promise<RapierModule> | null = null;

/**
 * Carrega o Rapier uma única vez. O wasm vem embutido no pacote compat, e o
 * import dinâmico mantém o bundle inicial leve.
 */
function loadRapier(): Promise<RapierModule> {
  if (!rapierPromise) {
    rapierPromise = import('@dimforge/rapier3d-compat')
      .then(async (module) => {
        await module.init();
        return module;
      })
      .catch((error) => {
        rapierPromise = null;
        throw error;
      });
  }
  return rapierPromise;
}

export interface RapierCharacterOptions {
  collision: CollisionWorld;
  /** Posição dos pés. */
  spawn: THREE.Vector3;
  scale: number;
}

/**
 * Personagem kinematic com o character controller do Rapier:
 * autostep, snap-to-ground, deslizamento e colisão de cápsula contra a malha
 * real do cenário. Substitui a resolução manual de esferas.
 */
export class RapierCharacter {
  readonly position = new THREE.Vector3();
  readonly radius: number;
  readonly height: number;
  private readonly scaleFactor: number;
  grounded = false;

  private readonly module: RapierModule;
  private readonly world: Rapier.World;
  private readonly groundBody: Rapier.RigidBody;
  private readonly body: Rapier.RigidBody;
  private readonly collider: Rapier.Collider;
  private readonly controller: Rapier.KinematicCharacterController;
  private verticalVelocity = 0;
  private disposed = false;

  private constructor(
    module: RapierModule,
    world: Rapier.World,
    groundBody: Rapier.RigidBody,
    body: Rapier.RigidBody,
    collider: Rapier.Collider,
    controller: Rapier.KinematicCharacterController,
    height: number,
    radius: number,
    spawn: THREE.Vector3,
  ) {
    this.module = module;
    this.world = world;
    this.groundBody = groundBody;
    this.body = body;
    this.collider = collider;
    this.controller = controller;
    this.height = height;
    this.radius = radius;
    this.scaleFactor = height / 1.8;
    this.position.copy(spawn);
  }

  static async create(options: RapierCharacterOptions): Promise<RapierCharacter> {
    const module = await loadRapier();
    const scale = Math.max(0.2, options.scale);
    const height = 1.8 * scale;
    const radius = 0.26 * scale;

    const world = new module.World({ x: 0, y: -16, z: 0 });

    // Chão base do editor, que não faz parte da malha dos modelos.
    // Piso local de 1000×1000 que acompanha o jogador. Não tem borda
    // alcançável, não é um cuboid gigante e não depende de trimesh enorme.
    const groundBody = world.createRigidBody(
      module.RigidBodyDesc.fixed().setTranslation(
        options.spawn.x,
        -0.5,
        options.spawn.z,
      ),
    );
    world.createCollider(
      module.ColliderDesc.cuboid(500, 0.5, 500),
      groundBody,
    );

    const trimesh = options.collision.trimeshData;
    if (trimesh) {
      const modelBody = world.createRigidBody(module.RigidBodyDesc.fixed());
      world.createCollider(
        module.ColliderDesc.trimesh(trimesh.vertices, trimesh.indices),
        modelBody,
      );
    }

    const body = world.createRigidBody(
      module.RigidBodyDesc.kinematicPositionBased().setTranslation(
        options.spawn.x,
        options.spawn.y + height / 2,
        options.spawn.z,
      ),
    );
    // Cilindro em vez de cápsula: mantém os lados suaves para deslizar, mas
    // tem fundo reto — é o que faz o autostep do Rapier subir degraus altos.
    const collider = world.createCollider(
      module.ColliderDesc.cylinder(height / 2, radius),
      body,
    );

    // Offset pequeno demais faz o personagem "grudar" nas costuras dos
    // triângulos do modelo. 0,06 mantém a folga invisível e evita stutter.
    const controller = world.createCharacterController(0.06 * scale);
    controller.setUp({ x: 0, y: 1, z: 0 });
    controller.enableAutostep(0.8 * scale, 0.18 * scale, true);
    controller.enableSnapToGround(0.6 * scale);
    controller.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(52));
    controller.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(40));
    controller.setSlideEnabled(true);
    controller.setApplyImpulsesToDynamicBodies(false);

    world.step();

    const character = new RapierCharacter(
      module,
      world,
      groundBody,
      body,
      collider,
      controller,
      height,
      radius,
      options.spawn,
    );
    character.syncFromBody();
    return character;
  }

  /**
   * Move com velocidade horizontal em unidades/s. O controlador cuida de
   * gravidade, pulo, degraus, rampas e teto.
   */
  move(
    velocityX: number,
    velocityZ: number,
    jump: boolean,
    delta: number,
  ): void {
    if (this.disposed) return;
    const dt = Math.min(0.05, Math.max(0, delta));
    if (dt === 0) return;

    if (jump && this.grounded) {
      this.verticalVelocity = 5.3 * this.scaleFactor;
      this.grounded = false;
    } else {
      // Continua pressionando levemente contra o chão; o autostep do Rapier
      // só ativa quando o personagem está encostado no piso antes do degrau.
      this.verticalVelocity -= 16 * this.scaleFactor * dt;
      if (this.grounded) {
        this.verticalVelocity = Math.max(
          this.verticalVelocity,
          -1.5 * this.scaleFactor,
        );
      }
    }

    // Mantém o piso centrado no jogador, para nunca alcançar a borda.
    this.groundBody.setTranslation(
      { x: this.position.x, y: -0.5, z: this.position.z },
      true,
    );

    const desired = {
      x: velocityX * dt,
      y: this.verticalVelocity * dt,
      z: velocityZ * dt,
    };
    this.controller.computeColliderMovement(this.collider, desired);
    const movement = this.controller.computedMovement();
    this.grounded = this.controller.computedGrounded();
    if (this.grounded && this.verticalVelocity < 0) {
      this.verticalVelocity = Math.max(
        this.verticalVelocity,
        -1.5 * this.scaleFactor,
      );
    }

    const current = this.body.translation();
    this.body.setNextKinematicTranslation({
      x: current.x + movement.x,
      y: current.y + movement.y,
      z: current.z + movement.z,
    });
    this.world.step();
    this.syncFromBody();

    // Rede de segurança do piso base (y=0). Se o character controller
    // escapar por precisão/contato, ele volta para cima do chão em vez de
    // afundar e só conseguir andar pulando.
    if (this.position.y < 0) {
      this.position.y = 0;
      const current = this.body.translation();
      this.body.setTranslation(
        { x: current.x, y: this.height / 2, z: current.z },
        true,
      );
      this.verticalVelocity = 0;
      this.grounded = true;
    }
  }

  private syncFromBody(): void {
    const translation = this.body.translation();
    this.position.set(
      translation.x,
      translation.y - this.height / 2,
      translation.z,
    );
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.controller.free();
    this.world.free();
  }
}
