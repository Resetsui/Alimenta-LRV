// Gera os PNGs do PWA (192/512) a partir do icon.svg — Chrome/Android
// preferem PNG raster para instalar o app; o SVG continua valendo para
// navegadores modernos. Rodar da raiz do projeto:
//   node scripts/gen-pwa-icons.mjs
import sharp from "sharp";
import { readFile } from "node:fs/promises";

const svg = await readFile("public/icon.svg");

for (const size of [192, 512]) {
  await sharp(svg, { density: 400 })
    .resize(size, size)
    .png()
    .toFile(`public/icon-${size}.png`);
  console.log(`ok public/icon-${size}.png`);
}
