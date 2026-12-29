import type { ReactNode } from 'react';

// Open the existing login flow immediately on web and native; no separate onboarding screen.
export default function AppLaunchGate({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
