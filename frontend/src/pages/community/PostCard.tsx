import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { api, apiError } from '@/lib/api';
import { publicSiteOrigin } from '@/lib/app-links';
import { notifyWriteSuccess } from '@/lib/write-feedback';
import { Avatar, Button, Card, Input, Modal, Textarea, useConfirm } from '@/components/ui';
import { IconHeart, IconChat, IconEdit, IconTrash } from '@/components/ui/Icons';

import CommunityImage from './CommunityImage';
import MentionText, { type Mention } from './MentionText';
import LinkedText from '@/components/LinkedText';
import type { Conversation } from '@/types';
import ReportContentDialog, { type ReportTarget } from '@/components/ReportContentDialog';

type Person = { id: string; fullName: string; avatarUrl?: string | null };
export type CommunityPost = {
  id: string; synced?: number; body: string; mediaIds?: string[]; audience?: 'ALL'|'SELECTED'; mentions?: Mention[]; schoolPost: boolean; createdAt: string;
  author: Person; likes: {user: Person}[]; _count: {likes: number; comments: number};
  comments: {id: string; synced?: number; body: string; parentId?: string | null; user: Person; _count?: {likes: number}}[];
};

export default function PostCard({post, userId, school, expanded = false, highlightedComment}: {
  post: CommunityPost; userId: string; school?: {name: string; logoUrl: string | null}; expanded?: boolean; highlightedComment?: string | null;
}) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [showComments, setShowComments] = useState(expanded);
  const [showLikers, setShowLikers] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [shareNote, setShareNote] = useState('');
  const [shareSearch, setShareSearch] = useState('');
  const [shareTargets, setShareTargets] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [reply, setReply] = useState('');
  const [edit, setEdit] = useState<{id: string; kind: 'posts' | 'comments'; body: string} | null>(null);
  const [heart, setHeart] = useState(false);
  const [reportTarget, setReportTarget] = useState<ReportTarget | null>(null);
  const heartTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(heartTimer.current), []);
  useEffect(() => { if (expanded) setShowComments(true); }, [expanded]);
  const liked = post.likes.some(like => like.user.id === userId);
  const postUrl = `${publicSiteOrigin()}/community/posts?post=${encodeURIComponent(post.id)}`;
  const conversations = useQuery({
    queryKey: ['chat', 'conversations'],
    queryFn: async () => (await api.get<Conversation[]>('/chat/conversations')).data,
    enabled: showShare,
  });
  const sendToChat = useMutation({
    mutationFn: (conversationIds: string[]) => Promise.all(conversationIds.map(conversationId => api.post(`/chat/conversations/${conversationId}/messages`, {
      body: shareNote.trim() || 'شارك منشورًا معك',
      attachmentUrl: `community-post:${post.id}`,
    }))),
    onSuccess: (responses) => {
      toast.success(responses.some(response => response.data?.synced === 0) ? 'حُفظت المشاركة وستُرسل عند عودة الاتصال' : 'تمت مشاركة المنشور في المحادثة');
      void queryClient.invalidateQueries({ queryKey: ['chat'] });
      setShareTargets([]); setShareNote(''); setShareSearch('');
      setShowShare(false);
    },
    onError: error => toast.error(apiError(error)),
  });
  const action = useMutation({
    mutationFn: async ({path, body, method = 'post'}: {path: string; body?: string; method?: 'post' | 'patch' | 'delete'}) =>
      method === 'delete' ? api.delete(path) : method === 'patch' ? api.patch(path, {body}) : api.post(path, body === undefined ? undefined : {body}),
    onSuccess: (response, variables) => {
      void queryClient.invalidateQueries({queryKey: ['community']});
      if (variables.method === 'patch') { setEdit(null); notifyWriteSuccess(response, 'تم حفظ التعديل'); }
      if (variables.path.endsWith('/comments')) { setDraft(''); setShowComments(true); }
      if (variables.path.endsWith('/replies')) { setReply(''); setReplyTo(null); setShowComments(true); }
    },
    onError: error => toast.error(apiError(error, 'تعذر حفظ التغيير. حاول مجددًا.')),
  });
  const like = (double = false) => {
    if (action.isPending) return;
    if (double || !liked) { setHeart(true); clearTimeout(heartTimer.current); heartTimer.current = setTimeout(() => setHeart(false), 500); }
    if (!double || !liked) action.mutate({path: `/community/posts/${post.id}/like`});
  };
  const share = async () => {
    try {
      if (navigator.share) await navigator.share({title: 'منشور من دوائر القرآن الكريم', url: postUrl});
      else { await navigator.clipboard.writeText(postUrl); toast.success('تم نسخ رابط المنشور'); }
    } catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) toast.error('تعذرت المشاركة؛ حاول مجددًا'); }
  };
  const name = post.schoolPost ? school?.name || 'المدرسة' : post.author.fullName;
  const profileUrl = post.schoolPost ? '/community/school' : `/community/users/${post.author.id}`;
  return <article id={`community-post-${post.id}`} className={`community-post ${expanded ? 'community-post-highlight' : ''}`}>
    <Card>
      <header className="post-author">
        <Link to={profileUrl}><Avatar name={name} src={post.schoolPost ? school?.logoUrl : post.author.avatarUrl} size={44}/></Link>
        <div className="min-w-0 flex-1"><Link className="font-bold hover:underline" to={profileUrl}>{name}</Link><span className="text-xs text-slate-500">{post.audience==='SELECTED'?'أشخاص محددون · ':''}</span><time className="block text-xs text-slate-500" dateTime={post.createdAt}>{new Date(post.createdAt).toLocaleString('ar')}</time></div>
        <details className="post-options"><summary aria-label="خيارات المنشور">•••</summary><div>
          {post.author.id === userId ? <><button type="button" onClick={() => setEdit({id: post.id, kind: 'posts', body: post.body})}><IconEdit size={16}/>تعديل</button>
          <button type="button" disabled={action.isPending} className="text-red-600" onClick={async () => { if (await confirm({title: 'حذف المنشور', message: 'هل تريد حذف هذا المنشور؟', variant: 'danger'})) action.mutate({path: `/community/posts/${post.id}`, method: 'delete'}); }}><IconTrash size={16}/>حذف</button></>:
          <button type="button" className="text-red-600" onClick={() => setReportTarget({type:'POST',id:post.id,label:'المنشور'})}>⚑ إبلاغ</button>}
        </div></details>
      </header>
      {post.synced === 0 && <p role="status" className="mt-3 text-xs text-amber-700">بانتظار المزامنة — محفوظ على الجهاز</p>}
      <div className="post-content" onDoubleClick={() => like(true)}>
        <p className="whitespace-pre-wrap break-words"><MentionText body={post.body} mentions={post.mentions}/></p>
        {heart && <span className="post-heart" aria-hidden="true"><IconHeart size={64}/></span>}
      </div>
      {post.mediaIds?.map(id=><CommunityImage key={id} id={id}/>)}
      <div className="post-counts"><button type="button" onClick={() => setShowLikers(value => !value)} aria-expanded={showLikers}>{post._count.likes} إعجاب · {showLikers ? 'إخفاء الأسماء' : 'عرض الأسماء'}</button><span>{post._count.comments} تعليق</span></div>
      <div className="post-actions">
        <button type="button" disabled={action.isPending} aria-pressed={liked} onClick={() => like()}><IconHeart size={19}/>{liked ? 'أعجبني' : 'إعجاب'}</button>
        <button type="button" aria-expanded={showComments} onClick={() => setShowComments(value => !value)}><IconChat size={19}/>التعليقات</button>
        <button type="button" onClick={() => setShowShare(true)}><span aria-hidden="true">↗</span>مشاركة</button>
      </div>
      {showLikers && <div className="post-likers"><h3 className="mb-3 text-sm font-bold">الأشخاص الذين أعجبوا بالمنشور</h3><div className="flex flex-wrap gap-3">{post.likes.map(like => <Link key={like.user.id} to={`/community/users/${like.user.id}`} className="flex items-center gap-2 text-sm"><Avatar name={like.user.fullName} src={like.user.avatarUrl} size={28}/>{like.user.fullName}</Link>)}</div>{post._count.likes > post.likes.length && <p className="text-xs text-slate-500">يتم عرض أول {post.likes.length} إعجاب</p>}</div>}
      {showComments && <div className="post-comments">
        {post.comments.map(comment => <div key={comment.id} id={`community-comment-${comment.id}`} className={`post-comment ${comment.parentId ? 'post-comment-reply' : ''} ${highlightedComment === comment.id ? 'ring-2 ring-emerald-500' : ''}`}>
          <Link className="font-bold" to={`/community/users/${comment.user.id}`}>{comment.user.fullName}</Link><p className="whitespace-pre-wrap break-words"><LinkedText text={comment.body}/></p>
          {comment.synced === 0 && <small>بانتظار المزامنة</small>}
          <div className="flex flex-wrap gap-3 text-xs text-slate-600">
            <button type="button" disabled={action.isPending} onClick={() => action.mutate({path: `/community/comments/${comment.id}/like`})}>♡ إعجاب {comment._count?.likes ?? 0}</button>
            <button type="button" onClick={() => { setReplyTo(replyTo === comment.id ? null : comment.id); setReply(''); }}>رد</button>
            {comment.user.id === userId && <button type="button" onClick={() => setEdit({id: comment.id, kind: 'comments', body: comment.body})}>تعديل</button>}
            {comment.user.id !== userId && <button type="button" className="text-red-600" onClick={() => setReportTarget({type:'COMMENT',id:comment.id,label:'التعليق'})}>⚑ إبلاغ</button>}
          </div>
          {replyTo === comment.id && <form className="mt-2 flex gap-2" onSubmit={event => { event.preventDefault(); if (reply.trim()) action.mutate({path: `/community/comments/${comment.id}/replies`, body: reply}); }}><Input aria-label="اكتب ردك" maxLength={500} value={reply} onChange={event => setReply(event.target.value)} className="min-w-0 flex-1"/><Button type="submit" loading={action.isPending} disabled={!reply.trim()}>رد</Button></form>}
        </div>)}
        {post.comments.length === 0 && <p className="py-3 text-center text-sm text-slate-500">ابدأ الحوار بتعليق لطيف.</p>}
      </div>}
      <form className="mt-4 flex gap-2" onSubmit={event => { event.preventDefault(); if (draft.trim()) action.mutate({path: `/community/posts/${post.id}/comments`, body: draft}); }}>
        <Input aria-label="اكتب تعليقًا" placeholder="اكتب تعليقًا…" maxLength={500} value={draft} onChange={event => setDraft(event.target.value)} className="min-w-0 flex-1"/><Button type="submit" loading={action.isPending} disabled={!draft.trim()}>تعليق</Button>
      </form>
      <Modal open={!!edit} onClose={() => { if (!action.isPending) setEdit(null); }} title={edit?.kind === 'posts' ? 'تعديل المنشور' : 'تعديل التعليق'}>
        {edit && <form className="space-y-4" onSubmit={event => { event.preventDefault(); if (edit.body.trim()) action.mutate({path: `/community/${edit.kind}/${edit.id}`, method: 'patch', body: edit.body}); }}><Textarea label="المحتوى" rows={5} value={edit.body} maxLength={edit.kind === 'posts' ? 2000 : 500} onChange={event => setEdit({...edit, body: event.target.value})}/><Button type="submit" loading={action.isPending} disabled={!edit.body.trim()}>حفظ التعديل</Button></form>}
      </Modal>
      <ReportContentDialog target={reportTarget} onClose={() => setReportTarget(null)}/>
      <Modal open={showShare} onClose={() => setShowShare(false)} title="مشاركة المنشور" size="sm">
        <div className="space-y-3">
          <div className="share-post-preview">
            <div className="flex items-center gap-2"><Avatar name={name} src={post.schoolPost ? school?.logoUrl : post.author.avatarUrl} size={34}/><strong className="text-sm">{name}</strong></div>
            <p>{post.body}</p>
          </div>
          <Input aria-label="بحث عن شخص أو مجموعة" placeholder="ابحث عن شخص أو مجموعة…" value={shareSearch} onChange={event=>setShareSearch(event.target.value)}/>
          {conversations.isLoading && <p className="text-sm">جارٍ تحميل المحادثات...</p>}
          {conversations.isError && <p role="alert" className="text-sm text-red-700">تعذر تحميل المحادثات. <button type="button" className="underline" onClick={() => void conversations.refetch()}>إعادة المحاولة</button></p>}
          {conversations.data?.length === 0 && <p className="text-sm text-slate-600">لا توجد محادثات متاحة بعد.</p>}
          <div className="max-h-64 space-y-1 overflow-y-auto">
            {conversations.data?.filter(conversation => conversation.canPost && conversation.title.toLocaleLowerCase('ar').includes(shareSearch.trim().toLocaleLowerCase('ar'))).map(conversation =>
              <button key={conversation.id} type="button" disabled={sendToChat.isPending} aria-pressed={shareTargets.includes(conversation.id)} onClick={() => setShareTargets(current=>current.includes(conversation.id)?current.filter(id=>id!==conversation.id):[...current,conversation.id])} className={`flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-start hover:bg-primary-50 disabled:opacity-50 ${shareTargets.includes(conversation.id)?'bg-primary-50 ring-1 ring-primary-300':''}`}>
                <Avatar name={conversation.title} src={conversation.avatarUrl} size={36}/><span className="min-w-0 flex-1 truncate">{conversation.title}</span><span className={`grid h-5 w-5 place-items-center rounded-full border ${shareTargets.includes(conversation.id)?'border-primary-600 bg-primary-600 text-white':'border-slate-300'}`}>{shareTargets.includes(conversation.id)?'✓':''}</span>
              </button>)}
          </div>
          <Textarea label="اكتب رسالة (اختياري)" rows={2} maxLength={500} value={shareNote} onChange={event=>setShareNote(event.target.value)} placeholder="اكتب شيئًا مع المنشور…"/>
          <Button className="w-full" loading={sendToChat.isPending} disabled={!shareTargets.length} onClick={()=>sendToChat.mutate(shareTargets)}>إرسال إلى {shareTargets.length || ''}</Button>
          <Button variant="secondary" onClick={() => void share()}>مشاركة خارج التطبيق أو نسخ الرابط</Button>
        </div>
      </Modal>
    </Card>
  </article>;
}
