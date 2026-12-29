import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseByteRange, startKaraokeServer } from '../server/src/index.js';
import { RECORDINGS_DIR } from '../server/src/config/paths.js';

describe('Cabeçalho Range do streaming de mídia', () => {
  it('interpreta intervalos normais, abertos e de sufixo', () => {
    expect(parseByteRange(undefined, 1000)).toBeNull();
    expect(parseByteRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 });
    expect(parseByteRange('bytes=500-', 1000)).toEqual({ start: 500, end: 999 });
    expect(parseByteRange('bytes=-200', 1000)).toEqual({ start: 800, end: 999 });
  });

  it('limita o fim ao tamanho do arquivo e rejeita intervalos fora dele', () => {
    expect(parseByteRange('bytes=0-99999999', 1000)).toEqual({ start: 0, end: 999 });
    expect(parseByteRange('bytes=1000-', 1000)).toBe('unsatisfiable');
    expect(parseByteRange('bytes=50-10', 1000)).toBe('unsatisfiable');
    expect(parseByteRange('bytes=abc-', 1000)).toBeNull();
  });
});

describe('Validações HTTP', () => {
  it('rejeita videoId fora do padrão e gravação de usuário inexistente; salva gravação íntegra', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'karaoke-http-test-'));
    const srv = await startKaraokeServer({
      port: 0,
      useHttps: false,
      dbPath: path.join(dir, 'http.sqlite'),
      catalogDir: path.join(dir, 'catalog'),
    });
    const base = `http://127.0.0.1:${srv.port}`;
    const post = (url: string, body: unknown) =>
      fetch(`${base}${url}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

    try {
      expect((await fetch(`${base}/api/media/abc12345678!`)).status).toBe(400);
      expect((await fetch(`${base}/api/media/abc12345678`)).status).toBe(404);

      const audio = Buffer.from('conteudo-de-audio-falso-para-teste-0123456789');
      const recording = {
        videoId: 'abc12345678',
        songTitle: 'Teste',
        audioBase64: audio.toString('base64'),
        mimeType: 'audio/webm;codecs=opus',
      };
      const before = fs.existsSync(RECORDINGS_DIR) ? fs.readdirSync(RECORDINGS_DIR).length : 0;
      expect((await post('/api/recordings', { ...recording, userId: 'nao-existe' })).status).toBe(404);
      const after = fs.existsSync(RECORDINGS_DIR) ? fs.readdirSync(RECORDINGS_DIR).length : 0;
      expect(after).toBe(before);

      const user = (await (await post('/api/users', { name: 'Rec', whatsapp: '11988887777' })).json()) as {
        id: string;
      };
      // Clientes antigos enviam a data URL completa, com parâmetro de codec no MIME
      const saved = await post('/api/recordings', {
        ...recording,
        userId: user.id,
        audioBase64: `data:audio/webm;codecs=opus;base64,${audio.toString('base64')}`,
      });
      expect(saved.status).toBe(201);
      const { id } = (await saved.json()) as { id: string };
      const played = await fetch(`${base}/api/recordings/${id}/audio`);
      expect(Buffer.from(await played.arrayBuffer()).equals(audio)).toBe(true);
      expect((await fetch(`${base}/api/recordings/${id}`, { method: 'DELETE' })).status).toBe(204);
    } finally {
      await srv.close();
    }
  });
});
