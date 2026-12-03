import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, ErrorState, LoadingState, Modal, Select } from '@/components/ui';
import { api, apiError } from '@/lib/api';
import { formatDateShort } from '@/lib/format';
import type { ExamEligibility, ExamRequest } from '@/types';
import { examPathLabels, examRequestLabels } from './exam-path-labels';

type Committee = NonNullable<ExamRequest['preferredCommittee']> & { members: Array<{ name: string }> };

export function StudentExamPath({ studentId }: { studentId: string }) {
  const client = useQueryClient();
  const [expanded, setExpanded] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [error, setError] = useState('');
  const sending = useRef(false);
  const eligibility = useQuery({
    queryKey: ['exams', 'eligibility', studentId],
    queryFn: async () => (await api.get<ExamEligibility>(`/exams/eligibility/${studentId}`)).data,
  });
  const requests = useQuery({
    queryKey: ['exams', 'student-requests', studentId],
    queryFn: async () => (await api.get<{ data: ExamRequest[] }>('/exams/requests', { params: { studentId, sortOrder: 'desc', limit: 100 } })).data,
  });
  const committees = useQuery({
    queryKey: ['exams', 'request-committees'], enabled: requestOpen,
    queryFn: async () => (await api.get<Committee[]>('/exams/request-committees')).data,
  });
  const path = eligibility.data?.path;
  const available = path?.find(row => row.status === 'AVAILABLE');
  const section = eligibility.data?.progression.find(row => row.code === available?.code);
  const selected = committees.data?.find(row => row.id === selectedId);
  const submit = useMutation({
    mutationFn: async () => {
      if (!navigator.onLine) throw new Error('يلزم الاتصال بالإنترنت لتقديم الطلب');
      if (!selected || !available) throw new Error('اختر لجنة للاختبار المتاح');
      return api.post('/exams/student-requests', {
        studentId, preferredCommitteeId: selected.id,
        ...(section ? { sectionIds: [section.id] } : { combinedStage: available.code }),
      });
    },
    onSuccess: async () => {
      setRequestOpen(false);
      setSelectedId('');
      await client.invalidateQueries({ queryKey: ['exams'] });
    },
    onError: cause => {
      setError(apiError(cause, cause instanceof Error ? cause.message : 'تعذر تقديم الطلب'));
      void client.invalidateQueries({ queryKey: ['exams', 'student-requests', studentId] });
    },
    onSettled: () => { sending.current = false; },
  });

  return <Card title="مسار اختباراتي" className="mb-5">
    {eligibility.isPending ? <LoadingState rows={3} /> : eligibility.isError ?
      <ErrorState message="تعذر تحميل مسار الاختبارات" onRetry={() => eligibility.refetch()} /> :
      <>
        {available ? <div className="exam-next-stage">
          <div><span>متاح للتقديم</span><h3>{available.name}</h3></div>
          <Button onClick={() => { setError(''); setRequestOpen(true); }}>طلب اختبار</Button>
        </div> : <p className="text-sm text-slate-500">لا يوجد اختبار متاح للتقديم حاليًا.</p>}
        {!!path?.length && <>
          <Button variant="ghost" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? 'طي مسار الاختبارات' : 'عرض مسار الاختبارات'}</Button>
          {expanded && <ol className="exam-path-list">
            {path.map(row => <li key={row.code}><span>{row.name}</span><Badge>{examPathLabels[row.status]}</Badge></li>)}
          </ol>}
        </>}
      </>}
    <section className="exam-request-history">
      <h3>طلباتي</h3>
      {requests.isPending ? <LoadingState rows={2} /> : requests.isError ?
        <ErrorState message="تعذر تحميل الطلبات" onRetry={() => requests.refetch()} /> :
        requests.data?.data.length ? <ul className="exam-path-list">
          {requests.data.data.map(row => <li key={row.id}><div>
            <strong>{path?.find(stage => stage.code === row.combinedStage)?.name ?? row.section.name}</strong>
            <p>{row.preferredCommittee ? `لجنة ${row.preferredCommittee.number} · ` : ''}{formatDateShort(row.createdAt)}</p>
            {row.reviewNote && <p>{row.reviewNote}</p>}
          </div><Badge>{examRequestLabels[row.status]}</Badge></li>)}
        </ul> : <p className="text-sm text-slate-500">لا توجد طلبات مسجلة.</p>}
    </section>
    {requestOpen && <Modal open title="طلب اختبار" onClose={() => { if (!sending.current) setRequestOpen(false); }}>
      <form className="space-y-4" onSubmit={event => {
        event.preventDefault();
        if (sending.current || !selected || !available) return;
        sending.current = true;
        setError('');
        submit.mutate();
      }}>
        <p className="font-bold">{available?.name}</p>
        {committees.isError ? <ErrorState message="تعذر تحميل اللجان المتاحة" onRetry={() => committees.refetch()} /> :
          <Select label="رقم اللجنة" required value={selectedId} disabled={committees.isPending || submit.isPending}
            onChange={event => { setSelectedId(event.target.value); setError(''); }}>
            <option value="">{committees.isPending ? 'جارٍ تحميل اللجان' : 'اختر رقم اللجنة'}</option>
            {committees.data?.map(row => <option key={row.id} value={row.id}>{row.number}</option>)}
          </Select>}
        {committees.data?.length === 0 && <p>لا توجد لجان قادمة متاحة.</p>}
        {selected && <dl className="exam-committee-details">
          <div><dt>الموعد</dt><dd>{new Date(selected.heldAt).toLocaleString('ar', {
            dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Riyadh',
          })} بتوقيت الرياض</dd></div>
          <div><dt>المكان</dt><dd>{selected.location}</dd></div>
          <div><dt>الممتحنون</dt><dd>{selected.members.map(member => member.name).join('، ') || 'يحدد عند اعتماد الطلب'}</dd></div>
        </dl>}
        {error && <p role="alert" className="text-red-700">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" disabled={submit.isPending} onClick={() => setRequestOpen(false)}>إلغاء</Button>
          <Button type="submit" loading={submit.isPending} disabled={!selected || !available}>تأكيد الطلب</Button>
        </div>
      </form>
    </Modal>}
  </Card>;
}
