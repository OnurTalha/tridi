import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { AuthProvider, useAuth } from './lib/auth.tsx';
import { ToastProvider } from './lib/toast.tsx';
import { LangBoundary, LanguageProvider } from './lib/i18n.tsx';
import { KindPage } from './components/KindChoice.tsx';
import { Layout } from './components/Layout.tsx';
import { AuthPage } from './pages/AuthPage.tsx';
import { LandingPage } from './pages/LandingPage.tsx';
import { HomePage } from './pages/HomePage.tsx';
import { NewPrintPage } from './pages/NewPrintPage.tsx';
import { MyPrintsPage } from './pages/MyPrintsPage.tsx';
import { PrintersPage } from './pages/PrintersPage.tsx';
import { FilamentsPage } from './pages/FilamentsPage.tsx';
import { QueuePage } from './pages/QueuePage.tsx';
import { SettingsPage } from './pages/SettingsPage.tsx';
import { AccountPage } from './pages/AccountPage.tsx';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles.css';

function AppRoutes() {
  const { me } = useAuth();
  const location = useLocation();

  if (!me.user) {
    return (
      <Routes>
        {/* Before the site owner's account exists, there's only setup to show. */}
        <Route index element={me.needsSetup ? <Navigate to="/login" replace /> : <LandingPage />} />
        <Route path="/register" element={<AuthPage mode="register" />} />
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="*" element={<Navigate to="/login" replace state={{ from: location.pathname + location.search + location.hash }} />} />
      </Routes>
    );
  }

  const { kind, role } = me.user;
  if (!kind) return <KindPage />;

  const from = (location.state as { from?: string } | null)?.from;
  return (
    <Routes>
      <Route path="/login" element={<Navigate to={from ?? '/'} replace />} />
      <Route path="/register" element={<Navigate to="/" replace />} />
      <Route element={<Layout />}>
        <Route index element={<HomePage />} />
        <Route path="new" element={<NewPrintPage />} />
        <Route path="prints" element={<MyPrintsPage />} />
        <Route path="printers" element={<PrintersPage />} />
        <Route path="filament" element={<FilamentsPage />} />
        <Route path="account" element={<AccountPage />} />
        {kind === 'maker' && <Route path="queue" element={<QueuePage />} />}
        {(kind === 'maker' || role === 'admin') && <Route path="settings" element={<SettingsPage />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <LanguageProvider>
        <ToastProvider>
          <AuthProvider>
            <LangBoundary>
              <AppRoutes />
            </LangBoundary>
          </AuthProvider>
        </ToastProvider>
      </LanguageProvider>
    </BrowserRouter>
  </StrictMode>,
);
