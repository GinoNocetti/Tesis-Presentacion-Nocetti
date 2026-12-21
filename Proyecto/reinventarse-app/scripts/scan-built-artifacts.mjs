import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const roots = ["apps/api/dist", "apps/web/dist"];
const secretPatterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
  /AIza[0-9A-Za-z_-]{35}/,
  /(?:postgres(?:ql)?:\/\/)[^\s"'`]+:[^\s"'`]+@/i,
];
const findings = [];

async function scan(directory) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    findings.push(`No existe el artefacto requerido: ${directory}`);
    return;
  }

  for (const entry of entries) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      await scan(file);
      continue;
    }

    const contents = await readFile(file, "utf8");
    if (secretPatterns.some((pattern) => pattern.test(contents))) {
      findings.push(`Posible secreto en artefacto: ${file}`);
    }
  }
}

for (const root of roots) await scan(root);

if (findings.length > 0) {
  for (const finding of findings) console.error(finding);
  process.exitCode = 1;
} else {
  console.log(
    `Secret scan passed for ${roots.length} compiled artifact directories.`,
  );
}
