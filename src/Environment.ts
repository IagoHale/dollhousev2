import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Sky } from './Sky';
import { Weather, WEATHER_PRESETS } from './Weather';
import { clamp, smoothstep } from './util';
import type { WeatherKind } from './types';

interface SkyStop {
  height: number;
  top: string;
  horizon: string;
  sun: string;
  cloud: string;
}

/** Cores do céu conforme a altura do sol. O pôr do sol mora entre 0 e 0,1. */
const SKY_STOPS: SkyStop[] = [
  { height: -1.0, top: '#02040b', horizon: '#0a1120', sun: '#b9c9ff', cloud: '#0c1320' },
  { height: -0.25, top: '#050b1a', horizon: '#101b32', sun: '#c6d3ff', cloud: '#111a28' },
  { height: -0.07, top: '#111b35', horizon: '#3d304f', sun: '#e3a99f', cloud: '#2b2a3d' },
  { height: 0.0, top: '#1d2748', horizon: '#e36f45', sun: '#ff7d3a', cloud: '#4a3941' },
  { height: 0.1, top: '#284780', horizon: '#f4a25d', sun: '#ffae5e', cloud: '#8a6a5d' },
  { height: 0.18, top: '#2c5597', horizon: '#f0b781', sun: '#ffb264', cloud: '#b29488' },
  { height: 0.28, top: '#2861ad', horizon: '#c3d6e4', sun: '#ffe0b2', cloud: '#d6dde2' },
  { height: 0.5, top: '#2467c4', horizon: '#bfe0fb', sun: '#fff7eb', cloud: '#e8f1f8' },
  { height: 1.0, top: '#1d5cba', horizon: '#cfeaff', sun: '#fffaf2', cloud: '#f2f7fb' },
];

const STOPS_PARSED = SKY_STOPS.map((stop) => ({
  height: stop.height,
  top: new THREE.Color(stop.top),
  horizon: new THREE.Color(stop.horizon),
  sun: new THREE.Color(stop.sun),
  cloud: new THREE.Color(stop.cloud),
}));

const MOON_COLOR = new THREE.Color('#b4c9ff');
const GROUND_BASE = new THREE.Color('#7d8174');
const GROUND_WET = new THREE.Color('#565f58');
const GROUND_SNOW = new THREE.Color('#e2e8e6');
const GROUND_FALLBACK = new THREE.Color('#3b4238');
const WHITE = new THREE.Color('#ffffff');

export class Environment {
  readonly weather: Weather;
  readonly sky: Sky;
  readonly sunLight: THREE.DirectionalLight;

  private readonly scene: THREE.Scene;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly hemi: THREE.HemisphereLight;
  private readonly ambient: THREE.AmbientLight;
  private readonly ground: THREE.Mesh;
  private readonly groundMaterial: THREE.MeshStandardMaterial;
  private readonly snowCover: THREE.Mesh;
  private readonly snowMaterial: THREE.MeshStandardMaterial;
  private readonly gridHelper: THREE.GridHelper;
  private baseColor: THREE.Color | null = null;
  private gridVisible = true;
  private groundVisible = true;
  private readonly snowTexture: THREE.CanvasTexture;
  private readonly marker: {
    group: THREE.Group;
    inner: THREE.MeshBasicMaterial;
    outer: THREE.MeshBasicMaterial;
  };
  private readonly sunDirection = new THREE.Vector3(0, 1, 0);
  private readonly moonDirection = new THREE.Vector3(0, -1, 0);
  private readonly lightDirection = new THREE.Vector3();
  private readonly fogColor = new THREE.Color();
  private readonly horizon = new THREE.Color();
  private readonly top = new THREE.Color();
  private readonly sunColor = new THREE.Color();
  private readonly cloudColor = new THREE.Color();
  private readonly moonColor = new THREE.Color();
  private readonly skyTint = new THREE.Color();
  private readonly gray = new THREE.Color();
  private readonly baseTop = new THREE.Color();
  private readonly baseHorizon = new THREE.Color();
  private readonly baseSun = new THREE.Color();
  private readonly baseCloud = new THREE.Color();
  private readonly particleColor = new THREE.Color();

  private currentTime = 17.35;
  private currentWeather: WeatherKind = 'clear';
  private shadowsEnabled = true;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    this.scene = scene;
    this.renderer = renderer;

    this.sky = new Sky();
    scene.add(this.sky.mesh);
    this.weather = new Weather();
    this.weather.addTo(scene);
    this.weather.set('clear');

    this.sunLight = new THREE.DirectionalLight('#fff2df', 3);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 320;
    this.sunLight.shadow.camera.left = -55;
    this.sunLight.shadow.camera.right = 55;
    this.sunLight.shadow.camera.top = 55;
    this.sunLight.shadow.camera.bottom = -55;
    this.sunLight.shadow.bias = -0.0002;
    this.sunLight.shadow.normalBias = 0.035;
    this.sunLight.shadow.radius = 1.5;
    this.sunLight.shadow.camera.updateProjectionMatrix();
    this.sunLight.target.position.set(0, 0, 0);
    scene.add(this.sunLight, this.sunLight.target);

    this.hemi = new THREE.HemisphereLight('#bcd9f2', '#3a3e32', 0.8);
    scene.add(this.hemi);

    this.ambient = new THREE.AmbientLight('#dfe8ff', 0.12);
    scene.add(this.ambient);

    const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    this.snowTexture = makeSnowTexture(anisotropy);

    this.groundMaterial = new THREE.MeshStandardMaterial({
      color: GROUND_BASE,
      roughness: 0.92,
      metalness: 0,
      envMapIntensity: 0.35,
      dithering: true,
      transparent: true,
      depthWrite: false,
    });
    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(20000, 20000), this.groundMaterial);
    this.ground.name = 'chão';
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.receiveShadow = false;
    this.ground.renderOrder = 0;
    this.ground.visible = true;
    scene.add(this.ground);

    // Grid só perto da origem; sem textura repetida no chão inteiro.
    this.gridHelper = new THREE.GridHelper(400, 80, 0xe5e2cf, 0xe5e2cf);
    const gridMaterial = this.gridHelper.material as THREE.LineBasicMaterial;
    gridMaterial.transparent = true;
    gridMaterial.opacity = 0.18;
    gridMaterial.depthWrite = false;
    this.gridHelper.position.y = 0.015;
    this.gridHelper.renderOrder = 0;
    this.gridHelper.visible = true;
    scene.add(this.gridHelper);

    this.snowMaterial = new THREE.MeshStandardMaterial({
      map: this.snowTexture,
      color: '#ffffff',
      roughness: 0.94,
      metalness: 0,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      envMapIntensity: 0.2,
      dithering: true,
    });
    this.snowCover = new THREE.Mesh(
      new THREE.PlaneGeometry(20000, 20000),
      this.snowMaterial,
    );
    this.snowCover.name = 'neve acumulada';
    this.snowCover.rotation.x = -Math.PI / 2;
    this.snowCover.position.y = 0.006;
    this.snowCover.receiveShadow = true;
    this.snowCover.renderOrder = 1;
    this.snowCover.visible = false;
    scene.add(this.snowCover);

    this.marker = makeOriginMarker();
    scene.add(this.marker.group);

    // Um fallback para quando o céu ainda não foi renderizado.
    scene.background = new THREE.Color(0x0b0e13);
    scene.fog = new THREE.FogExp2(0xb9d8f2, 0.0025);

    this.setupEnvironmentMap();
    this.applyGridVisibility();
    this.updateSunDirections();
  }

  private setupEnvironmentMap(): void {
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const envScene = new RoomEnvironment();
      const texture = pmrem.fromScene(envScene, 0.04).texture;
      this.scene.environment = texture;
      this.scene.environmentIntensity = 0.35;
      envScene.dispose();
      pmrem.dispose();
    } catch {
      // Sem environment map o PBR continua funcionando com as luzes da cena.
    }
  }

  get time(): number {
    return this.currentTime;
  }

  get weatherKind(): WeatherKind {
    return this.currentWeather;
  }

  get grid(): boolean {
    return this.gridVisible;
  }

  get shadows(): boolean {
    return this.shadowsEnabled;
  }

  setTime(hours: number): void {
    this.currentTime = clamp(hours, 0, 24);
  }

  setWeather(kind: WeatherKind): void {
    this.currentWeather = kind;
    this.weather.set(kind);
    this.skyTint.set(WEATHER_PRESETS[kind].tint);
  }

  setGrid(visible: boolean): void {
    this.gridVisible = visible;
    this.applyGridVisibility();
  }

  private applyGridVisibility(): void {
    this.gridHelper.visible = this.gridVisible && this.groundVisible;
  }

  setGroundVisible(visible: boolean): void {
    this.groundVisible = visible;
    this.ground.visible = visible;
    this.snowCover.visible = visible && this.snowMaterial.opacity > 0.015;
    this.applyGridVisibility();
  }

  setBaseGroundColor(color: string | null): void {
    this.baseColor = color ? new THREE.Color(color) : null;
    if (this.baseColor) this.groundMaterial.color.copy(this.baseColor);
  }

  setShadows(enabled: boolean): void {
    this.shadowsEnabled = enabled;
    this.sunLight.castShadow = enabled;
  }

  setMarkerVisible(visible: boolean): void {
    this.marker.group.visible = visible;
  }

  update(delta: number, camera: THREE.Camera, elapsed: number): void {
    this.updateSunDirections();
    this.sampleSky(this.sunDirection.y);
    this.weather.update(delta, camera, elapsed, this.renderer.getPixelRatio());

    const values = this.weather.values;
    const coverage = values.coverage;
    const wash = values.wash;
    const flash = this.weather.flash;

    this.skyTint.set(WEATHER_PRESETS[this.weather.kind].tint);

    const desaturateTop = wash * 0.5 + coverage * 0.16;
    const desaturateHorizon = wash * 0.45 + coverage * 0.22;
    this.grayOf(this.baseTop, this.gray);
    this.top.copy(this.baseTop).lerp(this.gray, desaturateTop);
    this.grayOf(this.baseHorizon, this.gray);
    this.horizon.copy(this.baseHorizon).lerp(this.gray, desaturateHorizon);
    this.top.lerp(this.skyTint, coverage * 0.22 + wash * 0.18);
    this.horizon.lerp(this.skyTint, coverage * 0.3 + wash * 0.3);

    this.cloudColor
      .copy(this.baseCloud)
      .lerp(this.skyTint, coverage * 0.72 + wash * 0.2)
      .multiplyScalar(0.62 + 0.38 * values.dim);
    this.sunColor.copy(this.baseSun);
    this.moonColor.copy(MOON_COLOR);

    const sunHeight = this.sunDirection.y;
    const dayFactor = smoothstep(-0.08, 0.22, sunHeight);
    const nightFactor = smoothstep(0.03, -0.22, sunHeight);
    const isNight = sunHeight < -0.03;

    this.fogColor.copy(this.horizon).lerp(this.cloudColor, 0.45 * coverage);
    this.particleColor.set('#c8d6e4');

    this.sky.update(camera, {
      sunDirection: this.sunDirection,
      moonDirection: this.moonDirection,
      top: this.top,
      horizon: this.horizon,
      sun: this.sunColor,
      cloud: this.cloudColor,
      moon: this.moonColor,
      coverage,
      stars: nightFactor * (1 - coverage * 0.92) * (1 - wash * 0.4),
      sunVisibility: 1 - wash * 0.45,
      moonVisibility: nightFactor * (1 - wash * 0.7),
      flash,
      time: elapsed,
    });

    this.lightDirection.copy(isNight ? this.moonDirection : this.sunDirection);
    this.sunLight.position.copy(this.lightDirection).multiplyScalar(130);
    this.sunLight.color.copy(isNight ? this.moonColor : this.sunColor);

    const sunIntensity =
      dayFactor *
      3.8 *
      values.dim *
      (0.35 + 0.65 * Math.sqrt(clamp(sunHeight * 2.4, 0, 1)));
    const moonIntensity = nightFactor * 1.0 * values.dim * (1 - coverage * 0.55);
    this.sunLight.intensity = sunIntensity + moonIntensity + flash * 2.4;
    this.sunLight.castShadow = this.shadowsEnabled;

    this.hemi.color.copy(this.horizon).lerp(this.cloudColor, 0.55);
    this.hemi.groundColor.copy(GROUND_FALLBACK).lerp(GROUND_SNOW, values.snow * 0.5);
    this.hemi.intensity =
      (0.32 + 0.45 * dayFactor) * (0.45 + 0.55 * Math.min(1, values.dim * 1.4)) +
      flash * 0.9;

    this.ambient.color.copy(isNight ? MOON_COLOR : WHITE);
    this.ambient.intensity = 0.07 + 0.05 * dayFactor + flash * 0.35;

    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.copy(this.fogColor);
    fog.density = values.fog + 0.0004;

    // Chão: molhado na chuva, claro quando neva.
    this.groundMaterial.color
      .copy(GROUND_BASE)
      .lerp(GROUND_WET, values.wet * 0.5)
      .lerp(GROUND_SNOW, values.snow * 0.78);
    if (this.baseColor) this.groundMaterial.color.copy(this.baseColor);
    this.groundMaterial.roughness = (0.92 - values.wet * 0.32) * (1 - values.snow * 0.2);
    this.groundMaterial.envMapIntensity = 0.25 + values.wet * 0.5;

    this.snowCover.visible = this.groundVisible && values.snow > 0.015;
    this.snowMaterial.opacity = Math.min(0.94, values.snow * 0.98);
    this.snowMaterial.roughness = 0.94 - values.wet * 0.1;

    this.renderer.toneMappingExposure = 1.0 + (1 - dayFactor) * 0.2;
    this.scene.environmentIntensity = 0.05 + 0.25 * dayFactor * values.dim;

    this.marker.inner.opacity = 0.24 + Math.sin(elapsed * 1.4) * 0.045;
    this.marker.outer.opacity = 0.06 + Math.sin(elapsed * 1.1 + 1.2) * 0.015;

    this.weather.setParticleColor(this.particleColor);
  }

  private updateSunDirections(): void {
    const angle = ((this.currentTime - 6) / 12) * Math.PI;
    const elevation = Math.sin(angle) * 1.05;
    const radius = Math.cos(elevation);
    this.sunDirection
      .set(Math.cos(angle) * radius, Math.sin(elevation), Math.sin(angle) * radius)
      .normalize();
    this.moonDirection.copy(this.sunDirection).multiplyScalar(-1);
  }

  private sampleSky(height: number): void {
    const stops = STOPS_PARSED;
    let index = 0;
    while (index < stops.length - 2 && height > stops[index + 1].height) index += 1;
    const a = stops[index];
    const b = stops[Math.min(index + 1, stops.length - 1)];
    const t = smoothstep(a.height, b.height, height);
    this.baseTop.copy(a.top).lerp(b.top, t);
    this.baseHorizon.copy(a.horizon).lerp(b.horizon, t);
    this.baseSun.copy(a.sun).lerp(b.sun, t);
    this.baseCloud.copy(a.cloud).lerp(b.cloud, t);
  }

  private grayOf(color: THREE.Color, target: THREE.Color): void {
    const luminance = color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722;
    target.setRGB(luminance, luminance, luminance);
  }

  dispose(): void {
    this.sky.dispose();
    this.weather.dispose();
    this.gridHelper.geometry.dispose();
    (this.gridHelper.material as THREE.Material).dispose();
    this.ground.geometry.dispose();
    this.groundMaterial.dispose();
    this.snowCover.geometry.dispose();
    this.snowMaterial.dispose();
    this.snowTexture.dispose();
    this.marker.group.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    });
  }
}

function makeOriginMarker(): {
  group: THREE.Group;
  inner: THREE.MeshBasicMaterial;
  outer: THREE.MeshBasicMaterial;
} {
  const group = new THREE.Group();
  group.name = 'origem';

  const inner = new THREE.MeshBasicMaterial({
    color: '#f3c669',
    transparent: true,
    opacity: 0.28,
    side: THREE.DoubleSide,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });
  const outer = new THREE.MeshBasicMaterial({
    color: '#f3c669',
    transparent: true,
    opacity: 0.07,
    side: THREE.DoubleSide,
    depthWrite: false,
    toneMapped: false,
    fog: false,
  });

  const innerRing = new THREE.Mesh(new THREE.RingGeometry(0.56, 0.61, 72), inner);
  innerRing.rotation.x = -Math.PI / 2;
  innerRing.position.y = 0.014;

  const outerRing = new THREE.Mesh(new THREE.RingGeometry(2.35, 2.38, 96), outer);
  outerRing.rotation.x = -Math.PI / 2;
  outerRing.position.y = 0.012;

  const dot = new THREE.Mesh(
    new THREE.CircleGeometry(0.042, 24),
    new THREE.MeshBasicMaterial({
      color: '#f3c669',
      transparent: true,
      opacity: 0.7,
      side: THREE.DoubleSide,
      depthWrite: false,
      toneMapped: false,
      fog: false,
    }),
  );
  dot.rotation.x = -Math.PI / 2;
  dot.position.y = 0.016;

  group.add(innerRing, outerRing, dot);
  return { group, inner, outer };
}

function makeSnowTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d')!;

  context.fillStyle = '#eef2ef';
  context.fillRect(0, 0, size, size);

  for (let i = 0; i < 7000; i += 1) {
    const shade = Math.random() > 0.4 ? 255 : 180;
    context.fillStyle = `rgba(${shade}, ${shade + 3}, ${shade + 5}, ${0.03 + Math.random() * 0.05})`;
    context.fillRect(Math.random() * size, Math.random() * size, 2, 2);
  }

  const cell = size / 4;
  context.strokeStyle = 'rgba(132, 154, 164, 0.16)';
  context.lineWidth = 1.25;
  for (let i = 0; i <= 4; i += 1) {
    const position = Math.round(i * cell) + 0.5;
    context.beginPath();
    context.moveTo(position, 0);
    context.lineTo(position, size);
    context.moveTo(0, position);
    context.lineTo(size, position);
    context.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1000, 1000);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}
