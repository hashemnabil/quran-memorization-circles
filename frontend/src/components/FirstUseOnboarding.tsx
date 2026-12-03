import { useRef, useState, type TouchEvent } from 'react';
import { IconChevronLeft } from '@/components/ui/Icons';
import './FirstUseOnboarding.css';

const slides = [
  { image: '/onboarding/school-7.webp', title: 'أهلاً بك في مدرسة عبدالله بن عمر', text: 'رحلتك مع القرآن الكريم تبدأ من هنا، نحو الحفظ والإتقان والتميز.', animation: 'zoom-in' },
  { image: '/onboarding/school-6.webp', title: 'مع القرآن نرتقي', text: 'تابع حلقاتك القرآنية وخطط الحفظ والمراجعة، وواصل رحلتك خطوة بخطوة.', animation: 'pan' },
  { image: '/onboarding/school-1.webp', title: 'نصنع جيلاً بالقرآن', text: 'بيئة قرآنية وتربوية تجمع بين العلم والأخلاق والصحبة الصالحة.', animation: 'reveal' },
  { image: '/onboarding/school-2.webp', title: 'كل خطوة إنجاز', text: 'تابع تقدمك في الحفظ والمراجعة والاختبارات، وحقق أهدافك القرآنية.', animation: 'zoom-out' },
  { image: '/onboarding/school-5.webp', title: 'مدرستك بين يديك', text: 'تابع أخبار المدرسة والحلقات والأنشطة والإنجازات، وابقَ على تواصل دائم.', animation: 'parallax' },
  { image: '/onboarding/school-4.webp', title: 'القرآن منهج حياة', text: 'نغرس قيم القرآن الكريم والسنة النبوية في نفوس طلابنا، ونرتقي بهم نحو التميز.', animation: 'focus' },
  { image: '/onboarding/school-3.webp', title: 'ابدأ رحلتك معنا', text: 'رحلتك مع القرآن.. خطوة كل يوم.', animation: 'rise' },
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
          <button type="button" className="school-onboarding-skip" onClick={finish}>تخطي</button>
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
