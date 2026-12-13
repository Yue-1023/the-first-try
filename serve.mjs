import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 两个端口，各管一件事：
//   8147  http，只绑 127.0.0.1 —— 电脑本机用，浏览器把 localhost 当安全上下文，摄像头能用
//   8443  https，绑 0.0.0.0 —— 手机 / iPad 用，自签证书 + 「继续前往」，摄像头同样能用
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, 'dist');
const httpPort = Number(process.env.PORT ?? 8147);
const httpsPort = Number(process.env.HTTPS_PORT ?? 8443);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.task': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
};

const handler = (req, res) => {
  const send = (code, body) => {
    if (res.headersSent) {
      res.destroy();
      return;
    }
    res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(body);
  };

  try {
    const rawUrl = (req.url ?? '/').split('?')[0];
    let url;
    try {
      url = decodeURIComponent(rawUrl);
    } catch {
      // 畸形百分号编码（/%ZZ、/%E0%A4%A …）以前会把整个进程打挂，这里只回 400
      send(400, '400 bad request');
      return;
    }

    let file = path.join(root, url);
    if (url === '/' || !path.extname(url)) file = path.join(root, 'index.html');

    let missing = !file.startsWith(root) || !fs.existsSync(file);
    if (!missing) {
      try {
        missing = fs.statSync(file).isDirectory();
      } catch {
        missing = true;
      }
    }
    if (missing) {
      send(404, '404');
      return;
    }

    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    const stream = fs.createReadStream(file);
    stream.once('error', () => send(500, '500'));
    stream.pipe(res);
  } catch {
    send(500, '500');
  }
};

const lanIps = Object.values(os.networkInterfaces())
  .flat()
  .filter((net) => net && net.family === 'IPv4' && !net.internal)
  .map((net) => net.address);

// 端口被占用时给一句人话，而不是一条未捕获的 'error' 堆栈
const guardPort = (server, port) => {
  server.on('error', (error) => {
    if (error?.code === 'EADDRINUSE') {
      console.error(`端口 ${port} 已被占用，可能已经有一个 serve.mjs 在跑了；换个端口，或先关掉旧进程。`);
    } else {
      console.error(`端口 ${port} 监听失败：${error instanceof Error ? error.message : String(error)}`);
    }
    process.exit(1);
  });
};

const httpServer = http.createServer(handler);
guardPort(httpServer, httpPort);
httpServer.listen(httpPort, '127.0.0.1', () => {
  console.log(`电脑本机：http://127.0.0.1:${httpPort}/`);
});

const keyPath = path.join(here, 'certs', 'key.pem');
const certPath = path.join(here, 'certs', 'cert.pem');

if (fs.existsSync(keyPath) && fs.existsSync(certPath)) {
  const httpsServer = https.createServer({ key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) }, handler);
  guardPort(httpsServer, httpsPort);
  httpsServer.listen(httpsPort, '0.0.0.0', () => {
    console.log('手机 / iPad（连同一个 Wi-Fi）：');
    for (const ip of lanIps) console.log(`  https://${ip}:${httpsPort}/`);
  });
} else {
  console.log('没有 certs/ 证书，手机那份 https 没开。先跑 node make-cert.mjs');
}
