import { z } from 'zod';

const configSchema = z.object({
  DATABASE_URL: z.string().min(1),
  SESSION_SECRET: z.string().min(1),
  SMTP_HOST: z.string().min(1),
  SMTP_FROM: z.string().min(1),
  APP_TIMEZONE: z.string().min(1).default('Asia/Kolkata'),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  OTP_REMEMBER_HOURS: z.coerce.number().positive().default(12),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().optional(),
  PORT: z.coerce.number().int().positive().default(3000),
  NODE_ENV: z.string().default('development'),
});

/**
 * @param {Record<string, string | undefined>} env
 * @returns {z.infer<typeof configSchema>}
 */
export function loadConfig(env) {
  const required = [
    'DATABASE_URL',
    'SESSION_SECRET',
    'SMTP_HOST',
    'SMTP_FROM',
    'APP_TIMEZONE',
  ];

  for (const key of required) {
    const value = env[key];
    if (value === undefined || value === '') {
      throw new Error(`Missing required configuration: ${key}`);
    }
  }

  const parsed = configSchema.safeParse({
    DATABASE_URL: env.DATABASE_URL,
    SESSION_SECRET: env.SESSION_SECRET,
    SMTP_HOST: env.SMTP_HOST,
    SMTP_FROM: env.SMTP_FROM,
    APP_TIMEZONE: env.APP_TIMEZONE || 'Asia/Kolkata',
    SMTP_PORT: env.SMTP_PORT,
    SMTP_USER: env.SMTP_USER,
    SMTP_PASS: env.SMTP_PASS,
    OTP_REMEMBER_HOURS: env.OTP_REMEMBER_HOURS,
    BOOTSTRAP_ADMIN_PASSWORD: env.BOOTSTRAP_ADMIN_PASSWORD,
    PORT: env.PORT,
    NODE_ENV: env.NODE_ENV,
  });

  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new Error(`Invalid configuration: ${first.path.join('.')}: ${first.message}`);
  }

  return parsed.data;
}
