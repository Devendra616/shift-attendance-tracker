import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, apiBlob, setCsrfToken } from '../src/api.js';

describe('api client', () => {
  beforeEach(() => {
    setCsrfToken('csrf-test-token');
    vi.stubGlobal('fetch', vi.fn());
  });

  it('sends cookies, JSON, and the CSRF token for state-changing requests', async () => {
    fetch.mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true }),
    });

    await api('/api/rollcall/draft', {
      method: 'PUT',
      body: { sectionId: 7 },
    });

    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe('/api/rollcall/draft');
    expect(options.credentials).toBe('include');
    expect(options.headers.get('content-type')).toBe('application/json');
    expect(options.headers.get('x-csrf-token')).toBe('csrf-test-token');
    expect(JSON.parse(options.body)).toEqual({ sectionId: 7 });
  });

  it('does not send a CSRF header for safe requests', async () => {
    fetch.mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ user: { role: 'timekeeper' } }),
    });

    await api('/api/auth/me');

    expect(fetch.mock.calls[0][1].headers.has('x-csrf-token')).toBe(false);
  });

  it('preserves API error status and message', async () => {
    fetch.mockResolvedValue({
      ok: false,
      status: 403,
      text: async () => JSON.stringify({ error: 'Forbidden' }),
    });

    await expect(api('/api/rollcall')).rejects.toMatchObject({
      message: 'Forbidden',
      status: 403,
      data: { error: 'Forbidden' },
    });
  });

  it('returns authenticated binary responses and parses export errors', async () => {
    const file = new Blob(['workbook']);
    fetch.mockResolvedValueOnce({
      ok: true,
      blob: async () => file,
    });
    await expect(apiBlob('/api/reports/strength.xlsx')).resolves.toBe(file);
    expect(fetch.mock.calls[0][1].credentials).toBe('include');

    fetch.mockResolvedValueOnce({
      ok: false,
      status: 403,
      text: async () => JSON.stringify({ error: 'Forbidden' }),
    });
    await expect(apiBlob('/api/reports/strength.xlsx')).rejects.toMatchObject({
      message: 'Forbidden',
      status: 403,
    });
  });
});
