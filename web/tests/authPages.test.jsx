import React from 'react';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LoginPage, ChangePasswordPage } from '../src/AuthPages.jsx';

const auth = vi.hoisted(() => ({
  login: vi.fn(),
  verifyOtp: vi.fn(),
  changePassword: vi.fn(),
  logout: vi.fn(),
  user: { role: 'timekeeper', mustChangePassword: true },
}));

vi.mock('../src/auth.jsx', () => ({
  useAuth: () => auth,
}));

describe('authentication pages', () => {
  afterEach(cleanup);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('completes login and the OTP challenge', async () => {
    auth.login.mockResolvedValue({ otpRequired: true, challengeId: 17 });
    auth.verifyOtp.mockResolvedValue({
      user: { role: 'timekeeper', mustChangePassword: false },
    });

    render(<MemoryRouter><LoginPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'tk@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    await screen.findByLabelText('One-time code');
    fireEvent.change(screen.getByLabelText('One-time code'), { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));

    await waitFor(() => {
      expect(auth.login).toHaveBeenCalledWith('tk@example.test', 'secret');
      expect(auth.verifyOtp).toHaveBeenCalledWith(17, '123456');
    });
  });

  it('opens the admin workspace after admin login', async () => {
    auth.login.mockResolvedValue({
      otpRequired: false,
      user: { role: 'admin', mustChangePassword: false },
    });

    render(
      <MemoryRouter initialEntries={['/login']}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/admin" element={<h1>Admin workspace</h1>} />
        </Routes>
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'admin@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));

    expect(await screen.findByRole('heading', { name: 'Admin workspace' })).toBeInTheDocument();
  });

  it('rejects mismatched new passwords before making a request', async () => {
    render(<MemoryRouter><ChangePasswordPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'oldpass' } });
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'newpass' } });
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'different' } });
    fireEvent.click(screen.getByRole('button', { name: 'Update password' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('The new passwords do not match.');
    expect(auth.changePassword).not.toHaveBeenCalled();
  });
});
