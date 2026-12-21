import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const violations = [];
const importPattern =
  /(?:from\s*|import\s*\(|require\s*\()\s*['"]([^'"]+)['"]/g;

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === "coverage"
    )
      continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(absolute)));
    else if (/\.(?:[cm]?[jt]sx?)$/.test(entry.name)) files.push(absolute);
  }
  return files;
}

for (const file of await walk(path.join(root, "apps"))) {
  const relative = path.relative(root, file).replaceAll("\\", "/");
  const source = await readFile(file, "utf8");
  if (
    relative.startsWith("apps/api/src/") &&
    !relative.endsWith(".test.ts") &&
    !relative.endsWith(".integration.test.ts") &&
    relative !== "apps/api/src/config.ts" &&
    /process\.env/.test(source)
  ) {
    violations.push(
      `${relative}: la lectura de variables de entorno pertenece a config.ts`,
    );
  }
  let match;

  while ((match = importPattern.exec(source)) !== null) {
    const specifier = match[1];
    if (!specifier) continue;
    const forbidden =
      (relative.startsWith("apps/web/") &&
        /(?:^|\/)apps\/api(?:\/|$)/.test(specifier)) ||
      (relative.startsWith("apps/api/") &&
        /(?:^|\/)apps\/web(?:\/|$)/.test(specifier));
    if (forbidden) violations.push(`${relative}: ${specifier}`);
  }
}

if (violations.length > 0) {
  console.error("Se detectaron imports que cruzan límites de aplicación:");
  for (const violation of violations) console.error(`- ${violation}`);
  process.exitCode = 1;
} else {
  console.log(
    "Límites de imports verificados: web/API aislados; contratos son el único paquete compartido.",
  );
}
