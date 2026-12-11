import { useRef, useState, type TouchEvent } from 'react';
import { IconChevronLeft } from '@/components/ui/Icons';
import './FirstUseOnboarding.css';
import { welcomeImages } from '@/lib/onboarding-assets';

const slides = [
  { image: welcomeImages[0], title: 'تابع حلقاتك', text: 'راجع خطط الحفظ والمراجعة، وتابع الحضور والتسميع في مكان واحد.', animation: 'pan' },
  { image: welcomeImages[1], title: 'المصحف معك', text: 'اقرأ وابحث في المصحف، واحفظ الصفحات التي تحتاج إليها للقراءة دون إنترنت.', animation: 'zoom-in' },
  { image: welcomeImages[2], title: 'اعرف أين وصلت', text: 'راجع تقدمك في الحفظ ونتائج الاختبارات والإنجازات.', animation: 'zoom-out' },
  { image: welcomeImages[3], title: 'تواصل مع مدرستك', text: 'تابع الأخبار والأنشطة وتواصل عبر المحادثات ومجتمع المدرسة.', animation: 'parallax' },
];

export default function FirstUseOnboarding({ onComplete }: { onComplete: () => void }) {
  const [index, setIndex] = useState(0);
  const pointer = useRef<{ x: number; y: number }>();
  const slide = slides[index];
  const next = slides[index + 1];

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
    setIndex(value => Math.max(0, Math.min(slides.length - 1, value + (distance > 0 ? 1 : -1))));
  }

  return (
    <main dir="rtl" aria-label="التعريف بالتطبيق" className="school-welcome"
      onTouchStart={startSwipe} onTouchEnd={endSwipe} onTouchCancel={() => { pointer.current = undefined; }}>
      <div className="school-welcome-photo" key={slide.image} aria-hidden="true">
        <img src={slide.image} alt="" fetchPriority="high" data-motion={slide.animation} />
      </div>
      {next && <img key={next.image} src={next.image} alt="" hidden fetchPriority="low" />}
      <div className="school-welcome-layout">
        <header>
          <img src="/onboarding/school-emblem-transparent.png" alt="شعار المدرسة" width={76} height={76} />
          <button type="button" onClick={finish}>تخطي</button>
        </header>
        <section aria-live="polite">
          <div key={index} className="school-welcome-copy">
            <h1>{slide.title}</h1>
            <p>{slide.text}</p>
          </div>
        </section>
        <footer>
          <div className="school-welcome-progress" role="group" aria-label="خطوات الترحيب">
            {slides.map((item, step) => (
              <button type="button" key={item.image} aria-label={'عرض الخطوة ' + (step + 1)}
                aria-current={step === index ? 'step' : undefined} onClick={() => setIndex(step)}><span /></button>
            ))}
          </div>
          <div className="school-welcome-actions">
            {index > 0 && <button type="button" onClick={() => setIndex(index - 1)}>السابق</button>}
            <button type="button" onClick={() => next ? setIndex(index + 1) : finish()}>
              {next ? 'التالي' : 'ابدأ الآن'}<IconChevronLeft size={18} aria-hidden="true" />
            </button>
          </div>
        </footer>
      </div>
    </main>
  );
}
