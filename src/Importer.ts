import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import type { AssetSidecar } from './types';
import { extensionOf, fileBaseName } from './util';

export const MODEL_EXTENSIONS = ['glb', 'gltf', 'obj', 'stl', 'fbx', 'ply'] as const;
export const RESOURCE_EXTENSIONS = [
  'png',
  'jpg',
  'jpeg',
  'webp',
  'bmp',
  'bin',
  'mtl',
] as const;
export const IMPORT_ACCEPT = [...MODEL_EXTENSIONS, ...RESOURCE_EXTENSIONS]
  .map((extension) => `.${extension}`)
  .join(',');

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'bmp']);
const MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  bmp: 'image/bmp',
  bin: 'application/octet-stream',
  mtl: 'text/plain',
};

let dracoLoader: DRACOLoader | null = null;

interface GltfNode {
  name?: string;
  mesh?: number;
  children?: number[];
}

interface GltfDocument {
  scene?: number;
  scenes?: Array<{ nodes?: number[] }>;
  nodes?: GltfNode[];
  meshes?: Array<{ primitives?: Array<{ material?: number }> }>;
  materials?: Array<{ name?: string }>;
}

/**
 * Alguns exports do Sketchfab gravam os nomes dos materiais nos nós, mas
 * deixam todas as primitivas apontando para os mesmos 1–2 materiais. O
 * resultado é uma casa inteira com o material de metal. Quando os nós têm
 * nomes que casam com materiais e há claramente materiais sem uso, reescrevemos
 * os índices das primitivas antes de entregar o JSON ao GLTFLoader.
 */
function repairGltfNodeMaterials(source: string): string {
  let doc: GltfDocument;
  try {
    doc = JSON.parse(source) as GltfDocument;
  } catch {
    return source;
  }
  const nodes = doc.nodes;
  const meshes = doc.meshes;
  const materials = doc.materials;
  if (!Array.isArray(nodes) || !Array.isArray(meshes) || !Array.isArray(materials)) {
    return source;
  }
  if (materials.length < 3) return source;

  const materialByName = new Map<string, number>();
  for (let index = 0; index < materials.length; index += 1) {
    const name = materials[index]?.name?.trim().toLowerCase();
    if (name && !materialByName.has(name)) materialByName.set(name, index);
  }

  const currentMaterials = new Set<number>();
  for (const mesh of meshes) {
    for (const primitive of mesh.primitives ?? []) {
      if (typeof primitive.material === 'number') {
        currentMaterials.add(primitive.material);
      }
    }
  }

  const matchedMaterials = new Set<number>();
  const candidateFor = (name: string | undefined): number | null => {
    if (!name) return null;
    const clean = name.replace(/[_-]\d+$/, '').trim().toLowerCase();
    const index = materialByName.get(clean);
    if (index === undefined) return null;
    matchedMaterials.add(index);
    return index;
  };
  for (const node of nodes) candidateFor(node.name);

  // Só repara quando o arquivo tem vários materiais nomeados nos nós e a cena
  // atual usa bem menos materiais do que isso (o sintoma do export quebrado).
  if (matchedMaterials.size < 3 || currentMaterials.size >= matchedMaterials.size) {
    return source;
  }

  let changed = false;
  const visited = new Set<number>();
  const visit = (nodeIndex: number, inherited: number | null): void => {
    if (visited.has(nodeIndex)) return;
    visited.add(nodeIndex);
    const node = nodes[nodeIndex];
    if (!node) return;
    const own = candidateFor(node.name);
    const material = own ?? inherited;
    if (typeof node.mesh === 'number') {
      const mesh = meshes[node.mesh];
      if (material !== null && mesh) {
        for (const primitive of mesh.primitives ?? []) {
          if (primitive.material !== material) {
            primitive.material = material;
            changed = true;
          }
        }
      }
    }
    for (const child of node.children ?? []) visit(child, material);
  };

  const scene = doc.scenes?.[doc.scene ?? 0];
  if (scene?.nodes?.length) {
    for (const root of scene.nodes) visit(root, null);
  } else {
    for (let index = 0; index < nodes.length; index += 1) visit(index, null);
  }

  if (!changed) return source;
  console.info('[caixa] materiais do glTF remapeados pelos nomes dos nós');
  return JSON.stringify(doc);
}

function gltfLoader(manager?: THREE.LoadingManager): GLTFLoader {
  const loader = new GLTFLoader(manager);
  if (!dracoLoader) {
    dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath(`${import.meta.env.BASE_URL}draco/`);
  }
  loader.setDRACOLoader(dracoLoader);
  return loader;
}

export function isModelFile(file: File): boolean {
  return (MODEL_EXTENSIONS as readonly string[]).includes(extensionOf(file.name));
}

export function isResourceFile(file: File): boolean {
  return (RESOURCE_EXTENSIONS as readonly string[]).includes(extensionOf(file.name));
}

interface ResourceEntry {
  sidecar: AssetSidecar;
  url: string;
  base: string;
  simpleStem: string;
  image: boolean;
}

interface ResourceContext {
  manager: THREE.LoadingManager;
  entries: ResourceEntry[];
  byPath: Map<string, ResourceEntry>;
  byBase: Map<string, ResourceEntry>;
  images: ResourceEntry[];
  applied: Set<string>;
  missing: Set<string>;
  revoke: () => void;
}

function mimeFor(sidecar: AssetSidecar): string {
  return sidecar.type || MIME_BY_EXTENSION[extensionOf(sidecar.name)] || 'application/octet-stream';
}

function normalizeRef(value: string): string {
  let clean = value;
  try {
    clean = decodeURIComponent(clean);
  } catch {
    // mantém o texto original
  }
  return clean.split(/[?#]/)[0].replace(/\\/g, '/').replace(/^\.?\//, '').toLowerCase();
}

function baseName(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  return normalized.slice(normalized.lastIndexOf('/') + 1);
}

function stemOf(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

function simpleStem(name: string): string {
  return stemOf(name).replace(/[^a-z0-9]+/g, '');
}

function isImageRef(path: string): boolean {
  return IMAGE_EXTENSIONS.has(extensionOf(path));
}

function createResourceContext(sidecars: AssetSidecar[]): ResourceContext {
  const manager = new THREE.LoadingManager();
  const entries: ResourceEntry[] = [];
  const byPath = new Map<string, ResourceEntry>();
  const byBase = new Map<string, ResourceEntry>();
  const images: ResourceEntry[] = [];
  const applied = new Set<string>();
  const missing = new Set<string>();
  const urls: string[] = [];

  for (const sidecar of sidecars) {
    if (!sidecar?.name || !sidecar.data?.byteLength) continue;
    if ((MODEL_EXTENSIONS as readonly string[]).includes(extensionOf(sidecar.name))) {
      continue;
    }
    const url = URL.createObjectURL(
      new Blob([sidecar.data], { type: mimeFor(sidecar) }),
    );
    urls.push(url);
    const normalized = normalizeRef(sidecar.name);
    const base = baseName(normalized);
    const entry: ResourceEntry = {
      sidecar,
      url,
      base,
      simpleStem: simpleStem(base),
      image: IMAGE_EXTENSIONS.has(extensionOf(base)),
    };
    entries.push(entry);
    if (normalized) byPath.set(normalized, entry);
    byBase.set(base, entry);
    if (entry.image) images.push(entry);
  }

  const fuzzy = (path: string): ResourceEntry | null => {
    const requested = simpleStem(baseName(path));
    if (requested.length < 4) return null;
    let best: ResourceEntry | null = null;
    let bestScore = 0;
    for (const entry of images) {
      const candidate = entry.simpleStem;
      if (!candidate) continue;
      let score = 0;
      if (candidate === requested) {
        score = 100;
      } else if (candidate.startsWith(requested) || requested.startsWith(candidate)) {
        const difference = Math.abs(candidate.length - requested.length);
        // Variações comuns de bake: Nome.jpg vs Nome2.jpg.
        if (difference <= 3) score = 80 - difference;
      }
      if (score > bestScore) {
        bestScore = score;
        best = entry;
      }
    }
    return best;
  };

  manager.setURLModifier((url) => {
    if (!url || /^(data:|blob:)/i.test(url)) return url;
    const normalized = normalizeRef(url);
    const exact = byPath.get(normalized) ?? byBase.get(baseName(normalized));
    if (exact) {
      applied.add(exact.sidecar.name);
      return exact.url;
    }

    if (isImageRef(normalized)) {
      const candidate = fuzzy(normalized);
      if (candidate) {
        applied.add(candidate.sidecar.name);
        return candidate.url;
      }
      if (!normalized.includes('/draco/')) missing.add(baseName(normalized));
    } else if (extensionOf(normalized) === 'bin' && !normalized.includes('/draco/')) {
      missing.add(baseName(normalized));
    }
    return url;
  });

  return {
    manager,
    entries,
    byPath,
    byBase,
    images,
    applied,
    missing,
    revoke: () => {
      for (const url of urls) URL.revokeObjectURL(url);
    },
  };
}

function mtlForModel(
  sidecars: AssetSidecar[],
  fileName: string,
): AssetSidecar | null {
  const modelStem = simpleStem(fileName);
  const mtls = sidecars.filter((sidecar) => extensionOf(sidecar.name) === 'mtl');
  if (!mtls.length) return null;
  return (
    mtls.find((sidecar) => simpleStem(baseName(sidecar.name)) === modelStem) ??
    mtls[0]
  );
}

/**
 * Lê um arquivo de modelo (GLB, glTF, OBJ, STL, FBX ou PLY) e devolve um grupo
 * já normalizado. Texturas externas, .bin e .mtl podem ser passados junto em
 * `sidecars`; o importer associa por nome/caminho e por variações próximas
 * (ex.: Dragon_Col.jpg → Dragon_Col2.jpg).
 */
export async function loadModelFromBuffer(
  data: ArrayBuffer,
  fileName: string,
  sidecars: AssetSidecar[] = [],
): Promise<THREE.Group> {
  const extension = extensionOf(fileName);
  let object: THREE.Object3D;
  let resources: ResourceContext | null = null;

  try {
    resources = createResourceContext(sidecars);
    const manager = resources.manager;

    switch (extension) {
      case 'glb':
      case 'gltf': {
        const source =
          extension === 'gltf'
            ? repairGltfNodeMaterials(new TextDecoder().decode(data))
            : data;
        const gltf = await gltfLoader(manager).parseAsync(source, '');
        object = gltf.scene;
        break;
      }
      case 'obj': {
        const { OBJLoader } = await import('three/addons/loaders/OBJLoader.js');
        const loader = new OBJLoader(manager);
        const mtl = mtlForModel(sidecars, fileName);
        if (mtl) {
          const { MTLLoader } = await import('three/addons/loaders/MTLLoader.js');
          const materials = new MTLLoader(manager).parse(
            new TextDecoder().decode(mtl.data),
            '',
          );
          materials.preload();
          loader.setMaterials(materials);
        }
        object = loader.parse(new TextDecoder().decode(data));
        break;
      }
      case 'stl': {
        const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
        const geometry = new STLLoader().parse(data);
        if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
        const material = new THREE.MeshStandardMaterial({
          color: 0xd8d3c6,
          roughness: 0.62,
          metalness: 0.04,
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = fileBaseName(fileName);
        object = mesh;
        break;
      }
      case 'fbx': {
        const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
        object = new FBXLoader(manager).parse(data, '');
        break;
      }
      case 'ply': {
        const { PLYLoader } = await import('three/addons/loaders/PLYLoader.js');
        const geometry = new PLYLoader().parse(data);
        if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
        const hasColor = !!geometry.getAttribute('color');
        const material = new THREE.MeshStandardMaterial({
          color: hasColor ? 0xffffff : 0xc7c4b8,
          vertexColors: hasColor,
          roughness: 0.7,
          metalness: 0.02,
        });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.name = fileBaseName(fileName);
        object = mesh;
        break;
      }
      default:
        throw new Error(`Formato .${extension || '?'} não suportado.`);
    }
  } catch (error) {
    console.error(`[caixa] falha ao importar ${fileName}`, error);
    resources?.revoke();
    throw new Error(
      `Não foi possível ler “${fileName}”. Confira o modelo e as texturas.`,
    );
  }

  const content = normalizeModel(object);
  content.userData.appliedTextures = [...resources.applied];
  content.userData.missingTextures = [...resources.missing];

  // As imagens já foram decodificadas pelas texturas. Mantemos as URLs por um
  // tempo para não interromper carregamentos assíncronos de FBX, depois liberamos.
  window.setTimeout(() => resources?.revoke(), 120000);

  return content;
}

function applyTextureColorSpace(material: THREE.Material): void {
  const source = material as THREE.MeshStandardMaterial & {
    map?: THREE.Texture | null;
    emissiveMap?: THREE.Texture | null;
    specularMap?: THREE.Texture | null;
    sheenColorMap?: THREE.Texture | null;
    normalMap?: THREE.Texture | null;
    roughnessMap?: THREE.Texture | null;
    metalnessMap?: THREE.Texture | null;
    aoMap?: THREE.Texture | null;
    alphaMap?: THREE.Texture | null;
  };

  for (const texture of [
    source.map,
    source.emissiveMap,
    source.specularMap,
    source.sheenColorMap,
  ]) {
    if (texture) texture.colorSpace = THREE.SRGBColorSpace;
  }
  for (const texture of [
    source.normalMap,
    source.roughnessMap,
    source.metalnessMap,
    source.aoMap,
    source.alphaMap,
  ]) {
    if (texture) texture.colorSpace = THREE.NoColorSpace;
  }
}

function normalizeModel(object: THREE.Object3D): THREE.Group {
  const content = new THREE.Group();
  content.name = `conteúdo:${object.name || 'modelo'}`;
  content.add(object);

  object.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(object);
  if (box.isEmpty()) throw new Error('O modelo não tem geometria visível.');

  const size = box.getSize(new THREE.Vector3());
  const maxDimension = Math.max(size.x, size.y, size.z);
  if (!Number.isFinite(maxDimension) || maxDimension <= 0) {
    throw new Error('O modelo tem dimensões inválidas.');
  }

  // Escala consistente para que qualquer modelo importado caiba no mundo.
  // O usuário ainda pode ajustar a escala pelo inspetor ou pelo gizmo.
  const scale = 3 / maxDimension;
  object.scale.multiplyScalar(scale);
  object.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(object);
  const center = scaledBox.getCenter(new THREE.Vector3());

  // Em vez de mover o conteúdo, compensamos no objeto raiz para preservar
  // eventuais animações/transformações que ele já tenha.
  object.position.x -= center.x;
  object.position.z -= center.z;
  object.position.y -= scaledBox.min.y;

  object.updateMatrixWorld(true);
  const finalSize = new THREE.Box3()
    .setFromObject(object)
    .getSize(new THREE.Vector3());

  let textureMapCount = 0;
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const material of materials) {
      if (!material) continue;
      const standard = material as THREE.MeshStandardMaterial;
      if ('envMapIntensity' in standard) standard.envMapIntensity = 0.65;
      if (standard.map) textureMapCount += 1;
      applyTextureColorSpace(material);
      material.needsUpdate = true;
    }
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) mesh.frustumCulled = false;
  });

  content.userData.modelSize = finalSize.toArray();
  content.userData.originalName = fileBaseName(object.name || 'modelo');
  content.userData.textureMapCount = textureMapCount;
  return content;
}
