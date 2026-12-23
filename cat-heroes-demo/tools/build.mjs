/**
 * 生成可直接双击打开的独立静态版本到 dist/：
 *   node tools/build.mjs
 *
 * - 将 src/game.js + src/main.js 合成一个普通脚本（避免 file:// 的模块 CORS 限制）。
 * - 复制 index.html、styles.css 与 assets/favicon.svg。
 * - 页面不使用任何插画图片或外部字体。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.resolve(root, 'dist');

if (path.dirname(dist) !== root || path.basename(dist) !== 'dist') {
  throw new Error(`拒绝清理非预期目录：${dist}`);
}
if (fs.existsSync(dist)) fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
// GitHub Pages 用空文件禁用 Jekyll 处理，确保 dist 按原样静态发布。
fs.writeFileSync(path.join(dist, '.nojekyll'), '', 'utf8');

/* 1) HTML */
let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const moduleTag = '<script type="module" src="src/main.js"></script>';
if (!html.includes(moduleTag)) throw new Error('index.html 中找不到模块脚本入口');
html = html.replace(moduleTag, '<script src="app.js" defer></script>');
fs.writeFileSync(path.join(dist, 'index.html'), html, 'utf8');

/* 2) CSS + favicon */
fs.copyFileSync(path.join(root, 'styles.css'), path.join(dist, 'styles.css'));
fs.copyFileSync(path.join(root, 'assets', 'favicon.svg'), path.join(dist, 'assets', 'favicon.svg'));

/* 3) 打包为普通脚本 */
let game = fs.readFileSync(path.join(root, 'src/game.js'), 'utf8');
let main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
game = game.replace(/^export\s+(?=(?:const|let|var|function|class)\b)/gm, '');
const importPattern = /^import\s*\{[\s\S]*?\}\s*from\s*['"]\.\/game\.js['"];?[ \t]*\r?\n?/m;
if (!importPattern.test(main)) throw new Error('src/main.js 中找不到来自 ./game.js 的 import');
main = main.replace(importPattern, '');
if (/^\s*export\s+/m.test(game)) throw new Error('game.js 仍残留 export 语句');
if (/^\s*import\s+/m.test(main)) throw new Error('main.js 仍残留 import 语句');

const banner = [
  '/*!',
  ' * 猫咪英雄demo —— 独立单文件脚本（由 tools/build.mjs 生成）',
  ' * 源码见 src/game.js 与 src/main.js；请优先修改源码后重新构建。',
  ' */',
].join('\n');
fs.writeFileSync(
  path.join(dist, 'app.js'),
  `${banner}\n(function () {\n'use strict';\n\n${game}\n\n${main}\n\n})();\n`,
  'utf8',
);

/* 4) 使用说明 */
fs.writeFileSync(
  path.join(dist, 'README.txt'),
  [
    '猫咪英雄demo —— 独立静态版',
    '',
    '直接双击 index.html 即可游玩（无需 Node、无需本地服务器、无需联网）。',
    '如果某些浏览器仍限制 file:// 的本地脚本，请用任意静态服务器托管本目录，',
    '或在源项目根目录运行 node tools/serve.mjs 后访问 http://127.0.0.1:4173/。',
    '',
    '部署到 GitHub Pages：把整个 dist 目录的内容发布到仓库的 Pages 分支（或使用',
    '仓库自带的 .github/workflows/deploy.yml 自动构建发布），公网访问地址为',
    'https://<用户名>.github.io/<仓库名>/，无需后端、无需环境变量。',
    '',
    '开始界面只保留“开始游戏”按钮；本 demo 不再提供退出游戏按钮或退出页。',
    '规则、数值与测试见源项目 README.md。',
  ].join('\r\n'),
  'utf8',
);

/* 5) 汇总 */
const files = [];
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else files.push([path.relative(dist, full), fs.statSync(full).size]);
  }
})(dist);
const total = files.reduce((sum, [, size]) => sum + size, 0);
console.log(`dist/ 已生成：${files.length} 个文件，共 ${(total / 1024).toFixed(1)} KB`);
for (const [name, size] of files.sort((a, b) => a[0].localeCompare(b[0]))) {
  console.log(`  ${name.padEnd(22)} ${(size / 1024).toFixed(1).padStart(7)} KB`);
}
console.log(`入口：${path.join(dist, 'index.html')}`);
