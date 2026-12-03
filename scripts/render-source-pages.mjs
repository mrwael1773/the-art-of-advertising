import { existsSync, mkdirSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

const assets = resolve("public/assets");
const pdf = resolve(assets, "art-advertising-source.pdf");
if (!existsSync(pdf)) throw new Error("Original textbook PDF is missing.");

mkdirSync(assets, { recursive: true });
const prefix = resolve(assets, "art-advertising-page");
const render = spawnSync("pdftoppm", ["-f", "1", "-l", "2", "-r", "180", "-png", pdf, prefix], { stdio: "inherit" });
if (render.status !== 0) throw new Error("Could not render the original textbook pages.");

for (const [pdfPage, bookPage] of [[1, 54], [2, 55]]) {
  const png = `${prefix}-${pdfPage}.png`;
  const webp = resolve(assets, `art-advertising-page-${bookPage}.webp`);
  if (!existsSync(png)) throw new Error(`Rendered page ${pdfPage} was not created.`);
  const convert = spawnSync("cwebp", ["-quiet", "-q", "90", png, "-o", webp], { stdio: "inherit" });
  if (convert.status !== 0 || !existsSync(webp)) throw new Error(`Could not encode textbook page ${bookPage}.`);
  rmSync(png, { force: true });
  console.log(`Created complete original page image: ${webp}`);
}
