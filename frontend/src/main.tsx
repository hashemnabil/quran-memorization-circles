import React from 'react';
import ReactDOM from 'react-dom/client';
import { Capacitor } from '@capacitor/core';
import { BrowserRouter } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'react-hot-toast';
import App from './App';
import RecoverableErrorBoundary from '@/components/RecoverableErrorBoundary';
import OfflineStatus from './components/OfflineStatus';
import { ConfirmProvider } from '@/components/ui';
import { queryClient } from '@/lib/queryClient';
import { canonicalSiteRedirect } from '@/lib/app-links';
import './index.css';
import './styles/interface.css';
import './styles/premium.css';

const native = Capacitor.isNativePlatform();
const canonicalDestination = native ? null : canonicalSiteRedirect(new URL(window.location.href));
if (canonicalDestination) window.location.replace(canonicalDestination);

// Capacitor APKs ship the built web assets locally. Do not register the PWA
// service worker inside the native WebView: it can interfere with startup and
// plugin bridge injection. The browser build still uses the service worker.
if (!canonicalDestination && !native && import.meta.env.PROD && 'serviceWorker' in navigator) {
  let hasSeenController = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const shouldReload = hasSeenController;
    hasSeenController = true;
    if (!shouldReload) return;
    const key = 'qc.service-worker-reloaded';
    if (sessionStorage.getItem(key) === '1') return;
    sessionStorage.setItem(key, '1');
    window.location.reload();
  });
  window.setTimeout(() => sessionStorage.removeItem('qc.service-worker-reloaded'), 10000);
  const prepareOfflineShell = async () => {
    try {
      const registration = await navigator.serviceWorker.register('/service-worker.js', { updateViaCache: 'none' });
      await registration.update();
    } catch { /* Preserve the last complete shell and retry when connectivity returns. */ }
  };
  window.addEventListener('load', () => { void prepareOfflineShell(); });
  // Recover an interrupted first installation; no application data is downloaded here.
  window.addEventListener('online', () => { void prepareOfflineShell(); });
}

if (!canonicalDestination) ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <RecoverableErrorBoundary>
      <BrowserRouter>
        <ConfirmProvider>
          <OfflineStatus />
          <App />
          <Toaster
            position="top-center"
            toastOptions={{
              duration: 3500,
              style: {
                direction: 'rtl',
                fontFamily: 'Tajawal, Segoe UI, sans-serif',
                fontSize: '14px',
                borderRadius: '12px',
                background: 'var(--surface, #fff)',
                color: 'var(--ink, #1e293b)',
                boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
              },
              success: { iconTheme: { primary: '#1d7c55', secondary: '#fff' } },
              error: { iconTheme: { primary: '#dc2626', secondary: '#fff' } },
            }}
          />
        </ConfirmProvider>
      </BrowserRouter>
      </RecoverableErrorBoundary>
    </QueryClientProvider>
  </React.StrictMode>,
);

import './styles/mobile-social.css';
import './styles/school-tokens.css';
