import { useSchoolIdentity } from '@/school/useSchoolIdentity';
import '@/styles/school-login.css';
import { schoolLoginPhoto, schoolLoginPhotoCompact, schoolLoginPhotoFallback, schoolPhotoCompactMedia } from '@/config/school-photos';
import { flushSync } from 'react-dom';
import axios from 'axios';
import PasswordRequestModal from '@/components/PasswordRequestModal';
import React, { FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { api, apiError } from '@/lib/api';
import { useAuthStore } from '@/store/auth';
import { Button, Input, Modal, Textarea } from '@/components/ui';
import { IconAlert, IconChevronLeft, IconEye, IconHeart, IconInfo, IconLifeBuoy, IconUser } from '@/components/ui/Icons';
import { phoneError, PHONE_HINT } from '@/lib/validation';
import type { AuthUser, SchoolSettings } from '@/types';
import { savePendingSupport } from '@/lib/offline/pendingSupport';
import { BRANDING_CACHE_KEY, DEFAULT_SCHOOL_LOGO, SCHOOL_DISPLAY_LOGO } from '@/config/branding';
import { appLock } from '@/lib/local-lock';

const DONATION_CACHE_KEY = 'qc.publicDonationInfo';

export default function LoginPage() {
  const navigate = useNavigate();
  const { logo } = useSchoolIdentity();
  const [background, setBackground] = useState<'webp' | 'jpeg' | 'unavailable'>('webp');
  const location = useLocation();
  const [passwordRequestOpen, setPasswordRequestOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(() => new URLSearchParams(window.location.search).get('support') === '1');
  const activeUser = useAuthStore((state) => state.user);
  const authStatus = useAuthStore((state) => state.status);

  const { data: settings } = useQuery({
    queryKey: ['settings', 'public'],
    queryFn: async () => (await api.get<SchoolSettings>('/settings/public')).data,
    staleTime: 10 * 60 * 1000,
  });
  useEffect(() => {
    if (!settings?.name?.trim()) return;
    try { localStorage.setItem(BRANDING_CACHE_KEY, JSON.stringify({ name: settings.name, logoUrl: settings.logoUrl || DEFAULT_SCHOOL_LOGO })); } catch { /* Branding is optional when device storage is full. */ }
  }, [settings?.name, settings?.logoUrl]);
  useEffect(() => {
    if (!settings) return;
    const donationInfo = Object.fromEntries(['donationsEnabled', 'donationTitle', 'donationDescription', 'donationGoalAmount', 'donationRaisedAmount', 'donationCurrency', 'donationMethod', 'donationLink', 'donationBankPalestine', 'donationIslamicBank', 'donationJawwal', 'donationPalPay'].map(key => [key, (settings as any)[key]]));
    try { localStorage.setItem(DONATION_CACHE_KEY, JSON.stringify(donationInfo)); } catch { /* Public details are optional if storage is full. */ }
  }, [settings]);

  const onAuthenticated = (user: AuthUser) => {
    toast.success(`أهلاً بك، ${user.fullName}`);
    const from=(location.state as {from?:{pathname?:string;search?:string}}|null)?.from;
    navigate(from?.pathname ? `${from.pathname}${from.search || ''}` : '/app', { replace: true });
  };

  return (
    <main className="school-login" dir="rtl">
      {background !== 'unavailable' && <picture key={background} className="school-login-visual" aria-hidden="true">
        {background === 'webp' && <>
          <source type="image/webp" media={schoolPhotoCompactMedia} srcSet={schoolLoginPhotoCompact} />
          <source type="image/webp" srcSet={schoolLoginPhoto} />
        </>}
        <img className="school-login-photo" src={schoolLoginPhotoFallback} fetchPriority="high" decoding="async" alt=""
          onLoad={event => { event.currentTarget.dataset.loaded = 'true'; }}
          onError={() => setBackground(background === 'webp' ? 'jpeg' : 'unavailable')} />
      </picture>}
      <div className="school-login-shell">
        <header className="school-login-brand">
          <img src={logo} fetchPriority="high" onError={event => { if (!event.currentTarget.src.endsWith(SCHOOL_DISPLAY_LOGO)) event.currentTarget.src = SCHOOL_DISPLAY_LOGO; }} alt="شعار المدرسة" width={120} height={120} />
          <h1>مدرسة عبدالله بن عمر</h1>
          <p>رحلتك مع القرآن.. خطوة كل يوم</p>
        </header>
        <section className="school-login-content" aria-label="تسجيل الدخول">
          <h2 className="school-login-title"><IconUser size={20} aria-hidden="true" /> تسجيل الدخول</h2>
          {authStatus === 'authenticated' && activeUser
            ? <AuthenticatedSessionStep user={activeUser} onContinue={() => navigate('/app', { replace: true })} />
            : <CredentialsStep onAuthenticated={onAuthenticated} />}
          <button type="button" className="school-login-reset" onClick={() => setPasswordRequestOpen(true)}>طلب تغيير كلمة المرور</button>
        </section>
        <div className="school-login-ornament" aria-hidden="true"><span /></div>
        <nav className="school-login-links" aria-label="روابط المدرسة">
          <button type="button" onClick={() => setSupportOpen(true)}><IconLifeBuoy size={20} aria-hidden="true" /> الدعم الفني</button>
          <Link to="/contribute"><IconHeart size={20} aria-hidden="true" /> المساهمة</Link>
          <Link to="/about"><IconInfo size={20} aria-hidden="true" /> عن التطبيق</Link>
        </nav>
      </div>
      <SupportModal open={supportOpen} onClose={() => setSupportOpen(false)} />
      {passwordRequestOpen && <PasswordRequestModal open onClose={() => setPasswordRequestOpen(false)} />}
    </main>
  );
}

function AuthenticatedSessionStep({ user, onContinue }: { user: AuthUser; onContinue: () => void }) {
  const logout = useAuthStore((state) => state.logout);
  const [switching, setSwitching] = useState(false);
  const [pin, setPin] = useState('');
  const [hasPin, setHasPin] = useState<boolean | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { void appLock.read(user.id).then(record => setHasPin(!!record)).catch(() => setHasPin(false)); }, [user.id]);
  const continueWithPin = async () => {
    if (!hasPin) return onContinue();
    setBusy(true); setError('');
    try { await appLock.verify(user.id, pin); onContinue(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'رمز التحقق غير صحيح'); }
    finally { setBusy(false); }
  };
  return (
    <div className="school-login-session" role="status">
      <p className="school-login-session-label">أنت مسجل الدخول باسم</p>
      <strong className="school-login-session-username" dir="ltr">{user.username}</strong>
      {hasPin ? <>
        <label className="school-login-session-label" htmlFor="saved-app-pin">رمز التحقق الذي اخترته</label>
        <input id="saved-app-pin" className="input" inputMode="numeric" type="password" autoComplete="one-time-code" value={pin}
          onChange={event => { setPin(event.target.value.replace(/\D/g, '').slice(0, 8)); setError(''); }} maxLength={8} dir="ltr" />
        {error && <p className="school-login-error" role="alert">{error}</p>}
      </> : <p className="school-login-session-hint">يمكنك متابعة العمل من لوحة التحكم.</p>}
      <Button type="button" onClick={() => void continueWithPin()} loading={busy} className="school-login-action school-login-submit">
        {hasPin ? 'فتح التطبيق' : 'الدخول إلى لوحة التحكم'}
      </Button>
      <button type="button" className="school-login-edit" disabled={switching}
        onClick={async () => { setSwitching(true); try { await logout(); } finally { setSwitching(false); } }}>
        تسجيل الدخول بحساب آخر
      </button>
    </div>
  );
}

function CredentialsStep({ onAuthenticated }: { onAuthenticated: (user: AuthUser) => void }) {
  const login = useAuthStore((s) => s.login);
  const [rememberUsername, setRememberUsername] = useState(() => {
    try { return localStorage.getItem('qc.rememberUsername') !== '0'; } catch { return true; }
  });
  const savedUsername = (() => { try { return localStorage.getItem('qc.savedUsername') || ''; } catch { return ''; } })();
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const loginInFlight = useRef(false);
  const [step, setStep] = useState<'username' | 'password'>('username');
  const [displayUsername, setDisplayUsername] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<{ field?: 'username' | 'password'; message: string }>();
  const [loading, setLoading] = useState(false);

  const loginWithFields = async () => {
    if (step !== 'password' || loginInFlight.current || !usernameRef.current || !passwordRef.current) return;
    const normalizedUsername = usernameRef.current.value.trim().toLowerCase();
    const password = passwordRef.current.value;
    if (!normalizedUsername) {
      flushSync(() => setStep('username'));
      setError({ field: 'username', message: 'أدخل اسم المستخدم أولًا' });
      usernameRef.current.focus();
      return;
    }
    if (!password) {
      setError({ field: 'password', message: 'أدخل كلمة المرور' });
      passwordRef.current.focus();
      return;
    }

    loginInFlight.current = true;
    setError(undefined);
    setLoading(true);
    try {
      const user = await login(normalizedUsername, password);
      try {
        localStorage.setItem('qc.rememberUsername', rememberUsername ? '1' : '0');
        if (rememberUsername) localStorage.setItem('qc.savedUsername', normalizedUsername);
        else localStorage.removeItem('qc.savedUsername');
      } catch { /* Username storage is optional. */ }
      onAuthenticated(user);
    } catch (err) {
      setError({ message: apiError(err, 'تعذر تسجيل الدخول') });
    } finally {
      loginInFlight.current = false;
      setLoading(false);
    }
  };

  const updateRememberUsername = (checked: boolean) => {
    setRememberUsername(checked);
    try {
      localStorage.setItem('qc.rememberUsername', checked ? '1' : '0');
      if (!checked) localStorage.removeItem('qc.savedUsername');
    } catch { /* Username storage is optional. */ }
  };

  const showUsername = () => {
    setError(undefined);
    flushSync(() => setStep('username'));
    usernameRef.current?.focus();
  };

  const advance = () => {
    const username = usernameRef.current?.value.trim();
    if (!username) {
      setError({ field: 'username', message: 'أدخل اسم المستخدم أولًا' });
      usernameRef.current?.focus();
      return;
    }
    setError(undefined);
    setDisplayUsername(username);
    flushSync(() => setStep('password'));
    passwordRef.current?.focus();
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (step === 'username' || document.activeElement === usernameRef.current) {
      advance();
      return;
    }
    // Password managers and WebViews can submit the form after autofill.
    // Only the explicit password-stage button may authenticate.
  };

  const keyAction = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Next')) return;
    event.preventDefault();
    if (!event.repeat && event.currentTarget === usernameRef.current && step === 'username') advance();
  };

  return (
    <form onSubmit={submit} className="school-login-form" noValidate aria-busy={loading}>
      <div className="school-login-step">
        {step === 'username'
          ? <label htmlFor="video-login-username">اسم المستخدم</label>
          : <div className="school-login-identity">
            <label htmlFor="video-login-password">كلمة المرور</label>
            <button type="button" className="school-login-edit" onClick={showUsername} disabled={loading} aria-label="تعديل اسم المستخدم">
              <bdi>{displayUsername}</bdi><span>تعديل</span>
            </button>
          </div>}
        <div className="school-login-entry">
          <input id="video-login-username" ref={usernameRef} className="input" type="text"
            hidden={step !== 'username'} autoComplete="username" autoCapitalize="none" spellCheck={false} enterKeyHint="next" dir="ltr"
            defaultValue={savedUsername} onChange={() => setError(undefined)} onKeyDown={keyAction}
            aria-invalid={error?.field === 'username'} aria-describedby={error?.field === 'username' ? 'login-error' : undefined} />
          <input id="video-login-password" ref={passwordRef} className="input" type={showPassword ? 'text' : 'password'}
            hidden={step !== 'password'} autoComplete="current-password" enterKeyHint="done" dir="ltr"
            onChange={() => setError(undefined)} onKeyDown={keyAction}
            aria-invalid={error?.field === 'password'} aria-describedby={error?.field === 'password' ? 'login-error' : undefined} />
          {step === 'password' && <button type="button" className="school-login-reveal"
            aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'} aria-pressed={showPassword}
            onClick={() => { setShowPassword(value => !value); passwordRef.current?.focus(); }}><IconEye size={19} /></button>}
        </div>
      </div>
      {error?.field && <p id="login-error" className="school-login-error" role="alert">{error.message}</p>}
      {error && !error.field && <Alert>{error.message}</Alert>}
      <Button type="button" onClick={() => { if (step === 'username') advance(); else void loginWithFields(); }} className="school-login-action school-login-submit" loading={loading}
        aria-label={step === 'username' ? 'التالي: كلمة المرور' : 'دخول'}>
        {step === 'username' ? 'التالي' : 'تسجيل الدخول'}
      </Button>
      <label className="school-login-remember">
        <input type="checkbox" aria-label="تذكير" checked={rememberUsername} disabled={loading} onChange={event => updateRememberUsername(event.target.checked)} />
        تذكر
      </label>
    </form>
  );
}

function Alert({ children }: { children: React.ReactNode }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-100 bg-red-50 px-3.5 py-3 text-sm text-red-700">
      <IconAlert size={18} className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </div>
  );
}

function SupportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const empty = { contactName: '', contactPhone: '', contactEmail: '', subject: '', description: '' };
  const [form, setForm] = useState(empty);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [ticketNumber, setTicketNumber] = useState<number | null>(null);

  const set = (key: keyof typeof empty, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => (e[key] ? { ...e, [key]: '' } : e));
  };

  const close = () => { setForm(empty); setErrors({}); setTicketNumber(null); onClose(); };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!form.contactName.trim()) next.contactName = 'الاسم مطلوب';
    if (!form.subject.trim()) next.subject = 'الموضوع مطلوب';
    if (!form.description.trim()) next.description = 'وصف المشكلة مطلوب';
    const phoneErr = phoneError(form.contactPhone);
    if (phoneErr) next.contactPhone = phoneErr;
    if (!form.contactPhone.trim() && !form.contactEmail.trim()) {
      next.contactPhone = 'أدخل جوالاً أو بريداً إلكترونياً للتواصل معك';
    }
    setErrors(next);
    if (Object.keys(next).length) return;

    setLoading(true);
    try {
      // If offline, save locally and inform the user.
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const saved = await savePendingSupport({
          contactName: form.contactName.trim(),
          contactPhone: form.contactPhone.trim() || undefined,
          contactEmail: form.contactEmail.trim() || undefined,
          subject: form.subject.trim(),
          description: form.description.trim(),
        });
        toast.success('تم حفظ طلب الدعم على هذا الجهاز وسيُرسل عند عودة الاتصال');
        setTicketNumber(null);
        setLoading(false);
        return;
      }

      const { data } = await api.post('/support/public', {
        contactName: form.contactName.trim(),
        contactPhone: form.contactPhone.trim() || undefined,
        contactEmail: form.contactEmail.trim() || undefined,
        subject: form.subject.trim(),
        description: form.description.trim(),
      });
      setTicketNumber(data.number);
    } catch (err) {
      // Network failure: save locally as fallback.
      const isNetworkFailure = !navigator.onLine || (axios.isAxiosError(err) && !err.response);
      if (isNetworkFailure) {
        try {
          const saved = await savePendingSupport({
            contactName: form.contactName.trim(),
            contactPhone: form.contactPhone.trim() || undefined,
            contactEmail: form.contactEmail.trim() || undefined,
            subject: form.subject.trim(),
            description: form.description.trim(),
          });
          toast.success('تعذر الإرسال؛ تم حفظ طلب الدعم محلياً وسيُرسل عند العودة');
          setLoading(false);
          return;
        } catch {
          setErrors({ form: 'تعذر حفظ الطلب محلياً' });
        }
      }
      setErrors({ form: apiError(err, 'تعذر إرسال الطلب') });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal open={open} onClose={close} title="التواصل مع الدعم الفني" size="md">
      {ticketNumber ? (
        <div className="py-4 text-center">
          <p className="text-base font-bold text-slate-800">تم استلام طلبك</p>
          <p className="mt-2 text-sm text-slate-600">رقم الطلب: <span className="numeric font-bold text-primary-700">#{ticketNumber}</span></p>
          <p className="mt-1 text-sm text-slate-500">سيتم التواصل معك في أقرب وقت بإذن الله.</p>
          <Button className="mt-5" onClick={close}>إغلاق</Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          {errors.form && <Alert>{errors.form}</Alert>}
          <p className="text-sm text-slate-500">إذا تعذّر عليك تسجيل الدخول، أرسل لنا المشكلة وسنتواصل معك.</p>

          <Input label="الاسم" value={form.contactName} onChange={(e) => set('contactName', e.target.value)} error={errors.contactName} required />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label="رقم الجوال" value={form.contactPhone} onChange={(e) => set('contactPhone', e.target.value)} error={errors.contactPhone} hint={PHONE_HINT} dir="ltr" />
            <Input label="البريد الإلكتروني" type="email" value={form.contactEmail} onChange={(e) => set('contactEmail', e.target.value)} error={errors.contactEmail} dir="ltr" />
          </div>
          <Input label="الموضوع" value={form.subject} onChange={(e) => set('subject', e.target.value)} error={errors.subject} placeholder="مثال: نسيت كلمة المرور" required />
          <Textarea label="وصف المشكلة" rows={4} value={form.description} onChange={(e) => set('description', e.target.value)} error={errors.description} required />

          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="ghost" onClick={close}>إلغاء</Button>
            <Button type="submit" loading={loading}>إرسال الطلب</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
