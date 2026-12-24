import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type { VocalRemovalStatus } from '../../../shared/types.js';
import { STEMS_DIR } from '../config/paths.js';

const execFileAsync = promisify(execFile);

/**
 * Servico de Remocao Vocal (Fase 3):
 * - Tenta usar Demucs (IA de separacao vocal) se instalado no ambiente.
 * - Caso Demucs nao esteja instalado, usa automaticamente fallback rapido via FFmpeg DSP
 *   (cancelamento de centro estereo com preservacao de subgraves < 180Hz) para funcionar
 *   em qualquer computador sem exigir GPU nem instalacao manual de PyTorch.
 */
export class VocalRemovalService {
  private readonly jobs = new Map<string, VocalRemovalStatus>();
  private demucsChecked = false;
  private demucsCmd: string | null = null;

  public getInstrumentalPath(videoId: string): string {
    const safeId = videoId.replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(STEMS_DIR, `${safeId}.instrumental.mp4`);
  }

  public getMetaPath(videoId: string): string {
    const safeId = videoId.replace(/[^a-zA-Z0-9_-]/g, '');
    return path.join(STEMS_DIR, `${safeId}.meta.json`);
  }

  public getStatus(videoId: string): VocalRemovalStatus {
    const inMemory = this.jobs.get(videoId);
    if (inMemory) return inMemory;

    const instPath = this.getInstrumentalPath(videoId);
    if (fs.existsSync(instPath) && fs.statSync(instPath).size > 10_000) {
      let engine: VocalRemovalStatus['engine'] = 'ffmpeg-dsp';
      const metaPath = this.getMetaPath(videoId);
      if (fs.existsSync(metaPath)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as {
            engine?: VocalRemovalStatus['engine'];
          };
          if (parsed.engine) engine = parsed.engine;
        } catch {
          // Mantem padrao
        }
      }
      return {
        videoId,
        status: 'ready',
        engine,
        instrumentalUrl: `/api/media/${videoId}/instrumental`,
      };
    }

    return { videoId, status: 'none' };
  }

  private async detectDemucs(): Promise<string | null> {
    if (this.demucsChecked) return this.demucsCmd;
    this.demucsChecked = true;
    try {
      const cmd = process.platform === 'win32' ? 'where' : 'which';
      const { stdout } = await execFileAsync(cmd, ['demucs'], { timeout: 2500 });
      const found = stdout.split(/\r?\n/)[0]?.trim();
      if (found) {
        this.demucsCmd = found;
        return found;
      }
    } catch {
      // Sem demucs instalado
    }
    return null;
  }

  public async generateInstrumental(
    videoId: string,
    sourceMediaPath: string,
    ffmpegPath: string,
  ): Promise<VocalRemovalStatus> {
    const existing = this.getStatus(videoId);
    if (existing.status === 'ready' || existing.status === 'processing') {
      return existing;
    }

    fs.mkdirSync(STEMS_DIR, { recursive: true });
    const processing: VocalRemovalStatus = { videoId, status: 'processing' };
    this.jobs.set(videoId, processing);

    try {
      const demucs = await this.detectDemucs();
      const targetPath = this.getInstrumentalPath(videoId);

      let engine: 'demucs-ai' | 'ffmpeg-dsp' = 'ffmpeg-dsp';

      if (demucs) {
        try {
          await this.runDemucsSeparation(demucs, videoId, sourceMediaPath, targetPath, ffmpegPath);
          engine = 'demucs-ai';
        } catch (err) {
          console.warn('[VocalRemoval] Demucs falhou, aplicando fallback FFmpeg DSP:', err);
          await this.runFfmpegVocalCut(sourceMediaPath, targetPath, ffmpegPath);
          engine = 'ffmpeg-dsp';
        }
      } else {
        await this.runFfmpegVocalCut(sourceMediaPath, targetPath, ffmpegPath);
        engine = 'ffmpeg-dsp';
      }

      fs.writeFileSync(
        this.getMetaPath(videoId),
        JSON.stringify({ videoId, engine, createdAt: new Date().toISOString() }, null, 2),
        'utf-8',
      );

      const ready: VocalRemovalStatus = {
        videoId,
        status: 'ready',
        engine,
        instrumentalUrl: `/api/media/${videoId}/instrumental`,
      };
      this.jobs.set(videoId, ready);
      return ready;
    } catch (err) {
      const failed: VocalRemovalStatus = {
        videoId,
        status: 'error',
        error: (err as Error).message,
      };
      this.jobs.set(videoId, failed);
      return failed;
    }
  }

  private async runDemucsSeparation(
    demucsBin: string,
    videoId: string,
    sourceMediaPath: string,
    targetPath: string,
    ffmpegPath: string,
  ): Promise<void> {
    const safeId = videoId.replace(/[^a-zA-Z0-9_-]/g, '');
    const workDir = path.join(STEMS_DIR, `work-${safeId}`);
    const wavPath = path.join(workDir, `${safeId}.wav`);
    fs.mkdirSync(workDir, { recursive: true });

    // 1. Extrai WAV para o Demucs
    await this.runProcess(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-i',
      sourceMediaPath,
      '-vn',
      '-ar',
      '44100',
      '-ac',
      '2',
      wavPath,
    ]);

    // 2. Separa stems (vocals vs no_vocals)
    await this.runProcess(demucsBin, ['--two-stems=vocals', '-o', workDir, wavPath]);

    const noVocalsWav = path.join(workDir, 'htdemucs', safeId, 'no_vocals.wav');
    if (!fs.existsSync(noVocalsWav)) {
      throw new Error('Demucs não gerou no_vocals.wav.');
    }

    // 3. Recombina video original + audio instrumental puro
    const tmpOut = `${targetPath}.tmp.mp4`;
    await this.runProcess(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-i',
      sourceMediaPath,
      '-i',
      noVocalsWav,
      '-map',
      '0:v:0',
      '-map',
      '1:a:0',
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-movflags',
      '+faststart',
      tmpOut,
    ]);
    fs.renameSync(tmpOut, targetPath);
    fs.rmSync(workDir, { recursive: true, force: true });
  }

  /**
   * Fallback rapido FFmpeg DSP:
   * - Preserva graves abaixo de 190 Hz (bumbo/baixo) intactos
   * - Acima de 190 Hz, aplica cancelamento de canal central (L - R) que remove voz principal centralizada
   */
  private async runFfmpegVocalCut(
    sourceMediaPath: string,
    targetPath: string,
    ffmpegPath: string,
  ): Promise<void> {
    const tmpOut = `${targetPath}.tmp.mp4`;
    const filterComplex =
      '[0:a]asplit=2[low][high];' +
      '[low]lowpass=f=190[bass];' +
      '[high]highpass=f=190,pan=stereo|c0=c0-c1|c1=c1-c0,volume=1.35[side];' +
      '[bass][side]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.95[aout]';

    await this.runProcess(ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-i',
      sourceMediaPath,
      '-filter_complex',
      filterComplex,
      '-map',
      '0:v:0',
      '-map',
      '[aout]',
      '-c:v',
      'copy',
      '-c:a',
      'aac',
      '-b:a',
      '192k',
      '-movflags',
      '+faststart',
      tmpOut,
    ]);
    fs.renameSync(tmpOut, targetPath);
  }

  private runProcess(bin: string, args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      let stderr = '';
      child.stderr.on('data', (d) => {
        stderr += String(d);
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`${path.basename(bin)} falhou (${code}): ${stderr.slice(-260)}`));
      });
    });
  }
}
