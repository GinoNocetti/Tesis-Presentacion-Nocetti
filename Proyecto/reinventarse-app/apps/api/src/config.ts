import { type Static, Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";
import {
  F09_EXTERNAL_ORIGIN,
  F09_EXTERNAL_ORIGINS,
  F09_FULL_REVIEW_ORIGIN,
  F09_GOOGLE_REVIEW_ORIGIN,
  F09_RECOVERY_ORIGIN,
  F09_TEST_PROJECT_ID,
} from "@reinventarse/contracts";

const ConfigurationSchema = Type.Object(
  {
    nodeEnv: Type.Union([
      Type.Literal("development"),
      Type.Literal("test"),
      Type.Literal("production"),
    ]),
    host: Type.String({ minLength: 1, maxLength: 255 }),
    port: Type.Integer({ minimum: 1, maximum: 65_535 }),
    logLevel: Type.Union([
      Type.Literal("fatal"),
      Type.Literal("error"),
      Type.Literal("warn"),
      Type.Literal("info"),
      Type.Literal("debug"),
      Type.Literal("trace"),
      Type.Literal("silent"),
    ]),
    databaseUrl: Type.String({ minLength: 1, maxLength: 2_048 }),
    databasePoolMax: Type.Integer({ minimum: 1, maximum: 20 }),
    databaseSslMode: Type.Union([
      Type.Literal("disable"),
      Type.Literal("require"),
    ]),
    firebaseProjectId: Type.String({ minLength: 1, maxLength: 30 }),
    f09ExternalTest: Type.Boolean(),
    firebaseWebApiKey: Type.String({ maxLength: 256 }),
    firebaseWebAppId: Type.String({ maxLength: 200 }),
    appOrigin: Type.String({ minLength: 1, maxLength: 512 }),
    sessionCsrfSecret: Type.String({ maxLength: 512 }),
    webDistDir: Type.String({ minLength: 1, maxLength: 512 }),
    mediaBucket: Type.String({ maxLength: 255 }),
    f03SupabaseProjectRef: Type.String({ maxLength: 20 }),
    supabaseUrl: Type.String({ maxLength: 512 }),
    supabaseStorageSecretKey: Type.String({ maxLength: 512 }),
    supabaseStorageBucket: Type.String({ maxLength: 63 }),
    f03MediaStorageMode: Type.Union([
      Type.Literal("disabled"),
      Type.Literal("development-memory"),
      Type.Literal("gcs"),
      Type.Literal("supabase"),
    ]),
  },
  { additionalProperties: false },
);

type ConfigurationInput = Static<typeof ConfigurationSchema>;
export type AppConfig = Readonly<ConfigurationInput>;

const f09ExternalDatabases = new Map([
  ["/reinventarse_f09_external", { origin: F09_EXTERNAL_ORIGIN, port: "55940" }],
  ["/reinventarse_f09_external_recovery", { origin: F09_RECOVERY_ORIGIN, port: "55940" }],
  ["/reinventarse_f09_google_review", { origin: F09_GOOGLE_REVIEW_ORIGIN, port: "55946" }],
  ["/reinventarse_f09_full_review", { origin: F09_FULL_REVIEW_ORIGIN, port: "55947" }],
]);

export class InvalidConfigurationError extends Error {
  constructor(readonly invalidFields: readonly string[]) {
    super(`Configuración inválida: ${invalidFields.join(", ")}`);
    this.name = "InvalidConfigurationError";
  }
}

function readPositiveInteger(
  value: string | undefined,
  fallback: number,
  name: string,
): number {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value)) throw new InvalidConfigurationError([name]);
  return Number(value);
}

export function loadConfig(): AppConfig {
  return parseConfig(process.env);
}

export function loadF09GmailAuthorization(config: AppConfig, env = process.env) {
  if (!config.f09ExternalTest) {
    throw new InvalidConfigurationError(["F09_EXTERNAL_TEST"]);
  }
  return readF09GmailSender(env);
}

function readF09GmailSender(env: NodeJS.ProcessEnv) {
  const credentialsFile = env.F09_GMAIL_CREDENTIALS_FILE?.trim();
  const sender = env.F09_GMAIL_SENDER?.trim().toLowerCase();
  if (!credentialsFile) {
    throw new InvalidConfigurationError(["F09_GMAIL_CREDENTIALS_FILE"]);
  }
  if (!sender || !/^[a-z0-9.]+@gmail\.com$/.test(sender)) {
    throw new InvalidConfigurationError(["F09_GMAIL_SENDER"]);
  }
  return { credentialsFile, sender };
}

export function loadF09Gmail(config: AppConfig, env = process.env) {
  if (!env.F09_GMAIL_CREDENTIALS_FILE?.trim() && !env.F09_GMAIL_SENDER?.trim() &&
      !env.F09_GMAIL_RECIPIENTS?.trim()) return undefined;

  if (config.nodeEnv === "production") {
    if (env.F09_GMAIL_RECIPIENTS?.trim()) {
      throw new InvalidConfigurationError(["F09_GMAIL_RECIPIENTS"]);
    }
    return { ...readF09GmailSender(env), recipients: null };
  }

  const authorization = loadF09GmailAuthorization(config, env);
  const recipients = env.F09_GMAIL_RECIPIENTS?.split(",")
    .map((email) => email.trim().toLowerCase());
  const validEmail = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
  if (!recipients || recipients.length !== 2 || new Set(recipients).size !== 2 ||
      recipients.includes(authorization.sender) ||
      recipients.some((email) => email.length > 254 || !validEmail.test(email))) {
    throw new InvalidConfigurationError(["F09_GMAIL_RECIPIENTS"]);
  }
  return { ...authorization, recipients };
}

export function loadF08AnalyticsReader(env = process.env) {
  const propertyId = env.F08_GA_PROPERTY_ID;
  const credentialFile = env.F08_GA_CREDENTIALS_FILE;
  const availableFrom = env.F08_GA_CATALOG_AVAILABLE_FROM;
  if (!propertyId && !credentialFile && !availableFrom) return undefined;
  if (!propertyId || !/^\d{4,16}$/.test(propertyId) || !credentialFile
    || (availableFrom && !/^\d{4}-\d{2}-\d{2}$/.test(availableFrom)))
    throw new InvalidConfigurationError(["F08_GA_PROPERTY_ID", "F08_GA_CREDENTIALS_FILE", "F08_GA_CATALOG_AVAILABLE_FROM"]);
  return { propertyId, credentialFile, availableFrom };
}

export function loadF11Mail(env = process.env) {
  if (env.F11_ORDERS_MAIL_MODE === undefined || env.F11_ORDERS_MAIL_MODE === "") return undefined;
  if (env.F11_ORDERS_MAIL_MODE !== "gmail")
    throw new InvalidConfigurationError(["F11_ORDERS_MAIL_MODE"]);
  const credentialsFile = env.F11_GMAIL_CREDENTIALS_FILE?.trim();
  const sender = env.F11_GMAIL_SENDER?.trim().toLowerCase();
  if (!credentialsFile) throw new InvalidConfigurationError(["F11_GMAIL_CREDENTIALS_FILE"]);
  if (!sender || !/^[a-z0-9.]+@gmail\.com$/u.test(sender))
    throw new InvalidConfigurationError(["F11_GMAIL_SENDER"]);
  return { credentialsFile, sender };
}

export function loadF08AnalyticsWorker(sending = false) {
  const url = process.env.F08_GA_WORKER_DATABASE_URL ?? "";
  const measurementId = process.env.F08_GA_MEASUREMENT_ID ?? "";
  const secret = process.env.F08_GA_MP_SECRET ?? "";
  const technicalClientId = process.env.F08_GA_TECHNICAL_CLIENT_ID ?? "";
  const since = process.env.F08_GA_TEST_SINCE ?? "";
  const parsed = URL.parse(url);
  if (!parsed || !["postgres:", "postgresql:"].includes(parsed.protocol)
    || parsed.hostname !== "127.0.0.1" || parsed.username !== "f08_analytics_worker"
    || parsed.pathname !== "/reinventarse_f08_analytics_test" || parsed.search || parsed.hash)
    throw new InvalidConfigurationError(["F08_GA_WORKER_DATABASE_URL"]);
  if (!/Z$/.test(since) || !Number.isFinite(Date.parse(since)))
    throw new InvalidConfigurationError(["F08_GA_TEST_SINCE"]);
  if (sending && (!/^G-[A-Z0-9]{4,20}$/.test(measurementId) || !/^[A-Za-z0-9_-]{8,160}$/.test(secret)
    || !/^\d{1,19}\.\d{1,19}$/.test(technicalClientId)))
    throw new InvalidConfigurationError(["F08_GA_MEASUREMENT_ID", "F08_GA_MP_SECRET", "F08_GA_TECHNICAL_CLIENT_ID"]);
  return { url, measurementId, secret, technicalClientId, since: new Date(since) };
}

export function loadF10Analytics(config: AppConfig, env = process.env) {
  const enabled = env.F10_GA_NAVIGATION_ENABLED;
  if (enabled && enabled !== "true" && enabled !== "false") {
    throw new InvalidConfigurationError(["F10_GA_NAVIGATION_ENABLED"]);
  }
  const testing = env.F10_GA_TEST_NAVIGATION === "true";
  if (!testing && enabled !== "true") return undefined;
  if (config.f09ExternalTest || (testing && enabled === "true")) {
    throw new InvalidConfigurationError([
      "F10_GA_NAVIGATION_ENABLED",
      "F10_GA_TEST_NAVIGATION",
    ]);
  }
  if (
    testing &&
    (config.nodeEnv === "production" ||
      !["127.0.0.1", "localhost", "[::1]"].includes(
        new URL(config.appOrigin).hostname,
      ))
  ) {
    throw new InvalidConfigurationError(["F10_GA_TEST_NAVIGATION"]);
  }
  const measurementId = env.F08_GA_MEASUREMENT_ID ?? "";
  const secret = env.F08_GA_MP_SECRET ?? "";
  if (
    !/^G-[A-Z0-9]{4,20}$/.test(measurementId) ||
    !/^[A-Za-z0-9_-]{8,160}$/.test(secret)
  ) {
    throw new InvalidConfigurationError([
      "F08_GA_MEASUREMENT_ID",
      "F08_GA_MP_SECRET",
    ]);
  }
  return { measurementId, secret };
}

export function loadF08TransitionConfig() {
  const url = process.env.F08_TRANSITION_DATABASE_URL ?? "";
  const sessionFile = process.env.F08_TRANSITION_SESSION_FILE;
  const parsed = URL.parse(url);
  if (!parsed || !["postgres:", "postgresql:"].includes(parsed.protocol)
    || parsed.hostname !== "127.0.0.1" || parsed.username !== "reinventarse"
    || !["/reinventarse_f08_transition_test", "/reinventarse_f08_transition_restore"].includes(parsed.pathname)
    || parsed.search || parsed.hash)
    throw new InvalidConfigurationError(["F08_TRANSITION_DATABASE_URL"]);
  if (!sessionFile) throw new InvalidConfigurationError(["F08_TRANSITION_SESSION_FILE"]);
  return { url, sessionFile };
}

export function parseConfig(environment: NodeJS.ProcessEnv): AppConfig {
  const config = {
    nodeEnv: environment.NODE_ENV ?? "development",
    host: environment.HOST ?? "127.0.0.1",
    port: readPositiveInteger(environment.PORT, 3000, "PORT"),
    logLevel: environment.LOG_LEVEL ?? "info",
    databaseUrl: environment.DATABASE_URL ?? "",
    databasePoolMax: readPositiveInteger(
      environment.DATABASE_POOL_MAX,
      5,
      "DATABASE_POOL_MAX",
    ),
    databaseSslMode: environment.DATABASE_SSL_MODE ?? "disable",
    firebaseProjectId: environment.FIREBASE_PROJECT_ID ?? "reinventarse---demo",
    f09ExternalTest: environment.F09_EXTERNAL_TEST === "true",
    firebaseWebApiKey: environment.FIREBASE_WEB_API_KEY ?? "",
    firebaseWebAppId: environment.FIREBASE_WEB_APP_ID ?? "",
    appOrigin: environment.APP_ORIGIN ?? "http://localhost:5173",
    sessionCsrfSecret:
      environment.SESSION_CSRF_SECRET ??
      (environment.NODE_ENV === "production"
        ? ""
        : "local-only-change-this-random-development-secret-before-sharing"),
    webDistDir: environment.WEB_DIST_DIR ?? "apps/web/dist",
    mediaBucket: environment.MEDIA_BUCKET ?? "",
    f03SupabaseProjectRef: environment.F03_SUPABASE_PROJECT_REF ?? "",
    supabaseUrl: environment.SUPABASE_URL ?? "",
    supabaseStorageSecretKey: environment.SUPABASE_STORAGE_SECRET_KEY ?? "",
    supabaseStorageBucket: environment.SUPABASE_STORAGE_BUCKET ?? "",
    f03MediaStorageMode:
      environment.F03_MEDIA_STORAGE_MODE ??
      (environment.SUPABASE_URL ||
      environment.SUPABASE_STORAGE_SECRET_KEY ||
      environment.SUPABASE_STORAGE_BUCKET
        ? "supabase"
        : environment.MEDIA_BUCKET
          ? "gcs"
          : "disabled"),
  };

  if (!Value.Check(ConfigurationSchema, config)) {
    const fields = [...Value.Errors(ConfigurationSchema, config)].map(
      (issue) => issue.path.replace(/^\//, "") || "configuration",
    );
    throw new InvalidConfigurationError(fields);
  }

  if (
    (config.f03MediaStorageMode === "development-memory" &&
      config.nodeEnv !== "development") ||
    (config.f03MediaStorageMode === "development-memory" &&
      (config.mediaBucket.length > 0 ||
        config.f03SupabaseProjectRef.length > 0 ||
        config.supabaseUrl.length > 0 ||
        config.supabaseStorageSecretKey.length > 0 ||
        config.supabaseStorageBucket.length > 0)) ||
    (config.f03MediaStorageMode === "gcs" &&
      (!config.mediaBucket ||
        config.f03SupabaseProjectRef.length > 0 ||
        config.supabaseUrl.length > 0 ||
        config.supabaseStorageSecretKey.length > 0 ||
        config.supabaseStorageBucket.length > 0)) ||
    (config.f03MediaStorageMode === "supabase" &&
      (config.mediaBucket.length > 0 ||
        !config.supabaseUrl ||
        !config.supabaseStorageSecretKey ||
        !config.supabaseStorageBucket)) ||
    (config.f03MediaStorageMode !== "supabase" &&
      (config.f03SupabaseProjectRef.length > 0 ||
        config.supabaseUrl.length > 0 ||
        config.supabaseStorageSecretKey.length > 0 ||
        config.supabaseStorageBucket.length > 0))
  ) {
    throw new InvalidConfigurationError(["F03_MEDIA_STORAGE_MODE"]);
  }

  if (config.f03MediaStorageMode === "supabase") {
    let supabaseUrl: URL;
    try {
      supabaseUrl = new URL(config.supabaseUrl);
    } catch {
      throw new InvalidConfigurationError(["SUPABASE_URL"]);
    }
    if (
      supabaseUrl.origin !== config.supabaseUrl.replace(/\/$/, "") ||
      supabaseUrl.pathname !== "/" ||
      supabaseUrl.search ||
      supabaseUrl.hash ||
      supabaseUrl.username ||
      supabaseUrl.password ||
      supabaseUrl.protocol !== "https:"
    ) {
      throw new InvalidConfigurationError(["SUPABASE_URL"]);
    }
    if (!/^[a-z0-9]{20}$/.test(config.f03SupabaseProjectRef)) {
      throw new InvalidConfigurationError(["F03_SUPABASE_PROJECT_REF"]);
    }
    if (
      supabaseUrl.hostname !==
      config.f03SupabaseProjectRef + ".supabase.co"
    ) {
      throw new InvalidConfigurationError(["SUPABASE_URL"]);
    }
    if (config.supabaseStorageBucket !== "reinventarse-f03-private") {
      throw new InvalidConfigurationError(["SUPABASE_STORAGE_BUCKET"]);
    }
    if (!config.supabaseStorageSecretKey.startsWith("sb_secret_")) {
      throw new InvalidConfigurationError(["SUPABASE_STORAGE_SECRET_KEY"]);
    }
    if (!/^[a-z0-9][a-z0-9._-]{0,62}$/.test(config.supabaseStorageBucket)) {
      throw new InvalidConfigurationError(["SUPABASE_STORAGE_BUCKET"]);
    }
  }

  let databaseUrl: URL;
  try {
    databaseUrl = new URL(config.databaseUrl);
  } catch {
    throw new InvalidConfigurationError(["DATABASE_URL"]);
  }
  if (
    !["postgres:", "postgresql:"].includes(databaseUrl.protocol) ||
    !databaseUrl.hostname
  ) {
    throw new InvalidConfigurationError(["DATABASE_URL"]);
  }
  if (
    config.f03MediaStorageMode === "development-memory" &&
    !["127.0.0.1", "localhost", "[::1]", "::1"].includes(databaseUrl.hostname)
  ) {
    throw new InvalidConfigurationError(["F03_MEDIA_STORAGE_MODE"]);
  }

  let appOrigin: URL;
  try {
    appOrigin = new URL(config.appOrigin);
  } catch {
    throw new InvalidConfigurationError(["APP_ORIGIN"]);
  }
  if (
    appOrigin.origin !== config.appOrigin ||
    !["http:", "https:"].includes(appOrigin.protocol) ||
    (config.nodeEnv === "production" && appOrigin.protocol !== "https:")
  ) {
    throw new InvalidConfigurationError(["APP_ORIGIN"]);
  }
  if (!config.f09ExternalTest && config.firebaseProjectId !== "reinventarse---demo") {
    throw new InvalidConfigurationError(["firebaseProjectId"]);
  }
  const externalDatabase = f09ExternalDatabases.get(databaseUrl.pathname);
  if (!config.f09ExternalTest &&
    (F09_EXTERNAL_ORIGINS.includes(config.appOrigin) || externalDatabase)) {
    throw new InvalidConfigurationError(["F09_EXTERNAL_TEST"]);
  }
  if (config.f09ExternalTest) {
    if (!F09_TEST_PROJECT_ID.test(config.firebaseProjectId)) {
      throw new InvalidConfigurationError(["FIREBASE_PROJECT_ID"]);
    }
    if (
      config.nodeEnv !== "development" ||
      config.host !== "127.0.0.1" ||
      `http://localhost:${config.port}` !== config.appOrigin ||
      config.databaseSslMode !== "disable" ||
      config.f03MediaStorageMode !== "disabled" ||
      environment.FIREBASE_AUTH_EMULATOR_HOST ||
      environment.F08_GA_PROPERTY_ID || environment.F08_GA_CREDENTIALS_FILE ||
      environment.F08_GA_CATALOG_AVAILABLE_FROM
    ) {
      throw new InvalidConfigurationError(["F09_EXTERNAL_TEST"]);
    }
    if (
      databaseUrl.protocol !== "postgresql:" ||
      databaseUrl.hostname !== "127.0.0.1" || databaseUrl.port !== externalDatabase?.port ||
      databaseUrl.username !== "f02_app" ||
      externalDatabase?.origin !== config.appOrigin ||
      databaseUrl.search || databaseUrl.hash
    ) {
      throw new InvalidConfigurationError(["DATABASE_URL"]);
    }
    if (!config.firebaseWebApiKey || !/^1:\d+:web:[a-f0-9]+$/.test(config.firebaseWebAppId)) {
      throw new InvalidConfigurationError(["FIREBASE_WEB_API_KEY", "FIREBASE_WEB_APP_ID"]);
    }
  }
  if (
    config.nodeEnv === "production" &&
    (config.databaseSslMode !== "require" ||
      config.sessionCsrfSecret.length < 32 ||
      config.sessionCsrfSecret.startsWith("local-only-") ||
      !config.firebaseWebApiKey ||
      !/^1:\d+:web:[a-f0-9]+$/.test(config.firebaseWebAppId))
  ) {
    throw new InvalidConfigurationError([
      ...(config.databaseSslMode !== "require" ? ["DATABASE_SSL_MODE"] : []),
      ...(config.sessionCsrfSecret.length < 32 ||
      config.sessionCsrfSecret.startsWith("local-only-")
        ? ["SESSION_CSRF_SECRET"]
        : []),
      ...(!config.firebaseWebApiKey ? ["FIREBASE_WEB_API_KEY"] : []),
      ...(!/^1:\d+:web:[a-f0-9]+$/.test(config.firebaseWebAppId)
        ? ["FIREBASE_WEB_APP_ID"]
        : []),
    ]);
  }

  return Object.freeze(config as ConfigurationInput);
}
