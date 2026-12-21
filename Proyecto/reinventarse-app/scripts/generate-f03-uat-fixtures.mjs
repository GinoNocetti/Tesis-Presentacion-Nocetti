import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { fileURLToPath } from "node:url";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../f03/fixtures",
);
const palettes = [
  ["#dbeafe", "#1e3a8a"],
  ["#dcfce7", "#166534"],
  ["#fce7f3", "#9d174d"],
  ["#fef3c7", "#92400e"],
  ["#ede9fe", "#5b21b6"],
  ["#cffafe", "#155e75"],
  ["#fee2e2", "#991b1b"],
];

await mkdir(root, { recursive: true });
for (const [index, [background, foreground]] of palettes.entries()) {
  const number = String(index + 1).padStart(2, "0");
  const label = `F03 UAT - FOTO ${number}`;
  const svg = `<svg width="640" height="480" xmlns="http://www.w3.org/2000/svg"><rect width="640" height="480" fill="${background}"/><circle cx="320" cy="200" r="112" fill="${foreground}" opacity=".12"/><path d="M205 310 Q320 245 435 310 L455 420 L185 420 Z" fill="${foreground}" opacity=".2"/><text x="320" y="232" text-anchor="middle" font-family="Arial,sans-serif" font-size="32" font-weight="700" fill="${foreground}">${label}</text><text x="320" y="370" text-anchor="middle" font-family="Arial,sans-serif" font-size="18" fill="${foreground}">Imagen sintética para prueba local</text></svg>`;
  await sharp(Buffer.from(svg))
    .jpeg({ quality: 82 })
    .toFile(path.join(root, `f03-photo-${number}.jpg`));
}

if (process.argv.includes("--include-error-fixtures")) {
  await writeFile(
    path.join(root, "f03-invalid-image.jpg"),
    "synthetic invalid image bytes for local validation only",
  );
  await writeFile(
    path.join(root, "f03-oversize-10MiB.bin"),
    Buffer.alloc(10 * 1_024 * 1_024 + 1),
  );
}

process.stdout.write("Se generaron 7 fotos sintéticas en f03/fixtures/.\n");
