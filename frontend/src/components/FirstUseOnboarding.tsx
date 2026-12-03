import { useRef, useState } from 'react';

const slides = [
  { image: '/onboarding/quran-mosque.jpg', title: 'مرحباً بك في مدرسة عبدالله بن عمر', text: 'رحلتك مع القرآن الكريم تبدأ من هنا.' },
  { image: '/onboarding/quran-study.jpg', title: 'تابع حلقاتك القرآنية', text: 'اطّلع على خطتك وسجلات الحفظ والمراجعة في حسابك.' },
  { image: '/onboarding/quran-detail.jpg', title: 'تابع تقدمك وإنجازاتك', text: 'راجع نتائجك ومسار الاختبارات واقرأ في المصحف الإلكتروني.' },
  { image: '/onboarding/quran-study.jpg', title: 'ابقَ على تواصل', text: 'تابع الرسائل والتعليقات والإشعارات من المدرسة.' },
  { image: '/onboarding/quran-mosque.jpg', title: 'ابدأ رحلتك مع القرآن', text: 'سجّل الدخول بحسابك للانتقال إلى صفحاتك.' },
];

export default function FirstUseOnboarding({ onComplete }: { onComplete: () => void }) {
  const [index, setIndex] = useState(0);
  const pointer = useRef<{ x: number; y: number }>();
  const slide = slides[index];
  const finish = () => {
    try { localStorage.setItem('qc.onboarding.completed', '1'); } catch { /* Storage is optional. */ }
    onComplete();
  };
  return <main dir="rtl" aria-label="التعريف بالتطبيق" className="welcome-screen school-onboarding" onTouchStart={event => { const point = event.touches[0]; pointer.current = { x: point.clientX, y: point.clientY }; }} onTouchEnd={event => { const start = pointer.current; pointer.current = undefined; const point = event.changedTouches[0]; if (!start || Math.abs(point.clientY - start.y) > 60 || Math.abs(point.clientX - start.x) < 60) return; setIndex(value => Math.max(0, Math.min(slides.length - 1, value + (point.clientX > start.x ? 1 : -1)))); }}>
    <div className="welcome-photo" key={slide.image} aria-hidden="true"><img src={slide.image} alt="" /></div>
    <header className="relative z-10 flex items-center justify-between gap-4"><img src="/brand-logo.png" alt="شعار المدرسة" className="h-14 w-14 rounded-xl bg-white p-1" /><button type="button" onClick={finish} className="school-onboarding-skip">تخطي</button></header>
    <section key={index} className="welcome-content relative z-10 motion-safe:animate-fade-in" aria-live="polite">
      <h1 className="max-w-sm text-4xl font-extrabold leading-[1.6]">{slide.title}</h1>
      <p className="mt-3 max-w-sm text-base leading-7">{slide.text}</p>
    </section>
    <footer className="relative z-10 w-full max-w-md self-center">
      <div className="school-onboarding-steps" aria-label={`الخطوة ${index + 1} من ${slides.length}`}>{slides.map((item, step) => <button type="button" key={item.title} aria-label={`عرض الخطوة ${step + 1}`} aria-current={step === index ? 'step' : undefined} onClick={() => setIndex(step)}><span /></button>)}</div>
      <div className="flex gap-3">{index > 0 && <button type="button" onClick={() => setIndex(index - 1)} className="btn-secondary">السابق</button>}<button type="button" onClick={() => index === slides.length - 1 ? finish() : setIndex(index + 1)} className="btn-primary flex-1">{index === slides.length - 1 ? 'ابدأ الآن' : 'متابعة'}</button></div>
    </footer>
  </main>;
}
