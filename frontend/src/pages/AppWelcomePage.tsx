import { Navigate, useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/store/auth';
import FirstUseOnboarding from '@/components/FirstUseOnboarding';

/** The app's public landing screen. Authentication is entered only after the user chooses it. */
export default function AppWelcomePage() {
  const navigate = useNavigate();
  const user = useAuthStore(state => state.user);
  if (user) return <Navigate to="/app" replace />;
  return <FirstUseOnboarding
    showLogin
    onLogin={() => navigate('/login')}
    onComplete={() => navigate('/login')}
  />;
}
