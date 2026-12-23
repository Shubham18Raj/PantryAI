const { z } = require("zod");

const parseStrictInteger = (min, max, label) =>
  z
    .string()
    .trim()
    .regex(/^\d+$/, `${label} must be an integer`)
    .transform((value) => Number(value))
    .refine(
      (value) =>
        Number.isSafeInteger(value) &&
        value >= min &&
        (max === undefined || value <= max),
      max === undefined
        ? `${label} must be an integer >= ${min}`
        : `${label} must be an integer between ${min} and ${max}`
    );

const httpOriginSchema = z
  .string()
  .trim()
  .min(1, "Must be a valid HTTP or HTTPS origin")
  .transform((value, ctx) => {
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      ctx.addIssue({
        code: "custom",
        message: "Must be a valid HTTP or HTTPS origin",
      });
      return z.NEVER;
    }

    const hasValidProtocol =
      parsed.protocol === "http:" || parsed.protocol === "https:";
    const hasNoExtras =
      !parsed.username &&
      !parsed.password &&
      parsed.pathname === "/" &&
      !parsed.search &&
      !parsed.hash;

    if (!hasValidProtocol || !hasNoExtras) {
      ctx.addIssue({
        code: "custom",
        message:
          "Must be an HTTP or HTTPS origin only (no credentials, path, query, or hash)",
      });
      return z.NEVER;
    }

    return parsed.origin;
  });

const httpUrlSchema = z
  .string()
  .trim()
  .min(1, "Must be a valid HTTP or HTTPS URL")
  .transform((value, ctx) => {
    let parsed;
    try {
      parsed = new URL(value);
    } catch {
      ctx.addIssue({
        code: "custom",
        message: "Must be a valid HTTP or HTTPS URL",
      });
      return z.NEVER;
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      ctx.addIssue({
        code: "custom",
        message: "Must use http:// or https:// protocol",
      });
      return z.NEVER;
    }

    return value.replace(/\/+$/, "");
  });

const mongoUriSchema = z
  .string()
  .trim()
  .min(1, "Must be a non-empty MongoDB connection string")
  .refine(
    (value) =>
      value.length === 0 || /^mongodb(\+srv)?:\/\/\S+$/.test(value),
    "Must be a valid MongoDB connection string starting with mongodb:// or mongodb+srv://"
  );

const booleanStringSchema = z
  .string()
  .trim()
  .transform((value, ctx) => {
    const normalized = value.toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;

    ctx.addIssue({
      code: "custom",
      message: 'Must be "true" or "false"',
    });
    return z.NEVER;
  });

const jwtSecretSchema = z
  .string({ error: "Must be set to a secret of at least 32 bytes" })
  .refine(
    (value) => value.trim().length > 0,
    "Must be a non-empty secret of at least 32 bytes"
  )
  .refine(
    (value) => value.trim().length === 0 || Buffer.byteLength(value, "utf8") >= 32,
    "Must be at least 32 bytes"
  );

const nonEmptyStringSchema = z
  .string()
  .trim()
  .min(1, "Must be a non-empty string");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"], {
    error: 'Must be set to "development", "test", or "production"',
  }),
  PORT: parseStrictInteger(1, 65535, "Port").default(5000),
  TRUST_PROXY: parseStrictInteger(0, 10, "TRUST_PROXY").default(0),
  FRONTEND_URL: httpOriginSchema.default("http://localhost:5173"),
  MONGODB_URI: mongoUriSchema.default("mongodb://127.0.0.1:27017/pantryai"),
  MONGODB_TEST_URI: mongoUriSchema.default(
    "mongodb://127.0.0.1:27017/pantryai_test"
  ),
  OLLAMA_ENABLED: booleanStringSchema.default(false),
  OLLAMA_BASE_URL: httpUrlSchema.default("http://127.0.0.1:11434"),
  OLLAMA_MODEL: nonEmptyStringSchema.default("qwen3:1.7b"),
  OLLAMA_NUM_CTX: parseStrictInteger(1024, 8192, "OLLAMA_NUM_CTX").default(
    4096
  ),
  OLLAMA_HEALTH_TIMEOUT_MS: parseStrictInteger(
    1,
    undefined,
    "Timeout"
  ).default(1500),
  AI_ENABLED: booleanStringSchema.default(true),
  AI_TIMEOUT_MS: parseStrictInteger(1000, 120000, "AI_TIMEOUT_MS").default(
    30000
  ),
  JWT_SECRET: jwtSecretSchema,
  JWT_ISSUER: nonEmptyStringSchema.default("pantryai-api"),
  JWT_AUDIENCE: nonEmptyStringSchema.default("pantryai-client"),
  COOKIE_SECURE: booleanStringSchema.optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("Invalid environment configuration:");
  for (const issue of parsed.error.issues) {
    const field = issue.path.join(".") || "environment";
    console.error(`  - ${field}: ${issue.message}`);
  }
  process.exit(1);
}

const cookieSecure =
  parsed.data.COOKIE_SECURE !== undefined
    ? parsed.data.COOKIE_SECURE
    : parsed.data.NODE_ENV === "production";

if (parsed.data.NODE_ENV === "production" && !cookieSecure) {
  console.error("Invalid environment configuration:");
  console.error("  - COOKIE_SECURE: Must be \"true\" in production");
  process.exit(1);
}

const config = Object.freeze({
  nodeEnv: parsed.data.NODE_ENV,
  isDevelopment: parsed.data.NODE_ENV === "development",
  isTest: parsed.data.NODE_ENV === "test",
  isProduction: parsed.data.NODE_ENV === "production",
  port: parsed.data.PORT,
  trustProxy: parsed.data.TRUST_PROXY,
  frontendUrl: parsed.data.FRONTEND_URL,
  mongodbUri: parsed.data.MONGODB_URI,
  mongodbTestUri: parsed.data.MONGODB_TEST_URI,
  ollamaEnabled: parsed.data.OLLAMA_ENABLED,
  ollamaBaseUrl: parsed.data.OLLAMA_BASE_URL,
  ollamaModel: parsed.data.OLLAMA_MODEL,
  ollamaNumCtx: parsed.data.OLLAMA_NUM_CTX,
  ollamaHealthTimeoutMs: parsed.data.OLLAMA_HEALTH_TIMEOUT_MS,
  aiEnabled: parsed.data.AI_ENABLED,
  aiTimeoutMs: parsed.data.AI_TIMEOUT_MS,
  jwtSecret: parsed.data.JWT_SECRET,
  jwtIssuer: parsed.data.JWT_ISSUER,
  jwtAudience: parsed.data.JWT_AUDIENCE,
  cookieSecure,
});

module.exports = config;
