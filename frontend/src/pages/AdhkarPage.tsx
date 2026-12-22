import { useState } from 'react';
import { IconBook, IconSearch } from '@/components/ui/Icons';
import { sections } from './adhkar-content';
import { duaBatchSize, personalDua } from './personal-duas';
import './adhkar.css';

const groups = [
  { title: 'أذكار اليوم', ids: ['morning', 'evening', 'sleep', 'friday'] },
  { title: 'العبادات', ids: ['prayer', 'after-prayer', 'purity', 'fasting', 'pilgrimage'] },
  { title: 'الحياة اليومية', ids: ['places', 'meals', 'travel', 'weather', 'occasions'] },
  { title: 'الأدعية', ids: ['quran', 'wellbeing', 'ruqyah', 'funerals'] },
].map(group => ({
  title: group.title,
  sections: group.ids.flatMap(id => sections.filter(section => section.id === id)),
}));

const arabicNumber = new Intl.NumberFormat('ar', { numberingSystem: 'arab' });

function normalize(value: string) {
  return value.normalize('NFD').replace(/\p{M}|ـ/gu, '').replace(/ى/g, 'ي');
}

export default function AdhkarPage() {
  const [sectionId, setSectionId] = useState(() => new Date().getDay() === 5 ? 'friday' : 'morning');
  const [query, setQuery] = useState('');
  const [duaPage, setDuaPage] = useState(0);
  const search = normalize(query.trim());
  const showPersonalDuas = !search && sectionId === 'personal-duas';
  const visibleSections = search
    ? sections.map(section => ({
        ...section,
        entries: section.entries.filter(item => normalize([section.title, item.title, ...item.text].join(' ')).includes(search)),
      })).filter(section => section.entries.length)
    : sections.filter(section => section.id === sectionId);

  function selectSection(id: string) {
    setQuery('');
    setSectionId(id);
  }

  return <div dir="rtl" className="adhkar-page">
    <header className="adhkar-hero">
      <div className="adhkar-hero-title">
        <span className="adhkar-hero-icon" aria-hidden="true"><IconBook size={26} /></span>
        <div><h1>الأذكار والأدعية</h1><p>اختر بابًا للقراءة أو ابحث عن ذكر.</p></div>
      </div>
      <label className="adhkar-search">
        <IconSearch size={19} />
        <input type="search" placeholder="ابحث في الأذكار" aria-label="ابحث في الأذكار" value={query} onChange={event => setQuery(event.target.value)} />
      </label>
    </header>

    <div className="adhkar-layout">
      <label className="adhkar-mobile-picker">
        <span>أبواب الأذكار</span>
        <select value={sectionId} onChange={event => selectSection(event.target.value)}>
          {groups.map(group => <optgroup key={group.title} label={group.title}>
            {group.sections.map(section => <option key={section.id} value={section.id}>{section.title}</option>)}
            {group.title === 'الأدعية' && <option value="personal-duas">أدعية متنوعة</option>}
          </optgroup>)}
        </select>
      </label>
      <nav aria-label="أبواب الأذكار" className="adhkar-library">
        {groups.map(group => <div key={group.title} className="adhkar-group">
          <h2>{group.title}</h2>
          {group.sections.map(section => <button type="button" key={section.id} aria-pressed={!search && sectionId === section.id} onClick={() => selectSection(section.id)}>
            {section.title}
          </button>)}
          {group.title === 'الأدعية' && <button type="button" aria-pressed={showPersonalDuas} onClick={() => selectSection('personal-duas')}>أدعية متنوعة</button>}
        </div>)}
      </nav>
      <div className="adhkar-reading">
        {showPersonalDuas && <section className="adhkar-chapter" aria-labelledby="adhkar-personal-duas">
          <header className="adhkar-chapter-title adhkar-duas-header">
            <div>
              <h2 id="adhkar-personal-duas">أدعية متنوعة</h2>
              <p>صيغ دعاء عامة للدعاء بها بكلماتك، غير منسوبة إلى القرآن أو السنة.</p>
            </div>
            <button type="button" onClick={() => setDuaPage(page => page + 1)}>دفعة جديدة</button>
          </header>
          {Array.from({ length: duaBatchSize }, (_, offset) => {
            const index = duaPage * duaBatchSize + offset;
            return <article key={index} className="adhkar-entry"><p className="adhkar-text">{personalDua(index)}</p></article>;
          })}
          <nav aria-label="دفعات الأدعية" className="adhkar-duas-nav">
            <button type="button" disabled={duaPage === 0} onClick={() => setDuaPage(page => Math.max(0, page - 1))}>الدفعة السابقة</button>
            <span role="status">الدفعة {arabicNumber.format(duaPage + 1)}</span>
            <button type="button" onClick={() => setDuaPage(page => page + 1)}>عرض المزيد</button>
          </nav>
        </section>}
        {search && <h2 className="adhkar-results">نتائج البحث</h2>}
        {search && !visibleSections.length && <p role="status" className="adhkar-empty">ما في أذكار تطابق بحثك.</p>}
        {visibleSections.map(section => <section key={section.id} className="adhkar-chapter" aria-labelledby={`adhkar-${section.id}`}>
          <header className="adhkar-chapter-title">
            <span aria-hidden="true">{section.icon}</span>
            <h2 id={`adhkar-${section.id}`}>{section.title}</h2>
          </header>
          {section.entries.map(item => <article key={item.id} className="adhkar-entry">
            <h3>{item.title}</h3>
            <div className="adhkar-text">{item.text.map(paragraph => <p key={paragraph}>{paragraph}</p>)}</div>
            {item.repetitions !== undefined && <p className="adhkar-repetitions">
              {item.id === 'surahs' ? 'تُقرأ كل سورة ثلاث مرات' : `${arabicNumber.format(item.repetitions)} ${item.repetitions <= 10 ? 'مرات' : 'مرة'}`}
            </p>}
          </article>)}
        </section>)}
      </div>
    </div>
  </div>;
}
