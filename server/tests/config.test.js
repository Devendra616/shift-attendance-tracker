import { describe, it, expect } from 'vitest';
import { loadConfig } from '../src/config.js';

const baseEnv = {
  DATABASE_URL: 'postgres://user:pass@localhost:5432/attendance',
  SESSION_SECRET: 'test-secret',
  SMTP_HOST: 'smtp.office365.com',
  SMTP_FROM: 'devsingh@nmdc.co.in',
  APP_TIMEZONE: 'Asia/Kolkata',
};

describe('loadConfig', () => {
  it('throws naming DATABASE_URL when missing', () => {
    const { DATABASE_URL: _removed, ...env } = baseEnv;
    expect(() => loadConfig(env)).toThrow(/DATABASE_URL/);
  });

  it('throws naming SESSION_SECRET when missing', () => {
    const { SESSION_SECRET: _removed, ...env } = baseEnv;
    expect(() => loadConfig(env)).toThrow(/SESSION_SECRET/);
  });

  it('throws naming SMTP_HOST when missing', () => {
    const { SMTP_HOST: _removed, ...env } = baseEnv;
    expect(() => loadConfig(env)).toThrow(/SMTP_HOST/);
  });

  it('throws naming SMTP_FROM when missing', () => {
    const { SMTP_FROM: _removed, ...env } = baseEnv;
    expect(() => loadConfig(env)).toThrow(/SMTP_FROM/);
  });

  it('throws naming APP_TIMEZONE when missing', () => {
    const { APP_TIMEZONE: _removed, ...env } = baseEnv;
    expect(() => loadConfig(env)).toThrow(/APP_TIMEZONE/);
  });

  it('returns validated config when all required keys present', () => {
    const config = loadConfig(baseEnv);
    expect(config.DATABASE_URL).toBe(baseEnv.DATABASE_URL);
    expect(config.APP_TIMEZONE).toBe('Asia/Kolkata');
    expect(config.PORT).toBe(3000);
  });
});
