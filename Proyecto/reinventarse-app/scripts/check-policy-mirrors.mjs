import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const policyFiles = ["AGENTS.md", "ENGINEERING_GUIDELINES.md"];
let comparedWithWorkspaceSources = 0;

for (const filename of policyFiles) {
  const repositoryCopy = path.join(repositoryRoot, filename);
  const workspaceSource = path.resolve(repositoryRoot, "..", filename);
  const copyContents = await readFile(repositoryCopy);

  try {
    const sourceContents = await readFile(workspaceSource);
    if (!copyContents.equals(sourceContents)) {
      throw new Error(
        `${filename} diverge de ../${filename}; sincronizá la copia desde el original antes de continuar.`,
      );
    }
    comparedWithWorkspaceSources += 1;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      continue;
    }
    throw error;
  }
}

if (comparedWithWorkspaceSources === 0) {
  console.log(
    "Guías versionadas presentes; los originales externos no existen en este checkout independiente.",
  );
} else {
  console.log(
    `Guías idénticas a los originales del workspace (${comparedWithWorkspaceSources}/${policyFiles.length}).`,
  );
}
