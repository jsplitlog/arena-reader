/*
 * The feed's rules: what to ask Are.na for, what a mute hides, which channel
 * a block shows. No page and no network here, so test/ can load it too.
 * shared/feed-cases.json holds the right answers.
 */

const API_BASE = 'https://api.are.na/v3';
const PER_PAGE = 50;
const MAX_EMPTY_AUTO_PAGES = 2;

// Popular = blocks created in this window, ranked by all-time connection
// count. One opinionated query — the v3 search API can't rank by *recent*
// connection activity, and a user-facing window picker only obscured that
// (see issue #22). The sort-dropdown option is currently removed pending a
// rework; setting state.sort = 'popular' still works end to end.
const POPULAR_WINDOW_DAYS = 30;

// Default landing filter: My Network · Created · Links
const DEFAULT_SCOPE = 'network';
const DEFAULT_SORT = 'created_at_desc';
const DEFAULT_TYPE = 'Link';

// Option lists for the custom scope/sort/type dropdowns that replace the native
// <select>s. Value + label, in display order — mirrors the old <option> markup.
// `label` names the control for the trigger's aria-label.
const FILTER_DROPDOWNS = {
  scope: {
    label: 'Source',
    options: [
      { v: 'network', t: 'My Network' },
      { v: 'me', t: 'My Are.na' },
      { v: 'all', t: 'All Are.na' },
    ],
  },
  sort: {
    label: 'Sort',
    options: [
      { v: 'created_at_desc', t: 'Created' },
      { v: 'updated_at_desc', t: 'Updated' },
      { v: 'random', t: 'Random' },
    ],
  },
  type: {
    label: 'Type',
    options: [
      { v: 'Link', t: 'Links' },
      { v: 'Image', t: 'Images' },
      { v: 'Embed', t: 'Embeds' },
      { v: 'Attachment', t: 'Attachments' },
      { v: 'Text', t: 'Text' },
      { v: 'Block', t: 'All' },
    ],
  },
};

function cleanFeedChoices(saved) {
  const choices = { scope: DEFAULT_SCOPE, sort: DEFAULT_SORT, type: DEFAULT_TYPE };
  for (const [key, { options }] of Object.entries(FILTER_DROPDOWNS)) {
    const value = saved?.[key];
    if (options.some((option) => option.v === value)) choices[key] = value;
  }
  return choices;
}

function nextEmptyAutoPages(previous, { automatic, addedVisible }) {
  if (addedVisible) return 0;
  return previous + Number(automatic);
}

// Words for muting. shared/words.json holds the same ones for every version.
const MUTE_WORDS = {
  list: 'Muted',
  mute: 'Mute',
  unmute: 'Unmute',
  unmuteAll: 'Unmute All',
  undo: 'Undo',
  emptyTitle: 'Nothing muted',
  emptyText: 'Mute a site, person or channel from a block’s menu.',
  kinds: {
    domains: { one: 'Site', many: 'Sites' },
    users: { one: 'Person', many: 'People' },
    channels: { one: 'Channel', many: 'Channels' },
  },
};

const MESSAGE_WORDS = {
  empty: { title: 'No blocks.', text: 'Try another source or type.' },
  mutedMore: { title: 'Everything here is muted.', text: 'Load more, or change what’s muted.' },
  muted: { title: 'Everything here is muted.', text: 'Change what’s muted to see more.' },
  402: { title: 'Are.na Premium required.', text: 'This feed uses Are.na search, which is for Premium accounts.' },
  403: { title: 'Are.na denied access.', text: 'Try another source.' },
  401: { title: 'You’re signed out.', text: 'Sign in to Are.na again.' },
};

function searchUrl({ scope, sort, type }, page) {
  const isPopular = sort === 'popular';
  const params = new URLSearchParams({
    query: '*',
    type,
    sort: isPopular ? 'connections_count_desc' : sort,
    per: String(PER_PAGE),
    page: String(page),
  });
  if (isPopular) {
    const since = new Date(Date.now() - POPULAR_WINDOW_DAYS * 86400000).toISOString();
    params.set('after', since);
  }
  // scope mapping — API accepts: all, my, following
  if (scope === 'network') params.set('scope', 'following');
  else if (scope === 'me') params.set('scope', 'my');
  // 'all' → omit scope (defaults to all)
  return `${API_BASE}/search?${params.toString()}`;
}

function hasMorePages(meta, blockCount) {
  return meta.has_more_pages ?? (blockCount === PER_PAGE);
}

function sourceUrl(b) {
  return (b.source && b.source.url) || null;
}

function domainHost(b) {
  const url = sourceUrl(b);
  if (!url) return '';
  try {
    const hostname = new URL(url).hostname.replace(/\.$/, '');
    const site = hostname.replace(/^(www|m|mobile|amp|l|lm)\./, '');
    // mobile.de and mobile.co.uk are sites, not mobile addresses.
    const isEnding = !site.includes('.') || /^(ac|co|com|edu|gov|net|org)\.[a-z]{2}$/.test(site);
    return isEnding ? hostname : site;
  } catch (_) { return ''; }
}

// Saved mutes, whatever shape they were left in. The lists have no prototype, so
// any name can be a key.
function cleanMutes(saved) {
  const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const from = isObject(saved) ? saved : {};
  const list = (v) => Object.assign(Object.create(null), isObject(v) ? v : {});
  return {
    enabled: from.enabled !== false,
    domains: list(from.domains),
    users: list(from.users),
    channels: list(from.channels),
  };
}

function isMuted(filters, domain, slug, channel) {
  if (!filters.enabled) return false;
  if (domain) {
    if (Object.hasOwn(filters.domains, domain)) return true;
    // Suffix match: m.youtube.com matches a filter for youtube.com
    for (const fd of Object.keys(filters.domains)) {
      if (fd.includes('.') && domain.endsWith('.' + fd)) return true;
    }
  }
  if (slug && Object.hasOwn(filters.users, slug)) return true;
  if (channel && Object.hasOwn(filters.channels, channel)) return true;
  return false;
}

// Attribution shows the first channel the block was connected to (issue #31).
// A block only comes into existence by being connected to a channel, so the
// oldest connection is the adding user's first channel by construction.
// The v3 endpoint returns plain Channel objects ordered by *connection*
// creation time (`sort` accepts exactly created_at_desc — the default — and
// created_at_asc; anything else is a 400). The items carry no connector and
// no connection timestamp — their created_at is the channel's own creation
// date — so the API's ascending order is the only usable signal and must not
// be re-sorted client-side. When the original connection was deleted or is
// in a private channel, this degrades to the oldest connection still visible
// to the viewer.
function connectionsUrl(blockId) {
  return `${API_BASE}/blocks/${blockId}/connections?per=1&sort=created_at_asc`;
}

function connectionInfo(data) {
  const meta = data.meta || {};
  const first = Array.isArray(data.data) && data.data[0];
  return {
    channel: first ? { title: first.title, slug: first.slug, userSlug: (first.owner && first.owner.slug) || '' } : null,
    count: meta.total_count ?? meta.total ?? (Array.isArray(data.data) ? data.data.length : 0),
  };
}

function channelUrl(ch) {
  return ch.userSlug
    ? `https://www.are.na/${ch.userSlug}/${ch.slug}`
    : `https://www.are.na/channel/${ch.slug || ''}`;
}

// Only the tests have `module`. In the page, these are plain globals for app.js.
if (typeof module !== 'undefined') {
  module.exports = {
    PER_PAGE, DEFAULT_SCOPE, DEFAULT_SORT, DEFAULT_TYPE, FILTER_DROPDOWNS, MUTE_WORDS, MESSAGE_WORDS,
    cleanFeedChoices, MAX_EMPTY_AUTO_PAGES, nextEmptyAutoPages,
    searchUrl, hasMorePages, domainHost, cleanMutes, isMuted, connectionsUrl, connectionInfo, channelUrl,
  };
}
