import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

const url = '/school-donations/';
const statuses = { PENDING: 'بانتظار المراجعة', CONFIRMED: 'مؤكد', REJECTED: 'مرفوض' };

export function DonationReceipt({ campaignId }) {
  const totals = useQuery({
    queryKey: ['school-donation-totals', campaignId],
    queryFn: async ({ signal }) => (await api.get(url + 'totals/' + campaignId, { signal })).data,
  });
  const submit = useMutation({ mutationFn: data => api.post(url + 'submit', data) });
  return <section className="box">
    <h2>إيصال المساهمة</h2>
    {totals.isError ? <p role="alert">تعذّر تحميل المساهمات المؤكدة.</p>
      : totals.isPending ? <p role="status">جارٍ تحميل المساهمات المؤكدة…</p>
      : totals.data.length ? <ul>{totals.data.map(total => <li key={total.currency}>
        المساهمات المؤكدة — <bdi>{total.amount} {total.currency}</bdi>
      </li>)}</ul> : <p>لا توجد مساهمات مؤكدة لهذه الحملة.</p>}
    <form onSubmit={event => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      data.set('campaignId', campaignId);
      submit.mutate(data, { onSuccess: () => event.target.reset() });
    }}>
      <div className="formgrid">
        <label>مرجع التحويل<input name="reference" required minLength={6} maxLength={80} pattern="[A-Za-z0-9][A-Za-z0-9_\-]{5,79}" /></label>
        <label>المبلغ<input name="amount" required inputMode="decimal" pattern="[0-9]{1,11}(\.[0-9]{1,3})?" /></label>
        <label>العملة<select name="currency">{['ILS', 'USD', 'JOD', 'EUR'].map(currency => <option key={currency}>{currency}</option>)}</select></label>
        <label>صورة الإيصال أو PDF<input name="receipt" type="file" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf" required /></label>
      </div>
      <button type="submit" className="btn" disabled={submit.isPending}>إرسال الإيصال للمراجعة</button>
      {submit.isSuccess && <p role="status">استُلم الإيصال، وسيضاف المبلغ بعد تأكيد الإدارة.</p>}
      {submit.isError && <p role="alert">{submit.error.response?.status === 409
        ? 'سُجل مرجع التحويل أو الإيصال مسبقًا.' : 'تعذّر إرسال الإيصال. تحقق من الحقول ونوع الملف وحجمه.'}</p>}
    </form>
  </section>;
}

export function DonationReviews() {
  const client = useQueryClient();
  const [pending, setPending] = useState(null);
  const rows = useQuery({
    queryKey: ['school-donation-review'],
    queryFn: async ({ signal }) => (await api.get(url + 'admin', { signal })).data,
    meta: { persistOffline: false },
  });
  const review = useMutation({
    mutationFn: ({ id, status }) => api.patch(url + 'admin/' + id, { status }),
    onSuccess: async () => {
      setPending(null);
      await client.invalidateQueries({ queryKey: ['school-donation-review'] });
      await client.invalidateQueries({ queryKey: ['school-donation-totals'] });
    },
  });
  const download = useMutation({ mutationFn: async id => {
    const { data } = await api.get(url + 'admin/' + id + '/file', { responseType: 'blob' });
    const local = URL.createObjectURL(data);
    const link = document.createElement('a');
    link.href = local;
    link.download = 'receipt.' + ({ 'application/pdf': 'pdf', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[data.type] ?? 'jpg');
    link.click();
    setTimeout(() => URL.revokeObjectURL(local), 1000);
  } });
  return <section>
    <h2>مراجعة إيصالات المساهمات</h2>
    {rows.isPending && <p role="status">جارٍ تحميل الإيصالات…</p>}
    {(rows.isError || review.isError || download.isError) && <p role="alert">تعذّرت العملية. قد يكون الإيصال قد روجع بالفعل.</p>}
    {rows.data?.length === 0 && <p>لا توجد إيصالات.</p>}
    {pending && <div className="box" role="alertdialog" aria-label="تأكيد مراجعة الإيصال">
      <p>{pending.status === 'CONFIRMED' ? 'سيضاف المبلغ المؤكد إلى إجمالي الحملة.' : 'سيُرفض الإيصال دون احتساب المبلغ.'}</p>
      <button className="btn" disabled={review.isPending} onClick={() => review.mutate(pending)}>تأكيد الإجراء</button>
      <button className="btn outline" disabled={review.isPending} onClick={() => setPending(null)}>إلغاء</button>
    </div>}
    <div className="tablewrap"><table><thead><tr>
      <th>الحملة</th><th>مرجع التحويل</th><th>المبلغ</th><th>الحالة</th><th>الإجراءات</th>
    </tr></thead><tbody>{rows.data?.map(row => <tr key={row.id}>
      <td>{row.title}</td><td><bdi>{row.reference}</bdi></td><td><bdi>{row.amount} {row.currency}</bdi></td><td>{statuses[row.status]}</td>
      <td><div className="actions">
        <button className="btn small outline" disabled={download.isPending} onClick={() => download.mutate(row.id)}>تنزيل الإيصال</button>
        {row.status === 'PENDING' && <>
          <button className="btn small" onClick={() => setPending({ id: row.id, status: 'CONFIRMED' })}>قبول</button>
          <button className="btn small outline" onClick={() => setPending({ id: row.id, status: 'REJECTED' })}>رفض</button>
        </>}
      </div></td>
    </tr>)}</tbody></table></div>
  </section>;
}
