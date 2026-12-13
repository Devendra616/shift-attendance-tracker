import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from './auth.jsx';

function homeForUser(user) {
  if (user.mustChangePassword) return '/change-password';
  if (user.role === 'timekeeper') return '/timekeeper';
  if (user.role === 'admin') return '/admin';
  if (user.role === 'management') return '/management';
  return '/unauthorized';
}

export function LoginPage() {
  const { login, verifyOtp } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challengeId, setChallengeId] = useState(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submitLogin(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const result = await login(email.trim(), password);
      if (result.otpRequired) setChallengeId(result.challengeId);
      else navigate(homeForUser(result.user), { replace: true });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitOtp(event) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const result = await verifyOtp(challengeId, code.trim());
      navigate(homeForUser(result.user), { replace: true });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="brand-mark" aria-hidden="true">SAT</div>
        <p className="eyebrow">Shift Attendance Tracker</p>
        <h1>{challengeId ? 'Verify your identity' : 'Welcome back'}</h1>
        <p className="muted">
          {challengeId
            ? 'Enter the one-time code sent to your email.'
            : 'Sign in with your work account to continue.'}
        </p>
        {error && <div className="form-error" role="alert">{error}</div>}
        {challengeId ? (
          <form onSubmit={submitOtp}>
            <label htmlFor="otp-code">One-time code</label>
            <input
              id="otp-code"
              autoComplete="one-time-code"
              inputMode="numeric"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              required
            />
            <button className="primary-button full-width" type="submit" disabled={busy}>
              {busy ? 'Verifying…' : 'Verify and sign in'}
            </button>
            <button
              className="text-button"
              type="button"
              onClick={() => { setChallengeId(null); setCode(''); setError(''); }}
              disabled={busy}
            >
              Back to sign in
            </button>
          </form>
        ) : (
          <form onSubmit={submitLogin}>
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              required
            />
            <button className="primary-button full-width" type="submit" disabled={busy}>
              {busy ? 'Signing in…' : 'Continue'}
            </button>
          </form>
        )}
      </section>
    </main>
  );
}

export function ChangePasswordPage() {
  const { changePassword, user, logout } = useAuth();
  const navigate = useNavigate();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError('The new passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await changePassword(currentPassword, newPassword);
      navigate(homeForUser({ ...user, mustChangePassword: false }), { replace: true });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    try {
      await logout();
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-card">
        <p className="eyebrow">Account security</p>
        <h1>Set a new password</h1>
        <p className="muted">Choose a new password before continuing.</p>
        {error && <div className="form-error" role="alert">{error}</div>}
        <form onSubmit={submit}>
          <label htmlFor="current-password">Current password</label>
          <input
            id="current-password"
            type="password"
            autoComplete="current-password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            required
          />
          <label htmlFor="new-password">New password</label>
          <input
            id="new-password"
            type="password"
            autoComplete="new-password"
            value={newPassword}
            onChange={(event) => setNewPassword(event.target.value)}
            minLength={6}
            required
          />
          <label htmlFor="confirm-password">Confirm new password</label>
          <input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            minLength={6}
            required
          />
          <button className="primary-button full-width" type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Update password'}
          </button>
        </form>
        <button className="text-button" type="button" onClick={signOut}>Sign out</button>
      </section>
    </main>
  );
}

export function UnauthorizedPage() {
  const { user, logout } = useAuth();
  const [error, setError] = useState('');
  async function signOut() {
    try {
      await logout();
    } catch (requestError) {
      setError(requestError.message);
    }
  }
  return (
    <main className="auth-page">
      <section className="auth-card">
        <p className="eyebrow">Access</p>
        <h1>No workspace available</h1>
        <p className="muted">
          {user?.role === 'timekeeper'
            ? 'This timekeeper account has no assigned attendance workspace.'
            : 'This workspace is for assigned timekeepers.'}
        </p>
        {error && <div className="form-error" role="alert">{error}</div>}
        <button className="primary-button full-width" type="button" onClick={signOut}>
          Sign out
        </button>
      </section>
    </main>
  );
}
