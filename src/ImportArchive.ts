import {
  MODEL_EXTENSIONS,
  RESOURCE_EXTENSIONS,
} from './Importer';
import { extensionOf } from './util';

const ARCHIVE_EXTENSIONS = ['zip'] as const;
const ARCHIVE_ACCEPT = '.zip';

const MIME_BY_EXTENSION: Record<string, string> = {
  glb: 'model/gltf-binary',
  gltf: 'model/gltf+json',
  obj: 'text/plain',
  stl: 'model/stl',
  fbx: 'application/octet-stream',
  ply: 'application/octet-stream',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  bmp: 'image/bmp',
  bin: 'application/octet-stream',
  mtl: 'text/plain',
};

function isModelName(name: string): boolean {
  return (MODEL_EXTENSIONS as readonly string[]).includes(extensionOf(name));
}

function isResourceName(name: string): boolean {
  return (RESOURCE_EXTENSIONS as readonly string[]).includes(extensionOf(name));
}

function baseName(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  return normalized.slice(normalized.lastIndexOf('/') + 1);
}

function stem(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

export function isArchiveFile(file: File): boolean {
  return (ARCHIVE_EXTENSIONS as readonly string[]).includes(extensionOf(file.name));
}

export { ARCHIVE_ACCEPT };

/**
 * Extrai um .zip de modelo no próprio navegador. O pacote precisa conter o
 * modelo e, opcionalmente, as texturas/.mtl/.bin; devolvemos só arquivos úteis.
 */
export async function extractModelArchive(file: File): Promise<File[]> {
  const { unzipSync } = await import('fflate');
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
  } catch (error) {
    console.warn(`[caixa] falha ao extrair ${file.name}`, error);
    throw new Error(
      `Não foi possível abrir “${file.name}”. Use um ZIP sem senha ou extraia o modelo manualmente.`,
    );
  }

  const files: File[] = [];
  for (const [path, data] of Object.entries(entries)) {
    if (!data?.length || path.endsWith('/')) continue;
    if (path.includes('__MACOSX/') || path.startsWith('__MACOSX')) continue;
    const name = baseName(path);
    if (!name || name.startsWith('._') || name === '.DS_Store' || name === 'Thumbs.db') {
      continue;
    }
    if (!isModelName(name) && !isResourceName(name)) continue;
    if (name.toLowerCase() === 'thumbnail.jpg') continue;
    const type = MIME_BY_EXTENSION[extensionOf(name)] ?? 'application/octet-stream';
    files.push(new File([data as unknown as BlobPart], name, { type }));
  }

  // Modelos primeiro, para o carregamento e o foco ficarem previsíveis.
  files.sort((a, b) => Number(isModelName(b.name)) - Number(isModelName(a.name)));
  return files;
}

/**
 * Muitos pacotes trazem `modelo.gltf` e `modelo_Textured.gltf`. Quando os dois
 * estão juntos, o duplicado sem textura não acrescenta nada e confunde o
 * posicionamento; mantemos a variante texturizada.
 */
export function preferTexturedModels(files: File[]): File[] {
  const texturedBases = new Set<string>();
  for (const file of files) {
    if (!isModelName(file.name)) continue;
    const current = stem(file.name).toLowerCase();
    if (/[_-]textured$/.test(current)) {
      texturedBases.add(current.replace(/[_-]textured$/, ''));
    }
  }
  if (!texturedBases.size) return files;
  return files.filter((file) => {
    if (!isModelName(file.name)) return true;
    const current = stem(file.name).toLowerCase();
    if (texturedBases.has(current) && !/[_-]textured$/.test(current)) return false;
    return true;
  });
}
