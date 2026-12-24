import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import selfsigned from 'selfsigned';
import { CERTS_DIR } from '../config/paths.js';

export interface TlsCertificate {
  key: string;
  cert: string;
  localIp: string;
}

/**
 * Descobre o melhor endereco IPv4 na rede local (prioriza 192.168.x.x / 10.x.x.x / 172.16-31.x.x).
 */
export function getLocalNetworkIp(): string {
  const interfaces = os.networkInterfaces();
  const candidates: { address: string; priority: number }[] = [];

  for (const [name, list] of Object.entries(interfaces)) {
    if (!list) continue;
    const lowerName = name.toLowerCase();
    // Ignora interfaces virtuais comuns (docker, br-, veth, loopback)
    const isVirtual =
      lowerName.includes('docker') ||
      lowerName.includes('veth') ||
      lowerName.startsWith('br-') ||
      lowerName.includes('virbr') ||
      lowerName.includes('vbox');

    for (const iface of list) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      let priority = isVirtual ? 10 : 100;
      if (iface.address.startsWith('192.168.')) priority += 30;
      else if (iface.address.startsWith('10.')) priority += 20;
      else if (iface.address.startsWith('172.')) priority += 15;
      if (lowerName.startsWith('wl') || lowerName.includes('wi-fi') || lowerName.includes('wifi')) {
        priority += 10;
      }
      candidates.push({ address: iface.address, priority });
    }
  }

  candidates.sort((a, b) => b.priority - a.priority);
  return candidates[0]?.address ?? '127.0.0.1';
}

/**
 * Gera ou carrega um certificado HTTPS local autoassinado valido para o IP LAN atual e localhost.
 * Regenera automaticamente se o IP da rede local mudar.
 */
export function ensureLocalTlsCertificate(): TlsCertificate {
  const localIp = getLocalNetworkIp();
  fs.mkdirSync(CERTS_DIR, { recursive: true });

  const metaPath = path.join(CERTS_DIR, 'cert-meta.json');
  const keyPath = path.join(CERTS_DIR, 'local.key');
  const certPath = path.join(CERTS_DIR, 'local.crt');

  if (fs.existsSync(metaPath) && fs.existsSync(keyPath) && fs.existsSync(certPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as {
        localIp?: string;
        expiresAt?: number;
      };
      if (meta.localIp === localIp && meta.expiresAt && meta.expiresAt > Date.now() + 86_400_000) {
        return {
          key: fs.readFileSync(keyPath, 'utf-8'),
          cert: fs.readFileSync(certPath, 'utf-8'),
          localIp,
        };
      }
    } catch {
      // Regenera se metadado estiver corrompido
    }
  }

  const altNames: Array<{ type: number; value?: string; ip?: string }> = [
    { type: 2, value: 'localhost' },
    { type: 7, ip: '127.0.0.1' },
  ];
  if (localIp !== '127.0.0.1') {
    altNames.push({ type: 7, ip: localIp });
  }

  const attrs = [{ name: 'commonName', value: `Karaoke Interativo (${localIp})` }];
  const pems = selfsigned.generate(attrs, {
    keySize: 2048,
    days: 365,
    algorithm: 'sha256',
    extensions: [
      { name: 'basicConstraints', cA: true },
      {
        name: 'keyUsage',
        keyCertSign: true,
        digitalSignature: true,
        nonRepudiation: true,
        keyEncipherment: true,
        dataEncipherment: true,
      },
      {
        name: 'extKeyUsage',
        serverAuth: true,
        clientAuth: true,
      },
      {
        name: 'subjectAltName',
        altNames,
      },
    ],
  });

  fs.writeFileSync(keyPath, pems.private, 'utf-8');
  fs.writeFileSync(certPath, pems.cert, 'utf-8');
  fs.writeFileSync(
    metaPath,
    JSON.stringify(
      {
        localIp,
        createdAt: Date.now(),
        expiresAt: Date.now() + 365 * 86_400_000,
      },
      null,
      2,
    ),
    'utf-8',
  );

  return {
    key: pems.private,
    cert: pems.cert,
    localIp,
  };
}
