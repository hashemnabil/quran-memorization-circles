import { useSchoolIdentity } from './useSchoolIdentity';
import { contactHref } from './contactLinks';
import { SocialLinks } from './SocialLinks';
import { Fragment, createElement, useCallback, useEffect, useLayoutEffect, useReducer, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { IconPost, IconCamera, IconClipboard } from '@/components/ui/Icons';
import interactionsCss from './interactions.css?inline';
import approvedCss from '../school-preview/design.css?inline';
import { createSchoolDesign } from './design';
import { createHandlers } from './actions';
import { schoolPath, schoolRoutes, isSchoolPageVisible } from './routes';
import { ContentManagement, PublicManagedContent, SchoolCollectionPreview, SchoolNewsPreview, PublishedContentSection, adminCollection, publicCollection } from './ManagedContent';
import { SchoolMediaManagement, schoolMediaUrl } from './SchoolMedia';
import { AdmissionAdmin, AdmissionPublic, isAdmissionAdmin, isAdmissionPublic } from './Admissions';
import { SchoolReviewsPreview, SchoolService, SchoolServiceAdmin, isSchoolService, isSchoolServiceAdmin } from './SchoolServices';
import { SchoolCmsAdmin, isCmsAdmin, usePublishedSchoolConfiguration } from './SchoolCms';
import './fonts.css';

const scopedCss = ':host{all:initial}' + approvedCss
  .replace(/@font-face\{[^}]+\}/g, '')
  .replace('font-family:Arabic,', 'font-family:"School Arabic",')
  .replace(':root{', ':host{')
  .replace('html{scroll-behavior:smooth}body{margin:0;', ':host{display:block;')
  + '\n:host{direction:rtl;text-align:start}'
  + '@media(max-width:600px){.adminheader{height:auto;min-height:70px;padding-block:8px;flex-wrap:wrap;row-gap:8px}.adminheader>.actions,.adminheader>.lefttools{min-width:0;flex-wrap:wrap}}';

const routesByPath = new Map(schoolRoutes.map(id => [schoolPath(id), id]));
routesByPath.set('/website', 'home');
const eventProps = {
  'data-school-action-click': 'onClick',
  'data-school-action-submit': 'onSubmit',
  'data-school-action-change': 'onChange',
  'data-school-action-input': 'onInput',
};
const propertyNames = {
  class: 'className', for: 'htmlFor', tabindex: 'tabIndex', readonly: 'readOnly',
  maxlength: 'maxLength', colspan: 'colSpan', rowspan: 'rowSpan', autocomplete: 'autoComplete',
  autofocus: 'autoFocus', viewbox: 'viewBox', inputmode: 'inputMode', srcset: 'srcSet',
};
const booleanAttributes = new Set(['disabled', 'required', 'multiple', 'readonly', 'hidden', 'autofocus', 'download']);

function reactStyle(style) {
  // CSSOM's indexed properties expand shorthands and lose values with pending var() substitution.
  const declared = [...style.cssText.matchAll(/(?:^|;\s+)([-\w]+):\s/g)];
  return Object.fromEntries(declared.map(([, name]) => [
    name.startsWith('--') ? name : name.replace(/-([a-z])/g, (_, char) => char.toUpperCase()),
    style.getPropertyValue(name),
  ]));
}

function renderNode(node, key, invoke, managed) {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent;
  if (node.nodeType !== Node.ELEMENT_NODE) return null;
  const tag = node.localName;
  if (tag === 'script') return null;
  if (node.hasAttribute('data-school-content-slot')) {
    const slot = node.getAttribute('data-school-content-slot');
    return <Fragment key={key}>{slot && managed ? managed[slot] : managed}</Fragment>;
  }
  const props = { key };
  if (node.hasAttribute('data-published-image')) {
    props.key = key + ':' + node.getAttribute('src');
    props.fetchPriority = 'high';
    props.loading = 'eager';
    props.decoding = 'async';
    props.onLoad = event => {
      event.currentTarget.dataset.loaded = 'true';
      event.currentTarget.closest('.hero-photo')?.setAttribute('data-photo-ready', '');
    };
    props.onError = event => {
      const image = event.currentTarget;
      delete image.dataset.loaded;
      if (image.closest('.hero-photo')) {
        const url = new URL(image.currentSrc || image.src);
        if (!url.searchParams.has('size')) {
          url.searchParams.set('size', 'thumb');
          image.src = url.href;
        } else {
          const status = image.closest('.hero-photo')?.querySelector('.hero-photo-status');
          if (status) status.textContent = 'تعذّر تحميل الصورة';
        }
      }
    };
  }
  for (const { name, value } of node.attributes) {
    if (eventProps[name]) {
      props[eventProps[name]] = event => invoke(value, event);
    } else if (name === 'style') {
      props.style = reactStyle(node.style);
    } else if (name === 'checked') {
      props.defaultChecked = true;
    } else if (name === 'value' && tag === 'input') {
      props.defaultValue = value;
    } else if (name !== 'selected' && !name.startsWith('on')) {
      const svgName = node.namespaceURI === 'http://www.w3.org/2000/svg' && !/^(aria|data)-/.test(name)
        ? name.replace(/-([a-z])/g, (_, char) => char.toUpperCase())
        : name;
      props[propertyNames[name] ?? svgName] = booleanAttributes.has(name) ? value || true : value;
    }
  }
  if (tag === 'select') props.defaultValue = node.value;
  if (tag === 'textarea') props.defaultValue = node.value;
  const children = ['input', 'img', 'br', 'hr', 'textarea', 'meta', 'link', 'source', 'wbr', 'col'].includes(tag)
    ? []
    : Array.from(node.childNodes, (child, index) => renderNode(child, index, invoke, managed));
  if (tag === 'a' && props.href?.startsWith('#') && schoolRoutes.includes(props.href.slice(1))) {
    props.to = schoolPath(props.href.slice(1));
    delete props.href;
    return createElement(Link, props, ...children);
  }
  if (tag === 'a' && props.href === '/login') {
    props.to = '/login';
    delete props.href;
    return createElement(Link, props, ...children);
  }
  return createElement(tag, props, ...children);
}

const homeBlocks = ['hero', 'services', 'programs', 'about', 'stats', 'news', 'reviews', 'donate', 'contact'];
const privateSearchRoutes = new Set(['guide', 'login', 'apply-form', 'apply-success', 'track', 'verify', 'support']);

function useSchoolMetadata(route, configuration, pageLabel) {
  useEffect(() => {
    const previousTitle = document.title;
    const title = [pageLabel, configuration?.title || configuration?.name || 'مدرسة عبدالله بن عمر']
      .filter(Boolean).join(' | ');
    const sensitive = !route || route.startsWith('admin') || privateSearchRoutes.has(route);
    const description = configuration?.description || 'تعليم القرآن الكريم والسنة النبوية وبرامج المدرسة وخدماتها.';
    document.title = title;
    const changes = [];
    const meta = (attribute, key, content) => {
      const existing = document.head.querySelector(`meta[${attribute}="${key}"]`);
      const element = existing || document.createElement('meta');
      const previous = element.getAttribute('content');
      element.setAttribute(attribute, key);
      element.setAttribute('content', content);
      if (!existing) document.head.append(element);
      changes.push(() => {
        if (!existing) element.remove();
        else if (previous === null) element.removeAttribute('content');
        else element.setAttribute('content', previous);
      });
    };
    meta('name', 'description', description);
    meta('property', 'og:title', title);
    meta('property', 'og:description', description);
    if (sensitive) meta('name', 'robots', 'noindex, nofollow');
    const configuredOrigin = import.meta.env.VITE_SCHOOL_SITE_ORIGIN || 'https://quranschoolps.com';
    const existingCanonical = document.head.querySelector('link[rel="canonical"]');
    const previousCanonical = existingCanonical?.getAttribute('href');
    if (sensitive && existingCanonical) {
      existingCanonical.remove();
      changes.push(() => document.head.append(existingCanonical));
    }
    if (!sensitive && configuredOrigin && /^https:\/\//i.test(configuredOrigin)) {
      const canonical = existingCanonical || document.createElement('link');
      canonical.rel = 'canonical';
      const location = new URL(window.location.pathname, configuredOrigin);
      const id = new URLSearchParams(window.location.search).get('id');
      if (id && /^[0-9a-f-]{36}$/i.test(id) && (route.endsWith('-detail') || route === 'events' || route === 'game')) {
        location.searchParams.set('id', id);
      }
      canonical.href = location.href;
      if (!existingCanonical) document.head.append(canonical);
      meta('property', 'og:url', canonical.href);
      changes.push(() => {
        if (!existingCanonical) canonical.remove();
        else if (previousCanonical !== null) canonical.setAttribute('href', previousCanonical);
      });
    }
    return () => {
      document.title = previousTitle;
      changes.reverse().forEach(restore => restore());
    };
  }, [route, configuration?.title, configuration?.name, configuration?.description, pageLabel]);
}

function setPublishedImage(container, id) {
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) return;
  const image = container.ownerDocument.createElement('img');
  const path = '/api/school-media/files/' + id;
  const logo = container.classList.contains('brand-mark');
  image.src = schoolMediaUrl(path, logo);
  image.alt = '';
  image.setAttribute('data-published-image', '');
  if (logo) container.append(image);
  else {
    const status = container.ownerDocument.createElement('span');
    status.className = 'hero-photo-status';
    status.textContent = 'جارٍ تحميل الصورة…';
    status.setAttribute('role', 'status');
    container.append(status);
    container.style.setProperty('--hero-preview', 'url(' + JSON.stringify(schoolMediaUrl(path, true)) + ')');
    const picture = container.ownerDocument.createElement('picture');
    const source = container.ownerDocument.createElement('source');
    source.media = '(max-width: 520px)';
    source.srcset = schoolMediaUrl(path, true);
    picture.append(source, image);
    container.append(picture);
  }
}

function customizeHeader(template, configuration) {
  for (const brand of template.content.querySelectorAll('.brand')) {
    const mark = brand.querySelector('.brand-mark');
    if (configuration.fallbackLogo) mark.querySelector('img').src = configuration.fallbackLogo;
    setPublishedImage(mark, configuration.logoMediaId);
    if (configuration.name) brand.querySelector('b').textContent = configuration.name;
    if (configuration.tagline !== undefined) brand.querySelector('small').textContent = configuration.tagline;
  }
  const nav = template.content.querySelector('nav');
  if (!nav || !configuration.navigation?.length) return;
  const links = new Map(Array.from(nav.querySelectorAll('a')).map(link => [link.getAttribute('href').slice(1), link]));
  for (const item of configuration.navigation) {
    const link = links.get(item.route);
    if (!link) continue;
    if (!item.visible) link.remove();
    else {
      link.textContent = item.label;
      nav.append(link);
    }
  }
}

function DesignElements({ html, invoke, managed, header, blocks, heroMediaId, copy, visibility }) {
  const template = document.createElement('template');
  // Convert the reference actions to inert metadata before the browser parses the markup.
  template.innerHTML = html.replace(/\son(click|submit|change|input)=/g, ' data-school-action-$1=');
  if (header) customizeHeader(template, header);
  for (const node of template.content.querySelectorAll('.metricsnote, .caption-overlay, .topbar, .preview-notice, .demo, a[href="#guide"]')) node.remove();
  for (const node of template.content.querySelectorAll('.photo:not(.hero-photo)')) node.remove();
  for (const [selector, value] of [
    ['.hero-copy h1', copy?.heroTitle], ['.hero-copy p', copy?.heroText],
    ['.split.equal p', copy?.aboutText], ['.footer .brand + p', copy?.footerText],
  ]) {
    const node = template.content.querySelector(selector);
    if (node && value) node.textContent = value;
  }
  const actionRoutes = ['apply', 'programs', 'contact', 'services', 'donate'];
  const actions = [...template.content.querySelectorAll('.hero-copy a.btn')];
  ['primary', 'secondary'].forEach((kind, index) => {
    const link = actions[index];
    if (!link || !copy) return;
    const destination = copy[kind + 'ActionRoute'];
    if (actionRoutes.includes(destination)) link.setAttribute('href', '#' + destination);
    if (copy[kind + 'ActionLabel']) link.textContent = copy[kind + 'ActionLabel'];
  });
  const contacts = [...template.content.querySelectorAll('.contactline')];
  const values = [copy?.contactAddress, copy?.contactEmail, copy?.contactPhone];
  const kinds = ['address', 'email', 'phone'];
  contacts.forEach((node, index) => {
    const text = node.querySelector('strong');
    const value = values[index];
    if (!text || !value) { node.remove(); return; }
    text.textContent = value;
    const href = contactHref(kinds[index], value);
    if (href) {
      const link = template.ownerDocument.createElement('a');
      link.href = href;
      node.replaceWith(link);
      link.append(node);
    }
  });
  const hero = template.content.querySelector('.hero-photo');
  if (hero && heroMediaId) {
    hero.className = 'hero-photo';
    hero.replaceChildren();
    setPublishedImage(hero, heroMediaId);
  }
  else hero?.remove();
  if (blocks?.length) {
    const elements = Array.from(template.content.children);
    for (const item of blocks) {
      const node = elements[homeBlocks.indexOf(item.id)];
      if (node && item.visible) template.content.append(node);
      else node?.remove();
    }
  }
  const pageConfig = visibility ?? copy ?? header;
  if (pageConfig) {
    for (const link of template.content.querySelectorAll('a[href^="#"]')) {
      const destination = link.getAttribute('href').slice(1);
      if (!isSchoolPageVisible(destination, pageConfig)) {
        // A service tile has a single destination; remove the tile instead of leaving empty copy.
        const tile = link.closest('.box, .card');
        if (tile && tile.querySelectorAll('a').length === 1 && tile.closest('.grid')) tile.remove();
        else link.remove();
      }
    }
  }
  return Array.from(template.content.childNodes, (node, index) => renderNode(node, index, invoke, managed));
}

function PublicSchoolLayout({ design, route, invoke, configuration }) {
  const collection = publicCollection(route);
  const visible = isSchoolPageVisible(route, configuration);
  const effectiveBlocks = homeBlocks.map(id => ({ id, visible: true }));
  const savedBlocks = configuration?.blocks ?? [];
  const arranged = [...savedBlocks, ...effectiveBlocks.filter(block => !savedBlocks.some(saved => saved.id === block.id))];
  const visibleBlocks = arranged.map(block => ({ ...block, visible: block.visible && isSchoolPageVisible(block.id, configuration) }));
  const service = isAdmissionPublic(route) ? <AdmissionPublic key={route} route={route} />
    : isSchoolService(route) ? <SchoolService key={route} route={route} /> : null;
  return <>
    <DesignElements html={design.publicHeader(route)} invoke={invoke} header={configuration} />
    <main>
      {!visible ? <div className="wrap box"><h1>الصفحة غير متاحة حاليًا</h1><Link className="btn outline" to="/">العودة إلى الرئيسية</Link></div> : service ? <>
        <DesignElements html={design.publicHeading(route, '')} invoke={invoke} />
        {service}
        {route === 'contact' && <div className="wrap">
          {Object.entries({ address: configuration?.contactAddress, email: configuration?.contactEmail, phone: configuration?.contactPhone })
            .filter(([, value]) => value).map(([kind, value]) => {
              const href = contactHref(kind, value);
              return <p key={kind}>{href ? <a className="link" href={href}>{value}</a> : value}</p>;
            })}
          <SocialLinks links={configuration?.socialLinks} />
        </div>}
      </> : collection ? <>
        <DesignElements html={design.publicHeading(route, collection.title)} invoke={invoke} />
        <PublicManagedContent key={route} route={route} collection={collection} configuration={configuration} />
      </> : <DesignElements html={design.publicContent(route)} invoke={invoke}
        copy={configuration}
        blocks={route === 'home' ? visibleBlocks : null}
        heroMediaId={route === 'home' ? configuration?.heroMediaId : undefined}
        managed={route === 'home' ? {
          news: <SchoolNewsPreview />,
          programs: <SchoolCollectionPreview route="programs" />,
          stats: <SchoolCollectionPreview route="stats" />,
          donate: <SchoolCollectionPreview route="donate" />,
          reviews: <SchoolReviewsPreview />,
        } : route === 'about' ? {
          staff: <SchoolCollectionPreview route="staff" />,
          stats: <SchoolCollectionPreview route="stats" />,
        } : null} />}
      {visible && route === 'home' && isSchoolPageVisible('news', configuration) && configuration?.sections?.filter(section => section.visible).map(section =>
        <PublishedContentSection key={section.id} section={section} />)}
    </main>
    <DesignElements html={design.publicFooter().replace('</footer>', '<div class="wrap" data-school-content-slot></div></footer>')} invoke={invoke} header={configuration} copy={configuration}
      managed={<div className="wrap"><SocialLinks links={configuration?.socialLinks} /></div>} />
  </>;
}

const cmsMenus = [
  ['المحتوى التعريفي', IconPost, [['profile', 'من نحن'], ['programs', 'البرامج والحلقات'], ['staff', 'الكادر'], ['achievements', 'الإنجازات'], ['pages', 'سياسة الخصوصية']]],
  ['المحتوى الإعلامي', IconCamera, [['news', 'الأخبار'], ['events', 'الفعاليات'], ['kids', 'الطفل والمكتبة']]],
  ['الخدمات الإلكترونية', IconClipboard, [['forms', 'نماذج الالتحاق'], ['applications', 'طلبات الالتحاق'], ['donations', 'التبرعات'], ['payment', 'طرق الدفع'], ['certificates', 'الشهادات'], ['support', 'الدعم'], ['reviews', 'آراء الزوار']]],
];
const cmsSections = [['settings', 'إدارة الموقع'], ['content', 'إدارة المحتوى'], ['publishing', 'النشر'], ['media', 'إدارة الوسائط'], ['builder', 'ترتيب وظهور الأقسام'], ['stats', 'إدارة الإحصائيات']];

function ContentDirectory() {
  return <div className="cms-editor">
    <h1>إدارة المحتوى</h1>
    {cmsMenus.map(([title, Icon, items]) => <section className="box" key={title}>
      <h2>{title}</h2>
      <div className="cms-directory-grid">
        {items.map(([id, label]) => <Link className="cms-directory-link" key={id} to={schoolPath('admin-' + id)}>
          <span className="cms-directory-icon"><Icon size={20} aria-hidden="true" /></span>
          <strong>{label}</strong><span aria-hidden="true" className="cms-directory-arrow">‹</span>
        </Link>)}
      </div>
    </section>)}
  </div>;
}
function SchoolAdministration({ route }) {
  const activeRoute = route === 'admin' ? 'admin-content' : route;
  const collection = adminCollection(route);
  const managed = activeRoute === 'admin-content' ? <ContentDirectory />
    : isAdmissionAdmin(route) ? <AdmissionAdmin key={route} route={route} />
    : isSchoolServiceAdmin(route) ? <SchoolServiceAdmin key={route} route={route} />
    : isCmsAdmin(route) ? <SchoolCmsAdmin key={activeRoute} route={activeRoute} />
    : collection || route === 'admin-media' ? <>
      {route === 'admin-media' && <SchoolMediaManagement />}
      {collection && <ContentManagement key={route} collection={collection} />}
    </> : null;
  const direct = cmsSections.some(([id]) => activeRoute === 'admin-' + id);
  return <div className="cms-workspace cms-workspace-single">
    <section className="cms-main">
      <div className="cms-breadcrumb"><span>الموقع الإلكتروني</span>
        {!direct && <><span aria-hidden="true">‹</span><Link to={schoolPath('admin-content')}>إدارة المحتوى</Link></>}
        <span aria-hidden="true">‹</span><strong>{cmsSections.find(([id]) => activeRoute === 'admin-' + id)?.[1] ?? cmsMenus.flatMap(([, , items]) => items).find(([id]) => activeRoute === 'admin-' + id)?.[1] ?? 'التفاصيل'}</strong>
      </div>
      {managed}
    </section>
  </div>;
}

function useScrollReveal(root, route) {
  useLayoutEffect(() => {
    if (route.startsWith('admin') || typeof IntersectionObserver === 'undefined' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const selector = '.hero-copy, .quick > *, .section-title, .card, .box, .split, .metricsgrid';
    const observed = new Set();
    const observer = new IntersectionObserver(entries => {
      let order = 0;
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.style.setProperty('--school-enter-delay', Math.min(order++, 4) * 65 + 'ms');
          entry.target.dataset.schoolEntered = '';
        } else {
          delete entry.target.dataset.schoolEntered;
        }
      }
    }, { threshold: 0, rootMargin: '0px 0px -6% 0px' });
    const observe = () => {
      for (const node of observed) {
        if (!node.isConnected) { observed.delete(node); observer.unobserve(node); }
      }
      for (const node of root.querySelectorAll('main :is(' + selector + ')')) {
        if (observed.has(node) || node.parentElement?.closest(selector)) continue;
        observed.add(node);
        node.dataset.schoolReveal = '';
        observer.observe(node);
      }
    };
    observe();
    const changes = new MutationObserver(observe);
    changes.observe(root, { childList: true, subtree: true });
    return () => {
      changes.disconnect(); observer.disconnect();
      for (const node of observed) {
        delete node.dataset.schoolReveal;
        delete node.dataset.schoolEntered;
        node.style.removeProperty('--school-enter-delay');
      }
    };
  }, [root, route]);
}

function SchoolDocument({ root, route, navigate }) {
  const [revision, refresh] = useReducer(count => count + 1, 0);
  const [overlay, setOverlay] = useState(null);
  const [design] = useState(() => createSchoolDesign(root, refresh, id => navigate(schoolPath(id)), setOverlay));
  const [invoke] = useState(() => createHandlers(design));
  const published = usePublishedSchoolConfiguration();
  const configuration = published.data;
  const identity = useSchoolIdentity();
  const publicConfiguration = { ...configuration, fallbackLogo: identity.fallback };
  useScrollReveal(root, route);
  useSchoolMetadata(isSchoolPageVisible(route, configuration) ? route : null, configuration, design.pageLabel(route));
  useLayoutEffect(() => {
    setOverlay(null);
    window.scrollTo(0, 0);
  }, [route]);
  useLayoutEffect(() => {
    design.showCounters();
  }, [design, route, revision]);
  useLayoutEffect(() => {
    const escape = event => {
      if (event.key === 'Escape') setOverlay(null);
    };
    root.addEventListener('keydown', escape);
    return () => root.removeEventListener('keydown', escape);
  }, [root]);
  return <>
    <style>{scopedCss + interactionsCss}</style>
    <div id="root" data-school-route={route} key={route + revision}>
      {route.startsWith('admin')
        ? <SchoolAdministration route={route} />
        : published.isPending ? <p className="wrap" role="status">جارٍ تحميل الموقع…</p> : <PublicSchoolLayout design={design} route={route} invoke={invoke} configuration={publicConfiguration} />}
    </div>
    <div id="toast" className="toast hidden" role="status" />
    {overlay && <div id="overlay" style={{ position: 'fixed', inset: 0, background: '#102f2e99', display: 'grid', placeItems: 'center', padding: 20, zIndex: 100 }}>
      <div className="box" style={{ width: 'min(680px,95%)', maxHeight: '90vh', overflow: 'auto' }}>
        <div className="between"><h3>{overlay.title}</h3><button className="btn small outline" onClick={() => setOverlay(null)}>إغلاق</button></div>
        <div className="divider" />
        <DesignElements html={overlay.html} invoke={invoke} />
      </div>
    </div>}
  </>;
}

export default function SchoolSite() {
  const [root, setRoot] = useState(null);
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const path = pathname.replace(/\/$/, '') || '/';
  const route = /^\/website\/apply\/[a-f0-9-]{36}$/i.test(path) ? 'apply-form' : routesByPath.get(path);
  const host = useCallback(element => {
    setRoot(element ? element.shadowRoot ?? element.attachShadow({ mode: 'open' }) : null);
  }, []);
  const document = <div ref={host} lang="ar" dir="rtl">
    {root && createPortal(
      route && route !== 'guide' ? <SchoolDocument root={root} route={route} navigate={navigate} />
        : <p>الصفحة غير متاحة. <Link to="/website">موقع المدرسة</Link></p>,
      root,
    )}
  </div>;
  return document;
}
