#!/usr/bin/env node
/**
 * 把 kodbox 的图标/字体/公共图片资源复制到 KExplorer 的 public 目录。
 * 零第三方依赖：只用 node:fs / node:path / node:url。
 *
 * 用法：node web/scripts/copy-assets.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, '..');
const KODBOX_ROOT = path.resolve(WEB_ROOT, '..', 'kodbox');
const PUBLIC_DIR = path.join(WEB_ROOT, 'public');

const MAPPINGS = [
  ['static/images/file_icon', 'icons/file_icon'],
  ['static/style/lib/font-icon', 'icons/font-icon'],
  ['static/images/common', 'icons/common'],
  // 原项目背景壁纸（config/setting.php 中 'wall' 默认 4，即 4.jpg）
  ['static/images/wall_page', 'icons/wall_page'],
  // 原 photoSwipe 预览插件静态资产（css/js/html + default-skin）
  ['plugins/photoSwipe/static/PhotoSwipe', 'vendor/photoswipe'],
];

let copied = 0;
let skipped = 0;
let copiedBytes = 0;

function copyTree(srcDir, destDir) {
  if (!fs.existsSync(srcDir)) {
    console.warn(`[copy-assets] 源目录不存在，跳过: ${srcDir}`);
    return;
  }
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyTree(srcPath, destPath);
      continue;
    }
    if (!entry.isFile()) continue;

    const srcStat = fs.statSync(srcPath);
    if (fs.existsSync(destPath)) {
      const destStat = fs.statSync(destPath);
      // 目标比源新、且大小一致时认为已是最新，跳过复制
      if (destStat.isFile() && destStat.mtimeMs >= srcStat.mtimeMs && destStat.size === srcStat.size) {
        skipped++;
        continue;
      }
    }
    fs.copyFileSync(srcPath, destPath);
    copied++;
    copiedBytes += srcStat.size;
  }
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function main() {
  for (const [relSrc, relDest] of MAPPINGS) {
    const srcDir = path.join(KODBOX_ROOT, relSrc);
    const destDir = path.join(PUBLIC_DIR, relDest);
    console.log(`[copy-assets] ${relSrc} -> ${path.relative(WEB_ROOT, destDir)}`);
    copyTree(srcDir, destDir);
  }
  console.log(`[copy-assets] 已复制文件数: ${copied}，跳过(已最新): ${skipped}`);
  console.log(`[copy-assets] 本次复制总大小: ${formatBytes(copiedBytes)} (${copiedBytes} B)`);
  console.log(`[copy-assets] 目标目录: ${PUBLIC_DIR}`);
}

main();
