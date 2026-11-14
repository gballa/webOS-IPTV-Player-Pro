import fs from 'fs';
import path from 'path';

const REQUIRED_ASSETS = ['icon.png', 'largeIcon.png', 'icon-512.png'];
const srcDir = path.resolve('assets');
const publicAssetsDir = path.resolve('public', 'assets');

if (!fs.existsSync(srcDir)) {
  console.error('[Icons] Missing assets/ directory! Place icon.png (80x80), largeIcon.png (130x130), and icon-512.png (512x512) in assets/.');
  process.exit(1);
}

fs.mkdirSync(publicAssetsDir, { recursive: true });

for (const file of REQUIRED_ASSETS) {
  const srcFile = path.join(srcDir, file);
  if (!fs.existsSync(srcFile)) {
    console.error(`[Icons] Missing required webOS icon asset: assets/${file}`);
    process.exit(1);
  }
  fs.copyFileSync(srcFile, path.join(publicAssetsDir, file));
}

// Keep public/ static copies synced cleanly
if (fs.existsSync('public')) {
  fs.copyFileSync(path.join(srcDir, 'icon.png'), path.join('public', 'icon.png'));
  fs.copyFileSync(path.join(srcDir, 'largeIcon.png'), path.join('public', 'largeIcon.png'));
  fs.copyFileSync(path.join(srcDir, 'icon-512.png'), path.join('public', 'icon-512.png'));
}

console.log('Successfully synced webOS assets/icon.png (80x80), assets/largeIcon.png (130x130), and assets/icon-512.png (512x512)!');
