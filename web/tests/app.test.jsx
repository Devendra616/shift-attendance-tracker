import React from 'react';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App, homeFor } from '../src/App.jsx';

const auth = vi.hoisted(() => ({
  user: null,
  loading: false,
  authError: '',
  logout: vi.fn(),
}));

vi.mock('../src/auth.jsx', () => ({
  useAuth: () => auth,
}));

describe('route guards', () => {
  afterEach(cleanup);

  beforeEach(() => {
    window.history.replaceState({}, '', '/timekeeper');
    auth.user = null;
  });

  it('routes each authenticated role to its own workspace', () => {
    expect(homeFor({ role: 'admin', mustChangePassword: false })).toBe('/admin');
    expect(homeFor({ role: 'management', mustChangePassword: false })).toBe('/management');
    expect(homeFor({ role: 'timekeeper', mustChangePassword: false })).toBe('/timekeeper');
  });

  it('redirects unauthenticated timekeeper routes to login', async () => {
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Welcome back' })).toBeInTheDocument();
  });

  it('blocks authenticated users with a different role from timekeeper routes', async () => {
    auth.user = { role: 'management', mustChangePassword: false, email: 'manager@example.test' };
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'No workspace available' })).toBeInTheDocument();
  });

  it('forces a password change before opening the timekeeper workspace', async () => {
    auth.user = { role: 'timekeeper', mustChangePassword: true, email: 'keeper@example.test' };
    render(<App />);
    expect(await screen.findByRole('heading', { name: 'Set a new password' })).toBeInTheDocument();
  });
});
