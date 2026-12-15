// dev-tags.js
// Dev-name forum tags (Ricky, Bryan, ...) that testers put on their
// posts so a report says which dev it is for. The bug queue on the dashboard
// filters and sorts by them.
//
// Which names count is edited on the dashboard (Bugs > Queue > Edit dev tags) and
// read from the API every minute. Every forum has its own tag ids, so a tag counts
// if its current name in Discord is on that list (capitals ignored), or its id is
// listed below for a name on it. Either is enough, so renaming a tag in Discord
// (Yose -> Udi) and on the list fills the new name in.
//
// The tags are sent with a new report, again whenever a post's tags change,
// and for every post in the watched forums when the bot starts and when the
// list of names has changed (so a new name is filled in on older posts too).

const axios = require('axios');

const API_URL = process.env.API_URL || 'http://localhost:3001';
const BOT_SECRET = process.env.BOT_SECRET;

const DEV_TAG_IDS = {
  '1487305828745744384': 'Ricky',
  '1487305859561291939': 'Bryan',
  '1561083002266722334': 'Vaayu',
  '1561090228096077969': 'Yose',
};
// Until the list has loaded: what it starts out as.
let byName = new Map();
const setNames = names => { byName = new Map(names.map(n => [n.toLowerCase(), n])); };
setNames(['Ricky', 'Bryan', 'Vaayu', 'Yose']);

const ARCHIVED_PAGES = 10; // 100 archived posts a page, per forum, at startup
const BATCH = 200;
const NAMES_POLL_MS = 60 * 1000;

function devTagsFor(thread) {
  const available = thread?.parent?.availableTags || [];
  const named = name => (name ? byName.get(String(name).trim().toLowerCase()) : null);
  const names = (thread?.appliedTags || []).map(id =>
    named(available.find(t => t.id === id)?.name) || named(DEV_TAG_IDS[id])
  ).filter(Boolean);
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}

async function send(items) {
  for (let i = 0; i < items.length; i += BATCH) {
    await axios.post(`${API_URL}/api/bot/dev-tags`, { items: items.slice(i, i + BATCH) }, {
      headers: { 'x-bot-secret': BOT_SECRET }, timeout: 30000,
    });
  }
}

const key = list => list.join(',');

// A watched forum post's tags changed.
async function onThreadUpdate(oldThread, newThread) {
  const before = key([...(oldThread?.appliedTags || [])].sort());
  const after = key([...(newThread?.appliedTags || [])].sort());
  if (before === after) return;
  try {
    await send([{ threadId: newThread.id, devTags: devTagsFor(newThread) }]);
  } catch (err) {
    console.error(`[DevTags] Could not update the tags for ${newThread.id}:`, err.message);
  }
}

// Every post in the watched forums: active ones, and the newest archived ones. Answers whether it went through.
async function syncAll(client, forumIds) {
  const items = [];
  try {
    for (const forumId of forumIds) {
      const forum = await client.channels.fetch(forumId).catch(() => null);
      if (!forum?.threads?.fetchArchived) continue;
      const active = await forum.threads.fetchActive().catch(() => null);
      for (const thread of active?.threads?.values() || []) items.push({ threadId: thread.id, devTags: devTagsFor(thread) });
      let before;
      for (let page = 0; page < ARCHIVED_PAGES; page++) {
        const archived = await forum.threads.fetchArchived({ limit: 100, before }).catch(() => null);
        const threads = [...(archived?.threads?.values() || [])];
        for (const thread of threads) items.push({ threadId: thread.id, devTags: devTagsFor(thread) });
        if (!archived?.hasMore || !threads.length) break;
        before = threads[threads.length - 1];
      }
    }
    await send(items);
    console.log(`[DevTags] Synced the dev tags on ${items.length} forum post(s); ${items.filter(i => i.devTags.length).length} have one`);
    return true;
  } catch (err) {
    console.error('[DevTags] Sync failed:', err.message);
    return false;
  }
}

// Loads the names, and goes over every post when they differ from the last time that was done.
// Nothing is sent before the list has loaded, so a restart never takes a newer name off a post.
let syncedFor = null;
let busy = false;
let lastError = null;
async function refresh(client, forumIds) {
  if (busy) return;
  busy = true;
  try {
    const { data } = await axios.get(`${API_URL}/api/bot/dev-tags`, { headers: { 'x-bot-secret': BOT_SECRET }, timeout: 30000 });
    if (!Array.isArray(data?.names)) throw new Error('no list in the answer');
    setNames(data.names);
    lastError = null;
    const now = JSON.stringify(data.names);
    if (now !== syncedFor && await syncAll(client, forumIds)) syncedFor = now;
  } catch (err) {
    if (err.message !== lastError) console.error('[DevTags] Could not load the dev names:', err.message);
    lastError = err.message;
  } finally {
    busy = false;
  }
}

function start(client, forumIds) {
  refresh(client, forumIds);
  return setInterval(() => refresh(client, forumIds), NAMES_POLL_MS);
}

module.exports = { devTagsFor, onThreadUpdate, refresh, start };
