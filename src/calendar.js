// calendar.js
// Reminders from the Planning calendar in DevTrack. The backend works out what is due and sends it
// here (the webhook's /calendar-reminder); this DMs each of the event's people that has a Discord ID
// on their DevTrack account, and posts in the event's channel when it names one.
//
// payload: { title, kind, allDay, soon ("in 1 hour"), start, end, tz, notes, url, links: [{ label, url }],
//            userIds: [Discord IDs], channelId }

const { EmbedBuilder, ChannelType } = require('discord.js');

const COLOURS = { Release: 0x7c5cff, 'Live event': 0x30d158, Maintenance: 0xff9f0a, 'Shop rotation': 0x64d2ff, Playtest: 0xbf5af2, Meeting: 0x8e8e93, Deadline: 0xff375f, Marketing: 0xffd60a };
const POSTABLE = [ChannelType.GuildText, ChannelType.GuildAnnouncement, ChannelType.PublicThread, ChannelType.PrivateThread, ChannelType.AnnouncementThread];

let client = null;
const start = discordClient => { client = discordClient; };

class Refused extends Error { constructor(message) { super(message); this.status = 400; } }

// Discord shows <t:…> in each reader's own timezone, so nobody has to work out "10:00 New York".
const stamp = (iso, style) => `<t:${Math.floor(Date.parse(iso) / 1000)}:${style}>`;

function when(p) {
  if (p.allDay) {
    const fmt = d => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
    return p.end && p.end !== p.start ? `${fmt(p.start)} to ${fmt(p.end)}, all day` : `${fmt(p.start)}, all day`;
  }
  return `${stamp(p.start, 'F')} to ${stamp(p.end, 't')} (${stamp(p.start, 'R')})`;
}

function embedFor(p) {
  const lines = [when(p)];
  if (p.notes) lines.push('', p.notes.slice(0, 500));
  if (p.links?.length) lines.push('', p.links.map(l => `[${l.label}](${l.url})`).join(' · '));
  return new EmbedBuilder()
    .setColor(COLOURS[p.kind] ?? 0x5e5ce6)
    .setAuthor({ name: `${p.kind} ${p.soon === 'now' ? 'starting now' : p.soon}` })
    .setTitle(String(p.title || 'Event').slice(0, 250))
    .setURL(p.url)
    .setDescription(lines.join('\n').slice(0, 4000))
    .setFooter({ text: 'DevTrack calendar' });
}

/** Sends it; says who got it. Refuses only when nobody at all could be reached. */
async function remind(p) {
  if (!client?.isReady()) throw new Error('The bot is not connected to Discord yet');
  const embed = embedFor(p);
  const reached = [], missed = [];
  for (const id of [...new Set(p.userIds || [])].slice(0, 50)) {
    try {
      const user = await client.users.fetch(id);
      await user.send({ embeds: [embed] });
      reached.push(id);
    } catch (err) {
      missed.push(`${id}: ${err.message}`);
    }
  }
  let posted = null;
  if (p.channelId) {
    try {
      const channel = await client.channels.fetch(p.channelId);
      if (!channel || !POSTABLE.includes(channel.type)) throw new Error('not a channel messages can go in');
      await channel.send({ embeds: [embed] });
      posted = channel.name;
    } catch (err) {
      missed.push(`channel ${p.channelId}: ${err.message}`);
    }
  }
  if (missed.length) console.warn(`[Calendar] "${p.title}": could not reach ${missed.join('; ')}`);
  if (!reached.length && !posted && missed.length) throw new Refused(`Nobody could be reached for "${p.title}"`);
  return { dms: reached.length, channel: posted };
}

module.exports = { start, remind, embedFor };
