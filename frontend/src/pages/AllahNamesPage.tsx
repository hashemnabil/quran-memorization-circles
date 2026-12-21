import { useState } from 'react';
import { IconSearch } from '@/components/ui/Icons';
import './allah-names.css';

// The widely circulated enumeration. The authentic hadith mentioning the
// number does not enumerate the names.
const names = [
  'اللَّه', 'الرَّحْمَٰن', 'الرَّحِيم', 'الْمَلِك', 'الْقُدُّوس', 'السَّلَام', 'الْمُؤْمِن', 'الْمُهَيْمِن', 'الْعَزِيز', 'الْجَبَّار',
  'الْمُتَكَبِّر', 'الْخَالِق', 'الْبَارِئ', 'الْمُصَوِّر', 'الْغَفَّار', 'الْقَهَّار', 'الْوَهَّاب', 'الرَّزَّاق', 'الْفَتَّاح', 'الْعَلِيم',
  'الْقَابِض', 'الْبَاسِط', 'الْخَافِض', 'الرَّافِع', 'الْمُعِزّ', 'الْمُذِلّ', 'السَّمِيع', 'الْبَصِير', 'الْحَكَم', 'الْعَدْل',
  'اللَّطِيف', 'الْخَبِير', 'الْحَلِيم', 'الْعَظِيم', 'الْغَفُور', 'الشَّكُور', 'الْعَلِيّ', 'الْكَبِير', 'الْحَفِيظ', 'الْمُقِيت',
  'الْحَسِيب', 'الْجَلِيل', 'الْكَرِيم', 'الرَّقِيب', 'الْمُجِيب', 'الْوَاسِع', 'الْحَكِيم', 'الْوَدُود', 'الْمَجِيد', 'الْبَاعِث',
  'الشَّهِيد', 'الْحَقّ', 'الْوَكِيل', 'الْقَوِيّ', 'الْمَتِين', 'الْوَلِيّ', 'الْحَمِيد', 'الْمُحْصِي', 'الْمُبْدِئ', 'الْمُعِيد',
  'الْمُحْيِي', 'الْمُمِيت', 'الْحَيّ', 'الْقَيُّوم', 'الْوَاجِد', 'الْمَاجِد', 'الْوَاحِد', 'الصَّمَد', 'الْقَادِر', 'الْمُقْتَدِر',
  'الْمُقَدِّم', 'الْمُؤَخِّر', 'الْأَوَّل', 'الْآخِر', 'الظَّاهِر', 'الْبَاطِن', 'الْوَالِي', 'الْمُتَعَالِي', 'الْبَرّ', 'التَّوَّاب',
  'الْمُنْتَقِم', 'الْعَفُوّ', 'الرَّؤُوف', 'مَالِكُ الْمُلْك', 'ذُو الْجَلَالِ وَالْإِكْرَام', 'الْمُقْسِط', 'الْجَامِع', 'الْغَنِيّ', 'الْمُغْنِي', 'الْمَانِع',
  'الضَّارّ', 'النَّافِع', 'النُّور', 'الْهَادِي', 'الْبَدِيع', 'الْبَاقِي', 'الْوَارِث', 'الرَّشِيد', 'الصَّبُور',
];

function normalize(value: string) {
  return value.normalize('NFD').replace(/\p{M}|ـ/gu, '').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();
}

const entries = names.map(name => ({ name, search: normalize(name) }));
const number = new Intl.NumberFormat('ar', { numberingSystem: 'arab' });

export default function AllahNamesPage() {
  const [query, setQuery] = useState('');
  const search = normalize(query);
  const matches = entries.filter(entry => entry.search.includes(search));

  return <div className="allah-names" dir="rtl">
    <header className="allah-names-hero">
      <div className="allah-names-verse">
        <h1>أسماء الله الحسنى</h1>
        <p>﴿وَلِلَّهِ الْأَسْمَاءُ الْحُسْنَىٰ فَادْعُوهُ بِهَا﴾</p>
      </div>
    </header>
    <div className="allah-names-toolbar">
      <label className="allah-names-search">
        <IconSearch size={19} />
        <input type="search" aria-label="ابحث عن اسم" placeholder="ابحث عن اسم" value={query} onChange={event => setQuery(event.target.value)} />
      </label>
      <p role="status">{search ? `${number.format(matches.length)} من ${number.format(entries.length)}` : 'القائمة المتداولة للأسماء التسعة والتسعين'}</p>
    </div>
    {matches.length > 0 ? <ul className="allah-names-grid" role="list">
      {matches.map(({ name }) => <li key={name}><span>{name}</span></li>)}
    </ul> : <p className="allah-names-empty">ما في أسماء تطابق بحثك.</p>}
  </div>;
}
