import { Link } from 'react-router-dom';

export default function PublicHomePage() {
  return (
    <main dir="rtl" className="min-h-screen bg-[#f5f1e8] text-slate-800">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 py-5">
        <Link to="/" className="flex items-center gap-3" aria-label="الصفحة الرئيسية">
          <img src="/onboarding/school-emblem-transparent.png" alt="شعار مدرسة عبدالله بن عمر" width={64} height={64} />
          <span className="font-bold leading-6 text-[#164845]">مدرسة عبدالله بن عمر</span>
        </Link>
        <Link to="/login" className="rounded-xl bg-[#168f91] px-5 py-3 font-bold text-white shadow-sm transition hover:bg-[#11797b]">
          دخول الطلاب
        </Link>
      </header>

      <section className="relative isolate overflow-hidden">
        <img src="/onboarding/school-3.webp" alt="أطفال في حلقة لتحفيظ القرآن الكريم" className="absolute inset-0 -z-20 h-full w-full object-cover" />
        <div className="absolute inset-0 -z-10 bg-slate-950/65" />
        <div className="mx-auto flex min-h-[440px] max-w-5xl flex-col items-center justify-center px-5 py-20 text-center text-white">
          <p className="mb-4 font-semibold text-amber-200">رحلتك مع القرآن.. خطوة كل يوم</p>
          <h1 className="max-w-4xl text-3xl font-extrabold leading-relaxed sm:text-5xl">حلقات تحفيظ قرآن في جامع السوسي - غزة</h1>
          <p className="mt-6 max-w-3xl text-base leading-8 text-white/95 sm:text-lg">
            مدرسة عبدالله بن عمر في جامع السوسي، مدرسة قرآن للأطفال في غزة، تقدم حلقات تحفيظ القرآن للصغار والكبار في جامع السوسي، جامع عبدالله بن عمر. نعمل على تيسير حفظ القرآن الكريم ومراجعته في بيئة تعليمية تشجع الطلاب على الاستمرار والتقدم.
          </p>
          <Link to="/login" className="mt-8 inline-flex items-center justify-center rounded-xl bg-[#168f91] px-8 py-3.5 font-bold text-white shadow-lg transition hover:bg-[#11797b]">
            دخول الطلاب
          </Link>
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-5 py-14 text-center">
        <h2 className="text-2xl font-extrabold text-[#164845]">تعرف على المدرسة وبرامج التحفيظ</h2>
        <p className="mx-auto mt-4 max-w-3xl text-base leading-8 text-slate-700">
          تستقبل حلقات مدرسة عبدالله بن عمر الطلاب الراغبين في حفظ كتاب الله ومراجعته، وتوفر متابعة تعليمية للصغار والكبار في جامع السوسي بمدينة غزة.
        </p>
        <Link to="/about" className="mt-6 inline-flex font-bold text-[#11797b] underline underline-offset-4">عن المدرسة والتطبيق</Link>
      </section>

      <footer className="border-t border-[#d9d0bd] px-5 py-6 text-center text-sm text-slate-600">
        <p>مدرسة عبدالله بن عمر · جامع السوسي · جامع عبدالله بن عمر</p>
        <p className="mt-2">quranschoolps.com</p>
      </footer>
    </main>
  );
}
