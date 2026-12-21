import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    package: { type: "string", default: import.meta.dirname },
    host: { type: "string", default: "127.0.0.1" },
    port: { type: "string", default: "54329" },
    user: { type: "string", default: "reinventarse" },
    database: { type: "string", default: "reinventarse_presentacion" },
    "verify-only": { type: "boolean", default: false },
    help: { type: "boolean", default: false },
  },
});

const identifier = (value) => '"' + value.replaceAll('"', '""') + '"';
const literal = (value) => "'" + value.replaceAll("'", "''") + "'";
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

function main() {
  if (values.help) {
    console.log(
      "node restaurar.mjs [--package CARPETA] [--host 127.0.0.1] [--port 54329] " +
        "[--user reinventarse] [--database reinventarse_presentacion] [--verify-only]\n" +
        "Usá PGPASSWORD o .pgpass para la conexión local y PG_BIN si las herramientas no están en PATH.",
    );
    return;
  }
  if (!["127.0.0.1", "localhost", "::1"].includes(values.host))
    throw new Error(
      "La restauración está limitada a PostgreSQL de esta computadora.",
    );
  if (!/^\d+$/u.test(values.port) || +values.port < 1 || +values.port > 65535)
    throw new Error("Puerto inválido.");
  if (!/^[a-z_][a-z0-9_]*$/u.test(values.user))
    throw new Error(
      "El usuario debe ser un identificador PostgreSQL simple en minúsculas.",
    );
  if (
    !/^reinventarse_(?:presentacion|revision)[a-z0-9_]*$/u.test(values.database)
  )
    throw new Error(
      "La base debe comenzar con reinventarse_presentacion o reinventarse_revision.",
    );

  const folder = path.resolve(values.package);
  let manifest;
  try {
    manifest = JSON.parse(
      readFileSync(path.join(folder, "manifest.json"), "utf8"),
    );
  } catch {
    throw new Error(
      "Extraé el ZIP completo e indicá su carpeta con --package si corresponde.",
    );
  }
  if (
    manifest.formatVersion !== 1 ||
    manifest.postgresMajor !== 17 ||
    !Array.isArray(manifest.tables) ||
    manifest.tables.length !== 47 ||
    !Array.isArray(manifest.photos) ||
    manifest.photos.length !== 46 ||
    !Array.isArray(manifest.migrations) ||
    !Array.isArray(manifest.sequences) ||
    !Array.isArray(manifest.foreignKeys)
  )
    throw new Error("El manifiesto no corresponde al paquete de presentación.");
  for (const table of manifest.tables) {
    if (
      !/^[a-z_][a-z0-9_]*$/u.test(table.table_name) ||
      !Number.isSafeInteger(table.count) ||
      table.count < 0 ||
      !/^[a-f0-9]{32}$/u.test(table.fingerprint)
    )
      throw new Error("El manifiesto contiene una tabla inválida.");
  }
  const dump = path.join(folder, "reinventarse-presentacion.dump");
  if (sha256(readFileSync(dump)) !== manifest.dumpSha256)
    throw new Error(
      "El respaldo está incompleto o cambió desde su preparación.",
    );
  for (const photo of manifest.photos) {
    if (
      !/^photos\/inventory\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.jpg$/u.test(
        photo.path,
      )
    )
      throw new Error("La ruta de una fotografía no es válida.");
    const bytes = readFileSync(path.join(folder, ...photo.path.split("/")));
    if (bytes.length !== photo.bytes || sha256(bytes) !== photo.sha256)
      throw new Error("Hay una fotografía incompleta o modificada.");
  }

  const env = {
    ...process.env,
    PGTZ: "UTC",
    PGCLIENTENCODING: "UTF8",
    PGSSLMODE: "disable",
    PGCONNECT_TIMEOUT: "10",
    PGAPPNAME: "reinventarse-entrega-local",
  };
  for (const key of ["PGHOSTADDR", "PGSERVICE", "PGSERVICEFILE", "PGOPTIONS"])
    delete env[key];
  const connection = [
    "--no-password",
    "--host",
    values.host,
    "--port",
    values.port,
    "--username",
    values.user,
  ];
  function pg(tool, args, input) {
    const executable = process.env.PG_BIN
      ? path.join(
          process.env.PG_BIN,
          tool + (process.platform === "win32" ? ".exe" : ""),
        )
      : tool;
    const result = spawnSync(executable, args, {
      env,
      input,
      encoding: "utf8",
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024,
    });
    if (result.error)
      throw new Error(
        `No se pudo ejecutar ${tool}. Instalá PostgreSQL 17 y revisá PG_BIN o PATH.`,
      );
    if (result.status !== 0) {
      const detail = (result.stderr || "").trim();
      throw new Error(
        `${tool} no completó la operación. Revisá conexión, versión y permisos.\n${detail}`,
      );
    }
    return result.stdout.trim();
  }
  function query(database, sql) {
    return JSON.parse(
      pg("psql", [
        ...connection,
        "--dbname",
        database,
        "-X",
        "-qAt",
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        sql,
      ]),
    );
  }
  const server = query(
    "postgres",
    "SELECT json_build_object('version',current_setting('server_version_num')::int,'superuser',(SELECT rolsuper FROM pg_roles WHERE rolname=current_user))",
  );
  if (server.version < 170000 || server.version >= 180000)
    throw new Error("Usá un servidor PostgreSQL 17 para esta entrega.");
  const toolsVersion = pg("pg_restore", ["--version"]).match(/(\d+)\.\d+/u);
  if (!toolsVersion || +toolsVersion[1] < 17)
    throw new Error("pg_restore debe ser de PostgreSQL 17 o posterior.");
  const exists = query(
    "postgres",
    `SELECT to_json(EXISTS(SELECT 1 FROM pg_database WHERE datname=${literal(values.database)}))`,
  );

  if (!values["verify-only"]) {
    if (!server.superuser)
      throw new Error(
        "La restauración requiere el administrador de PostgreSQL local; la aplicación usará f02_app.",
      );
    if (exists) {
      const objects = query(
        values.database,
        "SELECT (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%') + (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname NOT IN ('pg_catalog','information_schema'))",
      );
      if (objects !== 0)
        throw new Error(
          "La base ya contiene objetos. Se conservó sin cambios; elegí otra base vacía con --database.",
        );
    }
    const unsafeRole = query(
      "postgres",
      "SELECT to_json(EXISTS(SELECT 1 FROM pg_roles WHERE rolname='f02_app' AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolbypassrls)))",
    );
    if (unsafeRole)
      throw new Error(
        "El rol f02_app existente tiene privilegios elevados. Usá una instancia local separada.",
      );
    pg(
      "psql",
      [
        ...connection,
        "--dbname",
        "postgres",
        "-X",
        "-q",
        "-v",
        "ON_ERROR_STOP=1",
      ],
      "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='f02_app') THEN CREATE ROLE f02_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS; END IF; END $$;",
    );
    if (!exists)
      pg("createdb", [...connection, "--encoding=UTF8", values.database]);
    pg("pg_restore", [
      ...connection,
      "--dbname",
      values.database,
      "--no-owner",
      "--single-transaction",
      "--exit-on-error",
      dump,
    ]);
    console.log("Respaldo restaurado en " + values.database + ".");
  } else if (!exists) {
    throw new Error("La base indicada no existe.");
  }

  const tableNames = query(
    values.database,
    "SELECT json_agg(tablename ORDER BY tablename) FROM pg_tables WHERE schemaname='public'",
  );
  if (
    JSON.stringify(tableNames) !==
    JSON.stringify(manifest.tables.map((table) => table.table_name))
  )
    throw new Error("El conjunto de tablas no coincide con la entrega.");
  const parts = manifest.tables.map(
    (table) =>
      `SELECT ${literal(table.table_name)}::text table_name,count(*)::int count,md5(coalesce(string_agg(j,E'\\n' ORDER BY j COLLATE "C"),'')) fingerprint FROM (SELECT row_to_json(t)::text j FROM public.${identifier(table.table_name)} t)s`,
  );
  const actual = query(
    values.database,
    "SELECT json_agg(t ORDER BY table_name) FROM (" +
      parts.join(" UNION ALL ") +
      ")t",
  );
  if (JSON.stringify(actual) !== JSON.stringify(manifest.tables))
    throw new Error("Los datos no coinciden con el manifiesto de la entrega.");
  const sequences = query(
    values.database,
    "SELECT json_agg(t ORDER BY sequencename) FROM (SELECT sequencename,last_value::text FROM pg_sequences WHERE schemaname='public')t",
  );
  if (JSON.stringify(sequences) !== JSON.stringify(manifest.sequences))
    throw new Error("Las secuencias no coinciden con el respaldo.");
  const migrations = query(
    values.database,
    "SELECT json_agg(name ORDER BY name) FROM schema_migrations",
  );
  if (JSON.stringify(migrations) !== JSON.stringify(manifest.migrations))
    throw new Error("La versión del esquema no coincide con la entrega.");
  const foreignKeys = query(
    values.database,
    "SELECT json_agg(t ORDER BY table_name,name) FROM (SELECT c.conrelid::regclass::text table_name,c.conname name,pg_get_constraintdef(c.oid) definition,c.convalidated validated FROM pg_constraint c JOIN pg_namespace n ON n.oid=c.connamespace WHERE n.nspname='public' AND c.contype='f')t",
  );
  if (JSON.stringify(foreignKeys) !== JSON.stringify(manifest.foreignKeys))
    throw new Error("Las relaciones entre tablas no coinciden con la entrega.");
  const permissions = query(
    values.database,
    "SET ROLE f02_app; SELECT json_build_object('suppliers',(SELECT count(*)::int FROM suppliers),'inventory_items',(SELECT count(*)::int FROM inventory_items),'economic_sales',(SELECT count(*)::int FROM economic_sales),'digital_orders',(SELECT count(*)::int FROM digital_orders))",
  );
  for (const [table, count] of Object.entries(permissions)) {
    if (
      count !==
      manifest.tables.find((entry) => entry.table_name === table)?.count
    )
      throw new Error(
        "El rol de aplicación no puede consultar todos los datos esperados.",
      );
  }
  console.log(
    "Verificación correcta: 47 tablas, " +
      manifest.tables.reduce((sum, table) => sum + table.count, 0) +
      " filas, 3 secuencias, 25 migraciones y 46 fotos. Permisos de f02_app comprobados.",
  );
  console.log(
    "Para conectar la aplicación, seguí la sección «Usuario de ejecución» de LEEME.md.",
  );
}

try {
  main();
} catch (error) {
  console.error(
    error instanceof Error
      ? error.message
      : "No se pudo restaurar la presentación.",
  );
  process.exitCode = 1;
}
