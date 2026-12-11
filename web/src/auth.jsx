import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, setCsrfToken } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState('');

  const acceptSession = useCallback((session) => {
    setCsrfToken(session.csrfToken);
    setUser(session.user);
    setAuthError('');
  }, []);

  useEffect(() => {
    let active = true;
    api('/api/auth/me')
      .then((session) => {
        if (active) acceptSession(session);
      })
      .catch((error) => {
        if (!active) return;
        if (error.status !== 401) setAuthError(error.message);
        setCsrfToken(null);
        setUser(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [acceptSession]);

  const login = useCallback(async (email, password) => {
    const result = await api('/api/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    if (!result.otpRequired) acceptSession(result);
    return result;
  }, [acceptSession]);

  const verifyOtp = useCallback(async (challengeId, code) => {
    const result = await api('/api/auth/verify-otp', {
      method: 'POST',
      body: { challengeId, code },
    });
    acceptSession(result);
    return result;
  }, [acceptSession]);

  const changePassword = useCallback(async (currentPassword, newPassword) => {
    await api('/api/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword },
    });
    setUser((current) => current ? { ...current, mustChangePassword: false } : current);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } finally {
      setCsrfToken(null);
      setUser(null);
    }
  }, []);

  const value = useMemo(() => ({
    user,
    loading,
    authError,
    login,
    verifyOtp,
    changePassword,
    logout,
  }), [user, loading, authError, login, verifyOtp, changePassword, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
