#!/usr/bin/env node
/**
 * 输出 1 / 0，供 启动桌宠.bat 判断是否需要重新构建。
 * 判断依据：src/、关键配置、build/ 资源中是否有文件比 out/main/index.js 更新。
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const outFile = path.join(root, 'out', 'main', 'index.js');

// 这些路径发生变化会影响 out/ 产物
const watchTargets = [
  'src',
  'build',
  'electron.vite.config.ts',
  'electron-builder.yml',
  'package.json',
  'pnpm-lock.yaml',
  'tsconfig.json',
  'tsconfig.node.json',
  'tsconfig.web.json',
  'vitest.config.ts',
];

function latestMtime(target, state) {
  if (!fs.existsSync(target)) return;
  const stat = fs.statSync(target);
  if (stat.isDirectory()) {
    for (const name of fs.readdirSync(target)) {
      latestMtime(path.join(target, name), state);
    }
  } else if (stat.mtimeMs > state.value) {
    state.value = stat.mtimeMs;
  }
}

const state = { value: 0 };
for (const target of watchTargets) {
  latestMtime(path.join(root, target), state);
}

let outMtime = 0;
try {
  outMtime = fs.statSync(outFile).mtimeMs;
} catch (e) {
  outMtime = 0;
}

const needBuild = outMtime === 0 || state.value > outMtime;
process.stdout.write(needBuild ? '1' : '0');
