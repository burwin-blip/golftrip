// Central data loader. Every page and every stat reads from here — the JSON in
// /data is the single source of truth. Nothing downstream should hardcode a fact.
import rawPlayers from '../../data/players.json';
import tournaments from '../../data/tournaments.json';
import matches from '../../data/matches.json';
import drafts from '../../data/drafts.json';
import moments from '../../data/moments.json';
import awards from '../../data/awards.json';
import holeScores from '../../data/hole_scores.json';
import photos from '../../data/photos.json';
import rawHandicapSnapshots from '../../data/handicap_snapshots.json';
import rawTrip2027 from '../../data/trip-2027.json';
import { normalizeProfile } from './rsvp-shared.js';

// ---------------------------------------------------------------------------
// RSVP (data/rsvp.generated.json) — the PUBLIC slice of the /rsvp submissions,
// written by scripts/pull-rsvp.mjs before every build (never committed; the
// repo is public). Optional: a missing file means "nobody has RSVP'd", so a
// bare `astro build` still works. Merged here so every page sees one roster:
//   - players created via "I'm not listed" join the players list
//   - `confirmedFor` is DERIVED HERE, from the RSVPs alone: YES adds that edition,
//     anything else leaves it out. players.json may not set it by hand (the build
//     fails if it does) — an RSVP through /rsvp is the only way anyone is confirmed.
//     A debutant who hasn't replied yet can carry `invitedFor` instead: it keeps
//     them a rookie and in the pool's "Waiting on", and a NO clears it. A MAYBE
//     RSVP adds the edition to `invitedFor` (derived, never written back).
//   - each self-reported handicap becomes a snapshot with `source: "rsvp"`
//   - strongest / weakest / one-sentence answers → gameProfileFor()
// ---------------------------------------------------------------------------
const rsvpFiles = import.meta.glob('../../data/rsvp.generated.json', { eager: true, import: 'default' });
const rsvp = Object.values(rsvpFiles)[0] ?? { tournamentId: null, players: [], statuses: {}, profiles: {}, snapshots: [] };

const players = (() => {
  const handSet = rawPlayers.filter((p) => 'confirmedFor' in p).map((p) => p.id);
  // Optional hand-set "inactive" flag (power rankings): { reason: "injured" | "inactive", note: "…" }.
  for (const p of rawPlayers) {
    if (p.inactive == null) continue;
    const v = p.inactive;
    if (typeof v !== 'object' || Array.isArray(v) || !['injured', 'inactive'].includes(v.reason) || (v.note != null && typeof v.note !== 'string')) {
      throw new Error(`data/players.json: "${p.id}" → "inactive" must look like { "reason": "injured", "note": "Out injured — …" } (reason "injured" or "inactive"; remove the field to clear it). Got ${JSON.stringify(v)}.`);
    }
  }
  if (handSet.length) {
    throw new Error(
      `data/players.json: "confirmedFor" is set by hand on ${handSet.join(', ')}. ` +
      `Only an RSVP through /rsvp confirms a player — remove the field ` +
      `(use "invitedFor": ["<tournament-id>"] for a rookie who still needs to RSVP).`
    );
  }
  const known = new Set(rawPlayers.map((p) => p.id));
  const created = (rsvp.players || [])
    .filter((p) => !known.has(p.id))
    .map((p) => ({
      id: p.id, name: p.name, slug: p.id, active: true, country: null, nickname: null,
      notes: null, ghin: null, system: 'ghin', viaRsvp: true,
    }));
  return [...rawPlayers, ...created].map((p) => {
    const status = rsvp.tournamentId ? rsvp.statuses?.[p.id] : null;
    // A MAYBE counts as lined up (not confirmed): it keeps a debutant a rookie on
    // the Players wall and profile, same as an invitation. A NO clears it.
    let invitedFor = (p.invitedFor || []).filter((t) => !(status === 'no' && t === rsvp.tournamentId));
    if (status === 'maybe' && !invitedFor.includes(rsvp.tournamentId)) invitedFor = [...invitedFor, rsvp.tournamentId];
    return { ...p, invitedFor, confirmedFor: status === 'yes' ? [rsvp.tournamentId] : [] };
  });
})();

/** A player's RSVP for an edition: 'yes' | 'no' | 'maybe', or null if they haven't answered. */
export const rsvpStatusFor = (playerId, tid) =>
  (rsvp.tournamentId === tid ? rsvp.statuses?.[playerId] : null) ?? null;

/** Their own scouting notes from the RSVP — { strengths[], weaknesses[], sentence } — or null. */
export const gameProfileFor = (playerId) => {
  const g = normalizeProfile(rsvp.profiles?.[playerId]);
  return g && (g.strengths.length || g.weaknesses.length || g.sentence) ? g : null;
};

// ---------------------------------------------------------------------------
// GHIN handicap check-ins (data/handicap_snapshots.json) are HAND-EDITED, often
// from a phone via the GitHub web editor. So we validate them at build time and,
// on any problem, throw a CLEAR error that names the offending record — the
// build FAILS loudly rather than deploying a broken Power Rankings page. Only
// `player`, `date` and `index` are required; everything else is optional.
// ---------------------------------------------------------------------------
function validateHandicapSnapshots(rows, validPlayerIds) {
  const where = 'data/handicap_snapshots.json';
  if (!Array.isArray(rows)) {
    throw new Error(`${where}: the file must be a JSON array [ ... ] of check-in records. Got ${typeof rows}.`);
  }
  const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
  rows.forEach((r, i) => {
    const at = `record #${i + 1}` + (r && (r.player || r.date) ? ` (player "${r?.player ?? '?'}", date "${r?.date ?? '?'}")` : '');
    if (r === null || typeof r !== 'object' || Array.isArray(r)) {
      throw new Error(`${where}: ${at} must be an object like { "player": "ben-urwin", "date": "2026-04-01", "index": 7.4 }.`);
    }
    if (!r.player) throw new Error(`${where}: ${at} is missing "player" (a player id, e.g. "ben-urwin").`);
    if (!validPlayerIds.has(r.player)) throw new Error(`${where}: ${at} — unknown player id "${r.player}". Check the spelling against the "id" values in data/players.json.`);
    if (!r.date) throw new Error(`${where}: ${at} is missing "date".`);
    if (!isDate(r.date)) throw new Error(`${where}: ${at} — "date" must be YYYY-MM-DD (e.g. "2026-04-01"), got "${r.date}".`);
    if (r.index === undefined || r.index === null || r.index === '') throw new Error(`${where}: ${at} is missing "index" (the GHIN handicap index, a number like 7.4).`);
    if (typeof r.index !== 'number' || Number.isNaN(r.index)) throw new Error(`${where}: ${at} — "index" must be a number (no quotes), got ${JSON.stringify(r.index)}.`);
    if (r.rounds !== undefined && r.rounds !== null && (typeof r.rounds !== 'number' || r.rounds < 0)) throw new Error(`${where}: ${at} — optional "rounds" must be a non-negative number, got ${JSON.stringify(r.rounds)}.`);
    if (r.avgDifferential !== undefined && r.avgDifferential !== null && typeof r.avgDifferential !== 'number') throw new Error(`${where}: ${at} — optional "avgDifferential" must be a number, got ${JSON.stringify(r.avgDifferential)}.`);
    if (r.low !== undefined && r.low !== null && typeof r.low !== 'number') throw new Error(`${where}: ${at} — optional "low" (recent low index) must be a number, got ${JSON.stringify(r.low)}.`);
    if (r.system !== undefined && r.system !== null && r.system !== 'ghin' && r.system !== 'ga') throw new Error(`${where}: ${at} — optional "system" must be "ghin" or "ga", got ${JSON.stringify(r.system)}.`);
    if (r.homeClub !== undefined && r.homeClub !== null && typeof r.homeClub !== 'string') throw new Error(`${where}: ${at} — optional "homeClub" must be text in quotes, got ${JSON.stringify(r.homeClub)}.`);
    if (r.note !== undefined && r.note !== null && typeof r.note !== 'string') throw new Error(`${where}: ${at} — optional "note" must be text in quotes, got ${JSON.stringify(r.note)}.`);
    if (r.source !== undefined && r.source !== null && r.source !== 'rsvp') throw new Error(`${where}: ${at} — optional "source" may only be "rsvp" (set automatically for RSVP entries); leave it out for a normal check-in. Got ${JSON.stringify(r.source)}.`);
  });
  return rows;
}

// The hand-entered check-ins plus the RSVP's self-reported handicaps (additive —
// nothing in the file is ever replaced; see scripts/pull-rsvp.mjs).
// OFFICIAL BEATS SELF-REPORTED (owner's rule, effective with the 28 Sept 2026
// check-in): a player with an official GHIN / GA check-in beyond their St George
// seed (any entry in handicap_snapshots.json dated after the St George seed day —
// including a rookie's FIRST, with no seed before it) is rated on the official
// numbers only; their RSVP handicaps are ignored. Players with just the seed (or
// none — a new bloke from "I'm not listed") still use their RSVP number, the best
// we have until their first official check-in.
//   handicapSnapshots    — the CURRENT view (the rule applied): profiles, the
//                          check-in sheet and every board dated on/after the rule
//   allHandicapSnapshots — everything, for boards dated BEFORE the rule, so the
//                          previous board (and its arrows) is exactly what was
//                          published at the time
export const OFFICIAL_OVER_RSVP_FROM = '2026-09-28';
const ST_GEORGE_SEED_DATE = '2026-03-13';
const officialCheckIns = new Set(
  rawHandicapSnapshots.filter((s) => s.date > ST_GEORGE_SEED_DATE).map((s) => s.player),
);
const allHandicapSnapshots = validateHandicapSnapshots(
  [...rawHandicapSnapshots, ...(rsvp.snapshots || [])],
  new Set(players.map((p) => p.id)),
);
const handicapSnapshots = allHandicapSnapshots.filter((s) => !(s.source === 'rsvp' && officialCheckIns.has(s.player)));

// ---------------------------------------------------------------------------
// TRIP PLANNERS (data/trip-<year>.json) — the lead-up detail for an upcoming
// event: itinerary, courses, travel, costs, key dates. Hand-edited the same way
// as the handicap check-ins (often from a phone), so it gets the same defensive
// treatment: validate at build time and FAIL LOUDLY naming the offending field
// rather than shipping a broken trip programme.
//
// Everything is optional. A missing section simply doesn't render; a null value
// renders as "TBA". That's the point — the page is meant to look deliberate on
// day one, with nothing booked.
// ---------------------------------------------------------------------------
const ITINERARY_KINDS = ['golf', 'draft', 'awards', 'travel', 'social'];

function validateTrip(trip, file, validTournamentIds) {
  const where = `data/${file}`;
  const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
  const bad = (msg) => { throw new Error(`${where}: ${msg}`); };
  // Optional string: absent, null or text — anything else is a mistake worth naming.
  const str = (v, at) => {
    if (v === undefined || v === null) return null;
    if (typeof v !== 'string') bad(`${at} must be text in quotes (or null for "not known yet"), got ${JSON.stringify(v)}.`);
    return v;
  };
  const optDate = (v, at) => {
    if (v === undefined || v === null) return null;
    if (!isDate(v)) bad(`${at} must be a date like "2027-03-25" (or null for "not set yet"), got ${JSON.stringify(v)}.`);
    return v;
  };
  const arr = (v, at) => {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v)) bad(`${at} must be a JSON array [ ... ], got ${typeof v}.`);
    return v;
  };

  if (trip === null || typeof trip !== 'object' || Array.isArray(trip)) {
    bad('the file must be a JSON object { ... }.');
  }
  if (!trip.tournamentId) bad('missing "tournamentId" (e.g. "duel-in-the-desert-2027").');
  if (!validTournamentIds.has(trip.tournamentId)) {
    bad(`unknown "tournamentId" — "${trip.tournamentId}" is not in data/tournaments.json.`);
  }
  if (trip.utcOffset !== undefined && trip.utcOffset !== null && !/^[+-]\d{2}:\d{2}$/.test(trip.utcOffset)) {
    bad(`"utcOffset" must look like "-07:00" (the venue's offset — it decides when the countdown flips to IT'S ON), got ${JSON.stringify(trip.utcOffset)}.`);
  }

  const courseSlugs = [];
  const num = (v, at) => {
    if (v === undefined || v === null) return null;
    if (typeof v !== 'number' || Number.isNaN(v)) bad(`${at} must be a number with no quotes (7044, not "7,044 yds"), or null if it isn't known — got ${JSON.stringify(v)}.`);
    return v;
  };
  arr(trip.courses, '"courses"').forEach((c, i) => {
    const at = `courses[${i}]` + (c?.round ? ` ("${c.round}")` : '');
    if (c === null || typeof c !== 'object' || Array.isArray(c)) bad(`${at} must be an object { "round": "Round 1", "name": null, ... }.`);
    ['round', 'name', 'location', 'url', 'format', 'note', 'designer', 'signature', 'description', 'source']
      .forEach((k) => str(c[k], `${at} → "${k}"`));
    optDate(c.date, `${at} → "date"`);
    ['opened', 'par', 'yardage'].forEach((k) => num(c[k], `${at} → "${k}"`));
    for (const k of ['url', 'source']) {
      if (c[k] && !/^https?:\/\//.test(c[k])) bad(`${at} → "${k}" must start with http:// or https://, got ${JSON.stringify(c[k])}.`);
    }
    // The slug is the profile's URL AND its photo folder
    // (public/photos/<year>/courses/<slug>/), so it has to stay url-safe.
    if (c.slug !== undefined && c.slug !== null) {
      str(c.slug, `${at} → "slug"`);
      if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(c.slug)) {
        bad(`${at} → "slug" must be lower-case words joined by hyphens (e.g. "desert-willow-firecliff") — it's the profile URL and the photo folder name. Got ${JSON.stringify(c.slug)}.`);
      }
      if (courseSlugs.includes(c.slug)) bad(`${at} → duplicate "slug" "${c.slug}". Each course needs its own.`);
      courseSlugs.push(c.slug);
      if (!c.name) bad(`${at} has a "slug" but no "name" — a course can't get a profile page without a name.`);
    }
    // The tees this group actually plays off, which is what the rating and slope
    // should describe. Ratings vary by tee, so the set is always named.
    if (c.tee !== undefined && c.tee !== null) {
      if (typeof c.tee !== 'object' || Array.isArray(c.tee)) bad(`${at} → "tee" must be an object { "name": "Blue", "yardage": 6511, "rating": 71.4, "slope": 132 }.`);
      if (!c.tee.name) bad(`${at} → "tee" is missing "name" — a rating and slope mean nothing without the tee they came off.`);
      str(c.tee.name, `${at} → "tee" → "name"`);
      ['yardage', 'rating', 'slope', 'par'].forEach((k) => num(c.tee[k], `${at} → "tee" → "${k}"`));
      // confirmed: false = the figures came from a scorecard database, not the
      // club's own card — shown as "to be confirmed on the ground".
      if (c.tee.confirmed !== undefined && c.tee.confirmed !== null && typeof c.tee.confirmed !== 'boolean') {
        bad(`${at} → "tee" → "confirmed" must be true or false (no quotes), got ${JSON.stringify(c.tee.confirmed)}.`);
      }
      ['source', 'note'].forEach((k) => str(c.tee[k], `${at} → "tee" → "${k}"`));
    }
    // The full tee table (every set the course offers). The one matching
    // "tee.name" is highlighted as ours.
    if (c.tees !== undefined && c.tees !== null) {
      arr(c.tees, `${at} → "tees"`).forEach((x, j) => {
        const tat = `${at} → tees[${j}]` + (x?.name ? ` ("${x.name}")` : '');
        if (x === null || typeof x !== 'object' || Array.isArray(x) || !x.name) bad(`${tat} must be an object with a "name", e.g. { "name": "Blue", "yardage": 6401, "rating": 71.6, "slope": 133 }.`);
        str(x.name, `${tat} → "name"`);
        ['yardage', 'rating', 'slope', 'par'].forEach((k) => num(x[k], `${tat} → "${k}"`));
      });
      if (c.tee?.name && c.tees.length && !c.tees.some((x) => x.name === c.tee.name)) {
        bad(`${at} → "tee" is "${c.tee.name}", which isn't one of the names in "tees" (${c.tees.map((x) => `"${x.name}"`).join(', ')}). Use the same spelling so it can be highlighted.`);
      }
    }
    // A course whose scorecard isn't known yet (e.g. which nine of a 27-hole
    // club). Shown in place of the tee strip: { line, flag, note }.
    if (c.pending !== undefined && c.pending !== null) {
      if (typeof c.pending !== 'object' || Array.isArray(c.pending) || !c.pending.line) bad(`${at} → "pending" must be an object with a "line", e.g. { "line": "9 holes · Nine TBC · Par & yardage TBC", "flag": "Scorecard to come", "note": "…" }.`);
      ['line', 'flag', 'note'].forEach((k) => str(c.pending[k], `${at} → "pending" → "${k}"`));
      if (c.tee) bad(`${at} has both "tee" and "pending". Once the tees are known, drop "pending".`);
    }
    // The one hole worth naming everywhere (course page, Match Centre header).
    if (c.signatureHole !== undefined && c.signatureHole !== null) {
      const h = c.signatureHole;
      if (typeof h !== 'object' || Array.isArray(h) || !Number.isInteger(h.hole) || h.hole < 1 || h.hole > 18) bad(`${at} → "signatureHole" must be { "hole": 17, "name": "Alcatraz" } with a hole from 1 to 18.`);
      str(h.name, `${at} → "signatureHole" → "name"`);
    }
    // A flyover / course-tour video: YouTube links embed, anything else is a link.
    if (c.flyover !== undefined && c.flyover !== null) {
      if (typeof c.flyover !== 'object' || Array.isArray(c.flyover) || !c.flyover.url) bad(`${at} → "flyover" must be an object with a "url", e.g. { "url": "https://www.youtube.com/watch?v=…", "title": "…", "by": "…" }.`);
      ['url', 'title', 'by', 'note'].forEach((k) => str(c.flyover[k], `${at} → "flyover" → "${k}"`));
      if (!/^https:\/\//.test(c.flyover.url)) bad(`${at} → "flyover" → "url" must start with https://.`);
    }
  });

  arr(trip.itinerary, '"itinerary"').forEach((d, i) => {
    const at = `itinerary[${i}]` + (d?.date ? ` ("${d.date}")` : '');
    if (d === null || typeof d !== 'object' || Array.isArray(d)) bad(`${at} must be an object { "date": "2027-03-25", "items": [ ... ] }.`);
    if (!d.date) bad(`${at} is missing "date" (a day needs one, e.g. "2027-03-25").`);
    optDate(d.date, `${at} → "date"`);
    str(d.title, `${at} → "title"`);
    arr(d.items, `${at} → "items"`).forEach((it, j) => {
      const iat = `${at} → items[${j}]` + (it?.title ? ` ("${it.title}")` : '');
      if (it === null || typeof it !== 'object' || Array.isArray(it)) bad(`${iat} must be an object { "title": "Round 1", ... }.`);
      if (!it.title) bad(`${iat} is missing "title".`);
      ['time', 'title', 'detail'].forEach((k) => str(it[k], `${iat} → "${k}"`));
      if (it.kind !== undefined && it.kind !== null && !ITINERARY_KINDS.includes(it.kind)) {
        bad(`${iat} → "kind" must be one of ${ITINERARY_KINDS.map((k) => `"${k}"`).join(', ')}, got ${JSON.stringify(it.kind)}.`);
      }
      if (it.tba !== undefined && it.tba !== null && typeof it.tba !== 'boolean') {
        bad(`${iat} → "tba" must be true or false (no quotes), got ${JSON.stringify(it.tba)}.`);
      }
      // An item can name the course it's played at — the itinerary then links
      // straight to that course's profile.
      if (it.course !== undefined && it.course !== null) {
        str(it.course, `${iat} → "course"`);
        if (!courseSlugs.includes(it.course)) {
          bad(`${iat} → "course" is "${it.course}", which isn't a course slug in this file. Known slugs: ${courseSlugs.map((s) => `"${s}"`).join(', ') || '(none)'}.`);
        }
      }
    });
  });

  if (trip.costs !== undefined && trip.costs !== null) {
    if (typeof trip.costs !== 'object' || Array.isArray(trip.costs)) bad('"costs" must be an object { "note": ..., "items": [ ... ] }.');
    str(trip.costs.note, '"costs" → "note"');
    str(trip.costs.currency, '"costs" → "currency"');
    if (trip.costs.estimate !== undefined && trip.costs.estimate !== null && typeof trip.costs.estimate !== 'boolean') {
      bad(`"costs" → "estimate" must be true or false (no quotes), got ${JSON.stringify(trip.costs.estimate)}.`);
    }
    // Scenarios are the headcounts the trip could land on. Costs per person swing
    // on the final number, so each line carries an amount for each scenario and
    // the page shows them side by side.
    const scenarioIds = [];
    arr(trip.costs.scenarios, '"costs" → "scenarios"').forEach((s, i) => {
      const at = `costs.scenarios[${i}]` + (s?.id ? ` ("${s.id}")` : '');
      if (s === null || typeof s !== 'object' || Array.isArray(s)) bad(`${at} must be an object { "id": "16", "label": "16 players" }.`);
      if (!s.id) bad(`${at} is missing "id" (a short key like "16" — it's what each item's "amounts" are keyed by).`);
      if (!s.label) bad(`${at} is missing "label" (e.g. "16 players").`);
      ['id', 'label'].forEach((k) => str(s[k], `${at} → "${k}"`));
      if (scenarioIds.includes(s.id)) bad(`${at} — duplicate "id" "${s.id}". Each scenario needs its own key.`);
      scenarioIds.push(s.id);
    });
    arr(trip.costs.items, '"costs" → "items"').forEach((c, i) => {
      const at = `costs.items[${i}]` + (c?.label ? ` ("${c.label}")` : '');
      if (c === null || typeof c !== 'object' || Array.isArray(c)) bad(`${at} must be an object { "label": "Golf", "amounts": { ... }, ... }.`);
      if (!c.label) bad(`${at} is missing "label".`);
      // Two ways to price a line. `amounts` are NUMBERS per scenario so the
      // per-person total can be computed rather than typed (and stay right when
      // a figure changes). `amount` is free TEXT for a line that doesn't move
      // with the headcount and isn't worth totalling. null / absent = TBA.
      ['label', 'amount', 'per', 'note'].forEach((k) => str(c[k], `${at} → "${k}"`));
      if (c.approx !== undefined && c.approx !== null && typeof c.approx !== 'boolean') {
        bad(`${at} → "approx" must be true or false (no quotes), got ${JSON.stringify(c.approx)}.`);
      }
      if (c.amounts !== undefined && c.amounts !== null) {
        if (typeof c.amounts !== 'object' || Array.isArray(c.amounts)) {
          bad(`${at} → "amounts" must be an object keyed by scenario id, e.g. { "16": 524, "20": 418 }.`);
        }
        for (const [k, v] of Object.entries(c.amounts)) {
          if (!scenarioIds.includes(k)) {
            bad(`${at} → "amounts" has key "${k}", which isn't a scenario id. Known ids: ${scenarioIds.map((s) => `"${s}"`).join(', ') || '(none defined)'}.`);
          }
          if (v !== null && (typeof v !== 'number' || Number.isNaN(v))) {
            bad(`${at} → "amounts"."${k}" must be a number with no quotes or symbols (524, not "$524"), or null for TBA — got ${JSON.stringify(v)}.`);
          }
        }
      }
      optDate(c.due, `${at} → "due"`);   // the payment deadline for this line
    });
  }

  arr(trip.keyDates, '"keyDates"').forEach((k, i) => {
    const at = `keyDates[${i}]` + (k?.label ? ` ("${k.label}")` : '');
    if (k === null || typeof k !== 'object' || Array.isArray(k)) bad(`${at} must be an object { "label": "Deposits due", "date": null, ... }.`);
    if (!k.label) bad(`${at} is missing "label".`);
    str(k.note, `${at} → "note"`);
    optDate(k.date, `${at} → "date"`);
  });

  if (trip.travel !== undefined && trip.travel !== null) {
    if (typeof trip.travel !== 'object' || Array.isArray(trip.travel)) bad('"travel" must be an object.');
    ['landingWindow', 'note'].forEach((k) => str(trip.travel[k], `"travel" → "${k}"`));
    arr(trip.travel.airports, '"travel" → "airports"').forEach((a, i) => {
      const at = `travel.airports[${i}]` + (a?.code ? ` ("${a.code}")` : '');
      if (a === null || typeof a !== 'object' || Array.isArray(a)) bad(`${at} must be an object { "code": "PSP", "name": ..., "drive": ... }.`);
      if (!a.code) bad(`${at} is missing "code" (e.g. "PSP").`);
      ['code', 'name', 'drive', 'note'].forEach((k) => str(a[k], `${at} → "${k}"`));
    });
    if (trip.travel.address !== undefined && trip.travel.address !== null) {
      ['area', 'line', 'note'].forEach((k) => str(trip.travel.address[k], `"travel" → "address" → "${k}"`));
    }
  }
  return trip;
}

const validTournamentIds = new Set(tournaments.map((t) => t.id));
// One planner per upcoming trip. To add 2028: drop in data/trip-2028.json with
// its own tournamentId, import it above and add it to this list — nothing else.
const trips = [validateTrip(rawTrip2027, 'trip-2027.json', validTournamentIds)];

/** The trip planner for a tournament, or null when there isn't one. */
// ---------------------------------------------------------------------------
// DRAFT RESULT (data/draft.generated.json) — written by scripts/pull-draft.mjs
// from the finalised REAL draft (never the mock). Optional, like the RSVPs: no
// file or no finalised draft → null, and the 2027 page keeps "Teams TBA".
// ---------------------------------------------------------------------------
const draftFiles = import.meta.glob('../../data/draft.generated.json', { eager: true, import: 'default' });
const draftResult = (() => {
  const d = Object.values(draftFiles)[0];
  if (!d?.teams) return null;
  const known = new Set(players.map((p) => p.id));
  for (const s of ['A', 'B']) for (const id of d.teams[s].playerIds) {
    if (!known.has(id)) throw new Error(`data/draft.generated.json: team ${s} lists "${id}", who isn't a player on the site.`);
  }
  return d;
})();
/** The finalised draft for an edition: { teams: { A, B }, finalisedAt, pickNo } or null. */
export const draftResultFor = (tid) => (draftResult && draftResult.tournamentId === tid ? draftResult : null);

export const tripFor = (tid) => trips.find((t) => t.tournamentId === tid) ?? null;

export { players, tournaments, matches, drafts, moments, awards, holeScores, photos, handicapSnapshots, allHandicapSnapshots, trips };

// Hole rows for one match (by match id), sorted by hole. Individual-score rows
// only (excludes scramble team rows) unless includeTeam is set.
export const holesForMatch = (matchId, includeTeam = true) =>
  holeScores
    .filter((h) => h.match_id === matchId && (includeTeam || h.player))
    .sort((a, b) => a.hole - b.hole);

// ---- lookups -------------------------------------------------------------
const byId = (arr) => Object.fromEntries(arr.map((x) => [x.id, x]));

export const playerById = byId(players);
export const tournamentById = byId(tournaments);
export const matchById = byId(matches);

// Teams live inside each tournament (a persistent franchise identity with a
// per-tournament roster). Flatten them into a lookup keyed by team id.
export const teamById = {};
for (const t of tournaments) {
  for (const team of t.teams) {
    teamById[team.id] = { ...team, tournamentId: t.id };
  }
}

// Rounds / courses are structural to a tournament — index them too.
export const roundById = {};
export const courseById = {};
for (const t of tournaments) {
  for (const r of t.rounds) roundById[r.id] = { ...r, tournamentId: t.id };
  for (const c of t.courses) courseById[c.id] = { ...c, tournamentId: t.id };
}

export const getPlayer = (id) => playerById[id];
export const getTeam = (id) => teamById[id];
export const getTournament = (id) => tournamentById[id];
export const getRound = (id) => roundById[id];
export const getCourse = (id) => courseById[id];

// Matches for a tournament, in play order.
export const matchesForTournament = (tid) =>
  matches.filter((m) => m.tournamentId === tid).sort((a, b) => a.number - b.number);

// Roster helper: the player-team-handicap rows for a tournament.
export const rosterForTournament = (tid) =>
  (tournamentById[tid]?.roster ?? []);

export const teamRoster = (tid, teamId) =>
  rosterForTournament(tid).filter((r) => r.teamId === teamId);
