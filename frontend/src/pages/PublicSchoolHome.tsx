import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import type { SchoolSettings } from '@/types';
import { IconBook, IconHeart, IconUsers } from '@/components/ui/Icons';

const services = [
  { to: '/about', title: 'عن المدرسة', description: 'تعرّف على المدرسة وبرامجها التعليمية', Icon: IconBook },
  { to: '/register', title: 'التسجيل', description: 'انتقل إلى بوابة التسجيل الحالية', Icon: IconUsers },
  { to: '/contribute', title: 'ساهم معنا', description: 'اطّلع على وسائل الدعم المعتمدة', Icon: IconHeart },
];

export default function PublicSchoolHome() {
  const { data } = useQuery({
    queryKey: ['settings', 'public-school-home'],
    queryFn: async () => (await api.get<SchoolSettings>('/settings/public')).data,
    staleTime: 600000,
  });
  const name = data?.name || 'مدرسة عبدالله بن عمر';
  return <main dir="rtl" className="min-h-screen bg-[#fffefb] text-[#153b38]">
    <div className="bg-[#102f2e] px-5 py-2 text-center text-xs text-[#e9eee8]">تعليم القرآن الكريم والتربية على القيم</div>
    <header className="sticky top-0 z-20 border-b border-[#e5e1d6] bg-[#fffefb]">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-4">
        <Link to="/" className="flex items-center gap-3 font-extrabold"><img src="/brand-logo.png" alt="" className="h-12 w-12 rounded-xl object-contain" />{name}</Link>
        <nav aria-label="القائمة الرئيسية" className="flex flex-wrap items-center gap-4 text-sm font-bold">
          <Link to="/about">من نحن</Link><Link to="/register">التسجيل</Link><Link to="/contribute">ساهم معنا</Link>
          <Link to="/login" className="rounded-xl bg-[#164548] px-5 py-3 text-white">تسجيل الدخول</Link>
        </nav>
      </div>
    </header>
    <section className="border-b border-[#e5e1d6] bg-[#f8f5ed]">
      <div className="mx-auto grid max-w-7xl items-center gap-10 px-5 py-16 md:grid-cols-2 md:py-24">
        <div>
          <p className="mb-4 font-bold text-[#80602d]">{name}</p>
          <h1 className="text-4xl font-extrabold leading-relaxed md:text-6xl">مع القرآن <span className="text-[#287b78]">نبني جيلًا</span></h1>
          <p className="my-6 max-w-xl text-lg leading-9 text-[#63756e]">بيئة تعليمية تجمع بين حفظ القرآن الكريم وإتقان تلاوته والتربية على القيم.</p>
          <div className="flex flex-wrap gap-3"><Link to="/register" className="rounded-xl bg-[#164548] px-6 py-3 font-bold text-white">بوابة التسجيل</Link><Link to="/about" className="rounded-xl border border-[#164548] px-6 py-3 font-bold">تعرّف علينا</Link></div>
        </div>
        <div className="grid min-h-[280px] place-items-center rounded-[32px] rounded-tr-[100px] border border-[#b89a60] bg-[#164548] p-10 text-[#dfc28c]"><div className="text-center"><IconBook size={90}/><p className="mt-6 text-xl font-bold text-white">رحلة مع كتاب الله</p></div></div>
      </div>
    </section>
    <section className="mx-auto max-w-7xl px-5 py-12"><h2 className="mb-6 text-3xl font-extrabold">اكتشف خدمات المدرسة</h2><div className="grid gap-5 md:grid-cols-3">{services.map(({to,title,description,Icon}) => <Link key={to} to={to} className="rounded-2xl border border-[#e5e1d6] bg-white p-6 transition motion-safe:hover:-translate-y-1 hover:border-[#b89a60]"><span className="mb-4 inline-flex rounded-xl bg-[#e9f0eb] p-3 text-[#80602d]"><Icon size={26}/></span><h3 className="text-xl font-extrabold">{title}</h3><p className="mt-2 leading-7 text-[#63756e]">{description}</p></Link>)}</div></section>
    <footer className="bg-[#102f2e] px-5 py-10 text-white"><div className="mx-auto flex max-w-7xl flex-wrap justify-between gap-5"><strong>{name}</strong><div className="flex flex-wrap gap-5 text-sm"><Link to="/privacy">سياسة الخصوصية</Link><Link to="/contribute">الدعم</Link><Link to="/login">دخول النظام</Link></div></div></footer>
  </main>;
}
