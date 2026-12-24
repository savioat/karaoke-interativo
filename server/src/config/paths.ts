import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Funciona tanto em src (server/src/config) quanto em dist (dist/server/server/src/config)
function resolveProjectRoot(): string {
  let current = __dirname;
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(current, 'package.json'))) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return process.cwd();
}

export const PROJECT_ROOT = resolveProjectRoot();
export const CATALOG_DIR = path.join(PROJECT_ROOT, 'catalog');
export const CATALOG_SONGS_DIR = path.join(CATALOG_DIR, 'songs');

export const RUNTIME_DIR = path.join(PROJECT_ROOT, '.runtime');
export const CACHE_MEDIA_DIR = path.join(RUNTIME_DIR, 'cache');
export const STEMS_DIR = path.join(RUNTIME_DIR, 'stems');
export const RECORDINGS_DIR = path.join(RUNTIME_DIR, 'recordings');
export const BIN_DIR = path.join(RUNTIME_DIR, 'bin');
export const CERTS_DIR = path.join(RUNTIME_DIR, 'certs');
export const DB_PATH = path.join(RUNTIME_DIR, 'karaoke.sqlite');
export const CLIENT_DIST_DIR = path.join(PROJECT_ROOT, 'dist', 'client');

export function ensureRuntimeDirs(): void {
  for (const dir of [
    CATALOG_SONGS_DIR,
    RUNTIME_DIR,
    CACHE_MEDIA_DIR,
    STEMS_DIR,
    RECORDINGS_DIR,
    BIN_DIR,
    CERTS_DIR,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}
