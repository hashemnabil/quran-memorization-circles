import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui';
import { MushafReader } from './MushafReader';
import { loadMushafPage, mushafAsset, type MushafWord } from '@/lib/mushaf';
import { alignVoice, normalizeRecitation, recitationSpellings, type VoiceIssue } from '@/lib/voice-alignment';
import type { LearningRules, WordError } from '@/lib/learning-rules';

type Range = { from: number; fromAyah: number; to: number; toAyah: number };
type Capture = { release: () => void; finish?: () => void };
type Suggestion = { word: MushafWord; page: number; kind: VoiceIssue };
const labels: Record<VoiceIssue, string> = {
  omission: 'سقط محتمل',
  word: 'تبديل محتمل',
  warning: 'موضع يحتاج مراجعة',
};

async function loadRange(range: Range, cancelled: () => boolean) {
  const index: Record<string, number> = await (await mushafAsset('/mushaf/verse-pages.json')).json();
  const first = index[`${range.from}:${range.fromAyah}`];
  const last = index[`${range.to}:${range.toAyah}`];
  if (!first || !last || first > last) throw new Error('Invalid mushaf range');
  const words: { word: MushafWord; page: number }[] = [];
  for (let page = first; page <= last; page++) {
    if (cancelled()) return words;
    const data = await loadMushafPage(page);
    for (const word of data.words) {
      const verse = word.surah * 1000 + word.ayah;
      if (word.kind === 'word' && verse >= range.from * 1000 + range.fromAyah && verse <= range.to * 1000 + range.toAyah) {
        words.push({ word, page });
      }
    }
  }
  return words;
}

export function VoiceMushafSession({ range, rules, errors, onChange, onClose, summarize, context }: {
  range: Range;
  rules: LearningRules;
  errors: WordError[];
  onChange: (errors: WordError[]) => void;
  onClose: () => void;
  summarize: (errors: WordError[]) => string;
  context: string;
}) {
  const [phase, setPhase] = useState<'idle' | 'loading' | 'listening' | 'finishing' | 'review'>('idle');
  const [message, setMessage] = useState('');
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [followPage, setFollowPage] = useState<number>();
  const capture = useRef<Capture>();
  useEffect(() => () => capture.current?.release(), []);

  async function start() {
    if (capture.current) return;
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext || !window.AudioWorkletNode) {
      setMessage('الميكروفون يحتاج متصفحًا يدعم التسميع الصوتي وصفحة آمنة.');
      return;
    }
    let worker: Worker | undefined;
    let stream: MediaStream | undefined;
    let context: AudioContext | undefined;
    let timer: number | undefined;
    let onVisibility: (() => void) | undefined;
    let closed = false;
    let hasPartialResult = false;
    const session: Capture = {
      release: () => {
        closed = true;
        window.clearTimeout(timer);
        if (onVisibility) document.removeEventListener('visibilitychange', onVisibility);
        worker?.terminate();
        stream?.getTracks().forEach(track => track.stop());
        void context?.close().catch(() => undefined);
        if (capture.current === session) capture.current = undefined;
      },
    };
    capture.current = session;
    setPhase('loading');
    setMessage('');
    setRevealed(new Set());
    setSuggestions([]);
    setFollowPage(undefined);

    const fail = (message: string) => {
      if (closed) return;
      session.release();
      setPhase(hasPartialResult ? 'review' : 'idle');
      setMessage(message);
    };
    try {
      context = new AudioContext();
      await context.resume();
      const words = await loadRange(range, () => closed);
      if (closed) return;
      if (!words.length) throw new Error('Empty mushaf range');
      const expected = words.map(({ word }) => recitationSpellings(word.text));
      worker = new Worker(new URL('../lib/voice-recitation.worker.ts', import.meta.url), { type: 'module' });
      worker.onerror = () => fail('تعذّر تشغيل نموذج التلاوة على هذا الجهاز.');
      const engine = worker;
      const audio = context;
      let cursor = 0;
      let busy = false;
      let finishing = false;
      let pending = 0;
      let voiced = 0;
      let chunks: Float32Array[] = [];
      const matched = new Set<string>();
      const issues = new Map<number, VoiceIssue>();
      const downloaded = new Map<string, number>();
      let lastShownMb = -1;
      const downloadTimeout = () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => fail('توقف تجهيز نموذج التلاوة. تحقق من الاتصال وحاول مجددًا.'), 90_000);
      };

      function transcribe() {
        if (busy || !pending) return;
        pending = 0;
        if (voiced < 3) return;
        voiced = 0;
        const samples = new Float32Array(chunks.length * 1600);
        chunks.forEach((chunk, index) => samples.set(chunk, index * 1600));
        busy = true;
        timer = window.setTimeout(() => fail('استغرق تحليل الصوت وقتًا طويلًا على هذا الجهاز.'), 45_000);
        engine.postMessage({ audio: samples }, [samples.buffer]);
      }

      function finishReview() {
        if (busy || !finishing) return;
        transcribe();
        if (busy) return;
        if (cursor > 0 && cursor < words.length && !issues.has(cursor)) issues.set(cursor, 'warning');
        setSuggestions([...issues].sort(([a], [b]) => a - b).map(([index, kind]) => ({ ...words[index], kind })));
        setMessage(cursor === 0 ? 'لم يتعرّف النموذج على كلمات من المقطع. راجع التسميع قبل الحفظ.' :
          cursor < words.length ? 'توجد كلمات في نهاية المقطع لم يتعرّف عليها النموذج.' : '');
        session.release();
        setPhase('review');
      }

      engine.onmessage = async ({ data }) => {
        if (closed) return;
        if (data.kind === 'download') {
          downloadTimeout();
          downloaded.set(data.file, data.bytes);
          const mb = Math.floor([...downloaded.values()].reduce((sum, bytes) => sum + bytes, 0) / 1_000_000);
          if (mb !== lastShownMb) {
            lastShownMb = mb;
            setMessage(`جارٍ تنزيل نموذج التلاوة على الجهاز · ${mb} م.ب`);
          }
          return;
        }
        if (data.kind === 'error') {
          fail(data.stage === 'loading'
            ? 'تعذّر تجهيز نموذج التلاوة. تحقق من الاتصال عند تنزيله أول مرة، ثم حاول مجددًا.'
            : 'تعذّر تحليل الصوت على هذا الجهاز. يمكنك إكمال التصحيح يدويًا.');
          return;
        }
        if (data.kind === 'ready') {
          try {
            await audio.audioWorklet.addModule('/voice-mic-worklet.js');
            if (closed) return;
            const mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } });
            if (closed) {
              mic.getTracks().forEach(track => track.stop());
              return;
            }
            stream = mic;
            const source = audio.createMediaStreamSource(mic);
            const tap = new AudioWorkletNode(audio, 'voice-mic', { numberOfOutputs: 0 });
            tap.port.onmessage = ({ data: chunk }: MessageEvent<Float32Array>) => {
              if (closed || finishing) return;
              chunks.push(chunk);
              if (chunks.length > 120) chunks.shift();
              pending++;
              if (pending > 120) {
                fail('لم يواكب التحليل سرعة التسميع على هذا الجهاز. يمكنك إكمال التصحيح يدويًا.');
                return;
              }
              if (chunk.some(value => Math.abs(value) > 0.012)) voiced++;
              if (pending >= 25) transcribe();
            };
            stream.getAudioTracks().forEach(track => track.addEventListener('ended', () => {
              if (!finishing) fail('توقف الميكروفون أثناء التسميع.');
            }));
            session.finish = () => {
              finishing = true;
              tap.port.onmessage = null;
              mic.getTracks().forEach(track => track.stop());
              setPhase('finishing');
              finishReview();
            };
            onVisibility = () => { if (document.hidden && !finishing) session.finish?.(); };
            document.addEventListener('visibilitychange', onVisibility);
            window.clearTimeout(timer);
            source.connect(tap);
            setMessage('');
            setPhase('listening');
          } catch {
            fail('تعذّر فتح الميكروفون. تحقق من إذن الميكروفون في المتصفح.');
          }
          return;
        }
        if (data.kind !== 'transcript') return;
        window.clearTimeout(timer);
        busy = false;
        const aligned = alignVoice(expected, normalizeRecitation(data.text), cursor);
        for (const [index, kind] of aligned.issues) {
          if (!matched.has(words[index].word.id)) issues.set(index, kind);
        }
        for (const index of aligned.matched) {
          matched.add(words[index].word.id);
          issues.delete(index);
        }
        if (aligned.cursor > cursor) setFollowPage(words[aligned.cursor - 1].page);
        cursor = aligned.cursor;
        hasPartialResult = cursor > 0;
        setRevealed(new Set(matched));
        setSuggestions([...issues].map(([index, kind]) => ({ ...words[index], kind })));
        if (finishing) finishReview();
        else if (pending >= 25) transcribe();
      };
      downloadTimeout();
      engine.postMessage({});
    } catch {
      fail('تعذّر تجهيز المصحف أو بدء التسميع الصوتي.');
    }
  }

  const findType = (kind: VoiceIssue) => {
    const category = kind === 'warning' ? 'warning' : 'mistake';
    const candidates = rules.types.filter(type => type.enabled && type.mode !== 'counter' && type.category === category);
    if (rules.types.some(type => type.id === kind)) return candidates.find(type => type.id === kind);
    return candidates.length === 1 ? candidates[0] : undefined;
  };
  const visibleSuggestions = suggestions.filter(({ word, kind }) =>
    !errors.some(error => error.wordId === word.id && error.typeId === findType(kind)?.id));
  const proposedMark = ({ word, kind }: Suggestion): WordError | undefined => {
    const type = findType(kind);
    return type && { id: 'voice-' + word.id, wordId: word.id, typeId: type.id, note: labels[kind] };
  };
  const proposals = visibleSuggestions.flatMap(suggestion => proposedMark(suggestion) ?? []);
  const apply = (marks: WordError[]) => onChange([...errors, ...marks.map(mark => ({ ...mark, id: crypto.randomUUID() }))]);
  const hidden = phase === 'loading' || phase === 'listening' || phase === 'finishing';
  return <MushafReader rules={rules} errors={errors} onChange={onChange} range={range} onClose={onClose} context={context}
    revealedWords={hidden ? revealed : undefined} followPage={followPage}
    suggestedWords={new Map(visibleSuggestions.map(({ word, kind }) => [word.id, kind === 'warning' ? 'warning' : 'mistake']))}
    sessionControls={<section className="mushaf-voice-controls" aria-label="التسميع الصوتي">
      <div className="flex flex-wrap items-center gap-2">
        {phase === 'idle' && <Button onClick={() => void start()}>ابدأ التسميع الصوتي</Button>}
        {phase === 'loading' && <span role="status">جارٍ تجهيز نموذج التلاوة والميكروفون…</span>}
        {phase === 'listening' && <><Button onClick={() => capture.current?.finish?.()}>إنهاء التسميع</Button><span role="status">الميكروفون يعمل · الكلمات المتعرّف عليها {revealed.size}</span></>}
        {phase === 'finishing' && <span role="status">جارٍ تحليل آخر مقطع…</span>}
        {phase === 'review' && <strong>المعتمد · {summarize(errors)}</strong>}
        {phase === 'review' && !revealed.size && <Button onClick={() => void start()}>إعادة المحاولة</Button>}
        {phase === 'review' && <Button variant="secondary" onClick={onClose}>العودة لحفظ التسميع</Button>}
      </div>
      {message && <p role="status">{message}</p>}
      {phase === 'review' && proposals.length > 0 && <p className="py-2">بعد اعتماد المقترحات المتاحة · {summarize([...errors, ...proposals])}</p>}
      {phase === 'review' && visibleSuggestions.length > 0 && <details>
        <summary>المواضع المقترحة للمراجعة ({visibleSuggestions.length})</summary>
        <ul className="grid gap-2 py-2">
          {visibleSuggestions.map(suggestion => {
            const { word, page, kind } = suggestion;
            const mark = proposedMark(suggestion);
            return <li key={word.id} className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" onClick={() => setFollowPage(page)}>{word.text} · {word.surah}:{word.ayah}</Button>
              <span>{labels[kind]}</span>
              {mark && <Button size="sm" onClick={() => apply([mark])}>اعتماد</Button>}
              <Button size="sm" variant="secondary" onClick={() => setSuggestions(items => items.filter(item => item.word.id !== word.id))}>تجاهل</Button>
            </li>;
          })}
        </ul>
      </details>}
    </section>}/>
}
