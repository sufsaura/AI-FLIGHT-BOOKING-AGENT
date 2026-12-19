import { z } from 'zod';

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().default(4000),
    DATABASE_URL: z.string().default('postgres://afb:afb_local_only@localhost:5432/afb'),
    WEB_ORIGIN: z.string().default('http://localhost:3000'),

    /** 32-byte base64 key for passenger field encryption. Production: KMS-wrapped data keys instead. */
    FIELD_ENCRYPTION_KEY: z.string().optional(),
    /** Secret for HMAC lookups (email hash) and session JWT signing in development. */
    APP_SECRET: z.string().optional(),

    AUTH_MODE: z.enum(['dev', 'cognito']).default('dev'),
    COGNITO_ISSUER: z.string().url().optional(),
    COGNITO_CLIENT_ID: z.string().optional(),
    WORKER_INTERVAL_MS: z.coerce.number().int().nonnegative().default(5000),

    FLIGHT_PROVIDER: z.enum(['mock', 'duffel']).default('mock'),
    DUFFEL_ACCESS_TOKEN: z.string().optional(),
    PAYMENT_GATEWAY: z.enum(['simulated']).default('simulated'),

    /**
     * Which model provider drives the assistant:
     * - offline: local rule-based provider, no network, no cost (development and demos only).
     * - anthropic: Claude via the Anthropic API. PAID: also needs AI_LIVE_CALLS_AUTHORIZED=true.
     * - none: assistant switched off; the search form still works.
     * Defaults to offline when AI_DEMO_MODE=true (Phase 1 setting), otherwise none.
     */
    AI_PROVIDER: z.enum(['offline', 'anthropic', 'none']).optional(),
    /** Explicit founder authorization for paid model calls. A key alone never turns on live calls. */
    AI_LIVE_CALLS_AUTHORIZED: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
    ANTHROPIC_API_KEY: z.string().optional(),
    AI_MODEL: z.string().default('claude-opus-5-5'),
    AI_EFFORT: z.enum(['low', 'medium', 'high']).default('medium'),
    /** Phase 1 switch, kept for compatibility: same as AI_PROVIDER=offline. */
    AI_DEMO_MODE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),

    SERVICE_FEE_MINOR: z.coerce.number().int().nonnegative().default(0),
    QUOTE_TTL_SECONDS: z.coerce.number().int().positive().default(15 * 60),
    APPROVAL_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(10 * 60),
    TICKETING_SLA_MINUTES: z.coerce.number().int().positive().default(120),
    /** Delays between automatic capture retries after an order exists but capture failed. */
    CAPTURE_RETRY_DELAYS_SECONDS: z.string().default('120,600,1800,7200,21600').transform((v) => v.split(',').map((x) => Number(x.trim())).filter((x) => x > 0)),
    /** Where support escalations go. Sandbox: a reserved, undeliverable address (log-only sender). */
    SUPPORT_EMAIL: z.string().email().default('support@sandbox.invalid'),
    PASSENGER_RETENTION_DAYS: z.coerce.number().int().positive().default(30),
  })
  .superRefine((env, ctx) => {
    // Phase 1 guardrail: live provider credentials are refused outright.
    if (env.DUFFEL_ACCESS_TOKEN?.startsWith('duffel_live_')) {
      ctx.addIssue({ code: 'custom', message: 'Live Duffel tokens are not allowed in Phase 1 (sandbox only).' });
    }
    if (env.FLIGHT_PROVIDER === 'duffel' && !env.DUFFEL_ACCESS_TOKEN) {
      ctx.addIssue({ code: 'custom', message: 'FLIGHT_PROVIDER=duffel needs DUFFEL_ACCESS_TOKEN (a duffel_test_ token).' });
    }
    const ai = resolveAiProvider(env);
    if (env.NODE_ENV === 'production' && ai === 'offline') {
      ctx.addIssue({ code: 'custom', message: 'The offline assistant cannot be used in production.' });
    }
    if (ai === 'anthropic' && !env.AI_LIVE_CALLS_AUTHORIZED) {
      ctx.addIssue({ code: 'custom', message: 'AI_PROVIDER=anthropic makes paid API calls and needs separate founder authorization (AI_LIVE_CALLS_AUTHORIZED=true). Use AI_PROVIDER=offline.' });
    }
    if (ai === 'anthropic' && !env.ANTHROPIC_API_KEY) {
      ctx.addIssue({ code: 'custom', message: 'AI_PROVIDER=anthropic needs ANTHROPIC_API_KEY.' });
    }
    if (env.NODE_ENV === 'production' && env.AUTH_MODE === 'dev') {
      ctx.addIssue({ code: 'custom', message: 'Development sign-in cannot be used in production.' });
    }
    if (env.AUTH_MODE === 'cognito' && (!env.COGNITO_ISSUER || !env.COGNITO_CLIENT_ID)) {
      ctx.addIssue({ code: 'custom', message: 'AUTH_MODE=cognito needs COGNITO_ISSUER and COGNITO_CLIENT_ID.' });
    }
    if (env.NODE_ENV === 'production' && (!env.FIELD_ENCRYPTION_KEY || !env.APP_SECRET)) {
      ctx.addIssue({ code: 'custom', message: 'FIELD_ENCRYPTION_KEY and APP_SECRET are required in production.' });
    }
  });

export type AiProviderId = 'offline' | 'anthropic' | 'none';

/** One place that decides the provider. An API key on its own never selects the paid provider. */
export function resolveAiProvider(env: { AI_PROVIDER?: AiProviderId; AI_DEMO_MODE: boolean }): AiProviderId {
  return env.AI_PROVIDER ?? (env.AI_DEMO_MODE ? 'offline' : 'none');
}

export type AppConfig = Omit<z.infer<typeof EnvSchema>, 'AI_PROVIDER'> & { FIELD_ENCRYPTION_KEY: string; APP_SECRET: string; AI_PROVIDER: AiProviderId };

export const APP_CONFIG = Symbol('APP_CONFIG');

// Deterministic, clearly fake development keys. Refused in production by the schema above.
const DEV_FIELD_KEY = Buffer.alloc(32, 7).toString('base64');
const DEV_APP_SECRET = 'dev-only-app-secret-do-not-use-in-production';

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid configuration:\n${parsed.error.issues.map((i) => ` - ${i.message}`).join('\n')}`);
  }
  return {
    ...parsed.data,
    AI_PROVIDER: resolveAiProvider(parsed.data),
    FIELD_ENCRYPTION_KEY: parsed.data.FIELD_ENCRYPTION_KEY ?? DEV_FIELD_KEY,
    APP_SECRET: parsed.data.APP_SECRET ?? DEV_APP_SECRET,
  };
}
