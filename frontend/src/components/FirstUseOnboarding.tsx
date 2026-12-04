import { useEffect, useRef, useState, type TouchEvent } from 'react';
import { IconChevronLeft } from '@/components/ui/Icons';
import { schoolPhoto } from '@/config/school-photos';
import './FirstUseOnboarding.css';

const slides = [
  { image: schoolPhoto(7), title: 'أهلاً بك في مدرسة عبدالله بن عمر', text: 'رحلتك مع القرآن الكريم تبدأ من هنا، نحو الحفظ والإتقان والتميز.' },
  { image: schoolPhoto(6), title: 'مع القرآن نرتقي', text: 'تابع حلقاتك القرآنية وخطط الحفظ والمراجعة، وواصل رحلتك خطوة بخطوة.' },
  { image: schoolPhoto(1), title: 'نصنع جيلاً بالقرآن', text: 'بيئة قرآنية وتربوية تجمع بين العلم والأخلاق والصحبة الصالحة.' },
  { image: schoolPhoto(2), title: 'كل خطوة إنجاز', text: 'تابع تقدمك في الحفظ والمراجعة والاختبارات، وحقق أهدافك القرآنية.' },
  { image: schoolPhoto(5), title: 'مدرستك بين يديك', text: 'تابع أخبار المدرسة والحلقات والأنشطة والإنجازات، وابقَ على تواصل دائم.' },
  { image: schoolPhoto(4), title: 'القرآن منهج حياة', text: 'نغرس قيم القرآن الكريم والسنة النبوية في نفوس طلابنا، ونرتقي بهم نحو التميز.' },
  { image: schoolPhoto(3), title: 'ابدأ رحلتك معنا', text: 'رحلتك مع القرآن.. خطوة كل يوم.' },
];

export default function FirstUseOnboarding({ onComplete }: { onComplete: () => void }) {
  const [index, setIndex] = useState(0);
  const requested = useRef(0);
  const pointer = useRef<{ x: number; y: number }>();
  const slide = slides[index];
  const next = slides[index + 1];

  useEffect(() => {
    if (!next) return;
    const image = new Image();
    image.fetchPriority = 'low';
    image.src = next.image;
    void image.decode().catch(() => {});
  }, [next]);

  async function showSlide(step: number) {
    const target = Math.max(0, Math.min(slides.length - 1, step));
    const request = ++requested.current;
    if (target === index) return;
    const image = new Image();
    image.src = slides[target].image;
    try {
      await image.decode();
    } catch {
      return;
    }
    if (requested.current === request) setIndex(target);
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
    void showSlide(index + (distance > 0 ? 1 : -1));
  }

  return (
    <main dir="rtl" aria-label="التعريف بالتطبيق" className="school-welcome"
      onTouchStart={startSwipe} onTouchEnd={endSwipe} onTouchCancel={() => { pointer.current = undefined; }}>
      <div className="school-welcome-layout">
        <header>
          <img src="/onboarding/school-emblem-transparent.png" alt="شعار المدرسة" width={76} height={76} />
          <button type="button" className="school-onboarding-skip" onClick={finish}>تخطي</button>
        </header>
        <div className="school-welcome-photo" aria-hidden="true">
          <img src={slide.image} alt="" fetchPriority="high" />
        </div>
        <section aria-live="polite">
          <div key={index} className="school-welcome-copy">
            <h1>{slide.title}</h1>
            <p>{slide.text}</p>
          </div>
        </section>
        <footer>
          <div className="school-welcome-progress" role="group" aria-label="خطوات الترحيب">
            {slides.map((item, step) => (
              <button type="button" key={item.title} aria-label={'عرض الخطوة ' + (step + 1)}
                aria-current={step === index ? 'step' : undefined} onClick={() => void showSlide(step)}><span /></button>
            ))}
          </div>
          <div className="school-welcome-actions">
            {index > 0 && <button type="button" onClick={() => void showSlide(index - 1)}>السابق</button>}
            <button type="button" onClick={() => next ? void showSlide(index + 1) : finish()}>
              {next ? 'التالي' : 'ابدأ الآن'}<IconChevronLeft size={18} aria-hidden="true" />
            </button>
          </div>
        </footer>
      </div>
    </main>
  );
}
