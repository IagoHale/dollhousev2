import * as THREE from 'three';

const vertexShader = /* glsl */ `
  varying vec3 vDirection;

  void main() {
    vDirection = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform vec3 uSunColor;
  uniform vec3 uCloudColor;
  uniform vec3 uMoonColor;
  uniform vec3 uSunDirection;
  uniform vec3 uMoonDirection;
  uniform float uCoverage;
  uniform float uStars;
  uniform float uSunVisibility;
  uniform float uMoonVisibility;
  uniform float uTime;
  uniform float uFlash;

  varying vec3 vDirection;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float value = 0.0;
    float amplitude = 0.5;
    mat2 rotate = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 5; i++) {
      value += amplitude * noise(p);
      p = rotate * p * 2.03 + 13.7;
      amplitude *= 0.5;
    }
    return value;
  }

  float starField(vec3 direction) {
    float azimuth = atan(direction.z, direction.x) / 6.2831853;
    float elevation = asin(clamp(direction.y, -1.0, 1.0)) / 3.1415926;
    vec2 grid = vec2(azimuth, elevation) * vec2(300.0, 150.0);
    vec2 cell = floor(grid);
    vec2 local = fract(grid) - 0.5;
    float seed = hash12(cell);
    float present = step(0.972, seed);
    float radius = 0.018 + 0.07 * fract(seed * 91.7);
    float core = smoothstep(radius, 0.0, length(local));
    float twinkle = 0.6 + 0.4 * sin(uTime * (0.7 + seed * 2.3) + seed * 118.0);
    float brightness = 0.45 + 0.55 * fract(seed * 57.3);
    return present * core * twinkle * brightness;
  }

  void main() {
    vec3 direction = normalize(vDirection);
    float height = direction.y;
    float up = smoothstep(0.0, 0.22, clamp(height, 0.0, 1.0));
    vec3 color = mix(uHorizon, uTop, up);
    color = mix(color, uHorizon * 0.5, smoothstep(0.0, -0.35, height));

    vec3 sunDirection = normalize(uSunDirection);
    vec3 moonDirection = normalize(uMoonDirection);
    float sunDot = max(dot(direction, sunDirection), 0.0);
    float moonDot = max(dot(direction, moonDirection), 0.0);

    // Estrelas procedurais — ficam escondidas automaticamente sob as nuvens.
    float starMask = uStars * smoothstep(0.0, 0.16, height);
    float stars = starField(direction) * starMask;
    vec3 starColor = mix(vec3(0.72, 0.81, 1.0), vec3(1.0, 0.92, 0.8), fract(height * 13.0));
    color += starColor * stars * 2.0;

    // Nuvens: FBM projetado no plano do céu.
    float cloudNoise = 0.0;
    float cover = 0.0;
    if (height > -0.01 && uCoverage > 0.001) {
      vec2 cloudUv = direction.xz / max(height + 0.14, 0.14) * 1.3;
      cloudUv += vec2(uTime * 0.005, uTime * 0.002);
      cloudNoise = fbm(cloudUv * 1.7 + 11.0);
      float low = 0.70 - uCoverage * 0.50;
      float high = 0.98 - uCoverage * 0.30;
      cover = smoothstep(low, high, cloudNoise);
      cover *= smoothstep(-0.01, 0.15, height);
    }

    float clearSky = 1.0 - cover * 0.92;
    float sunDisc = smoothstep(0.99988, 0.99996, sunDot);
    float sunGlow = pow(sunDot, 70.0) * 0.5 + pow(sunDot, 9.0) * 0.14;
    float horizonGlow = pow(1.0 - clamp(abs(height), 0.0, 1.0), 10.0);

    color += uSunColor * sunDisc * 2.0 * uSunVisibility * clearSky;
    color += uSunColor * sunGlow * uSunVisibility * clearSky;
    color += uSunColor * horizonGlow * 0.12 * uSunVisibility;

    float moonDisc = smoothstep(0.99982, 0.99992, moonDot);
    color += uMoonColor * moonDisc * 2.1 * uMoonVisibility * clearSky;

    if (cover > 0.001) {
      vec3 cloud = mix(uCloudColor * 0.5, uCloudColor, smoothstep(0.25, 0.85, cloudNoise));
      cloud += uSunColor * pow(sunDot, 6.0) * 0.24 * uSunVisibility;
      cloud *= 0.82 + 0.18 * smoothstep(0.0, 0.45, height);
      color = mix(color, cloud, clamp(cover, 0.0, 1.0) * 0.95);
    }

    color += vec3(0.62, 0.7, 0.95) * uFlash * (0.4 + cover * 0.8);
    color += (hash12(gl_FragCoord.xy * 0.7) - 0.5) * 0.0025;

    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export interface SkyParams {
  sunDirection: THREE.Vector3;
  moonDirection: THREE.Vector3;
  top: THREE.Color;
  horizon: THREE.Color;
  sun: THREE.Color;
  cloud: THREE.Color;
  moon: THREE.Color;
  coverage: number;
  stars: number;
  sunVisibility: number;
  moonVisibility: number;
  flash: number;
  time: number;
}

/**
 * Céu procedural: gradiente, disco solar, luar, estrelas e nuvens em um único
 * shader. A esfera acompanha a câmera, então o horizonte nunca se aproxima.
 */
export class Sky {
  readonly mesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;

  constructor() {
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTop: { value: new THREE.Color('#2a6ed0') },
        uHorizon: { value: new THREE.Color('#c8e6ff') },
        uSunColor: { value: new THREE.Color('#fff6e8') },
        uCloudColor: { value: new THREE.Color('#eef4f8') },
        uMoonColor: { value: new THREE.Color('#cfdcff') },
        uSunDirection: { value: new THREE.Vector3(0, 1, 0) },
        uMoonDirection: { value: new THREE.Vector3(0, -1, 0) },
        uCoverage: { value: 0.1 },
        uStars: { value: 0 },
        uSunVisibility: { value: 1 },
        uMoonVisibility: { value: 0 },
        uTime: { value: 0 },
        uFlash: { value: 0 },
      },
      vertexShader,
      fragmentShader,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });

    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(900, 48, 32), this.material);
    this.mesh.name = 'céu';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -100;
  }

  update(camera: THREE.Camera, params: SkyParams): void {
    this.mesh.position.copy(camera.position);

    const uniforms = this.material.uniforms;
    (uniforms.uTop.value as THREE.Color).copy(params.top);
    (uniforms.uHorizon.value as THREE.Color).copy(params.horizon);
    (uniforms.uSunColor.value as THREE.Color).copy(params.sun);
    (uniforms.uCloudColor.value as THREE.Color).copy(params.cloud);
    (uniforms.uMoonColor.value as THREE.Color).copy(params.moon);
    (uniforms.uSunDirection.value as THREE.Vector3).copy(params.sunDirection);
    (uniforms.uMoonDirection.value as THREE.Vector3).copy(params.moonDirection);
    uniforms.uCoverage.value = params.coverage;
    uniforms.uStars.value = params.stars;
    uniforms.uSunVisibility.value = params.sunVisibility;
    uniforms.uMoonVisibility.value = params.moonVisibility;
    uniforms.uTime.value = params.time;
    uniforms.uFlash.value = params.flash;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
