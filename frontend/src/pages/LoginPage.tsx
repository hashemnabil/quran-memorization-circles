import '@/styles/school-login.css';
import ThemeSelect from '@/components/ThemeSelect';
import axios from 'axios';
import PasswordRequestModal from '@/components/PasswordRequestModal';
import React, { FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { api, apiError } from '@/lib/api';
import { useAuthStore } from '@/store/auth';
import { Button, Input, Modal, Textarea } from '@/components/ui';
import { IconAlert, IconEye, IconLifeBuoy } from '@/components/ui/Icons';
import { phoneError, PHONE_HINT } from '@/lib/validation';
import type { AuthUser, SchoolSettings } from '@/types';
import { savePendingSupport } from '@/lib/offline/pendingSupport';
import { BRANDING_CACHE_KEY, DEFAULT_SCHOOL_NAME, DEFAULT_SCHOOL_LOGO, cachedSchoolBranding, schoolName } from '@/config/branding';

const DONATION_CACHE_KEY = 'qc.publicDonationInfo';

export default function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [cachedBranding] = useState(cachedSchoolBranding);
  const [passwordRequestOpen, setPasswordRequestOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(() => new URLSearchParams(window.location.search).get('support') === '1');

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
    navigate(from?.pathname ? `${from.pathname}${from.search || ''}` : '/', { replace: true });
  };

  return (
    <main className="school-login" dir="rtl">
      <div className="school-login-shell">
        <header className="school-login-brand">
          <img src={settings?.logoUrl || cachedBranding.logoUrl || DEFAULT_SCHOOL_LOGO} alt="شعار المدرسة" width={96} height={96}
            onError={event => { if (!event.currentTarget.src.endsWith(DEFAULT_SCHOOL_LOGO)) event.currentTarget.src = DEFAULT_SCHOOL_LOGO; }} />
          <h1>{schoolName(settings?.name || cachedBranding.name || DEFAULT_SCHOOL_NAME)}</h1>
          <p>رحلتك مع القرآن.. خطوة كل يوم</p>
        </header>
        <section className="school-login-content" aria-label="تسجيل الدخول">
          <CredentialsStep onAuthenticated={onAuthenticated} />
          <button type="button" className="school-login-reset" onClick={() => setPasswordRequestOpen(true)}>طلب تغيير كلمة المرور</button>
          <nav className="school-login-links" aria-label="روابط المدرسة">
            <button type="button" onClick={() => setSupportOpen(true)}><IconLifeBuoy size={17} /> الدعم الفني</button>
            <Link to="/about">عن البرنامج</Link>
            <Link to="/contribute">المساهمة والتبرع</Link>
          </nav>
          <ThemeSelect />
        </section>
      </div>
      <SupportModal open={supportOpen} onClose={() => setSupportOpen(false)} />
      {passwordRequestOpen && <PasswordRequestModal open onClose={() => setPasswordRequestOpen(false)} />}
    </main>
  );
}

function CredentialsStep({ onAuthenticated }: { onAuthenticated: (user: AuthUser) => void }) {
  const login = useAuthStore((s) => s.login);
  const [rememberUsername, setRememberUsername] = useState(() => {
    try { return localStorage.getItem('qc.rememberUsername') !== '0'; } catch { return true; }
  });
  const usernameRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const loginInFlight = useRef(false);
  const explicitSubmit = useRef(false);
  const [savedUsername] = useState(() => {
    try { return localStorage.getItem('qc.savedUsername') || ''; } catch { return ''; }
  });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<{ field?: 'username' | 'password'; message: string }>();
  const [loading, setLoading] = useState(false);

  const loginWithFields = async () => {
    if (loginInFlight.current || !usernameRef.current || !passwordRef.current) return;
    const normalizedUsername = usernameRef.current.value.trim().toLowerCase();
    const password = passwordRef.current.value;
    if (!normalizedUsername) {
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
        if (rememberUsername) localStorage.setItem('qc.savedUsername', normalizedUsername);
        else localStorage.removeItem('qc.savedUsername');
        localStorage.setItem('qc.rememberUsername', rememberUsername ? '1' : '0');
      } catch { /* Username storage is optional. */ }
      onAuthenticated(user);
    } catch (err) {
      setError({ message: apiError(err, 'تعذر تسجيل الدخول') });
    } finally {
      loginInFlight.current = false;
      setLoading(false);
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const clicked = explicitSubmit.current;
    explicitSubmit.current = false;
    if (!clicked && document.activeElement === usernameRef.current) {
      passwordRef.current?.focus();
      return;
    }
    void loginWithFields();
  };

  return (
    <form onSubmit={submit} className="school-login-form" noValidate aria-busy={loading}>
      <h2>تسجيل الدخول</h2>
      <div className="school-login-field">
        <label htmlFor="video-login-username">اسم المستخدم</label>
        <input id="video-login-username" ref={usernameRef} className="input" type="text"
          autoComplete="username" autoCapitalize="none" spellCheck={false} enterKeyHint="next" dir="ltr"
          defaultValue={savedUsername} onChange={() => setError(undefined)}
          aria-invalid={error?.field === 'username'} aria-describedby={error?.field === 'username' ? 'login-error' : undefined}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Next')) return;
            event.preventDefault();
            if (!event.repeat) passwordRef.current?.focus();
          }} />
        {error?.field === 'username' && <p id="login-error" role="alert">{error.message}</p>}
      </div>
      <div className="school-login-field">
        <label htmlFor="video-login-password">كلمة المرور</label>
        <div className="school-login-password">
          <input id="video-login-password" ref={passwordRef} className="input"
            type={showPassword ? 'text' : 'password'} autoComplete="current-password" enterKeyHint="done" dir="ltr"
            onChange={() => setError(undefined)}
            aria-invalid={error?.field === 'password'} aria-describedby={error?.field === 'password' ? 'login-error' : undefined}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing || event.key !== 'Enter') return;
              event.preventDefault();
              if (!event.repeat) event.currentTarget.form?.requestSubmit();
            }} />
          <button type="button" aria-label={showPassword ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'} aria-pressed={showPassword}
            onClick={() => setShowPassword(value => !value)}><IconEye size={20} /></button>
        </div>
        {error?.field === 'password' && <p id="login-error" role="alert">{error.message}</p>}
      </div>
      {error && !error.field && <Alert>{error.message}</Alert>}
      <label className="school-login-remember">
        <input type="checkbox" checked={rememberUsername} onChange={event => setRememberUsername(event.target.checked)} />
        تذكّر اسم المستخدم على هذا الجهاز
      </label>
      <Button type="submit" loading={loading} onClick={event => {
        explicitSubmit.current = event.detail > 0 || document.activeElement === event.currentTarget;
      }}>دخول</Button>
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
