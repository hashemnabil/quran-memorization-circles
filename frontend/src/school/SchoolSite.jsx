import { Fragment, createElement, useCallback, useEffect, useLayoutEffect, useReducer, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import referencePhoto from '../school-preview/3c216b8c071f.jpg?url';
import interactionsCss from './interactions.css?inline';
import approvedCss from '../school-preview/design.css?inline';
import { createSchoolDesign } from './design';
import { createHandlers } from './actions';
import { schoolPath, schoolRoutes } from './routes';
import { ContentManagement, PublicManagedContent, SchoolCollectionPreview, SchoolNewsPreview, adminCollection, publicCollection } from './ManagedContent';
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
  autofocus: 'autoFocus', viewbox: 'viewBox', inputmode: 'inputMode',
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
    props.onLoad = event => { event.currentTarget.dataset.loaded = 'true'; };
    props.onError = event => { delete event.currentTarget.dataset.loaded; };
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
  image.src = schoolMediaUrl('/api/school-media/files/' + id);
  image.alt = '';
  image.setAttribute('data-published-image', '');
  container.append(image);
}

function customizeHeader(template, configuration) {
  for (const brand of template.content.querySelectorAll('.brand')) {
    setPublishedImage(brand.querySelector('.brand-mark'), configuration.logoMediaId);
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

function DesignElements({ html, invoke, managed, header, blocks, heroMediaId }) {
  const template = document.createElement('template');
  // Convert the reference actions to inert metadata before the browser parses the markup.
  template.innerHTML = html.replace(/\son(click|submit|change|input)=/g, ' data-school-action-$1=');
  if (header) customizeHeader(template, header);
  const hero = template.content.querySelector('.hero-photo');
  if (hero) setPublishedImage(hero, heroMediaId);
  if (blocks?.length) {
    const elements = Array.from(template.content.children);
    for (const item of blocks) {
      const node = elements[homeBlocks.indexOf(item.id)];
      if (node && item.visible) template.content.append(node);
      else node?.remove();
    }
  }
  return Array.from(template.content.childNodes, (node, index) => renderNode(node, index, invoke, managed));
}

function PublicSchoolLayout({ design, route, invoke, configuration }) {
  const collection = publicCollection(route);
  const service = isAdmissionPublic(route) ? <AdmissionPublic key={route} route={route} />
    : isSchoolService(route) ? <SchoolService key={route} route={route} /> : null;
  return <>
    <DesignElements html={design.publicHeader(route)} invoke={invoke} header={configuration} />
    <main className="rise">
      {service ? <>
        <DesignElements html={design.publicHeading(route, '')} invoke={invoke} />
        {service}
      </> : collection ? <>
        <DesignElements html={design.publicHeading(route, collection.title)} invoke={invoke} />
        <PublicManagedContent key={route} route={route} collection={collection} />
      </> : <DesignElements html={design.publicContent(route)} invoke={invoke}
        blocks={route === 'home' ? configuration?.blocks : null}
        heroMediaId={route === 'home' ? configuration?.heroMediaId : undefined}
        managed={route === 'home' ? {
          news: <SchoolNewsPreview />,
          programs: <SchoolCollectionPreview route="programs" />,
          stats: <SchoolCollectionPreview route="stats" />,
          donate: <SchoolCollectionPreview route="donate" />,
          reviews: <SchoolReviewsPreview />,
        } : null} />}
    </main>
    <DesignElements html={design.publicFooter()} invoke={invoke} header={configuration} />
  </>;
}

function SchoolAdministration({ design, route, invoke }) {
  const collection = adminCollection(route);
  const managed = isAdmissionAdmin(route) ? <AdmissionAdmin key={route} route={route} />
    : isSchoolServiceAdmin(route) ? <SchoolServiceAdmin key={route} route={route} />
    : isCmsAdmin(route) ? <>
      <SchoolCmsAdmin key={route} route={route} renderPreview={configuration =>
        <PublicSchoolLayout design={design} route="home" invoke={invoke} configuration={configuration} />} />
      {route === 'admin-pages' && collection && <ContentManagement key="privacy" collection={collection} />}
    </>
    : collection || route === 'admin-media' ? <>
      {route === 'admin-media' && <SchoolMediaManagement />}
      {collection && <ContentManagement key={route} collection={collection} />}
    </> : null;
  return <DesignElements
    html={design.adminContent(route, managed ? '<section data-school-content-slot></section>' : undefined)}
    invoke={invoke}
    managed={managed}
  />;
}

function useScrollReveal(root, route) {
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const observed = new WeakSet();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.dataset.schoolEntered = '';
        observer.unobserve(entry.target);
      }
    }, { threshold: 0.1 });
    const observe = () => {
      for (const node of root.querySelectorAll('.section-title, .card, .box, .split, .metricsgrid')) {
        if (observed.has(node)) continue;
        observed.add(node);
        if (node.getBoundingClientRect().top >= window.innerHeight) observer.observe(node);
      }
    };
    observe();
    const changes = new MutationObserver(observe);
    changes.observe(root, { childList: true, subtree: true });
    return () => { changes.disconnect(); observer.disconnect(); };
  }, [root, route]);
}

function SchoolDocument({ root, route, navigate }) {
  const [revision, refresh] = useReducer(count => count + 1, 0);
  const [overlay, setOverlay] = useState(null);
  const [design] = useState(() => createSchoolDesign(root, refresh, id => navigate(schoolPath(id)), setOverlay));
  const [invoke] = useState(() => createHandlers(design));
  const { data: configuration } = usePublishedSchoolConfiguration();
  useScrollReveal(root, route);
  useSchoolMetadata(route, configuration, design.pageLabel(route));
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
    <style>{scopedCss + ':host{--school-reference-photo:url("' + referencePhoto + '")}' + interactionsCss}</style>
    {!route.startsWith('admin') && route === 'guide' && <aside className="preview-notice">المدرسة — نموذج تصميم · بيانات تجريبية</aside>}
    <div id="root" data-school-route={route} key={route + revision}>
      {route.startsWith('admin')
        ? <SchoolAdministration design={design} route={route} invoke={invoke} />
        : <PublicSchoolLayout design={design} route={route} invoke={invoke} configuration={configuration} />}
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
  const route = routesByPath.get(pathname.replace(/\/$/, '') || '/');
  const host = useCallback(element => {
    setRoot(element ? element.shadowRoot ?? element.attachShadow({ mode: 'open' }) : null);
  }, []);
  const document = <div ref={host} lang="ar" dir="rtl">
    {root && createPortal(
      route ? <SchoolDocument root={root} route={route} navigate={navigate} />
        : <p>الصفحة غير متاحة. <Link to="/website">موقع المدرسة</Link></p>,
      root,
    )}
  </div>;
  return document;
}
