// 生成发布目录 dist/：只复制插件运行所需文件，不含 .git 与开发文件
// 用法：node tools/build-dist.js
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const dist = path.join(root, 'dist');

const files = [
  'plugin.json',
  'logo.png',
  'preload.js',
  'index.html',
  'css/style.css',
  'js/engine.js',
  'js/app.js'
];

fs.rmSync(dist, { recursive: true, force: true });

for (const rel of files) {
  const src = path.join(root, rel);
  const dest = path.join(dist, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
  console.log('copied', rel);
}

console.log('dist 已生成：' + dist);
