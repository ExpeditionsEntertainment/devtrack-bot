// delivery-images.js
// Pictures of the work sent with "Send to Assets", for the Assets board to show.
//
// The backend keeps a smaller copy of each (its board/delivery-images.js); this side only tells
// it where they are. Discord's file links expire after a day, so a message is read again for
// fresh ones:
//   follow()    right after a message is sent to Assets, with the message already in hand
//               (so it also works in DMs and group chats the bot isn't in)
//   catch up    at startup and every half hour: the links nobody has looked at yet, one message
//               at a time. A message that's gone, or that the bot can't see, is noted as such.

const axios = require('axios');

const API_URL = process.env.API_URL || 'http://localhost:3001';
const EVERY_MS = 30 * 60 * 1000;
const FIRST_MS = 60 * 1000;
let PAUSE_MS = 1000; // between messages, to go easy on Discord
// Unknown channel, unknown message, no access, no permission: asking again won't help.
const GONE = new Set([10003, 10008, 50001, 50013]);

const opts = () => ({ headers: { 'x-bot-secret': process.env.BOT_SECRET }, timeout: 180000 });
const post = (id, body) => axios.post(`${API_URL}/api/bot/board/delivery-images/${encodeURIComponent(id)}`, body, opts()).then(r => r.data);
const why = err => err.response?.data?.error || err.message;

// The files on a message, and on one it forwards.
function filesOf(message) {
  const all = [message, ...(message.messageSnapshots?.values() || [])].flatMap(m => [...(m.attachments?.values() || [])]);
  return all.slice(0, 10).map(a => ({ name: a.name, url: a.url, contentType: a.contentType, size: a.size, width: a.width, height: a.height }));
}

async function follow(deliveryId, message) {
  if (!deliveryId || !message) return;
  try { await post(deliveryId, { files: filesOf(message) }); } catch (err) {
    console.error('[AssetImages] Could not send a message\'s pictures; trying again later:', why(err));
  }
}

async function lookUp(client, url) {
  const [, channelId, messageId] = /\/channels\/(?:@me|\d+)\/(\d+)\/(\d+)/.exec(url) || [];
  if (!messageId) return { files: [] };
  try {
    const channel = await client.channels.fetch(channelId);
    if (!channel?.messages) return { files: [] };
    return { files: filesOf(await channel.messages.fetch({ message: messageId, cache: false, force: true })) };
  } catch (err) {
    return GONE.has(err.code) ? { files: [], gone: true } : { failed: true };
  }
}

let busy = false;
async function catchUp(client) {
  if (busy) return;
  busy = true;
  const seen = new Set(); // one that fails is left for the next round
  let saved = 0, gone = 0;
  try {
    for (;;) {
      const { data } = await axios.get(`${API_URL}/api/bot/board/delivery-images`, opts());
      const next = data.deliveries.filter(d => !seen.has(d.id));
      if (!next.length) break;
      for (const d of next) {
        seen.add(d.id);
        const { gone: isGone, ...found } = await lookUp(client, d.url);
        if (isGone) gone++;
        try { saved += (await post(d.id, found)).saved || 0; } catch (err) { console.error('[AssetImages] Could not save the pictures of a link:', why(err)); }
        await new Promise(r => setTimeout(r, PAUSE_MS));
      }
    }
  } catch (err) {
    console.error('[AssetImages] Could not catch up:', why(err));
  } finally {
    busy = false;
  }
  if (seen.size) console.log(`[AssetImages] Looked at ${seen.size} link(s) sent to Assets: ${saved} picture(s) saved, ${gone} message(s) gone or out of reach`);
}

function start(client) {
  setTimeout(() => catchUp(client), FIRST_MS);
  setInterval(() => catchUp(client), EVERY_MS);
}

module.exports = { start, follow, catchUp, filesOf, _test: { noPause: () => { PAUSE_MS = 0; } } };
