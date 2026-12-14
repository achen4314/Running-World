// A healthy simulator process can still be displaying an empty WKWebView.
// Exclude the system bars, then require high-contrast detail in multiple
// sections and a distribution of colored nodes across the graph.
import sharp from 'sharp';

const { data, info } = await sharp(process.argv[2])
  .resize({ width: 390 })
  .removeAlpha()
  .toColourspace('srgb')
  .raw()
  .toBuffer({ resolveWithObject: true });
const { width, height } = info;
const detail = Array(6).fill(0);
const color = new Set();
for (let y = Math.ceil(height * 0.15); y < height * 0.9; y++) {
  for (let x = 1; x < width; x++) {
    const i = (y * width + x) * 3;
    const r = data[i],
      g = data[i + 1],
      b = data[i + 2];
    if (Math.max(r, g, b) - Math.min(r, g, b) > 75) {
      color.add(Math.floor(x / 65) + 6 * Math.floor((y * 8) / height));
    }
    const edge = Math.abs(r - data[i - 3]) + Math.abs(g - data[i - 2]) + Math.abs(b - data[i - 1]);
    if (edge > 135) detail[Math.floor((y / height - 0.15) * 8)]++;
  }
}
console.log('Graph colors and edge counts', color.size, detail);
if (color.size < 5 || detail.filter((n) => n >= 55).length < 4) process.exitCode = 1;
