// 生成可直接被 serve.mjs 使用的 dist/：
//   dist/assets/app.js  —— src/main.tsx 打成一个包（esbuild，不带 hash，index.html 就认这个名字）
//   dist/assets/app.css —— 同上，index.css 会被抽成独立文件
//   dist/<public 里的东西> —— 模型 / wasm / preview.png 等原样拷过去
// 用法：npm run build:dist
import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.resolve(here, '..');
const dist = path.join(project, 'dist');
const publicDir = path.join(project, 'public');

await mkdir(path.join(dist, 'assets'), { recursive: true });

const result = await esbuild.build({
  absWorkingDir: project,
  entryPoints: [path.join(project, 'src', 'main.tsx')],
  bundle: true,
  outdir: path.join(dist, 'assets'),
  entryNames: 'app',
  format: 'esm',
  splitting: false,
  sourcemap: false,
  minify: true,
  target: ['chrome100', 'safari15', 'firefox100'],
  jsx: 'automatic',
  loader: { '.jpg': 'file', '.png': 'file', '.svg': 'file' },
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'warning',
});

if (existsSync(publicDir)) {
  // 只拷普通文件，避免把旧 dist 又套进去
  await cp(publicDir, dist, { recursive: true, force: true });
}

const html = path.join(project, 'index.html');
if (existsSync(html)) {
  const source = await readFile(html, 'utf8');
  const built = source
    .replace(/\s*<link rel="icon"[^>]*>\s*/g, '\n    ')
    .replace(
      /(<meta name="theme-color" content="[^"]*" \/>)/,
      '$1\n    <link rel="stylesheet" href="/assets/app.css" />',
    )
    .replace(
      /\s*<script type="module" src="\/src\/main\.tsx"><\/script>/,
      '\n    <script type="module" src="/assets/app.js"></script>',
    );
  await writeFile(path.join(dist, 'index.html'), built);
}

const files = await readdir(path.join(dist, 'assets'));
console.log(`dist 就绪：assets/${files.join(', ')}`);
console.log(`资源目录：${existsSync(publicDir) ? 'public → dist 已同步' : '没有 public/'}`);
if (result.warnings.length) console.log(`esbuild 警告 ${result.warnings.length} 条`);
