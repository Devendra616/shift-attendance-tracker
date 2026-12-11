import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import { ChangePasswordPage, LoginPage, UnauthorizedPage } from './AuthPages.jsx';
import { TimekeeperPage } from './TimekeeperPage.jsx';
import { AdminPage } from './AdminPage.jsx';
import { ManagementPage } from './ManagementPage.jsx';

function homeFor(user) {
  if (!user) return '/login';
  if (user.mustChangePassword) return '/change-password';
  if (user.role === 'timekeeper') return '/timekeeper';
  if (user.role === 'admin') return '/admin';
  if (user.role === 'management') return '/management';
  return '/unauthorized';
}

function AuthRequired({ children, role, passwordPage = false }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) return <div className="page-loading" role="status">Loading session…</div>;
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  if (passwordPage) {
    if (!user.mustChangePassword) return <Navigate to={homeFor(user)} replace />;
    return children;
  }
  if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
  if (role && user.role !== role) return <Navigate to="/unauthorized" replace />;
  return children;
}

function LoginRoute() {
  const { user, loading } = useAuth();
  if (loading) return <div className="page-loading" role="status">Loading session…</div>;
  if (user) return <Navigate to={homeFor(user)} replace />;
  return <LoginPage />;
}

function HomeRoute() {
  const { user, loading } = useAuth();
  if (loading) return <div className="page-loading" role="status">Loading session…</div>;
  return <Navigate to={homeFor(user)} replace />;
}

function AppRoutes() {
  const { authError } = useAuth();
  return (
    <>
      {authError && <div className="global-error" role="alert">{authError}</div>}
      <Routes>
        <Route path="/login" element={<LoginRoute />} />
        <Route
          path="/change-password"
          element={<AuthRequired passwordPage><ChangePasswordPage /></AuthRequired>}
        />
        <Route
          path="/timekeeper"
          element={<AuthRequired role="timekeeper"><TimekeeperPage /></AuthRequired>}
        />
        <Route
          path="/admin"
          element={<AuthRequired role="admin"><AdminPage /></AuthRequired>}
        />
        <Route
          path="/management"
          element={<AuthRequired role="management"><ManagementPage /></AuthRequired>}
        />
        <Route
          path="/unauthorized"
          element={<AuthRequired><UnauthorizedPage /></AuthRequired>}
        />
        <Route path="*" element={<HomeRoute />} />
      </Routes>
    </>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AppRoutes />
    </BrowserRouter>
  );
}

export { homeFor };
