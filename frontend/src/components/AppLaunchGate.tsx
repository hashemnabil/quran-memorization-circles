import { useState, type ReactNode } from 'react';
import { Capacitor } from '@capacitor/core';
import FirstUseOnboarding from './FirstUseOnboarding';

export default function AppLaunchGate({ children }: { children: ReactNode }) {
  const [onboardingDone, setOnboardingDone] = useState(() => {
    try { return localStorage.getItem('qc.onboarding.completed') === '1'; }
    catch { return false; }
  });

  // Keep the public website homepage immediately accessible to search engines and visitors.
  // Native app onboarding remains unchanged, as do the existing privacy-page exception.
  const publicWebsiteHome = window.location.pathname === '/' && !Capacitor.isNativePlatform();
  if (!onboardingDone && !publicWebsiteHome && window.location.pathname !== '/privacy') {
    return <FirstUseOnboarding onComplete={() => setOnboardingDone(true)} />;
  }
  return <>{children}</>;
}
