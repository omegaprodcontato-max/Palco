// Copia os arquivos web para www/ (usado pelo Electron e pelo Capacitor).
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), out = path.join(root, 'www');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const f of ['index.html','style.css','app.js','pptx.js','sw.js','manifest.webmanifest','icon.svg','icon-512.png','apple-touch-icon.png'])
  fs.copyFileSync(path.join(root, f), path.join(out, f));
fs.cpSync(path.join(root, 'vendor'), path.join(out, 'vendor'), { recursive: true });
console.log('www/ pronto');
