import { FormEvent, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { registryApi, registryToken, apiError } from '@/lib/registryApi';
import { Button, Input, Textarea } from '@/components/ui';
import { DEFAULT_SCHOOL_LOGO } from '@/config/branding';

export default function RegistryLoginPage() {
  const [nationalId, setNationalId] = useState('');
  const [invitation, setInvitation] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const busy = useRef(false);
  const navigate = useNavigate();

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy.current) return;
    setError('');
    const id = nationalId.trim();
    if (!/^\d{3,30}$/.test(id) || !invitation.trim()) { setError('أدخل رقم الهوية ورمز الدعوة من الإدارة.'); return; }
    busy.current = true;
    setLoading(true);
    try {
      const { data } = await registryApi.post('/registry/access', { nationalId: id, invitation: invitation.trim() });
      await registryToken.set(data.accessToken);
      navigate('/register/data', { replace: true });
    } catch (err) {
      setError(apiError(err, 'تعذر التحقق من الهوية والدعوة.'));
    } finally { busy.current = false; setLoading(false); }
  }

  return <main dir="rtl" className="school-public school-public--center">
      <section className="school-public-panel">
        <header className="school-public-form-heading">
          <img src={DEFAULT_SCHOOL_LOGO} alt="شعار المدرسة" width={56} height={56} />
          <div><h1>تسجيل البيانات</h1><p>أدخل رقم الهوية ورمز الدعوة من الإدارة.</p></div>
        </header>
        <form onSubmit={submit} className="space-y-4">
          <Input label="رقم الهوية" required inputMode="numeric" enterKeyHint="next" dir="ltr" value={nationalId}
            onChange={event => setNationalId(event.target.value)} onKeyDown={event => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.currentTarget.form?.querySelector('textarea')?.focus();
            }} />
          <Textarea label="رمز الدعوة" value={invitation} onChange={event => setInvitation(event.target.value)}
            autoComplete="off" dir="ltr" rows={3} required maxLength={2000} />
          {error && <p role="alert" className="text-red-700">{error}</p>}
          <Button type="submit" loading={loading} className="w-full">تحقق من الدعوة</Button>
        </form>
        <Link className="school-public-back" to="/login">العودة لتسجيل الدخول</Link>
      </section>
  </main>;
}
