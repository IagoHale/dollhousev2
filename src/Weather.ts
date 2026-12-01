import * as THREE from 'three';
import type { WeatherKind } from './types';

export interface WeatherPreset {
  coverage: number;
  fog: number;
  dim: number;
  rain: number;
  snow: number;
  wet: number;
  wind: number;
  lightning: boolean;
  wash: number;
  tint: string;
}

export const WEATHER_PRESETS: Record<WeatherKind, WeatherPreset> = {
  clear: {
    coverage: 0.08,
    fog: 0.001,
    dim: 1,
    rain: 0,
    snow: 0,
    wet: 0,
    wind: 0.25,
    lightning: false,
    wash: 0,
    tint: '#ffffff',
  },
  cloudy: {
    coverage: 0.82,
    fog: 0.0035,
    dim: 0.58,
    rain: 0,
    snow: 0,
    wet: 0,
    wind: 0.5,
    lightning: false,
    wash: 0.35,
    tint: '#b8c1ca',
  },
  rain: {
    coverage: 0.94,
    fog: 0.0075,
    dim: 0.36,
    rain: 1,
    snow: 0,
    wet: 0.85,
    wind: 0.8,
    lightning: false,
    wash: 0.55,
    tint: '#8b98a7',
  },
  storm: {
    coverage: 1,
    fog: 0.011,
    dim: 0.22,
    rain: 1.35,
    snow: 0,
    wet: 1,
    wind: 1.4,
    lightning: true,
    wash: 0.72,
    tint: '#5f6a76',
  },
  snow: {
    coverage: 0.88,
    fog: 0.008,
    dim: 0.52,
    rain: 0,
    snow: 1,
    wet: 0.15,
    wind: 0.4,
    lightning: false,
    wash: 0.5,
    tint: '#c8d2da',
  },
  fog: {
    coverage: 0.55,
    fog: 0.027,
    dim: 0.4,
    rain: 0,
    snow: 0,
    wet: 0.35,
    wind: 0.1,
    lightning: false,
    wash: 0.82,
    tint: '#b3b9b6',
  },
};

export interface WeatherValues {
  coverage: number;
  fog: number;
  dim: number;
  rain: number;
  snow: number;
  wet: number;
  wind: number;
  wash: number;
}

const RAIN_COUNT = 4200;
const SNOW_COUNT = 4200;
const FIELD = 36;
const HEIGHT = 32;

const rainVertex = /* glsl */ `
  attribute float aSpeed;
  attribute float aTail;
  uniform float uTime;
  uniform vec3 uCamera;
  uniform float uIntensity;
  uniform float uWind;
  varying float vAlpha;

  void main() {
    vec3 p = position;
    p.xz = mod(p.xz - uCamera.xz + ${FIELD.toFixed(1)}, ${(FIELD * 2).toFixed(1)}) - ${FIELD.toFixed(1)} + uCamera.xz;
    float y = mod(p.y - uCamera.y - uTime * aSpeed + ${(HEIGHT / 2).toFixed(1)}, ${HEIGHT.toFixed(1)}) - ${(HEIGHT / 2).toFixed(1)} + uCamera.y;
    p.y = y;
    p.x += (uCamera.y + ${(HEIGHT / 2).toFixed(1)} - y) * uWind * 0.09;
    p.x += aTail * (0.06 + uWind * 0.06);
    p.y += aTail * 0.38;
    float distanceToCamera = distance(p, uCamera);
    vAlpha = uIntensity * (1.0 - smoothstep(38.0, 52.0, distanceToCamera));
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
  }
`;

const rainFragment = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;

  void main() {
    gl_FragColor = vec4(uColor, vAlpha * 0.52);
  }
`;

const snowVertex = /* glsl */ `
  attribute float aSpeed;
  attribute float aSeed;
  uniform float uTime;
  uniform float uDpr;
  uniform vec3 uCamera;
  uniform float uIntensity;
  uniform float uWind;
  varying float vAlpha;

  void main() {
    vec3 p = position;
    p.xz = mod(p.xz - uCamera.xz + ${FIELD.toFixed(1)}, ${(FIELD * 2).toFixed(1)}) - ${FIELD.toFixed(1)} + uCamera.xz;
    p.y = mod(p.y - uCamera.y - uTime * aSpeed + ${(HEIGHT / 2).toFixed(1)}, ${HEIGHT.toFixed(1)}) - ${(HEIGHT / 2).toFixed(1)} + uCamera.y;
    p.x += sin(uTime * 0.7 + aSeed * 6.283) * 0.55 + uWind * 0.4;
    p.z += cos(uTime * 0.55 + aSeed * 6.283) * 0.45;
    float distanceToCamera = distance(p, uCamera);
    vAlpha = uIntensity * (1.0 - smoothstep(40.0, 52.0, distanceToCamera));
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = (0.17 + aSeed * 0.2) * uDpr * (300.0 / max(1.0, -mv.z));
    gl_Position = projectionMatrix * mv;
  }
`;

const snowFragment = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;

  void main() {
    float dist = length(gl_PointCoord - vec2(0.5));
    float alpha = smoothstep(0.5, 0.08, dist);
    gl_FragColor = vec4(uColor, alpha * vAlpha * 0.95);
  }
`;

export class Weather {
  kind: WeatherKind;
  private preset: WeatherPreset;
  private current: WeatherValues;
  private target: WeatherValues;

  private rain: THREE.LineSegments;
  private snow: THREE.Points;
  private rainMaterial: THREE.ShaderMaterial;
  private snowMaterial: THREE.ShaderMaterial;

  private lightningTimer = 4;
  private flashValue = 0;

  constructor() {
    this.kind = 'clear';
    this.preset = WEATHER_PRESETS.clear;
    this.current = this.valuesFrom(this.preset);
    this.target = this.valuesFrom(this.preset);

    const rainGeometry = new THREE.BufferGeometry();
    const rainPositions = new Float32Array(RAIN_COUNT * 2 * 3);
    const rainSpeeds = new Float32Array(RAIN_COUNT * 2);
    const rainTails = new Float32Array(RAIN_COUNT * 2);
    for (let i = 0; i < RAIN_COUNT; i += 1) {
      const x = (Math.random() * 2 - 1) * FIELD;
      const z = (Math.random() * 2 - 1) * FIELD;
      const y = Math.random() * HEIGHT;
      const speed = 22 + Math.random() * 20;
      for (let v = 0; v < 2; v += 1) {
        const index = i * 2 + v;
        rainPositions[index * 3] = x;
        rainPositions[index * 3 + 1] = y;
        rainPositions[index * 3 + 2] = z;
        rainSpeeds[index] = speed;
        rainTails[index] = v;
      }
    }
    rainGeometry.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
    rainGeometry.setAttribute('aSpeed', new THREE.BufferAttribute(rainSpeeds, 1));
    rainGeometry.setAttribute('aTail', new THREE.BufferAttribute(rainTails, 1));

    this.rainMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uCamera: { value: new THREE.Vector3() },
        uIntensity: { value: 0 },
        uWind: { value: 0 },
        uColor: { value: new THREE.Color('#cfd9e4') },
      },
      vertexShader: rainVertex,
      fragmentShader: rainFragment,
      transparent: true,
      depthWrite: false,
    });
    this.rain = new THREE.LineSegments(rainGeometry, this.rainMaterial);
    this.rain.name = 'chuva';
    this.rain.frustumCulled = false;
    this.rain.visible = false;
    this.rain.renderOrder = 5;

    const snowGeometry = new THREE.BufferGeometry();
    const snowPositions = new Float32Array(SNOW_COUNT * 3);
    const snowSpeeds = new Float32Array(SNOW_COUNT);
    const snowSeeds = new Float32Array(SNOW_COUNT);
    for (let i = 0; i < SNOW_COUNT; i += 1) {
      snowPositions[i * 3] = (Math.random() * 2 - 1) * FIELD;
      snowPositions[i * 3 + 1] = Math.random() * HEIGHT;
      snowPositions[i * 3 + 2] = (Math.random() * 2 - 1) * FIELD;
      snowSpeeds[i] = 1.1 + Math.random() * 2.2;
      snowSeeds[i] = Math.random();
    }
    snowGeometry.setAttribute('position', new THREE.BufferAttribute(snowPositions, 3));
    snowGeometry.setAttribute('aSpeed', new THREE.BufferAttribute(snowSpeeds, 1));
    snowGeometry.setAttribute('aSeed', new THREE.BufferAttribute(snowSeeds, 1));

    this.snowMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uCamera: { value: new THREE.Vector3() },
        uIntensity: { value: 0 },
        uWind: { value: 0 },
        uDpr: { value: 1 },
        uColor: { value: new THREE.Color('#f4f7fb') },
      },
      vertexShader: snowVertex,
      fragmentShader: snowFragment,
      transparent: true,
      depthWrite: false,
    });
    this.snow = new THREE.Points(snowGeometry, this.snowMaterial);
    this.snow.name = 'neve';
    this.snow.frustumCulled = false;
    this.snow.visible = false;
    this.snow.renderOrder = 5;
  }

  addTo(scene: THREE.Scene): void {
    scene.add(this.rain, this.snow);
  }

  set(kind: WeatherKind): void {
    if (kind === this.kind) return;
    this.kind = kind;
    this.preset = WEATHER_PRESETS[kind];
    this.target = this.valuesFrom(this.preset);
    if (!this.preset.lightning) this.lightningTimer = 4;
  }

  get values(): Readonly<WeatherValues> {
    return this.current;
  }

  get flash(): number {
    return this.flashValue;
  }

  get isStorm(): boolean {
    return this.preset.lightning;
  }

  private readonly white = new THREE.Color('#ffffff');

  setParticleColor(color: THREE.Color): void {
    (this.rainMaterial.uniforms.uColor.value as THREE.Color).copy(color).lerp(this.white, 0.25);
    (this.snowMaterial.uniforms.uColor.value as THREE.Color).copy(color).lerp(this.white, 0.7);
  }

  update(
    delta: number,
    camera: THREE.Camera,
    elapsed: number,
    pixelRatio: number,
  ): void {
    const lerp = 1 - Math.exp(-1.4 * delta);
    this.current.coverage += (this.target.coverage - this.current.coverage) * lerp;
    this.current.fog += (this.target.fog - this.current.fog) * lerp;
    this.current.dim += (this.target.dim - this.current.dim) * lerp;
    this.current.rain += (this.target.rain - this.current.rain) * lerp;
    this.current.snow += (this.target.snow - this.current.snow) * lerp;
    this.current.wet += (this.target.wet - this.current.wet) * lerp;
    this.current.wind += (this.target.wind - this.current.wind) * lerp;
    this.current.wash += (this.target.wash - this.current.wash) * lerp;

    this.updateLightning(delta);

    const cam = camera.position;
    const rainUniforms = this.rainMaterial.uniforms;
    rainUniforms.uTime.value = elapsed;
    (rainUniforms.uCamera.value as THREE.Vector3).copy(cam);
    rainUniforms.uIntensity.value = this.current.rain;
    rainUniforms.uWind.value = this.current.wind;
    this.rain.visible = this.current.rain > 0.015;

    const snowUniforms = this.snowMaterial.uniforms;
    snowUniforms.uTime.value = elapsed;
    (snowUniforms.uCamera.value as THREE.Vector3).copy(cam);
    snowUniforms.uIntensity.value = this.current.snow;
    snowUniforms.uWind.value = this.current.wind;
    snowUniforms.uDpr.value = pixelRatio;
    this.snow.visible = this.current.snow > 0.015;

    if (this.flashValue > 0.001) {
      this.flashValue *= Math.exp(-5.5 * delta);
      if (this.flashValue < 0.02) this.flashValue = 0;
    }
  }

  private updateLightning(delta: number): void {
    if (!this.preset.lightning) {
      this.lightningTimer = Math.max(this.lightningTimer, 3);
      return;
    }
    this.lightningTimer -= delta;
    if (this.lightningTimer <= 0) {
      this.flashValue = 0.9 + Math.random() * 0.1;
      this.lightningTimer = 3.5 + Math.random() * 8;
    }
  }

  private valuesFrom(preset: WeatherPreset): WeatherValues {
    return {
      coverage: preset.coverage,
      fog: preset.fog,
      dim: preset.dim,
      rain: preset.rain,
      snow: preset.snow,
      wet: preset.wet,
      wind: preset.wind,
      wash: preset.wash,
    };
  }

  dispose(): void {
    this.rain.geometry.dispose();
    this.snow.geometry.dispose();
    this.rainMaterial.dispose();
    this.snowMaterial.dispose();
  }
}
