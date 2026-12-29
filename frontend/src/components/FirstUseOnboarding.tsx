import { useRef, useState, type TouchEvent } from 'react';
import { IconChevronLeft } from '@/components/ui/Icons';
import { compactSchoolPhoto, preloadSchoolPhoto, schoolPhoto, schoolPhotoCompactMedia } from '@/config/school-photos';
import './FirstUseOnboarding.css';

const slides = [
  { image: schoolPhoto(6), title: 'تابع حلقاتك', text: 'راجع خطط الحفظ والمراجعة، وتابع الحضور والتسميع في مكان واحد.' },
  { image: schoolPhoto(7), title: 'المصحف معك', text: 'اقرأ وابحث في المصحف، واحفظ الصفحات التي تحتاج إليها للقراءة دون إنترنت.' },
  { image: schoolPhoto(2), title: 'اعرف أين وصلت', text: 'راجع تقدمك في الحفظ ونتائج الاختبارات والإنجازات.' },
  { image: schoolPhoto(5), title: 'تواصل مع مدرستك', text: 'تابع الأخبار والأنشطة وتواصل عبر المحادثات ومجتمع المدرسة.' },
];

export default function FirstUseOnboarding({ onComplete, showLogin = false, onLogin }: { onComplete: () => void; showLogin?: boolean; onLogin?: () => void }) {
  const [index, setIndex] = useState(0);
  const pointer = useRef<{ x: number; y: number }>();
  const slide = slides[index];
  const next = slides[index + 1];

  function showSlide(step: number) {
    setIndex(Math.max(0, Math.min(slides.length - 1, step)));
  }

  function finish() {
    try { localStorage.setItem('qc.onboarding.completed', '1'); } catch { /* Storage is optional. */ }
    onComplete();
  }

  function startSwipe(event: TouchEvent) {
    const point = event.touches[0];
    pointer.current = event.touches.length === 1 ? { x: point.clientX, y: point.clientY } : undefined;
  }

  function endSwipe(event: TouchEvent) {
    const start = pointer.current;
    pointer.current = undefined;
    const point = event.changedTouches[0];
    if (!start || !point) return;
    const distance = point.clientX - start.x;
    if (Math.abs(distance) < 60 || Math.abs(point.clientY - start.y) > 60) return;
    showSlide(index + (distance > 0 ? 1 : -1));
  }

  return (
    <main dir="rtl" aria-label="التعريف بالتطبيق" className="school-welcome"
      onTouchStart={startSwipe} onTouchEnd={endSwipe} onTouchCancel={() => { pointer.current = undefined; }}>
      <div className="school-welcome-layout">
        <header>
          <img src="/onboarding/school-emblem-transparent.png" alt="شعار المدرسة" width={76} height={76} />
          <button type="button" className="school-onboarding-skip" onClick={finish}>تخطي</button>
        </header>
        <div className="school-welcome-stage">
          <div className="school-welcome-photo" aria-hidden="true">
            <picture key={slide.image}>
              <source media={schoolPhotoCompactMedia} srcSet={compactSchoolPhoto(slide.image)} />
              <img src={slide.image} alt="" fetchPriority="high" decoding="async"
                onLoad={event => {
                  event.currentTarget.dataset.loaded = 'true';
                  if (next) preloadSchoolPhoto(next.image);
                }} />
            </picture>
          </div>
          <section aria-live="polite">
            <div key={index} className="school-welcome-copy">
              <h1>{slide.title}</h1>
              <p>{slide.text}</p>
            </div>
          </section>
        </div>
        <footer>
          <div className="school-welcome-progress" role="group" aria-label="خطوات الترحيب">
            {slides.map((item, step) => (
              <button type="button" key={item.title} aria-label={'عرض الخطوة ' + (step + 1)}
                aria-current={step === index ? 'step' : undefined} onClick={() => showSlide(step)}><span /></button>
            ))}
          </div>
          <div className="school-welcome-actions">
            {index > 0 && <button type="button" onClick={() => showSlide(index - 1)}>السابق</button>}
            {showLogin && <button type="button" onClick={onLogin}>تسجيل الدخول</button>}
            <button type="button" onClick={() => next ? showSlide(index + 1) : finish()}>
              {next ? 'التالي' : 'ابدأ الآن'}<IconChevronLeft size={18} aria-hidden="true" />
            </button>
          </div>
        </footer>
      </div>
    </main>
  );
}
