/*
 * A sample feed for the preview in Figma. The deploy script and the live site don't use it.
 * Are.na only signs people in at addresses registered for the app, and a
 * preview's address isn't one. Every block, person and channel here is made up.
 */
(() => {
  // Some previews block browser storage. Keep it in memory there.
  for (const name of ['localStorage', 'sessionStorage']) {
    try {
      window[name].getItem('test');
    } catch (_) {
      const data = new Map();
      Object.defineProperty(window, name, {
        value: {
          getItem: (key) => (data.has(key) ? data.get(key) : null),
          setItem: (key, value) => { data.set(key, String(value)); },
          removeItem: (key) => { data.delete(key); },
          clear: () => { data.clear(); },
        },
      });
    }
  }
  sessionStorage.setItem('arena_link_reader_token', 'sample');

  const people = ['Sample Reader', 'Ada Moss', 'Ben Rowe', 'Cleo Park'];
  const channels = ['Small archives', 'Reading list', 'Public space', 'Type specimens'];
  const samples = [
    ['Link', 'Field notes on small archives', 'archive.example.com', 'How three neighborhood libraries keep what nobody else does.', '#d8d2c4'],
    ['Link', 'A short history of the index card', 'cards.example.org', 'Before the database there was a drawer.', ''],
    ['Image', 'Reading room, north wall', '', '', '#b9c4c9'],
    ['Link', 'Benches: a survey of places to sit in public and who they were made for', 'www.example.net', 'Forty benches in one city, measured, drawn and sat on.', '#c9d3bd'],
    ['Text', 'Note to self', '', 'Collect first. Sort later. Most of the meaning shows up in between.', ''],
    ['Link', 'Specimen: a grotesque in nine weights', 'type.example.com', '', '#e3e3e3'],
    ['Embed', 'Lecture: maps without roads', 'video.example.org', 'A talk about drawing places from memory.', '#c7bfd0'],
    ['Attachment', 'Exhibition guide.pdf', '', 'The printed guide, scanned.', ''],
    ['Link', 'How to look at a river', 'river.example.com', 'Start upstream. Walk slowly. Write down what the water carries.', '#a9bfc8'],
    ['Link', 'The library of borrowed tools', 'tools.example.org', 'Members share drills, ladders and one very good bread oven.', ''],
    ['Image', 'Poster, two colors', '', '', '#d9b8a8'],
    ['Link', 'An index of empty shop windows', 'windows.example.net', 'Photographed every Sunday for a year.', '#cfcfc4'],
  ];
  const picture = (color) => ({
    src: 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600"><rect width="600" height="600" fill="${color}"/></svg>`),
  });
  const slug = (name) => name.toLowerCase().replaceAll(' ', '-');
  const blocks = samples.map(([type, title, site, text, color], i) => {
    const name = people[i % people.length];
    const date = new Date(Date.now() - (i * 5 + 1) * 3600000).toISOString();
    return {
      id: i + 1, type, title,
      description: text ? { markdown: text } : null,
      content: type === 'Text' ? { markdown: text } : null,
      source: site ? { url: `https://${site}/` } : null,
      image: color ? picture(color) : null,
      user: { name, slug: slug(name) },
      created_at: date, updated_at: date,
    };
  });

  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, options) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.hostname !== 'api.are.na') return realFetch(input, options);
    const reply = (body) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
    if (url.pathname.endsWith('/me')) return reply({ name: people[0], slug: slug(people[0]) });
    if (url.pathname.endsWith('/search')) {
      const type = url.searchParams.get('type');
      let data = blocks.filter((b) => type === 'Block' || b.type === type);
      if (url.searchParams.get('scope') === 'my') data = data.filter((b) => b.user.name === people[0]);
      if (url.searchParams.get('sort') === 'random') data = [...data].sort(() => Math.random() - 0.5);
      return reply({ data, meta: { has_more_pages: false } });
    }
    const id = url.pathname.match(/\/blocks\/(\d+)\/connections$/)?.[1];
    if (id) {
      const title = channels[(id - 1) % channels.length];
      return reply({ data: [{ title, slug: slug(title), owner: { slug: slug(people[0]) } }], meta: { total_count: 1 } });
    }
    return new Response('{}', { status: 404 });
  };
})();
