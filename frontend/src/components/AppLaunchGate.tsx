import { useState, type ReactNode } from 'react';
import FirstUseOnboarding from './FirstUseOnboarding';

export default function AppLaunchGate({ children }: { children: ReactNode }) {
  const [onboardingDone, setOnboardingDone] = useState(() => {
    try { return localStorage.getItem('qc.onboarding.completed') === '1'; }
    catch { return false; }
  });

  // The privacy-policy link must work on a fresh browser or device.
  if (!onboardingDone && window.location.pathname !== '/privacy') {
    return <FirstUseOnboarding onComplete={() => setOnboardingDone(true)} />;
  }
  return <>{children}</>;
}
