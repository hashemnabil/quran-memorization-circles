import { useState, type CSSProperties } from 'react';
import './tasbih.css';

const labels = { all: 'الكل', tasbih: 'التسبيح', tahmid: 'التحميد', takbir: 'التكبير', istighfar: 'الاستغفار' };
const phrases = { tasbih: 'سُبْحَانَ اللَّهِ', tahmid: 'الْحَمْدُ لِلَّهِ', takbir: 'اللَّهُ أَكْبَرُ', istighfar: 'أَسْتَغْفِرُ اللَّهَ' };
type Mode = keyof typeof labels;
const modes = Object.keys(labels) as Mode[];
const format = new Intl.NumberFormat('ar', { numberingSystem: 'arab' });
const beads = Array.from({ length: 33 }, (_, index) => {
  const angle = -Math.PI / 2 + index * 2 * Math.PI / 33;
  return { '--x': `${50 + 41 * Math.cos(angle)}%`, '--y': `${50 + 41 * Math.sin(angle)}%` } as CSSProperties;
});

export default function TasbihPage() {
  const [mode, setMode] = useState<Mode>('all');
  const [counts, setCounts] = useState<Record<Mode, bigint>>(() => ({ all: BigInt(0), tasbih: BigInt(0), tahmid: BigInt(0), takbir: BigInt(0), istighfar: BigInt(0) }));
  const total = counts[mode];
  const position = total === BigInt(0) ? -1 : Number((total - BigInt(1)) % BigInt(beads.length));

  return <div className="tasbih-page" dir="rtl"><div className="page-shell">
    <header><div><h1>المسبحة</h1><p>اختر الذكر والمس المسبحة للعدّ.</p></div><span className="seal" aria-hidden="true">✦</span></header>
    <div className="workspace">
      <aside className="choice-panel">
        <h2>اختيار الذكر</h2>
        <div className="modes" role="group" aria-label="اختيار الذكر">
          {modes.map(value => <button key={value} type="button" aria-pressed={mode === value} onClick={() => setMode(value)}>{labels[value]} <small aria-hidden="true">{format.format(counts[value])}</small></button>)}
        </div>
      </aside>
      <section className="panel" aria-label="التسبيح">
        <ul className={`dhikr${mode === 'all' ? ' is-all' : ''}`} aria-label="الأذكار">
          {(mode === 'all' ? Object.values(phrases) : [phrases[mode]]).map(phrase => <li key={phrase}>{phrase}</li>)}
        </ul>
        <button type="button" className="dial" aria-label="احسب تكرارًا" onClick={() => setCounts(current => ({ ...current, [mode]: current[mode] + BigInt(1) }))}>
          <span className="thread" aria-hidden="true" />
          <span aria-hidden="true">{beads.map((style, index) => <span key={index} style={style} className={`bead${position === index ? ' is-current' : ''}`} />)}</span>
          <span className="readout"><strong className="count" aria-live="polite">{format.format(total)}</strong><span className="hint">المس للعدّ</span></span>
        </button>
        <div className="actions"><button type="button" className="reset" disabled={total === BigInt(0)} onClick={() => setCounts(current => ({ ...current, [mode]: BigInt(0) }))}>تصفير العدّاد</button></div>
      </section>
    </div>
  </div></div>;
}
