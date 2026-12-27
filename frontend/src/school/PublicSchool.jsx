import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { IconBook, IconClipboard, IconClock, IconAward, IconLock, IconUsers, IconHeart, IconChevronLeft, IconChevronDown, IconMenu, IconX, IconPhone, IconMail, IconInfo } from '@/components/ui/Icons';
import { schoolPath, publicPageLabels, isSchoolPageVisible } from './routes';
import { schoolMediaUrl } from './SchoolMedia';
import { SchoolCollectionPreview, PublishedContentSection } from './ManagedContent';
import { SchoolReviewsPreview } from './SchoolServices';
import { SocialLinks } from './SocialLinks';
import { contactHref } from './contactLinks';

const defaultName = 'مدرسة عبدالله بن عمر';
const defaultTagline = 'لتعليم القرآن الكريم والسنة النبوية';
const defaultNav = Object.entries({home:'الرئيسية',about:'من نحن',programs:'البرامج',news:'الإعلام',achievements:'الإنجازات',kids:'عالم الطفل',services:'الخدمات الإلكترونية',contact:'تواصل معنا'}).map(([route,label])=>({route,label,visible:true}));
const menus = {about:['staff'], news:['events','gallery'], kids:['library']};
const parents = {'staff-detail':'about',staff:'about','program-detail':'programs','news-detail':'news',events:'news',gallery:'news','album-detail':'news','story-detail':'achievements','resource-detail':'kids',game:'kids',library:'kids','apply-form':'services','apply-success':'services',apply:'services',track:'services',verify:'services',support:'contact','campaign-detail':'donate'};
const shown = (c,r) => isSchoolPageVisible(r,c);
const pageLink = (r) => schoolPath(r);

function Brand({configuration:c}) {
  const [failed,setFailed] = useState('');
  const logo = c.logo || c.fallbackLogo;
  const src = failed === logo ? c.fallbackLogo : logo;
  return <Link to="/" className="school-brand" aria-label={(c.name || defaultName)+' – الرئيسية'}>
    {src && <img src={src} alt="" width="52" height="52" onError={()=>setFailed(logo)} />}
    <span><strong>{c.name || defaultName}</strong><small>{c.tagline || defaultTagline}</small></span>
  </Link>;
}
export function PublicHeader({route,configuration:c}) {
  const [open,setOpen] = useState(false);
  const [expanded,setExpanded] = useState(null);
  const saved = c.navigation ?? [];
  const links = [...saved,...defaultNav.filter(item=>!saved.some(s=>s.route===item.route))].filter(item=>item.visible && shown(c,item.route));
  const active = parents[route] ?? route;
  const close=()=>{setOpen(false);setExpanded(null);};
  useEffect(()=>{setOpen(false);setExpanded(null);},[route]);
  const donateAction = shown(c,'donate') && <Link className="btn outline" to={pageLink('donate')} onClick={close}><IconHeart size={17}/> ساهم معنا</Link>;
  return <header className="school-header"><div className="wrap school-header-bar">
    <Brand configuration={c}/>
    <nav className={'school-nav'+(open?' is-open':'')} id="school-main-nav" aria-label="التنقل الرئيسي" onKeyDown={e=>{if(e.key==='Escape')close();}}>
      {links.map(item=>{
        const children=(menus[item.route]??[]).filter(r=>shown(c,r));
        return <div className="school-nav-item" key={item.route}><div className="school-nav-caption">
          <Link to={pageLink(item.route)} aria-current={active===item.route?'page':undefined} onClick={close}>{item.label}</Link>
          {!!children.length && <button className="school-nav-expand" type="button" aria-label={'خيارات '+item.label} aria-expanded={expanded===item.route} onClick={()=>setExpanded(expanded===item.route?null:item.route)}><IconChevronDown size={15}/></button>}
        </div>{!!children.length && expanded===item.route && <div className="school-subnav">{children.map(r=><Link key={r} to={pageLink(r)} onClick={close}>{publicPageLabels[r]}</Link>)}</div>}</div>;
      })}
      {donateAction && <div className="school-mobile-actions">{donateAction}</div>}
    </nav>
    <div className="school-header-actions">{donateAction}<Link className="btn gold school-login-action" to="/login" onClick={close}><IconLock size={15}/> تسجيل الدخول</Link></div>
    <button type="button" className="school-menu-toggle" aria-controls="school-main-nav" aria-expanded={open} aria-label={open?'إغلاق القائمة':'فتح القائمة'} onClick={()=>{setOpen(!open);setExpanded(null);}}>{open?<IconX size={25}/>:<IconMenu size={25}/>}</button>
  </div></header>;
}
export function ContactLinks({configuration:c}) {
  return <div className="school-contact-links">{[['address','العنوان',IconInfo,c.contactAddress],['email','البريد الإلكتروني',IconMail,c.contactEmail],['phone','الهاتف',IconPhone,c.contactPhone]].filter(([, , ,v])=>v).map(([kind,label,Icon,value])=>{
    const href=contactHref(kind,value); const body=<><Icon size={20}/><span><small>{label}</small><strong dir="auto">{value}</strong></span></>;
    return href?<a key={kind} href={href}>{body}</a>:<div key={kind}>{body}</div>;
  })}</div>;
}
export function PublicFooter({configuration:c}) {
  const groups=[['عن المدرسة',['about','programs','staff','achievements']],['المركز الإعلامي',['news','events','gallery','reviews']],['الخدمات والتواصل',['services','apply','track','donate','contact','support','kids','library','verify','privacy']]];
  return <footer className="school-footer"><div className="wrap school-footer-main"><div className="school-footer-identity"><Brand configuration={c}/>{c.footerText&&<p>{c.footerText}</p>}<SocialLinks links={c.socialLinks}/><ContactLinks configuration={c}/></div>
    {groups.map(([title,items])=>{const visible=items.filter(r=>shown(c,r));return visible.length?<div className="school-footer-links" key={title}><h3>{title}</h3>{visible.map(r=><Link key={r} to={pageLink(r)}>{publicPageLabels[r]}</Link>)}</div>:null;})}
  </div><div className="wrap school-footer-bottom"><span>© {new Date().getFullYear()} {c.name||defaultName}</span>{shown(c,'privacy')&&<Link to={pageLink('privacy')}>سياسة الخصوصية</Link>}</div></footer>;
}
function HeroImage({id}) {
  const [failed,setFailed]=useState(0);const [loaded,setLoaded]=useState(false);
  if(failed>=2)return null;
  return <div className="school-hero-media">{!loaded&&<span className="school-hero-loading" role="status">جارٍ تحميل الصورة…</span>}<img src={schoolMediaUrl('/api/school-media/files/'+id,failed===1)} alt="من أنشطة المدرسة" width="900" height="660" decoding="async" fetchPriority="high" onLoad={()=>setLoaded(true)} onError={()=>{setLoaded(false);setFailed(n=>n+1);}}/></div>;
}
function Hero({configuration:c}) {
  const actions=[[c.primaryActionRoute||'apply',c.primaryActionLabel||'طلب التحاق','gold'],[c.secondaryActionRoute||'programs',c.secondaryActionLabel||'اكتشف برامجنا','outline']];
  return <section className="school-hero"><div className="wrap school-hero-layout"><div className="hero-copy school-hero-copy">
    <p className="school-eyebrow">{c.tagline||defaultTagline}</p>
    <h1>{c.heroTitle||'بالقرآن نبني جيلًا، وبالسنة نغرس القيم'}</h1><p className="school-hero-description">{c.heroText||'نتعلم كتاب الله، ونعمل به، ونرتقي بأخلاقنا من خلال الحفظ والتلاوة والتربية.'}</p>
    <div className="actions">{actions.filter(([r])=>['apply','programs','contact','services','donate'].includes(r)&&shown(c,r)).map(([r,label,style],i)=><Link className={'btn '+style} to={pageLink(r)} key={i}>{label}{i===0&&<IconChevronLeft size={18}/>}</Link>)}</div>
  </div>{typeof c.heroMediaId==='string'&&/^[a-f0-9-]{36}$/i.test(c.heroMediaId)&&<HeroImage id={c.heroMediaId} key={c.heroMediaId}/>}</div></section>;
}
const services=[['apply','طلب التحاق','التسجيل في الحلقات والدورات',IconClipboard],['track','متابعة الطلب','الاستعلام برقم الطلب',IconClock],['verify','التحقق من الشهادة','التحقق من شهادات المدرسة',IconAward],['login','تسجيل الدخول','الدخول إلى النظام الإلكتروني',IconLock]];
export function ServiceLinks({configuration:c}) {
  return <div className="school-service-grid">{services.filter(([r])=>shown(c,r)).map(([r,title,desc,Icon])=><Link key={r} className="school-service-link" to={pageLink(r)}><span className="school-service-icon"><Icon size={25}/></span><span><strong>{title}</strong><small>{desc}</small></span><IconChevronLeft size={17}/></Link>)}</div>;
}
function Intro({configuration:c}) {
  return <section className="school-intro section"><div className="wrap school-intro-panel"><div className="school-intro-copy"><h2>من نحن</h2><p>{c.aboutText||'مدرسة قرآنية تعنى بتحفيظ القرآن الكريم وتعليم السنة وأحكام التلاوة والتجويد، وتسعى إلى تنشئة جيل متمسك بقيم الإسلام وأخلاقه.'}</p><Link className="school-more" to={pageLink('about')}>تعرّف على المدرسة <IconChevronLeft size={18}/></Link></div><div className="school-intro-links">{[['programs','البرامج القرآنية',IconBook],['staff','الكادر التعليمي والإداري',IconUsers],['achievements','إنجازات المدرسة',IconAward]].filter(([r])=>shown(c,r)).map(([r,label,Icon])=><Link key={r} to={pageLink(r)}><Icon size={23}/><strong>{label}</strong><IconChevronLeft size={17}/></Link>)}</div></div></section>;
}
const titles={programs:'برامجنا القرآنية',stats:'المدرسة في أرقام',news:'أخبارنا وأنشطتنا',achievements:'إنجازات المدرسة',events:'الفعاليات',gallery:'معرض الوسائط',reviews:'آراء الأهالي والزوار',donate:'ساهم معنا'};
function CollectionSection({id}) {
  return <section className={'school-home-section section school-section-'+id}><div className="wrap"><div className="school-section-heading section-title"><h2>{titles[id]}</h2>{id!=='stats'&&<Link className="school-more" to={pageLink(id)}>عرض الكل <IconChevronLeft size={17}/></Link>}</div>{id==='reviews'?<SchoolReviewsPreview/>:<SchoolCollectionPreview route={id}/>}</div></section>;
}
export const defaultHomeBlockIds=['hero','stats','services','about','programs','news','achievements','events','gallery','reviews','donate','contact'];
export function PublicHome({configuration:c}) {
  const saved=c.blocks??[];const blocks=[...saved,...defaultHomeBlockIds.filter(id=>!saved.some(s=>s.id===id)).map(id=>({id,visible:true}))];
  return <>{blocks.filter(b=>b.visible&&shown(c,b.id)).map(({id})=>{
    if(id==='hero')return <Hero key={id} configuration={c}/>;
    if(id==='services')return <section className="section school-quick-section" key={id}><div className="wrap"><div className="school-section-heading section-title"><h2>الخدمات الإلكترونية</h2><Link className="school-more" to={pageLink('services')}>جميع الخدمات <IconChevronLeft size={17}/></Link></div><ServiceLinks configuration={c}/></div></section>;
    if(id==='about')return <Intro key={id} configuration={c}/>;
    if(id==='contact')return <section className="section" key={id}><div className="wrap school-contact-panel"><div><h2>تواصل مع المدرسة</h2><p>نسعد باستفساراتكم ومقترحاتكم.</p><Link className="btn" to={pageLink('contact')}>تواصل معنا <IconChevronLeft size={17}/></Link></div><ContactLinks configuration={c}/></div></section>;
    return titles[id]?<CollectionSection key={id} id={id}/>:null;
  })}{shown(c,'news')&&c.sections?.filter(s=>s.visible).map(s=><PublishedContentSection section={s} key={s.id}/>)}</>;
}
export function PublicPageHeading({route,title}) {
  return <section className="school-page-heading"><div className="wrap"><div className="school-crumb"><Link to="/">الرئيسية</Link><IconChevronLeft size={14}/><span>{title||publicPageLabels[route]}</span></div><h1>{title||publicPageLabels[route]}</h1></div></section>;
}
export function BackToTop(){
  const [show,setShow]=useState(false);
  useEffect(()=>{const update=()=>setShow(window.scrollY>650);update();window.addEventListener('scroll',update,{passive:true});return()=>window.removeEventListener('scroll',update);},[]);
  return show?<button className="school-back-top" aria-label="العودة إلى أعلى الصفحة" onClick={()=>window.scrollTo({top:0,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})}>↑</button>:null;
}
