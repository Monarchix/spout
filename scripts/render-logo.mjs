// Renders assets/logo.svg to PNGs and checks the mark keeps a safe margin.
// Run `npm run logo`, then `npx tauri icon assets/logo-1024.png` to rebuild
// src-tauri/icons.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Resvg } from "@resvg/resvg-js";

const assets = join(dirname(fileURLToPath(import.meta.url)), "..", "assets");
const svg = readFileSync(join(assets, "logo.svg"), "utf8");

for (const size of [1024, 256, 32, 16]) {
  const png = new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
  writeFileSync(join(assets, `logo-${size}.png`), png);
  console.log(`logo-${size}.png  ${png.length} bytes`);
}

// The same mark on a dark tile, to eyeball edges and fringing.
const dark = svg.replace(/(<svg[^>]*>)/, '$1<rect width="32" height="32" fill="#1c1c1e"/>');
writeFileSync(
  join(assets, "logo-256-on-dark.png"),
  new Resvg(dark, { fitTo: { mode: "width", value: 256 } }).render().asPng(),
);

// Margin check from real pixels: every edge must keep at least 10% clear.
const img = new Resvg(svg, { fitTo: { mode: "width", value: 1024 } }).render();
const { width, height, pixels } = img;
let [x0, y0, x1, y1] = [width, height, -1, -1];
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) {
    if (pixels[(y * width + x) * 4 + 3] > 0) {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
}
const pct = (n) => ((n / width) * 100).toFixed(1) + "%";
const margins = { left: x0, top: y0, right: width - 1 - x1, bottom: height - 1 - y1 };
console.log("margins:", Object.entries(margins).map(([k, v]) => `${k} ${pct(v)}`).join(", "));
console.log("corner alpha:", pixels[3], "(0 = transparent)");
if (Object.values(margins).some((m) => m < width * 0.1)) {
  console.error("FAIL: the mark is closer than 10% to an edge");
  process.exit(1);
}
