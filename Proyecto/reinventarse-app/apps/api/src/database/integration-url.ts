export class UnsafeIntegrationDatabaseUrlError extends Error {
  constructor() {
    super(
      "La base de integración debe ser local y usar un nombre de prueba aprobado.",
    );
    this.name = "UnsafeIntegrationDatabaseUrlError";
  }
}

export function requireLocalIntegrationDatabaseUrl(
  value: string | undefined,
): string {
  if (!value) throw new UnsafeIntegrationDatabaseUrlError();

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new UnsafeIntegrationDatabaseUrlError();
  }

  const loopbackHosts = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
  const databaseName = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !loopbackHosts.has(url.hostname) ||
    ![
      "reinventarse_f01_test",
      "reinventarse_f02_test",
      "reinventarse_f03_test",
      "reinventarse_f04_test",
      "reinventarse_f05_test",
      "reinventarse_f06_test",
      "reinventarse_f07_test",
      "reinventarse_f09_test",
      "reinventarse_f10_test",
      "reinventarse_f11_test",
    ].includes(databaseName) ||
    url.username !== "reinventarse"
  ) {
    throw new UnsafeIntegrationDatabaseUrlError();
  }

  return url.toString();
}
