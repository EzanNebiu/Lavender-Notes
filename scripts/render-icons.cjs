// Renders build/logo.svg to the PNG icons the desktop app needs. Run: npx electron scripts/render-icons.cjs
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const svg = fs.readFileSync(path.join(root, 'build', 'logo.svg'), 'utf8');
const out = [
  [path.join(root, 'build', 'icon.png'), 512],
  [path.join(root, 'electron', 'assets', 'icon.png'), 256],
  [path.join(root, 'electron', 'assets', 'tray.png'), 32],
  [path.join(root, 'electron', 'assets', 'tray@2x.png'), 64],
];
app.whenReady().then(async () => {
  const size = 512;
  const w = new BrowserWindow({ width: size, height: size, show: false, frame: false, transparent: true, webPreferences: { offscreen: true } });
  const html = `<html><body style="margin:0;background:transparent;overflow:hidden">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`;
  await w.loadURL('data:text/html;base64,' + Buffer.from(html).toString('base64'));
  await new Promise((r) => setTimeout(r, 400));
  const img = await w.webContents.capturePage({ x: 0, y: 0, width: size, height: size });
  for (const [file, s] of out) {
    fs.writeFileSync(file, img.resize({ width: s, height: s, quality: 'best' }).toPNG());
    console.log('wrote', file);
  }
  app.quit();
});
