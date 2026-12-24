import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function runSync(command, args) {
  const res = spawnSync(command, args, {
    cwd: rootDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
}

function openBrowser(url) {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

if (!fs.existsSync(path.join(rootDir, 'node_modules'))) {
  console.log('Instalando dependências pela primeira vez...');
  runSync('npm', ['install']);
}

const ffmpegInstallScript = path.join(rootDir, 'node_modules', 'ffmpeg-static', 'install.js');
const ffmpegBin = path.join(
  rootDir,
  'node_modules',
  'ffmpeg-static',
  process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg',
);
if (fs.existsSync(ffmpegInstallScript) && !fs.existsSync(ffmpegBin)) {
  console.log('Preparando binário local do ffmpeg...');
  spawnSync(process.execPath, [ffmpegInstallScript], { cwd: path.dirname(ffmpegInstallScript), stdio: 'inherit' });
}

if (!fs.existsSync(path.join(rootDir, 'dist', 'client', 'index.html')) || !fs.existsSync(path.join(rootDir, 'dist', 'server', 'server', 'src', 'index.js'))) {
  console.log('Compilando interface e servidor...');
  runSync('npm', ['run', 'build']);
}

const port = process.env.PORT || '8443';
const protocol = process.env.DISABLE_HTTPS === '1' ? 'http' : 'https';
const serverEntry = path.join(rootDir, 'dist', 'server', 'server', 'src', 'index.js');

const child = spawn(process.execPath, [serverEntry], {
  cwd: rootDir,
  stdio: 'inherit',
  env: process.env,
});

setTimeout(() => {
  openBrowser(`${protocol}://localhost:${port}`);
}, 1800);

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
