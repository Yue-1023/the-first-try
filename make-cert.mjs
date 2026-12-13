// 生成一张本地自签证书，让手机 / iPad 也能通过 https 用摄像头。
//
// 用法：node make-cert.mjs
// 产物：certs/key.pem + certs/cert.pem（serve.mjs 会自动捡起来）
//
// 说明：iOS 和 Android 的浏览器都只在「安全上下文」里给摄像头权限，
// 也就是 https:// 或 localhost。手机访问电脑的局域网 IP 属于 http，
// 必须套一层 https 才能弹出授权框，所以才有这一步。

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const certDir = path.join(here, 'certs');

function findOpenssl() {
  const candidates = [
    'openssl',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
    '/usr/bin/openssl',
    '/usr/local/bin/openssl',
  ];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['version'], { stdio: 'ignore' });
      return bin;
    } catch {
      /* 下一个 */
    }
  }
  return null;
}

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal) out.push(net.address);
    }
  }
  return out;
}

const openssl = findOpenssl();
if (!openssl) {
  console.error('没找到 openssl。Windows 装 Git 就自带，装完重新跑一次；');
  console.error('或者用 mkcert / cloudflared 之类的工具做 https 也行。');
  process.exit(1);
}

fs.mkdirSync(certDir, { recursive: true });

const ips = ['127.0.0.1', ...lanAddresses()];
const san = ['DNS:localhost', ...ips.map((ip) => `IP:${ip}`)].join(',');

execFileSync(
  openssl,
  [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-sha256',
    '-nodes',
    '-days',
    '825',
    '-keyout',
    path.join(certDir, 'key.pem'),
    '-out',
    path.join(certDir, 'cert.pem'),
    '-subj',
    '/CN=snowy-night.local/O=Snowy Night',
    '-addext',
    `subjectAltName=${san}`,
  ],
  { stdio: ['ignore', 'ignore', 'ignore'] }
);

console.log('');
console.log('证书好了，覆盖了这些地址：');
for (const ip of ips) console.log(`  https://${ip}:8443/`);
console.log('');
console.log('手机和电脑连同一个 Wi-Fi，然后在手机上打开上面那条 https 地址。');
console.log('第一次会提示证书不受信任 —— 点「高级 / 继续前往」就行（自签证书都这样）。');
