import type { WorldData } from './types';

const KEY = 'caixa.world.v1';

export function defaultWorld(): WorldData {
  return {
    version: 1,
    name: 'meu mundo',
    env: {
      time: 17.35,
      weather: 'clear',
      grid: true,
      shadows: true,
    },
    objects: [],
    collisionCuts: [],
    texturedCollisionOnly: false,
    groundPaint: { baseBrush: null, strokes: [] },
  };
}

export function normalizeWorld(value: unknown): WorldData | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Partial<WorldData>;
  if (
    candidate.version !== 1 ||
    typeof candidate.name !== 'string' ||
    !candidate.env ||
    typeof candidate.env.time !== 'number' ||
    !Array.isArray(candidate.objects)
  ) {
    return null;
  }
  const world = candidate as WorldData;
  world.env.time = Math.min(24, Math.max(0, world.env.time));
  world.env.grid = world.env.grid !== false;
  world.env.shadows = world.env.shadows !== false;
  const isVec3 = (value: unknown): value is [number, number, number] =>
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((component) => typeof component === 'number' && Number.isFinite(component));

  const groundBrushes = [
    'grass',
    'street',
    'tile',
    'dirt',
    'stone',
    'sand',
    'river',
    'erase',
  ];
  const groundShapes = ['square', 'round'];
  const rawGround = candidate.groundPaint;
  const rawBase =
    rawGround && typeof rawGround.baseBrush === 'string'
      ? rawGround.baseBrush
      : null;
  world.groundPaint = {
    baseBrush:
      rawBase && groundBrushes.includes(rawBase) && rawBase !== 'erase'
        ? rawBase
        : null,
    strokes:
      rawGround && Array.isArray(rawGround.strokes)
        ? rawGround.strokes
            .filter(
              (stroke) =>
                !!stroke &&
                groundBrushes.includes(stroke.brush) &&
                groundShapes.includes(stroke.shape) &&
                Number.isFinite(stroke.size) &&
                Array.isArray(stroke.points),
            )
            .slice(-600)
            .map((stroke) => ({
              brush: stroke.brush,
              shape: stroke.shape,
              size: Math.min(10, Math.max(0.2, stroke.size)),
              softness: Math.min(
                1,
                Math.max(
                  0,
                  Number.isFinite(stroke.softness) ? stroke.softness : 0.35,
                ),
              ),
              points: stroke.points
                .filter(
                  (point) =>
                    Array.isArray(point) &&
                    point.length === 2 &&
                    Number.isFinite(point[0]) &&
                    Number.isFinite(point[1]),
                )
                .slice(-5000)
                .map((point) => [
                  Math.max(-5000, Math.min(5000, point[0])),
                  Math.max(-5000, Math.min(5000, point[1])),
                ] as [number, number]),
            }))
        : [],
  };

  world.texturedCollisionOnly = candidate.texturedCollisionOnly === true;
  world.collisionCuts = Array.isArray(candidate.collisionCuts)
    ? candidate.collisionCuts
        .filter(
          (cut) =>
            !!cut &&
            isVec3(cut.position) &&
            typeof cut.radius === 'number' &&
            Number.isFinite(cut.radius),
        )
        .slice(0, 200)
        .map((cut) => ({
          position: [...cut.position] as [number, number, number],
          radius: Math.min(5, Math.max(0.1, cut.radius)),
        }))
    : [];

  const shapes = ['box', 'sphere', 'cylinder', 'plane'];
  world.objects = world.objects
    .filter((object) => {
      if (
        !object ||
        typeof object.id !== 'string' ||
        typeof object.name !== 'string' ||
        (object.kind !== 'model' && object.kind !== 'primitive') ||
        !isVec3(object.position) ||
        !isVec3(object.rotation) ||
        !isVec3(object.scale)
      ) {
        return false;
      }
      if (object.kind === 'model') return typeof object.assetId === 'string';
      return typeof object.shape === 'string' && shapes.includes(object.shape);
    })
    .map((object) => ({
      ...object,
      visible: object.visible !== false,
    }));

  return world;
}

export function loadStoredWorld(): WorldData | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    return normalizeWorld(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function persistWorld(world: WorldData): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(world));
    return true;
  } catch {
    // Espaço cheio ou armazenamento bloqueado: a sessão continua funcionando.
    return false;
  }
}

export function clearStoredWorld(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // ignora
  }
}
