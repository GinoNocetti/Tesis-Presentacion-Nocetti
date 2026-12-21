import { existsSync } from "node:fs";

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function requireLocalDatabase(name, expectedDb) {
  const value = process.env[name];
  let url;
  try {
    url = new URL(value);
  } catch {
    fail(`${name} debe apuntar a PostgreSQL local para UAT F03.`);
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["127.0.0.1", "localhost"].includes(url.hostname) ||
    url.port !== "54330" ||
    decodeURIComponent(url.pathname.slice(1)) !== expectedDb ||
    decodeURIComponent(url.username) !== "reinventarse" ||
    decodeURIComponent(url.password) !== "f03-uat-local-only"
  ) {
    fail(`${name} no coincide con la base aislada de UAT F03 en 54330.`);
  }
}

const databaseOnly = process.argv.includes("--database-only");

if (process.env.NODE_ENV !== "development")
  fail("UAT F03 requiere NODE_ENV=development.");
if (process.env.HOST !== "127.0.0.1" || process.env.PORT !== "3000")
  fail("UAT F03 solo puede escuchar en 127.0.0.1:3000.");
if (process.env.APP_ORIGIN !== "http://localhost:5173")
  fail("UAT F03 requiere APP_ORIGIN=http://localhost:5173.");
if (process.env.FIREBASE_PROJECT_ID !== "reinventarse---demo")
  fail("UAT F03 requiere el proyecto Firebase de demo aprobado.");
const mediaMode = process.env.F03_MEDIA_STORAGE_MODE;
if (mediaMode === "development-memory") {
  if (
    process.env.MEDIA_BUCKET ||
    process.env.SUPABASE_URL ||
    process.env.SUPABASE_STORAGE_SECRET_KEY ||
    process.env.SUPABASE_STORAGE_BUCKET ||
    process.env.F03_SUPABASE_PROJECT_REF
  ) {
    fail("UAT F03 memory no admite configuración de Storage remoto.");
  }
} else if (mediaMode === "supabase") {
  const projectRef = process.env.F03_SUPABASE_PROJECT_REF ?? "";
  let storageUrl;
  try {
    storageUrl = new URL(process.env.SUPABASE_URL);
  } catch {
    fail("UAT F03 requiere la URL del proyecto Supabase aislado.");
  }
  if (
    process.env.MEDIA_BUCKET ||
    !/^[a-z0-9]{20}$/.test(projectRef) ||
    storageUrl.protocol !== "https:" ||
    storageUrl.hostname !== `${projectRef}.supabase.co` ||
    storageUrl.pathname !== "/" ||
    storageUrl.search ||
    storageUrl.hash ||
    !process.env.SUPABASE_STORAGE_SECRET_KEY?.startsWith("sb_secret_") ||
    process.env.SUPABASE_STORAGE_BUCKET !== "reinventarse-f03-private"
  ) {
    fail(
      "UAT F03 Supabase requiere un proyecto aislado, clave de servidor y bucket privado esperados.",
    );
  }
} else {
  fail("UAT F03 requiere development-memory o Supabase Storage privado.");
}

requireLocalDatabase("DATABASE_URL", "reinventarse_f03_uat");
requireLocalDatabase("TEST_DATABASE_URL", "reinventarse_f03_test");

if (!databaseOnly) {
  if (
    !process.env.FIREBASE_WEB_API_KEY ||
    process.env.FIREBASE_WEB_API_KEY.startsWith("REEMPLAZAR")
  )
    fail("Completá FIREBASE_WEB_API_KEY en f03/.env.uat.local.");
  if (!/^1:\d+:web:[a-f0-9]+$/i.test(process.env.FIREBASE_WEB_APP_ID ?? ""))
    fail("Completá FIREBASE_WEB_APP_ID desde la configuración web de demo.");

  const credentialPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (credentialPath && !existsSync(credentialPath))
    fail("La ruta local de credenciales Google indicada no existe.");
}

const mediaStorageLabel =
  mediaMode === "supabase" ? "Supabase Storage privado" : "fotos efímeras";
process.stdout.write(
  databaseOnly
    ? "Preflight F03 correcto: PostgreSQL aislado local.\n"
    : `Preflight F03 correcto: demo Firebase, PostgreSQL aislado local y ${mediaStorageLabel}.\n`,
);
