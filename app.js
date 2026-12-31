/*
 * Are.na Link Reader
 * The feed's rules are in feed.js, which loads first.
 */

const TOKEN_KEY = 'arena_link_reader_token';
const VIEW_KEY = 'arena_link_reader_view';
const FEED_CHOICES_KEY = 'arena_link_reader_feed_choices';
const FILTERS_KEY = 'arena_link_reader_filters';

// A corrupted stored value must not throw here — this runs at module scope,
// so an exception would take the whole app down before anything renders.
function readStoredFilters() {
  try {
    return cleanMutes(JSON.parse(localStorage.getItem(FILTERS_KEY)));
  } catch (_) {
    return cleanMutes();
  }
}

function readFeedChoices() {
  try {
    return cleanFeedChoices(JSON.parse(localStorage.getItem(FEED_CHOICES_KEY)));
  } catch (_) {
    return cleanFeedChoices();
  }
}

function saveFeedChoices() {
  const { scope, sort, type } = state;
  try {
    localStorage.setItem(FEED_CHOICES_KEY, JSON.stringify({ scope, sort, type }));
  } catch (_) { /* The current visit still uses the in-memory choices. */ }
}

const state = {
  // Both auth paths store via saveToken(): sessionStorage by default,
  // localStorage when "Remember on this device" is checked.
  token: sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || '',
  page: 1,
  ...readFeedChoices(),
  view: localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'list',
  filters: readStoredFilters(),
  loading: false,
  emptyAutoPages: 0,
  hasMore: false,
  user: null,
};

let feedRequest;
let channelRequests;
let feedLoaded = false;
let emptyMessage;
let accountRequest;

// Drop the retired Popular time-window prefs from older versions
localStorage.removeItem('arena_link_reader_hotlinks');

/* ---------- element refs ---------- */
const el = {
  title: document.getElementById('app-title'),
  controls: document.getElementById('controls'),
  // scope/sort/type are assigned below to dropdown controllers, not DOM nodes.
  refresh: document.getElementById('refresh'),
  settingsToggle: document.getElementById('settings-toggle'),
  auth: document.getElementById('auth'),
  authClose: document.getElementById('auth-close'),
  oauthConnect: document.getElementById('oauth-connect'),
  oauthSignin: document.getElementById('oauth-signin'),
  rememberToken: document.getElementById('remember-token'),
  rememberLabel: document.getElementById('remember-label'),
  status: document.getElementById('status'),
  skeleton: document.getElementById('skeleton'),
  feed: document.getElementById('feed'),
  loadmore: document.getElementById('loadmore'),
  loadmoreSpinner: document.getElementById('loadmore-spinner'),
  sentinel: document.getElementById('feed-sentinel'),
  authMsg: document.getElementById('auth-msg'),
  authTagline: document.getElementById('auth-tagline'),
  authOverlay: document.getElementById('auth-overlay'),
  authUser: document.getElementById('auth-user'),
  authAvatar: document.getElementById('auth-avatar'),
  authAvatarFallback: document.getElementById('auth-avatar-fallback'),
  authUsername: document.getElementById('auth-username'),
  authActions: document.getElementById('auth-actions'),
  manageApps: document.getElementById('manage-apps'),
  viewToggle: document.getElementById('view-toggle'),
  filterBtn: document.getElementById('filter-btn'),
  filterCount: document.getElementById('filter-count'),
  filterDropdown: document.getElementById('filter-dropdown'),
  filterList: document.getElementById('filter-list'),
  filterToggle: document.getElementById('filter-toggle'),
  filterReset: document.getElementById('filter-reset'),
  shortcuts: document.getElementById('shortcuts'),
  shortcutsOverlay: document.getElementById('shortcuts-overlay'),
  shortcutsList: document.getElementById('shortcuts-list'),
  shortcutsClose: document.getElementById('shortcuts-close'),
  toastRegion: document.getElementById('toast-region'),
  container: document.querySelector('.container'),
  topbar: document.querySelector('.topbar'),
  topbarInner: document.querySelector('.topbar-inner'),
  selectRow: document.querySelector('.select-row'),
};

// scope/sort/type are assigned dropdown controllers once buildFilterDropdown and
// its dependencies (icon consts, anchorFallback/SUPPORTS_ANCHOR) are defined —
// see the build call further below.

// Single source of truth for motion gating; CSS handles the rest globally.
const reduceMotionMQ = window.matchMedia('(prefers-reduced-motion: reduce)');
function prefersReducedMotion() { return reduceMotionMQ.matches; }

/* The three filter selects sit inline in the top bar on desktop, but on mobile
   they relocate to a fixed bottom bar (declutters the header). The bar can't
   stay inside .topbar there: .topbar.nav-hidden applies a transform, which
   would become the containing block for the fixed bar and yank it up to the
   top edge. So we physically reparent .select-row to <body> on mobile and back
   into .controls on desktop. */
const mobileNavMQ = window.matchMedia('(max-width: 640px)');
const selectRowHome = el.selectRow.parentNode;            // .controls
const selectRowAnchor = el.selectRow.nextElementSibling;  // trailing spacer
function syncSelectRowPlacement() {
  if (mobileNavMQ.matches) {
    if (el.selectRow.parentNode !== document.body) document.body.appendChild(el.selectRow);
    // .controls[hidden] no longer cascades once detached, so mirror it here.
    el.selectRow.hidden = el.controls.hidden;
  } else {
    if (el.selectRow.parentNode !== selectRowHome) {
      selectRowHome.insertBefore(el.selectRow, selectRowAnchor);
    }
    // Desktop visibility is governed by .controls[hidden] cascading down.
    el.selectRow.hidden = false;
  }
}
syncSelectRowPlacement();
mobileNavMQ.addEventListener('change', () => {
  syncSelectRowPlacement();
  fitSelectLabels();
});
// Labels are first measured with fallback Arial metrics; re-measure once
// Areal has loaded so the buttons fit the real glyphs. `ready` can settle
// before Areal is requested, and font-display: swap can land it later, so
// also re-measure whenever a font load finishes.
document.fonts.ready.then(fitSelectLabels);
document.fonts.addEventListener('loadingdone', fitSelectLabels);
// Areal carries Are.na's logo at U+E000. Switch .arena-mark to it once the
// font has loaded; until then, or if it never does, the mark stays ✶✶.
document.fonts.load('1em Areal', '\uE000')
  .then((faces) => { if (faces.length) document.documentElement.classList.add('has-areal'); })
  .catch(() => {});

/* On mobile the top bar is fixed (see .topbar in the max-width:640px block),
   so it no longer reserves space in the flow — .container pads itself by
   --topbar-h instead. The height isn't a constant: it grows by the safe-area
   inset, shrinks pre-auth while .controls is hidden, and changes again if the
   title row wraps. Measure it and publish it as a custom property; the CSS
   fallback only has to cover the first frame. */
function syncTopbarHeight() {
  const h = el.topbar.getBoundingClientRect().height;
  if (h > 0) document.documentElement.style.setProperty('--topbar-h', `${h}px`);
}
if ('ResizeObserver' in window) {
  new ResizeObserver(syncTopbarHeight).observe(el.topbar);
} else {
  window.addEventListener('resize', syncTopbarHeight, { passive: true });
}
syncTopbarHeight();

// Hide/reveal the top bar and the mobile bottom filter bar together: the top
// bar slides up, the bottom bar slides down (both via .nav-hidden).
function setNavHidden(hidden) {
  el.topbar.classList.toggle('nav-hidden', hidden);
  el.selectRow.classList.toggle('nav-hidden', hidden);
}

/* ---------- toast ---------- */
// Brief, non-blocking confirmation (issue #35). Reusable for any future toast.
// `about` says which mute it's for, so it can go when that mute changes.
function showToast(message, type = 'mute', onUndo = null, about = '') {
  if (!message) return;
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.dataset.about = about;

  // Left icon (Lucide Eye/Eye-off)
  const iconSpan = document.createElement('span');
  iconSpan.className = 'toast-icon';
  if (type === 'mute') {
    iconSpan.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.52 13.52 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" y1="2" x2="22" y2="22"/></svg>`;
  } else {
    iconSpan.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0z"/><circle cx="12" cy="12" r="3"/></svg>`;
  }
  toast.appendChild(iconSpan);

  const textSpan = document.createElement('span');
  textSpan.className = 'toast-label';
  textSpan.textContent = message;
  toast.appendChild(textSpan);

  if (type === 'mute' && onUndo) {
    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'toast-undo';
    undoBtn.setAttribute('aria-label', MUTE_WORDS.undo);
    undoBtn.title = MUTE_WORDS.undo;
    undoBtn.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11"/></svg>`;
    undoBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onUndo();
      toast.classList.remove('show');
      toast.remove();
    });
    toast.appendChild(undoBtn);
  }

  el.toastRegion.appendChild(toast);
  // Enter on the next frame so the transition runs from the base state. Under
  // reduced motion the global rule makes these transitions instant.
  requestAnimationFrame(() => toast.classList.add('show'));
  setTimeout(() => {
    toast.classList.remove('show');
    let removed = false;
    const drop = () => { if (removed) return; removed = true; toast.remove(); };
    toast.addEventListener('transitionend', drop, { once: true });
    setTimeout(drop, 400); // fallback if no transition fires
  }, 2400);
}

// An old Undo would act on a mute that has changed since. No `about` drops them all.
function dropToasts(about) {
  for (const toast of [...el.toastRegion.children]) {
    if (!about || toast.dataset.about === about) toast.remove();
  }
}

// On mobile the three selects are equal-width thirds whose label size
// scales to fit (see .select-row in styles.css). The CSS divisor encodes
// the widest label that must fit; recompute it from the currently
// *selected* options so e.g. showing "Links" doesn't reserve room for
// "Attachments". The 1.02 factor absorbs font rendering differences
// between the canvas measurement and the real select.
// On desktop the three buttons get an equal min-width (--desktop-btn-w)
// sized to the widest option label across all three dropdowns so they
// stay the same width regardless of which option is currently selected.
const labelMeasureCtx = document.createElement('canvas').getContext('2d');
function fitSelectLabels() {
  const cs = getComputedStyle(el.scope.btn);
  const { fontWeight, fontFamily } = cs;
  if (mobileNavMQ.matches) {
    labelMeasureCtx.font = `${fontWeight} 100px ${fontFamily}`;
    const widest = Math.max(...[el.scope, el.sort, el.type].map(
      (c) => labelMeasureCtx.measureText(c.currentLabel()).width / 100
    ));
    el.selectRow.style.setProperty('--select-fit-divisor', (3 * (widest * 1.02 + 2.125)).toFixed(2));
  } else {
    const fsNum = parseFloat(cs.fontSize);
    labelMeasureCtx.font = `${fontWeight} ${fsNum}px ${fontFamily}`;
    const allLabels = Object.values(FILTER_DROPDOWNS).flatMap(d => d.options.map(o => o.t));
    const widestPx = Math.max(...allLabels.map(t => labelMeasureCtx.measureText(t).width));
    const pl = parseFloat(cs.paddingLeft);
    const pr = parseFloat(cs.paddingRight);
    const gap = parseFloat(cs.columnGap) || 8;
    const minW = Math.ceil(widestPx * 1.02 + pl + gap + (0.875 * fsNum) + pr);
    el.selectRow.style.setProperty('--desktop-btn-w', `${minW}px`);
  }
}

/* ---------- API ---------- */
async function fetchPage(page, signal) {
  const res = await fetch(searchUrl(state, page), {
    signal,
    headers: {
      Authorization: `Bearer ${state.token}`,
      Accept: 'application/json',
    },
  });
  if (!res.ok) {
    let detail = '';
    try {
      const body = await res.json();
      detail = body.message || body.error || '';
    } catch (_) {}
    // Unix timestamp of the current rate-limit window's end (v3 docs).
    const resetAt = Number(res.headers.get('X-RateLimit-Reset')) || 0;
    throw new ApiError(res.status, detail, resetAt);
  }
  return res.json();
}

class ApiError extends Error {
  constructor(status, detail, resetAt) {
    super(detail || `Request failed (${status})`);
    this.status = status;
    this.detail = detail;
    this.resetAt = resetAt || 0;
  }
}

/* ---------- field helpers ---------- */
function mdText(mc) {
  if (!mc) return '';
  if (typeof mc === 'string') return mc;
  if (mc.plaintext) return mc.plaintext;
  if (mc.plain_text) return mc.plain_text;
  if (mc.markdown) return mc.markdown;
  if (mc.html) return stripHtml(mc.html);
  return '';
}

function stripHtml(html) {
  // DOMParser yields an inert document — resources don't load and event
  // handlers never fire, unlike innerHTML on a live element. Block HTML is
  // authored by other users, so it must never be activated.
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return doc.body.textContent || '';
}

function blockImage(b) {
  const img = b.image;
  if (!img) return null;
  const variant = img.medium || img.large || img.square || img.small || img;
  return (variant && (variant.src || variant.url)) || img.src || null;
}

function blockUrl(b) {
  return `https://www.are.na/block/${b.id}`;
}

function domainLabel(b) {
  if (b.source && b.source.provider && b.source.provider.name) {
    return b.source.provider.name;
  }
  const url = sourceUrl(b);
  if (!url) return '';
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch (_) { return ''; }
}

function faviconUrl(domain) {
  if (!domain) return null;
  // Fetched from the source site itself rather than a third-party favicon
  // service, so the list of domains you read isn't shipped to Google.
  return `https://${domain}/favicon.ico`;
}

function faviconImg(domain) {
  const fav = document.createElement('img');
  fav.className = 'favicon';
  fav.src = faviconUrl(domain);
  fav.alt = '';
  fav.loading = 'lazy';
  // Many sites have no /favicon.ico — drop the broken image quietly.
  fav.addEventListener('error', () => fav.remove());
  return fav;
}

function userName(u) { return (u && u.name) || 'Someone'; }
function userSlug(u) { return (u && u.slug) || ''; }
function userUrl(u) { return u && u.slug ? `https://www.are.na/${u.slug}` : null; }
function avatarUrl(u) {
  if (!u || !u.avatar) return null;
  if (typeof u.avatar === 'string') return u.avatar;
  return u.avatar.src || u.avatar.url || null;
}

function relativeTime(iso) {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const secs = Math.round((Date.now() - then) / 1000);
  const units = [['y',31536000],['mo',2592000],['w',604800],['d',86400],['h',3600],['m',60]];
  for (const [name, size] of units) {
    const n = Math.floor(secs / size);
    if (n >= 1) return `${n}${name}`;
  }
  return 'now';
}

function absoluteTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

/* ---------- filtering ---------- */
function saveFilters() {
  localStorage.setItem(FILTERS_KEY, JSON.stringify(state.filters));
  // Persist to file (server.py handles POST /filters.json)
  fetch('filters.json', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(state.filters, null, 2),
  }).catch(() => {});
}

async function loadFiltersFromFile() {
  try {
    const res = await fetch('filters.json');
    if (!res.ok) return;
    const data = await res.json();
    if (data && typeof data === 'object') {
      state.filters = cleanMutes(data);
      localStorage.setItem(FILTERS_KEY, JSON.stringify(state.filters));
    }
  } catch (_) {}
}

function isItemFiltered(domain, slug, channel) {
  return isMuted(state.filters, domain, slug, channel);
}

function muteCount() {
  const { domains, users, channels } = state.filters;
  return [domains, users, channels].reduce((n, kind) => n + Object.keys(kind).length, 0);
}

// `kind` is a key of state.filters: 'domains', 'users' or 'channels'.
function mute(kind, key, name) {
  if (!key) return;
  mutesBackup = null;
  // An empty list has no On/Off, so the first mute always turns them on.
  if (muteCount() === 0) state.filters.enabled = true;
  state.filters[kind][key] = name || key;
  saveFilters();
  applyFilters({ animate: true });
  renderFilterUI();
  const about = `${kind}/${key}`;
  dropToasts(about);
  showToast(`Muted ${name || key}`, 'mute', () => unmute(kind, key), about);
}

function unmute(kind, key) {
  mutesBackup = null;
  const name = state.filters[kind][key];
  delete state.filters[kind][key];
  saveFilters();
  applyFilters({ canReveal: true });
  renderFilterUI();
  const about = `${kind}/${key}`;
  dropToasts(about);
  showToast(`Unmuted ${(typeof name === 'string' && name) || key}`, 'unmute', null, about);
}

function applyFilters({ animate = false, canReveal = false } = {}) {
  animate = animate && !prefersReducedMotion();
  let outIndex = 0;
  el.feed.querySelectorAll('.item').forEach((item) => {
    const d = item.getAttribute('data-domain') || '';
    const u = item.getAttribute('data-user') || '';
    const c = item.getAttribute('data-channel') || '';
    const filtered = isItemFiltered(d, u, c);
    if (filtered) {
      if (item.classList.contains('removing')) return;            // already exiting
      if (!item.classList.contains('filtered') && animate) animateItemOut(item, outIndex++);
      else item.classList.add('filtered');
    } else {
      // Unfiltered (or filters toggled off): cancel any in-flight exit and show.
      item.classList.remove('filtered', 'removing');
      item.style.transitionDelay = '';
    }
  });
  updateEmptyMessage();
  if (canReveal) {
    state.emptyAutoPages = 0;
    requestAnimationFrame(maybeLoadMore);
  }
}

// Animate a newly-filtered item out (subtle fade + upward drift), then drop it
// from layout via .filtered. Tight, capped stagger so a prolific domain still
// settles quickly. Re-checks filter state on completion in case it was undone.
function animateItemOut(item, index) {
  const delay = Math.min(index, 6) * 25;
  item.style.transitionDelay = `${delay}ms`;
  item.classList.add('removing');
  let done = false;
  const finalize = () => {
    if (done) return;
    done = true;
    item.removeEventListener('transitionend', onEnd);
    item.classList.remove('removing');
    item.style.transitionDelay = '';
    const d = item.getAttribute('data-domain') || '';
    const u = item.getAttribute('data-user') || '';
    const c = item.getAttribute('data-channel') || '';
    item.classList.toggle('filtered', isItemFiltered(d, u, c));
    if (el.feed.contains(item)) updateEmptyMessage();
  };
  function onEnd(e) {
    if (e.target === item && e.propertyName === 'opacity') finalize();
  }
  item.addEventListener('transitionend', onEnd);
  setTimeout(finalize, 200 + delay + 120);                       // fallback
}

// Animate the nav filter badge as the active-filter count changes: a one-shot
// pop on increment/decrement, a fade-out when it returns to 0. The first call
// (page load) sets the value without animating (skip-animation-on-load).
// The list as it was before Unmute All, until the menu closes.
let mutesBackup = null;
let badgePrevCount = 0;
let badgeInitialized = false;
function updateFilterBadge(count) {
  const badge = el.filterCount;
  const prev = badgePrevCount;
  badgePrevCount = count;
  const reduce = prefersReducedMotion();
  if (count > 0) badge.textContent = String(count);

  if (count === 0) {
    if (badgeInitialized && prev > 0 && !reduce) {
      badge.classList.add('hiding');
      let hidden = false;
      const hide = () => {
        if (hidden) return;
        hidden = true;
        // The count may have gone back above 0 (e.g. toast Undo) before this
        // deferred hide ran — the badge must stay visible then.
        if (badgePrevCount > 0) return;
        badge.hidden = true;
        badge.classList.remove('hiding');
      };
      badge.addEventListener('transitionend', function h(e) {
        if (e.propertyName !== 'opacity') return;
        badge.removeEventListener('transitionend', h);
        hide();
      });
      setTimeout(hide, 240); // fallback
    } else {
      badge.hidden = true;
    }
  } else {
    badge.classList.remove('hiding');
    badge.hidden = false;
    if (badgeInitialized && prev !== count && !reduce) {
      badge.classList.remove('pop');
      void badge.offsetWidth; // restart the keyframe
      badge.classList.add('pop');
      badge.addEventListener('animationend', () => badge.classList.remove('pop'), { once: true });
    }
  }
  badgeInitialized = true;
}

function renderFilterUI() {
  const count = muteCount();

  updateFilterBadge(count);
  el.filterCount.classList.toggle('disabled', !state.filters.enabled);
  el.filterToggle.textContent = state.filters.enabled ? 'On' : 'Off';
  el.filterToggle.setAttribute('aria-label', `Hide muted blocks: ${state.filters.enabled ? 'on' : 'off'}`);
  el.filterToggle.hidden = count === 0;
  el.filterReset.textContent = count > 0 ? MUTE_WORDS.unmuteAll : MUTE_WORDS.undo;
  el.filterReset.hidden = count === 0 && !mutesBackup;

  el.filterList.innerHTML = '';

  if (count === 0) {
    const empty = document.createElement('div');
    empty.className = 'filter-empty';
    for (const text of [`${MUTE_WORDS.emptyTitle}.`, MUTE_WORDS.emptyText]) {
      const line = document.createElement('p');
      line.textContent = text;
      empty.appendChild(line);
    }
    el.filterList.appendChild(empty);
  }

  for (const kind of ['domains', 'users', 'channels']) {
    const keys = Object.keys(state.filters[kind]).sort();
    if (!keys.length) continue;
    const heading = document.createElement('div');
    heading.className = 'filter-section-label';
    heading.textContent = MUTE_WORDS.kinds[kind].many;
    el.filterList.appendChild(heading);
    for (const key of keys) {
      const name = state.filters[kind][key];
      el.filterList.appendChild(filterRow(typeof name === 'string' && name ? name : key,
        () => unmute(kind, key), kind === 'domains', key));
    }
  }
}

function filterRow(label, onRemove, isDomain, host) {
  const row = document.createElement('div');
  row.className = 'filter-row';

  if (isDomain) {
    row.appendChild(faviconImg(host || label));
  }

  const span = document.createElement('span');
  span.className = 'filter-domain';
  span.textContent = label;
  row.appendChild(span);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'filter-remove';
  btn.innerHTML = X_ICON;
  btn.setAttribute('aria-label', `${MUTE_WORDS.unmute} ${label}`);
  btn.title = MUTE_WORDS.unmute;
  btn.addEventListener('click', () => {
    const buttons = () => [...el.filterList.querySelectorAll('.filter-remove')];
    const index = buttons().indexOf(btn);
    const hadFocus = document.activeElement === btn;
    onRemove();
    if (!hadFocus) return;
    // The list was rebuilt, so put focus on the row that took this one's place.
    const left = buttons();
    (left[Math.min(index, left.length - 1)] || el.filterBtn).focus();
  });
  row.appendChild(btn);

  return row;
}

const PLUS_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>';
const X_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
// lucide chevron-down / chevron-up (closed / open) and check (selected option).
const CHEVRON_DOWN = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
const CHEVRON_UP = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18 15-6-6-6 6"/></svg>';
const MENU_CHECK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';

// Apply a filter-dropdown selection: update state + the trigger's label/check,
// refit the mobile labels, and reload. Replaces the old <select> 'change' wiring.
function onSelect(key, value) {
  // Re-picking the already-selected option is a no-op, matching the native
  // <select> these replaced (change only fired on an actual change) — without
  // this, it needlessly reloads the feed and drops the scroll position.
  if (state[key] === value) return;
  state[key] = value;
  saveFeedChoices();
  el[key].setValue(value);
  fitSelectLabels();
  loadFeed({ reset: true });
}

// Build one custom popover dropdown to replace a native <select> (scope/sort/
// type). Styled as an ervell Pulldown: the open panel joins the trigger's edge
// rather than floating (see .filter-select-menu). A trigger button toggles a [popover]
// menu via the Popover API, positioned with CSS anchor positioning (down on
// desktop, up over the mobile bottom bar; anchorFallback covers browsers without
// anchor support). Returns a controller used in place of the old <select>.
function buildFilterDropdown(key) {
  const { label, options } = FILTER_DROPDOWNS[key];
  const menuId = `filter-dd-${key}`;
  const anchorName = `--dd-${key}`;

  const wrap = document.createElement('div');
  wrap.className = 'filter-select';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'filter-select-btn';
  btn.setAttribute('popovertarget', menuId);
  btn.setAttribute('aria-haspopup', 'listbox');
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-label', `${label} filter`);
  btn.style.setProperty('anchor-name', anchorName);
  const labelSpan = document.createElement('span');
  labelSpan.className = 'filter-select-label';
  const chevron = document.createElement('span');
  chevron.className = 'filter-select-chevron';
  chevron.innerHTML = `<span class="chev-down">${CHEVRON_DOWN}</span><span class="chev-up">${CHEVRON_UP}</span>`;
  btn.append(labelSpan, chevron);

  const menu = document.createElement('div');
  // Reuse .item-actions-menu for the box + open/close animation; .filter-select-
  // menu only adds anchor direction and listbox tweaks.
  menu.className = 'item-actions-menu filter-select-menu';
  menu.id = menuId;
  menu.popover = 'auto';
  menu.setAttribute('role', 'listbox');
  menu.style.setProperty('position-anchor', anchorName);

  const optBtns = options.map(({ v, t }) => {
    const opt = document.createElement('button');
    opt.type = 'button';
    opt.className = 'actions-menu-row filter-select-option';
    opt.dataset.value = v;
    opt.setAttribute('role', 'option');
    const span = document.createElement('span');
    span.textContent = t;
    const check = document.createElement('span');
    check.className = 'opt-check';
    check.innerHTML = MENU_CHECK;
    opt.append(span, check);
    opt.addEventListener('click', () => {
      onSelect(key, v);
      menu.hidePopover();
    });
    menu.appendChild(opt);
    return opt;
  });
  wrap.append(btn);
  // Render the menu on <body>, not inside the (fixed, sometimes transformed)
  // bottom bar. A popover is position:fixed; any ancestor with a transform,
  // filter, containment, or container-type becomes its containing block, so on
  // close — as it leaves the top layer — it would snap under the field for a
  // frame. Anchored to the trigger by name, it positions identically from body.
  document.body.append(menu);

  // Reflect open state into aria-expanded; the chevron flip reads it (the menu
  // is no longer a child of .filter-select, so CSS can't watch it via :has).
  menu.addEventListener('toggle', (e) => {
    btn.setAttribute('aria-expanded', e.newState === 'open' ? 'true' : 'false');
  });
  // Desktop opens downward, the fixed mobile bottom bar upward — decide per open.
  anchorFallback(btn, menu, () => (mobileNavMQ.matches ? 'up' : 'down'), true);

  function setValue(v) {
    const opt = options.find((o) => o.v === v);
    labelSpan.textContent = opt ? opt.t : v;
    optBtns.forEach((o) => o.setAttribute('aria-selected', String(o.dataset.value === v)));
  }

  return { wrap, btn, setValue, currentLabel: () => labelSpan.textContent };
}

// A label + name row in a block's mute menu. + mutes, and × unmutes a name
// that's already muted, which only shows while mutes are off.
function actionsMenuRow(menu, kind, key, name) {
  const label = document.createElement('span');
  label.className = 'actions-menu-label';
  label.textContent = MUTE_WORDS.kinds[kind].one;
  menu.appendChild(label);
  const row = document.createElement('div');
  row.className = 'actions-menu-row';
  const span = document.createElement('span');
  span.textContent = name;
  row.appendChild(span);
  const btn = document.createElement('button');
  btn.type = 'button';
  const isInList = () => Object.hasOwn(state.filters[kind], key);
  const update = () => {
    const word = isInList() ? MUTE_WORDS.unmute : MUTE_WORDS.mute;
    btn.innerHTML = isInList() ? X_ICON : PLUS_ICON;
    btn.setAttribute('aria-label', `${word} ${name}`);
    btn.title = word;
  };
  update();
  menu.addEventListener('beforetoggle', update);
  btn.addEventListener('click', () => {
    if (isInList()) unmute(kind, key);
    else mute(kind, key, name);
    menu.hidePopover();
  });
  row.appendChild(btn);
  menu.appendChild(row);
  return row;
}

/* ---------- rendering ---------- */
// Popovers are positioned with CSS anchor positioning. Browsers without it
// drop popovers into the viewport center (top-layer UA default), so compute
// the position from the trigger on open instead.
const SUPPORTS_ANCHOR = CSS.supports('anchor-name: --a');
// `dir` is 'up'/'down', or a function returning one (evaluated at open time so
// the filter dropdowns can flip direction at the mobile breakpoint).
// `joined` mirrors the CSS Pulldown seam: instead of floating 4px off a
// right-aligned edge, the panel spans the trigger exactly and overlaps its
// border by 1px, so the two boxes read as one with a single seam line.
// 'right' joins the same way but keeps the panel's own width.
function anchorFallback(btn, pop, dir, joined = false) {
  if (SUPPORTS_ANCHOR) return;
  pop.addEventListener('toggle', (e) => {
    if (e.newState !== 'open') return;
    const d = typeof dir === 'function' ? dir() : dir;
    const r = btn.getBoundingClientRect();
    // Floating panels stand off by --space-1; joined ones overlap the trigger's
    // border by 1px so the two 1px lines collapse into a single seam.
    const spaceUnit = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--space-1')) || 4;
    const gap = joined ? -1 : spaceUnit;
    pop.style.position = 'fixed';
    if (joined === true) {
      pop.style.left = `${r.left}px`;
      pop.style.right = `${window.innerWidth - r.right}px`;
    } else {
      pop.style.left = 'auto';
      pop.style.right = `${joined ? window.innerWidth - r.right : Math.max(4, window.innerWidth - r.right)}px`;
    }
    if (d === 'up') {
      pop.style.top = 'auto';
      pop.style.bottom = `${window.innerHeight - r.top + gap}px`;
    } else {
      pop.style.bottom = 'auto';
      pop.style.top = `${r.bottom + gap}px`;
    }
  });
}

// Build the custom scope/sort/type dropdowns and drop them into .select-row,
// exactly where the native <select>s used to sit. Must run after the icon
// consts and anchorFallback/SUPPORTS_ANCHOR above are initialized (they're
// const, so referencing them earlier hits the temporal dead zone). el.scope/
// sort/type now hold controllers ({ wrap, btn, setValue, currentLabel }).
el.scope = buildFilterDropdown('scope');
el.sort = buildFilterDropdown('sort');
el.type = buildFilterDropdown('type');
el.selectRow.append(el.scope.wrap, el.sort.wrap, el.type.wrap);

function renderItem(b) {
  const item = document.createElement('article');
  item.className = 'item';
  const domain = domainHost(b);
  const domainDisplay = domainLabel(b);
  const user = b.user || {};
  const slug = userSlug(user);
  if (domain) item.setAttribute('data-domain', domain);
  if (slug) item.setAttribute('data-user', slug);
  if (isItemFiltered(domain, slug)) item.classList.add('filtered');

  const href = sourceUrl(b) || blockUrl(b);
  const title = b.title || (sourceUrl(b) ? domainDisplay : '') || 'Untitled';
  const desc = mdText(b.description) || mdText(b.content);
  const avatar = avatarUrl(user);
  const uUrl = userUrl(user);
  const created = b.created_at;
  const name = userName(user);

  const body = document.createElement('div');
  body.className = 'item-body';

  const h = document.createElement('div');
  h.className = 'item-title';
  const a = document.createElement('a');
  a.href = href; a.target = '_blank'; a.rel = 'noopener';
  a.textContent = title;
  a.title = title;
  h.appendChild(a);
  body.appendChild(h);

  // Source domain with favicon (always show hostname, not provider name)
  if (domain) {
    const src = document.createElement('div');
    src.className = 'item-source';
    src.appendChild(faviconImg(domain));
    const srcLink = document.createElement('a');
    srcLink.href = href; srcLink.target = '_blank'; srcLink.rel = 'noopener';
    srcLink.textContent = domain;
    src.appendChild(srcLink);
    body.appendChild(src);
  }

  if (desc) {
    const p = document.createElement('p');
    p.className = 'item-desc';
    p.textContent = desc;
    body.appendChild(p);
  }

  item.appendChild(body);

  // Thumbnail/preview wrapper (clean — no overlay controls)
  const thumbWrap = document.createElement('div');
  thumbWrap.className = 'item-thumb-wrap';

  const thumb = blockImage(b);
  if (thumb) {
    const link = document.createElement('a');
    link.href = href; link.target = '_blank'; link.rel = 'noopener';
    const img = document.createElement('img');
    img.className = 'item-thumb'; img.src = thumb; img.alt = ''; img.loading = 'lazy';
    link.appendChild(img);
    thumbWrap.appendChild(link);
  } else {
    const preview = document.createElement('div');
    preview.className = 'item-preview';
    const previewText = desc || title || '';
    if (previewText) {
      const p = document.createElement('p');
      p.textContent = previewText;
      preview.appendChild(p);
    }
    thumbWrap.appendChild(preview);
  }

  item.appendChild(thumbWrap);

  // Attribution row: a leading stack (sharer over channel) and a trailing
  // group (timestamp · ✶✶ source · actions menu), vertically centered.
  const attribution = document.createElement('div');
  attribution.className = 'item-attribution';

  const lead = document.createElement('div');
  lead.className = 'item-attr-lead';

  const authorLine = document.createElement('div');
  authorLine.className = 'item-author';
  if (avatar) {
    const avImg = document.createElement('img');
    avImg.className = 'avatar'; avImg.src = avatar; avImg.alt = ''; avImg.loading = 'lazy';
    authorLine.appendChild(avImg);
  } else {
    const avFallback = document.createElement('span');
    avFallback.className = 'avatar avatar-fallback';
    avFallback.textContent = (name || '?').charAt(0).toUpperCase();
    authorLine.appendChild(avFallback);
  }
  authorLine.appendChild(metaLink(name, uUrl));
  lead.appendChild(authorLine);

  // Channel/collection line — populated asynchronously by enrichChannel()
  const channelSpan = document.createElement('span');
  channelSpan.className = 'meta-channel';
  channelSpan.setAttribute('data-block-id', String(b.id));
  lead.appendChild(channelSpan);

  attribution.appendChild(lead);

  const metaActions = document.createElement('div');
  metaActions.className = 'meta-actions';
  const time = document.createElement('time');
  time.dateTime = created || '';
  time.textContent = relativeTime(created);
  time.title = absoluteTime(created);
  metaActions.appendChild(time);

  // Are.na source, now an icon button (matches the actions button styling)
  const arenaBtn = document.createElement('a');
  arenaBtn.className = 'item-icon-btn';
  arenaBtn.href = blockUrl(b);
  arenaBtn.target = '_blank';
  arenaBtn.rel = 'noopener';
  arenaBtn.innerHTML = '<span class="arena-mark" aria-hidden="true"></span>';
  arenaBtn.title = 'View on Are.na';
  arenaBtn.setAttribute('aria-label', 'View on Are.na');
  metaActions.appendChild(arenaBtn);

  if (domain || slug) {
    const actions = document.createElement('div');
    actions.className = 'item-actions';
    const actBtn = document.createElement('button');
    actBtn.type = 'button';
    actBtn.className = 'item-actions-btn';
    actBtn.setAttribute('aria-label', MUTE_WORDS.mute);
    actBtn.title = MUTE_WORDS.mute;
    actBtn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/></svg>';
    actions.appendChild(actBtn);

    const actMenu = document.createElement('div');
    actMenu.className = 'item-actions-menu';
    actMenu.id = `item-actions-menu-${b.id}`;
    actMenu.popover = 'auto';
    actMenu.style.setProperty('position-anchor', `--act-${b.id}`);
    actBtn.style.setProperty('anchor-name', `--act-${b.id}`);
    actBtn.setAttribute('popovertarget', actMenu.id);
    // Up, unless there's too little room above and more below.
    const opensDown = () => {
      const { top, bottom } = actBtn.getBoundingClientRect();
      return top < 260 && window.innerHeight - bottom > top;
    };
    actMenu.addEventListener('beforetoggle', (e) => {
      if (e.newState !== 'open') return;
      const down = opensDown();
      const { top, bottom } = actBtn.getBoundingClientRect();
      actions.classList.toggle('opens-down', down);
      // On a short screen neither side fits it all, so the menu scrolls.
      actMenu.style.maxHeight = `${Math.floor(down ? window.innerHeight - bottom : top) - 4}px`;
    });
    anchorFallback(actBtn, actMenu, () => (opensDown() ? 'down' : 'up'), 'right');
    if (domain) {
      actionsMenuRow(actMenu, 'domains', domain, domainDisplay);
    }
    if (slug) {
      actionsMenuRow(actMenu, 'users', slug, name);
    }
    actions.appendChild(actMenu);
    metaActions.appendChild(actions);
  }

  attribution.appendChild(metaActions);
  item.appendChild(attribution);

  return item;
}

function metaLink(text, href) {
  if (!href) { const s = document.createElement('span'); s.textContent = text; return s; }
  const a = document.createElement('a');
  a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = text;
  return a;
}

function dot() {
  const s = document.createElement('span');
  s.className = 'dot'; s.textContent = '·';
  return s;
}

/* ---------- channel + connection enrichment ---------- */
// One request per block (channel + count come from the same connections
// response) — the previous two-fetch version doubled the request volume and
// brushed the free tier's documented 120 req/min limit.
async function fetchConnectionInfo(blockId, signal) {
  try {
    const res = await fetch(connectionsUrl(blockId), {
      signal,
      headers: { Authorization: `Bearer ${state.token}`, Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return connectionInfo(await res.json());
  } catch (_) { return null; }
}

async function enrichChannel(item, signal) {
  const span = item.querySelector('.meta-channel[data-block-id]');
  if (!span) return;
  const lookupSignal = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
  const info = await fetchConnectionInfo(span.dataset.blockId, lookupSignal);
  if (signal.aborted || !el.feed.contains(item) || !info) return;

  const ch = info.channel;
  if (ch) {
    const link = document.createElement('a');
    link.href = channelUrl(ch);
    link.target = '_blank'; link.rel = 'noopener';
    link.textContent = ch.title || ch.slug || '';
    link.title = link.textContent;
    span.appendChild(link);

    // The channel resolves after the item renders, so tag the item now,
    // expose a "Filter [channel]" option, and re-evaluate filtering.
    if (ch.slug) {
      item.setAttribute('data-channel', ch.slug);
      addChannelFilterOption(item, ch.slug, ch.title || ch.slug);
      if (!item.matches('.filtered, .removing') && isItemFiltered(
        item.getAttribute('data-domain') || '',
        item.getAttribute('data-user') || '',
        ch.slug,
      )) {
        item.classList.add('filtered');
        updateEmptyMessage();
      }
    }
  }

  if (ch && info.count >= 2) {
    span.appendChild(dot());
    const badge = document.createElement('span');
    badge.className = 'connection-badge';
    badge.textContent = String(info.count);
    badge.title = `${info.count} connections`;
    span.appendChild(badge);
  }
}

function addChannelFilterOption(item, slug, title) {
  const menu = item.querySelector('.item-actions-menu');
  if (!menu || menu.querySelector('[data-channel-btn]')) return;
  const row = actionsMenuRow(menu, 'channels', slug, title);
  row.querySelector('button').dataset.channelBtn = '1';
}

/* ---------- status helpers ---------- */
function renderMessage(element, { title, text }) {
  const heading = document.createElement('strong');
  heading.textContent = title;
  const detail = document.createElement('div');
  detail.textContent = text;
  element.replaceChildren(heading, detail);
}

function updateEmptyMessage() {
  if (!feedLoaded || el.feed.querySelector('.item:not(.filtered), .item.removing')) {
    emptyMessage?.remove();
    emptyMessage = null;
    return;
  }

  const message = el.feed.firstElementChild
    ? MESSAGE_WORDS[state.hasMore ? 'mutedMore' : 'muted']
    : MESSAGE_WORDS.empty;
  if (!emptyMessage) {
    emptyMessage = document.createElement('div');
    emptyMessage.className = 'empty';
    emptyMessage.setAttribute('role', 'status');
    el.feed.after(emptyMessage);
  }
  renderMessage(emptyMessage, message);
}

function setStatus(message, kind, { inAuth = false } = {}) {
  if (inAuth) el.oauthConnect.before(el.status);
  else if (el.auth.contains(el.status)) el.skeleton.before(el.status);
  el.status.hidden = !message;
  el.status.className = kind ? `status ${kind}` : 'status';
  if (message && typeof message === 'object') renderMessage(el.status, message);
  else el.status.textContent = message;
}

function friendlyError(err) {
  if (err instanceof ApiError) {
    if (Object.hasOwn(MESSAGE_WORDS, err.status)) return MESSAGE_WORDS[err.status];
    switch (err.status) {
      case 429: {
        const wait = err.resetAt ? Math.max(0, Math.ceil(err.resetAt - Date.now() / 1000)) : 0;
        return wait ? `Rate limited (429). Try again in ${wait}s.` : 'Rate limited (429). Wait and retry.';
      }
      default: return `Error (${err.status}).${err.detail ? ' ' + err.detail : ''}`;
    }
  }
  return 'Could not reach api.are.na.';
}

/* ---------- user info ---------- */
async function fetchMe() {
  accountRequest?.abort();
  accountRequest = new AbortController();
  const { signal } = accountRequest;
  try {
    const res = await fetch(`${API_BASE}/me`, {
      signal,
      headers: { Authorization: `Bearer ${state.token}`, Accept: 'application/json' },
    });
    if (!res.ok) return;
    const u = await res.json();
    if (signal.aborted) return;
    state.user = {
      name: userName(u),
      slug: userSlug(u),
      avatar: avatarUrl(u),
    };
    if (el.auth.classList.contains('open')) showAuth(true);
    // Also update if closed — so next open reflects user
    el.authUser.hidden = false;
    renderAuthUser();
  } catch (_) {}
}

// Account preview uses the same avatar component as feed attribution:
// the user's image when available, otherwise their initial as fallback.
function renderAuthUser() {
  el.authUsername.textContent = state.user.name;
  const avatar = state.user.avatar;
  el.authAvatar.hidden = !avatar;
  el.authAvatarFallback.hidden = !!avatar;
  if (avatar) el.authAvatar.src = avatar;
  else el.authAvatarFallback.textContent = (state.user.name || '?').charAt(0).toUpperCase();
}

/* ---------- skeleton ---------- */
// A single placeholder primitive (see .skeleton in styles.css). Flat gray is
// "preview/placeholder" (behind the locked sign-in modal); shimmer is "content
// is loading" (first load, media-type/filter transitions). The same markup
// mirrors the feed's list and grid layouts so swapping to real items is clean.
const SKELETON_COUNT = 8;

function buildSkeletonItem() {
  const item = document.createElement('div');
  item.className = 'sk-item';
  item.innerHTML =
    '<div class="sk-body">' +
      '<div class="sk-line sk-line-title"></div>' +
      '<div class="sk-line sk-line-source"></div>' +
      '<div class="sk-line"></div>' +
      '<div class="sk-line"></div>' +
      '<div class="sk-line sk-line-desc-end"></div>' +
    '</div>' +
    '<div class="sk-thumb"></div>' +
    '<div class="sk-foot">' +
      '<div class="sk-dot"></div>' +
      '<div class="sk-line sk-line-meta"></div>' +
    '</div>';
  return item;
}

function showSkeleton({ shimmer }) {
  if (!el.skeleton.children.length) {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < SKELETON_COUNT; i += 1) frag.appendChild(buildSkeletonItem());
    el.skeleton.appendChild(frag);
  }
  el.skeleton.classList.toggle('grid', state.view === 'grid');
  el.skeleton.classList.toggle('skeleton--loading', !!shimmer);
  el.skeleton.hidden = false;
}

function hideSkeleton() {
  el.skeleton.hidden = true;
  el.skeleton.classList.remove('skeleton--loading');
}

/* ---------- infinite scroll ---------- */
// Auto-load the next page as the bottom of the feed nears the viewport. The
// "Load more" button stays as an explicit fallback (and degrades gracefully
// where IntersectionObserver is unavailable).
const SENTINEL_MARGIN = 400; // px ahead of the sentinel to begin fetching

function sentinelNearViewport() {
  const r = el.sentinel.getBoundingClientRect();
  return r.top <= window.innerHeight + SENTINEL_MARGIN;
}

function maybeLoadMore() {
  if (!state.token || !state.hasMore || state.loading) return;
  if (state.emptyAutoPages >= MAX_EMPTY_AUTO_PAGES || !sentinelNearViewport()) return;
  loadFeed({ reset: false, automatic: true });
}

const feedObserver = ('IntersectionObserver' in window)
  ? new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) maybeLoadMore();
    }, { rootMargin: `${SENTINEL_MARGIN}px 0px` })
  : null;
if (feedObserver) feedObserver.observe(el.sentinel);

// While a "load more" is in flight the spinner stands in for the button.
function setLoadingMore(on) {
  el.loadmoreSpinner.hidden = !on;
  el.loadmore.hidden = on || !state.hasMore;
}

/* ---------- feed loading ---------- */
function setFeedLoading(on) {
  state.loading = on;
  el.loadmore.disabled = on;
  if (on) el.feed.setAttribute('aria-busy', 'true');
  else el.feed.removeAttribute('aria-busy');
}

async function loadFeed({ reset, automatic = false }) {
  if (!state.token || (!reset && (state.loading || !state.hasMore))) return;
  feedRequest?.abort();
  feedRequest = new AbortController();
  const { signal } = feedRequest;
  setFeedLoading(true);

  if (reset) {
    channelRequests?.abort();
    channelRequests = new AbortController();
    feedLoaded = false;
    updateEmptyMessage();
    state.page = 1;
    state.hasMore = false;
    state.emptyAutoPages = 0;
    el.feed.replaceChildren();
    setLoadingMore(false);
    showSkeleton({ shimmer: true });
  } else {
    setLoadingMore(true);
  }

  setStatus('');

  try {
    const data = await fetchPage(state.page, signal);
    if (signal.aborted) return;
    const blocks = Array.isArray(data.data) ? data.data : [];

    if (reset) hideSkeleton();

    const items = blocks.map(renderItem);
    el.feed.append(...items);

    state.hasMore = hasMorePages(data.meta || {}, blocks.length);
    feedLoaded = true;
    updateEmptyMessage();

    const isVisible = (item) => !item.matches('.filtered, .removing');
    const channelSignal = channelRequests.signal;
    const lookups = items.map((item) => enrichChannel(item, channelSignal));
    // A visible row counts once its channel is known. An empty automatic
    // page can only be counted after every candidate has settled.
    if (automatic && state.hasMore && state.filters.enabled
        && Object.keys(state.filters.channels).length > 0 && items.some(isVisible)) {
      await new Promise((resolve, reject) => {
        const checked = lookups.map((lookup, i) => lookup.then(() => {
          if (isVisible(items[i])) resolve();
        }));
        Promise.all(checked).then(resolve, reject);
      });
      if (signal.aborted) return;
    }

    const addedVisible = items.some(isVisible);
    state.emptyAutoPages = nextEmptyAutoPages(state.emptyAutoPages, { automatic, addedVisible });
    if (state.hasMore) {
      state.page += 1;
      requestAnimationFrame(() => {
        if (!signal.aborted) maybeLoadMore();
      });
    }
  } catch (err) {
    if (signal.aborted) return;
    if (reset) hideSkeleton();
    const signedOut = err instanceof ApiError && err.status === 401;
    if (signedOut) signOut();
    setStatus(friendlyError(err), 'error', { inAuth: signedOut });
  } finally {
    if (!signal.aborted) {
      setFeedLoading(false);
      setLoadingMore(false);
    }
  }
}

/* ---------- view mode ---------- */
// The toggle is a single button showing the icon for the current layout;
// its label describes the action (what tapping switches to).
function updateViewToggle(mode) {
  const next = mode === 'grid' ? 'list' : 'grid';
  el.viewToggle.dataset.current = mode;
  el.viewToggle.title = `Switch to ${next} view`;
  el.viewToggle.setAttribute('aria-label', `Switch to ${next} view`);
}

function setView(mode) {
  const prev = state.view;
  state.view = mode;
  localStorage.setItem(VIEW_KEY, mode);

  updateViewToggle(mode);

  const applyLayout = () => {
    const isGrid = mode === 'grid';
    el.feed.classList.toggle('grid', isGrid);
    el.skeleton.classList.toggle('grid', isGrid);
    el.container.classList.toggle('wide', isGrid);
  };

  if (prev !== mode && el.feed.children.length > 0) {
    el.feed.classList.add('view-switching');
    // Wait for 60ms fade-out, then swap layout and fade back in
    setTimeout(() => {
      applyLayout();
      requestAnimationFrame(() => el.feed.classList.remove('view-switching'));
    }, 60);
  } else {
    applyLayout();
  }
}

/* ---------- auth ---------- */
// Tokens never expire, so session-scoped storage is the safe default;
// localStorage is an explicit opt-in (the "Remember on this device" box,
// honored by both the OAuth and pasted-PAT paths). Clear the other store
// so a stale copy can't linger.
function saveToken(token, remember) {
  if (remember) {
    localStorage.setItem(TOKEN_KEY, token);
    sessionStorage.removeItem(TOKEN_KEY);
  } else {
    sessionStorage.setItem(TOKEN_KEY, token);
    localStorage.removeItem(TOKEN_KEY);
  }
}

function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
}

function showAuth(show) {
  el.auth.classList.toggle('open', show);
  el.authOverlay.classList.toggle('open', show);
  // Lock background scroll while the modal is open (see :root.modal-open).
  // Measure the live scrollbar width *before* locking so padding can backfill
  // the space it gives up (0 with overlay scrollbars) and the layout holds.
  const root = document.documentElement;
  if (show) {
    const comp = window.innerWidth - root.clientWidth;
    root.style.setProperty('--scrollbar-comp', `${comp}px`);
    root.classList.add('modal-open');
  } else if (!el.shortcuts.classList.contains('open')) {
    // The modal closes instantly, so the lock releases with it — nothing to
    // hold the layout for. Keep it if the shortcut sheet is still up.
    root.classList.remove('modal-open');
  }
  const hasToken = !!state.token;
  // Only hide controls on first visit (no token yet)
  el.controls.hidden = !hasToken;
  // Keep the relocated mobile filter bar in sync with the controls' state.
  syncSelectRowPlacement();
  el.oauthConnect.hidden = hasToken || !oauthAvailable();
  el.rememberLabel.hidden = hasToken;
  el.manageApps.hidden = !hasToken;
  el.authActions.hidden = !hasToken;
  el.authClose.hidden = !hasToken;
  el.settingsToggle.classList.toggle('connected', hasToken);

  if (hasToken && state.user) {
    el.authUser.hidden = false;
    renderAuthUser();
  } else {
    el.authUser.hidden = true;
  }

  const checkIcon = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>';
  if (hasToken) {
    el.authTagline.innerHTML = checkIcon + ' Your Are.na account is connected';
    el.authMsg.hidden = true;
    el.authMsg.innerHTML = '';
  } else if (oauthAvailable()) {
    el.authTagline.textContent = 'Simple Are.na feed reader';
    el.authMsg.hidden = true;
    el.authMsg.innerHTML = '';
  } else {
    el.authTagline.textContent = 'Simple Are.na feed reader';
    // No client id configured, or an insecure context (plain http on a
    // non-loopback host) — WebCrypto and OAuth both need https/127.0.0.1.
    el.authMsg.hidden = false;
    el.authMsg.innerHTML = 'Not connected <span class="auth-x">✗</span><br>Sign-in needs a secure context — open this app over <code>https://</code> (or <code>http://127.0.0.1</code> for local dev).';
  }
  if (show && !hasToken && !el.oauthConnect.hidden) el.oauthSignin.focus();
}

async function start() {
  // Paint a skeleton before any awaits so there's no blank flash while the
  // OAuth token exchange or first feed fetch is in flight: shimmer when a feed
  // load is expected (stored token, or returning from the OAuth redirect),
  // flat when the sign-in modal is about to lock the view.
  const params = new URLSearchParams(location.search);
  const expectFeed = state.token || params.has('code') || params.has('error');
  showSkeleton({ shimmer: !!expectFeed });

  // Complete an in-flight OAuth redirect before anything else (oauth.js).
  const oauthResult = await handleOAuthCallback();
  if (oauthResult) {
    if (oauthResult.token) {
      state.token = oauthResult.token;
      saveToken(oauthResult.token, oauthResult.remember);
    } else {
      setStatus(oauthResult.error, 'error');
    }
  }

  el.scope.setValue(state.scope);
  el.sort.setValue(state.sort);
  el.type.setValue(state.type);
  fitSelectLabels();
  setView(state.view);

  // Load filters from file (source of truth), fall back to localStorage
  await loadFiltersFromFile();
  renderFilterUI();

  if (state.token) {
    showAuth(false);
    fetchMe();
    loadFeed({ reset: true });
  } else {
    showAuth(true);
    // Flat gray skeleton sits behind the locked modal (no shimmer).
    showSkeleton({ shimmer: false });
  }
}

/* ---------- events ---------- */
el.oauthSignin.addEventListener('click', () => {
  startOAuth({ remember: el.rememberToken.checked });
});

el.settingsToggle.addEventListener('click', () => showAuth(!el.auth.classList.contains('open')));
el.authOverlay.addEventListener('click', () => { if (state.token) showAuth(false); });
el.authClose.addEventListener('click', () => { if (state.token) showAuth(false); });

function signOut() {
  feedRequest?.abort();
  channelRequests?.abort();
  feedLoaded = false;
  updateEmptyMessage();
  accountRequest?.abort();
  state.token = '';
  state.user = null;
  state.page = 1;
  state.hasMore = false;
  state.emptyAutoPages = 0;
  clearToken();
  el.feed.replaceChildren();
  setFeedLoading(false);
  setLoadingMore(false);
  setStatus('');
  showAuth(true);
  // Return to the flat preview skeleton behind the modal.
  showSkeleton({ shimmer: false });
}

document.getElementById('sign-out').addEventListener('click', signOut);

// scope/sort/type selection is handled by onSelect (wired per option in
// buildFilterDropdown): it updates state, the trigger label, the label fit,
// and reloads.

// Clicking the title returns to the default landing filter: My Network · Created · Links
function goToDefaultFeed() {
  Object.assign(state, cleanFeedChoices());
  saveFeedChoices();
  el.scope.setValue(state.scope);
  el.sort.setValue(state.sort);
  el.type.setValue(state.type);
  fitSelectLabels();
  window.scrollTo({ top: 0 });
  if (state.token) loadFeed({ reset: true });
}
el.title.addEventListener('click', goToDefaultFeed);
el.title.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goToDefaultFeed(); }
});

el.viewToggle.addEventListener('click', () => {
  setView(state.view === 'grid' ? 'list' : 'grid');
});

// Open/close, outside-click, and Escape dismissal are native popover
// behavior; only positioning needs the no-anchor-support fallback.
anchorFallback(el.filterBtn, el.filterDropdown, 'down', 'right');

el.filterToggle.addEventListener('click', () => {
  state.filters.enabled = !state.filters.enabled;
  saveFilters();
  applyFilters({ canReveal: !state.filters.enabled });
  renderFilterUI();
});

el.filterReset.addEventListener('click', () => {
  const { domains, users, channels } = state.filters;
  if (mutesBackup) {
    Object.assign(state.filters, mutesBackup);
    mutesBackup = null;
  } else {
    mutesBackup = { domains, users, channels };
    state.filters = cleanMutes({ enabled: state.filters.enabled });
  }
  dropToasts();
  saveFilters();
  applyFilters({ canReveal: true });
  renderFilterUI();
});

el.filterDropdown.addEventListener('beforetoggle', (e) => {
  if (e.newState !== 'closed' || !mutesBackup) return;
  mutesBackup = null;
  renderFilterUI();
});

el.refresh.addEventListener('click', () => loadFeed({ reset: true }));
el.loadmore.addEventListener('click', () => loadFeed({ reset: false }));

// Close every open dropdown menu (the scope/sort/type filter selects, the
// funnel filter panel, and the per-item action menus all share these classes).
// Called from the scroll handler to mirror native <select> dismiss-on-scroll.
function closeMenusOnScroll() {
  document
    .querySelectorAll('.item-actions-menu:popover-open, .filter-dropdown:popover-open')
    .forEach((m) => m.hidePopover());
}

/* Scroll-hide topbar: hide on scroll down, reveal on scroll up */
(function () {
  // Open the page at the top with the nav visible. Without this, the browser
  // restores the previous scroll position on launch, which fires the scroll
  // handler with a downward delta and hides the nav before the user scrolls.
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
  setNavHidden(false);

  let lastY = window.scrollY;
  let accum = 0; // signed travel since the last direction change
  let ticking = false;
  const THRESHOLD = 10; // ignore micro-scrolls
  const HOVER_ZONE = 24; // px from the top edge that re-reveals the bar

  window.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      const y = window.scrollY;
      const delta = y - lastY;
      lastY = y;

      // Dismiss any open dropdown the moment the page scrolls, in either
      // direction — this is what the native <select> menus did before they
      // became custom popovers. Anchored popovers are position:fixed, so they
      // don't track their (now-moving) trigger and would otherwise hang
      // detached in the middle of the feed.
      if (delta !== 0) closeMenusOnScroll();

      if (y <= 0) {
        // Always show at top of page
        accum = 0;
        setNavHidden(false);
      } else if (delta > 0) {
        // Moving down: accumulate travel since the last upward move. Comparing
        // total travel (not a single frame's delta) means a slow, deliberate
        // scroll still crosses the threshold instead of being ignored frame by
        // frame — which previously left the nav stranded on gentle scroll-ups.
        if (accum < 0) accum = 0; // reversed direction; restart the count
        accum += delta;
        if (accum > THRESHOLD) setNavHidden(true);
      } else if (delta < 0) {
        // Moving up: same accumulation, mirrored.
        if (accum > 0) accum = 0; // reversed direction; restart the count
        accum += delta;
        if (accum < -THRESHOLD) setNavHidden(false);
      }

      ticking = false;
    });
  }, { passive: true });

  // Hovering the top edge reveals the hidden bar without scrolling; it stays
  // until the next scroll down hides it again.
  window.addEventListener('mousemove', (e) => {
    if (e.clientY <= HOVER_ZONE) setNavHidden(false);
  }, { passive: true });
})();

/* ---------- keyboard shortcuts ---------- */
// Single source of truth: drives both dispatch (below) and the cheat sheet
// (renderShortcuts). The Enter/Space activation on #app-title stays a local
// element handler — it's an activation key, not a global shortcut.
// `repeatable` opts a shortcut into OS key auto-repeat. Only navigation wants
// it; letting the others repeat means holding 'r' refetches the feed ~30x a
// second and holding 'g'/'f' strobes the view.
const SHORTCUTS = [
  { keys: ['?'],      group: 'General',    label: 'Show this shortcut sheet', run: () => toggleShortcuts() },
  { keys: ['j', 'k'], group: 'Navigation', label: 'Next / previous item',     repeatable: true, run: (e) => moveFocus(e.key, e.repeat) },
  { keys: ['g'],      group: 'View',       label: 'Toggle grid / list view',  run: () => setView(state.view === 'grid' ? 'list' : 'grid') },
  { keys: ['f'],      group: 'View',       label: 'Show or hide muted',          run: () => toggleFilters() },
  { keys: ['r'],      group: 'Feed',       label: 'Refresh feed',             run: () => loadFeed({ reset: true }) },
];

function toggleFilters() {
  if (el.filterDropdown.matches(':popover-open')) el.filterDropdown.hidePopover();
  else el.filterDropdown.showPopover();
}

// Held-key cadence for j/k. The OS repeats at roughly 30/s, far faster than a
// smooth scroll can finish, so every repeat used to cancel the animation before
// it landed: the feed looked frozen, then lurched a dozen items once the
// repeats stopped. Stepping on a fixed interval caps the skim speed at
// something readable and gives each scroll time to arrive.
const REPEAT_STEP_MS = 110;
let lastRepeatStep = 0;

// Viewport tests for the j/k cursor. The cursor lives in document.activeElement,
// which a wheel/trackpad scroll doesn't touch — so scrolling away by hand used
// to leave a stale focus that the next j yanked the page back to. Mastodon
// never hits this because its timeline is virtualized: rows unmount when they
// leave the viewport and focus falls back to <body> on its own. We render the
// whole feed, so staleness has to be checked outright.
const rowOf = (link) => link.closest('.item') || link;
const isOnScreen = (link) => {
  const rect = rowOf(link).getBoundingClientRect();
  return rect.bottom > 0 && rect.top < window.innerHeight;
};
// Where to re-seat: Mastodon's rule is the first row whose *top* edge is in
// view — the first one you can read from its beginning, not one half cut off
// above.
const firstVisibleIndex = (items) => items.findIndex((link) => {
  const { top } = rowOf(link).getBoundingClientRect();
  return top >= 0 && top < window.innerHeight;
});

// Move focus through unfiltered feed headlines (j = down, k = up).
function moveFocus(key, repeating) {
  // Drop repeats that arrive inside the cadence window. A single press is never
  // throttled — only a held key.
  if (repeating) {
    const now = performance.now();
    if (now - lastRepeatStep < REPEAT_STEP_MS) return;
    lastRepeatStep = now;
  }

  const items = Array.from(document.querySelectorAll('.item:not(.filtered) .item-title a'));
  if (!items.length) return;

  const active = document.activeElement;
  let index = items.indexOf(active);
  if (index === -1) {
    const closestItem = active ? active.closest('.item') : null;
    if (closestItem) index = items.indexOf(closestItem.querySelector('.item-title a'));
  }

  // Cursor scrolled out of view: treat it as invalid rather than navigating
  // from it. Re-seat to what's actually on screen and stop there — this press
  // only moves focus, it doesn't step and it doesn't scroll, so the reading
  // position the mouse just established survives intact. The next j/k resumes
  // typewriter stepping from the new seat. Held keys never reach this: mid-run
  // the focused item is always in view.
  if (index !== -1 && !isOnScreen(items[index])) index = -1;
  if (index === -1) {
    const seat = firstVisibleIndex(items);
    if (seat !== -1) {
      items[seat].focus({ preventScroll: true });
      return;
    }
    // Nothing has its top edge in view (a single item taller than the
    // viewport); fall through to the from-the-end defaults below.
  }

  if (key === 'j') index = index === -1 ? 0 : Math.min(index + 1, items.length - 1);
  else index = index === -1 ? items.length - 1 : Math.max(index - 1, 0);

  const target = items[index];
  if (target) {
    // Typewriter focus: park every item on the same reading line rather than
    // scrolling only once it falls off-screen. `block: 'nearest'` used to leave
    // focus marching down to the bottom edge — the item you were reading ended
    // up in the worst spot on the page. Aligning the whole .item to 'start'
    // against its scroll-margin-top (set in styles.css) keeps it steady.
    // focus() scrolls on its own, so suppress that and do the one scroll here.
    target.focus({ preventScroll: true });
    const row = target.closest('.item') || target;
    // An explicit behavior option overrides the global reduced-motion CSS
    // (scroll-behavior: auto), so gate the smooth scroll here too. A held key
    // steps instantly: one item-height jump per interval, always landing on the
    // same line, reads as steady stepping — whereas animating each step would
    // just restart the tween before it could finish.
    const instant = repeating || prefersReducedMotion();
    row.scrollIntoView({ block: 'start', behavior: instant ? 'auto' : 'smooth' });
  }
}

window.addEventListener('keydown', (e) => {
  // Escape closes the shortcut sheet from anywhere (it isn't a native popover).
  if (e.key === 'Escape' && el.shortcuts.classList.contains('open')) {
    toggleShortcuts(false);
    return;
  }

  if (e.altKey || e.ctrlKey || e.metaKey) return;

  // Shortcuts don't fire from form fields — except 'f', which must still close
  // the filter dropdown when focus is on one of its checkboxes. The custom
  // scope/sort/type dropdowns count as fields too (they replaced <select>s).
  const inField = e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' ||
    e.target.tagName === 'TEXTAREA' || e.target.isContentEditable ||
    e.target.closest('.filter-select');
  if (inField && !(e.key === 'f' && e.target.closest('#filter-dropdown'))) return;

  const shortcut = SHORTCUTS.find((s) => s.keys.includes(e.key));
  if (!shortcut) return;
  // Swallow the key either way, so a held non-repeatable shortcut doesn't fall
  // through to the browser's own handling.
  e.preventDefault();
  if (e.repeat && !shortcut.repeatable) return;
  shortcut.run(e);
});

/* ---------- shortcut cheat sheet ---------- */
function renderShortcuts() {
  const order = [];
  const byGroup = {};
  SHORTCUTS.forEach((s) => {
    if (!byGroup[s.group]) { byGroup[s.group] = []; order.push(s.group); }
    byGroup[s.group].push(s);
  });

  el.shortcutsList.innerHTML = '';
  order.forEach((group) => {
    const section = document.createElement('div');
    section.className = 'shortcut-group';
    const heading = document.createElement('div');
    heading.className = 'shortcut-group-label';
    heading.textContent = group;
    section.appendChild(heading);

    byGroup[group].forEach((s) => {
      const row = document.createElement('div');
      row.className = 'shortcut-row';
      const label = document.createElement('span');
      label.className = 'shortcut-label';
      label.textContent = s.label;
      const keys = document.createElement('span');
      keys.className = 'shortcut-keys';
      s.keys.forEach((k, i) => {
        if (i > 0) {
          const sep = document.createElement('span');
          sep.className = 'shortcut-key-sep';
          sep.textContent = '/';
          keys.appendChild(sep);
        }
        const kbd = document.createElement('kbd');
        kbd.textContent = k;
        keys.appendChild(kbd);
      });
      row.append(label, keys);
      section.appendChild(row);
    });
    el.shortcutsList.appendChild(section);
  });
}

// Modeled on showAuth: same scroll-lock measurement and --scrollbar-comp
// backfill so the layout doesn't shift when the scrollbar goes away.
function toggleShortcuts(show) {
  if (show === undefined) show = !el.shortcuts.classList.contains('open');
  if (show && !el.shortcutsList.children.length) renderShortcuts();

  el.shortcuts.classList.toggle('open', show);
  el.shortcutsOverlay.classList.toggle('open', show);

  const root = document.documentElement;
  if (show) {
    const comp = window.innerWidth - root.clientWidth;
    root.style.setProperty('--scrollbar-comp', `${comp}px`);
    root.classList.add('modal-open');
    el.shortcutsClose.focus();
  } else if (!el.auth.classList.contains('open')) {
    // Instant close, so release the lock right away; keep it if the settings
    // modal is still open.
    root.classList.remove('modal-open');
  }
}

el.shortcutsClose.addEventListener('click', () => toggleShortcuts(false));
el.shortcutsOverlay.addEventListener('click', () => toggleShortcuts(false));

start();
