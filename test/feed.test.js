// The web app against shared/. Run with: node --test
const { test } = require('node:test');
const assert = require('node:assert/strict');
const feed = require('../feed.js');
const cases = require('../shared/feed-cases.json');
const words = require('../shared/words.json');

// A URL's address and its parameters, whatever order they come in.
const parts = (url) => {
  const u = new URL(url);
  return [u.origin + u.pathname, [...u.searchParams].map((p) => p.join('=')).sort()];
};

for (const c of cases.requests) {
  test(`Request: ${c.name}`, () => {
    const url = feed.searchUrl({ scope: c.source, sort: c.sort, type: c.type }, c.page);
    assert.deepEqual(parts(url), parts(c.url));
  });
}

test('The first case is what the app opens with', () => {
  const { source, sort, type } = cases.requests[0];
  assert.deepEqual([feed.DEFAULT_SCOPE, feed.DEFAULT_SORT, feed.DEFAULT_TYPE], [source, sort, type]);
});

test('Request: a block\'s channels', () => {
  assert.deepEqual(parts(feed.connectionsUrl(cases.connectionsRequest.blockId)), parts(cases.connectionsRequest.url));
});

for (const c of cases.mutes) {
  test(`Mute: ${c.name}`, () => {
    const on = (list) => Object.fromEntries(list.map((value) => [value, value]));
    const { enabled, domains, users, channels } = c.mutes;
    const mutes = { enabled, domains: on(domains), users: on(users), channels: on(channels) };
    assert.equal(feed.isMuted(mutes, feed.domainHost(c.block), c.block.user.slug, c.channel), c.hidden);
  });
}

for (const c of cases.channels) {
  test(`Channel: ${c.name}`, () => {
    const { channel, count } = feed.connectionInfo(c.response);
    assert.deepEqual(channel && { title: channel.title, url: feed.channelUrl(channel) }, c.channel);
    assert.equal(count, c.count);
  });
}

for (const c of cases.pages) {
  test(`Pages: ${c.name}`, () => {
    assert.equal(feed.hasMorePages({ has_more_pages: c.has_more_pages }, c.blocks), c.more);
  });
}

for (const [ours, theirs] of [['scope', 'source'], ['sort', 'sort'], ['type', 'type']]) {
  test(`Words: ${theirs}`, () => {
    const menu = Object.fromEntries(feed.FILTER_DROPDOWNS[ours].options.map((o) => [o.v, o.t]));
    assert.deepEqual(menu, words[theirs]);
  });
}

test('Words: mute', () => {
  assert.deepEqual(feed.MUTE_WORDS, words.mute);
});

test('Words: messages', () => {
  assert.deepEqual(feed.MESSAGE_WORDS, words.messages);
});

test('Saved mutes in any shape', () => {
  const empty = JSON.stringify({ enabled: true, domains: {}, users: {}, channels: {} });
  for (const saved of [null, [], 'x', {}, { domains: null, users: [], channels: 'x' }]) {
    assert.equal(JSON.stringify(feed.cleanMutes(saved)), empty);
  }
  const kept = { enabled: false, domains: { 'a.com': true }, users: { ana: 'Ana' }, channels: {} };
  assert.equal(JSON.stringify(feed.cleanMutes(kept)), JSON.stringify(kept));
  const mutes = feed.cleanMutes({});
  mutes.users['__proto__'] = 'Name';
  assert.equal(feed.isMuted(mutes, '', '__proto__', null), true);
  assert.equal(feed.isMuted(feed.cleanMutes(JSON.parse(JSON.stringify(mutes))), '', '__proto__', null), true);
});

test('Saved feed choices must still be in the menus', () => {
  assert.deepEqual(feed.cleanFeedChoices({ scope: 'all', sort: 'random', type: 'Block' }),
    { scope: 'all', sort: 'random', type: 'Block' });
  assert.deepEqual(feed.cleanFeedChoices({ scope: 'retired', sort: 'popular', type: 'Image' }),
    { scope: 'network', sort: 'created_at_desc', type: 'Image' });
  assert.deepEqual(feed.cleanFeedChoices(null), { scope: 'network', sort: 'created_at_desc', type: 'Link' });
});

test('Two empty automatic pages exhaust the budget until a page adds visible blocks', () => {
  const emptyAuto = { automatic: true, addedVisible: false };
  const afterFirst = feed.nextEmptyAutoPages(0, emptyAuto);
  assert.equal(afterFirst, 1);
  const afterSecond = feed.nextEmptyAutoPages(afterFirst, emptyAuto);
  assert.equal(afterSecond, feed.MAX_EMPTY_AUTO_PAGES);
  assert.equal(feed.nextEmptyAutoPages(afterSecond, { automatic: false, addedVisible: false }), afterSecond);
  assert.equal(feed.nextEmptyAutoPages(afterSecond, { automatic: false, addedVisible: true }), 0);
});
