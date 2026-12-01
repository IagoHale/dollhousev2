export type WeatherKind = 'clear' | 'cloudy' | 'rain' | 'storm' | 'snow' | 'fog';

export type TransformMode = 'translate' | 'rotate' | 'scale';

export type PrimitiveShape = 'box' | 'sphere' | 'cylinder' | 'plane';

export type GroundBrush =
  | 'grass'
  | 'street'
  | 'tile'
  | 'dirt'
  | 'stone'
  | 'sand'
  | 'river'
  | 'erase';

export type GroundShape = 'square' | 'round';

export interface GroundStroke {
  brush: GroundBrush;
  shape: GroundShape;
  /** Diâmetro/lado em unidades do mundo. */
  size: number;
  /** 0 = borda dura; 1 = borda bem misturada. */
  softness: number;
  /** Pontos [x,z] em coordenadas do mundo. */
  points: [number, number][];
}

export interface GroundPaintData {
  /** Terreno aplicado ao mundo inteiro; null = chão padrão. */
  baseBrush: GroundBrush | null;
  strokes: GroundStroke[];
}

export interface EnvSettings {
  /** Hora do dia, 0–24 (contínua). */
  time: number;
  weather: WeatherKind;
  grid: boolean;
  shadows: boolean;
}

export interface ObjectRecord {
  id: string;
  kind: 'model' | 'primitive';
  name: string;
  assetId?: string;
  shape?: PrimitiveShape;
  color?: string;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  visible: boolean;
}

export interface CameraState {
  position: [number, number, number];
  target: [number, number, number];
}

/** Corte esférico de colisão (paredes/portas), em coordenadas do mundo. */
export interface CollisionCut {
  position: [number, number, number];
  radius: number;
}

export interface WorldData {
  version: 1;
  name: string;
  env: EnvSettings;
  objects: ObjectRecord[];
  camera?: CameraState;
  /** Aberturas de colisão feitas no editor (portas/passagens). */
  collisionCuts?: CollisionCut[];
  /** Se ligado, só malhas com textura albedo entram na colisão. */
  texturedCollisionOnly?: boolean;
  /** Pintura do chão (grama, rua, ladrilho etc.). */
  groundPaint?: GroundPaintData;
}

export interface AssetMeta {
  id: string;
  name: string;
  type: string;
}

export interface AssetSidecar {
  /** Nome ou caminho relativo original (ex.: textures/Dragon_Nor.jpg). */
  name: string;
  type: string;
  data: ArrayBuffer;
}

export interface StoredAsset extends AssetMeta {
  data: ArrayBuffer;
  createdAt: number;
  /** Texturas, .bin, .mtl e outros arquivos que acompanham o modelo. */
  sidecars?: AssetSidecar[];
}

export const WEATHER_LABELS: Record<WeatherKind, string> = {
  clear: 'limpo',
  cloudy: 'nublado',
  rain: 'chuva',
  storm: 'tempestade',
  snow: 'neve',
  fog: 'névoa',
};
