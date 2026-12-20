// The Deck app: game logic and screens for both modes (The Deck and The Classic).
'use strict';

const $app = document.getElementById('app');
const STORE = 'the-deck-v1';

// ---------- storage ----------
// Only signed-in people keep data. Guests play from memory, so closing the app forgets everything.
// The phone keeps a copy of a signed-in person's data (for offline use); sync.js backs it up online.
const SB_TOKEN_KEY = 'sb-bpobcolqbylzzksktktk-auth-token';
let signedIn = (() => { try { return !!localStorage.getItem(SB_TOKEN_KEY); } catch (e) { return false; } })();
function load() {
  if (!signedIn) return {};
  try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; }
}
let db = freshDb(load());
function freshDb(d) {
  d.baselines = d.baselines || [];   // [{date, push, sit, bridge, curl, lb, squat}]
  d.history = d.history || [];       // finished games
  return d;
}
function save() {
  if (!signedIn) return;
  try { localStorage.setItem(STORE, JSON.stringify(db)); } catch (e) {}
  if (window.Sync) Sync.changed();
}
// Called by sync.js when sign-in state changes.
function setSignedIn(on) {
  if (on === signedIn) return;
  signedIn = on;
  if (on) {
    save();
    // Signed in from the form in the splash sheet: the sheet drops away and the fan gathers into the Flip card.
    if (Splash.formOpen() && motionOn()) gatherToMenu();
    else { Splash.leave(); render.view = null; render(); }
  }
  else {
    try { localStorage.removeItem(STORE); } catch (e) {}
    db = freshDb({}); render.view = null; render(); Splash.show();
  }
}

// The signed-in person's username, read from the saved sign-in (set at sign up or in Settings).
function userName() {
  try { const t = JSON.parse(localStorage.getItem(SB_TOKEN_KEY)); return ((t && t.user && t.user.user_metadata) || {}).username || ''; } catch (e) { return ''; }
}
const currentBaseline = () => db.baselines[db.baselines.length - 1] || null;
const daysSince = iso => Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);

// ---------- app settings (saved in db.prefs.app, next to the workout timer's db.prefs.timer) ----------
const PREF_DEFAULTS = {
  unit: 'lb', howTo: true, awake: true, reminder: true, motion: true, text: 'm',
  sound: true, vibrate: true,
  sounds: { flip: true, shuffle: true, beeps: true, bonus: true, wild: true, skip: true, fanfare: true, rest: true },
  vibes: { zero: true, lead: true, bonus: true },
};
function pref() {
  const a = (db.prefs && db.prefs.app) || {};
  return Object.assign({}, PREF_DEFAULTS, a, { sounds: Object.assign({}, PREF_DEFAULTS.sounds, a.sounds), vibes: Object.assign({}, PREF_DEFAULTS.vibes, a.vibes) });
}
// Path is 'unit' or 'sounds.flip'.
function setPref(path, v) {
  db.prefs = db.prefs || {};
  const p = pref(), [k, sub] = path.split('.');
  if (sub) p[k][sub] = v; else p[k] = v;
  db.prefs.app = p; save(); applyPrefs();
}
// Animations are on unless the phone asks for reduced motion or they're turned off in Settings.
const motionOn = () => !matchMedia('(prefers-reduced-motion: reduce)').matches && pref().motion;
function applyPrefs() {
  const p = pref(), h = document.documentElement;
  h.dataset.text = p.text; h.classList.toggle('nomotion', !p.motion);
}
// Weights are stored in pounds (the lb key). kg only changes what's shown and how typed weights are read.
const KG = 0.45359237;
const unitName = () => pref().unit;
const showWt = lb => { const v = unitName() === 'kg' ? lb * KG : lb; return String(Math.round(v * 2) / 2); };
const readWt = v => { v = +v; return Math.round((unitName() === 'kg' ? v / KG : v) * 100) / 100; };
const retestDue = () => { const b = currentBaseline(); return !!(b && daysSince(b.date) >= 7); };

// ---------- card math ----------
const R = (base, pct) => Math.max(1, Math.ceil(base * pct / 100 - 1e-9));
const ALL_IDS = [...Object.keys(SUITS).flatMap(s => SUITS[s].cards.map((_, i) => s + (i + 1))), 'W1', 'W2'];

function cardInfo(id, mode) {
  if (id[0] === 'W') return { id, wild: true, name: WILDCARDS[id].name, value: WILDCARDS[id].points };
  const suit = id[0], n = +id.slice(1);
  const [name, pct, type] = SUITS[suit].cards[n - 1];
  if (mode === 'classic') return { id, suit, n, name: CLASSIC[suit], value: n };
  return { id, suit, n, name, pct, type, value: n };
}
// Card back shown on the shuffle screen, one per game mode.
const CARD_BACKS = { deck: 'cards/back-deck.svg', classic: 'cards/back-classic.svg', pyramid: 'cards/back-pyramid.svg' };
const MENU_BACK = 'cards/back-menu.svg';
// Modifier and clean-deck card borders (cards/back-<mode>-<look>.svg). Fatigue = iron, Beat the Clock = copper, both = titanium
// (GAUNTLET). A clean deck upgrades the border once the workout is over: Fatigue = Damascus, Beat the Clock = brass,
// no modifier = platinum, both = the blackout edition (black and gold card with a carbon band).
// Only a full 52-card deck counts as clean (no clean border or bonus for a Half or Quick deck). The secret Galaxy card
// replaces Blackout when that workout was also at 15 min Beat the Clock and 2x reps (125% before 2x existed).
// h is a game or a saved hand: {fz, btc, clean}. clean is only known after the workout, so a game in play never has it.
const fullDeck = h => h.mode === 'pyramid' || !h.total || h.total === 52;   // the Pyramid has its own clean rule
const pctOf = h => (h && h.ws && h.ws.pct) || 100;
// Rep intensity: 0.5x, 1x, 1.5x or 2x the reps (stored as 50/100/150/200), the same in every mode; reps round up.
// Points follow the multiplier. Workouts saved before this used 75/100/125: The Deck read those as a %, The Classic
// as ½, 1 or 2 sets, and they keep that meaning. rm = the mode whose reps are used (a Pyramid uses its deck's).
const PCTS = [50, 100, 150, 200];
const pctOld = pct => pct === 75 || pct === 125;
const pctMul = (pct, rm) => { pct = pct || 100; return rm === 'classic' && pctOld(pct) ? (pct === 75 ? 0.5 : 2) : pct / 100; };
const pctTxt = (pct, rm) => { pct = pct || 100; return pctOld(pct) ? (rm === 'classic' ? (pct === 75 ? '½ sets' : '2 sets') : `${pct}%`) : `${pct / 100}x`; };
const pctReps = (pct, rm) => `${pctTxt(pct, rm)}${pctOld(pct) && rm === 'classic' ? '' : ' reps'}`;
// Badge chevrons: 1-3 for 0.5x/1x/1.5x (old 75/100/125); 2x is the 4th tier.
const pctTier = pct => ({ 50: 1, 75: 1, 150: 3, 125: 3, 200: 4 }[pct] || 2);
const repsModeOf = h => !h ? 'deck' : h.mode === 'pyramid' ? (h.pyr && h.pyr.deck) || 'deck' : h.mode || 'deck';
const btcMinOf = h => !h || !h.btc ? 0 : typeof h.btc === 'number' ? h.btc : h.btc.min;
function lookOf(h) {
  if (!h) return '';
  const f = !!h.fz, t = !!h.btc;
  if (isClean(h) && fullDeck(h)) return f && t ? (btcMinOf(h) === 15 && (pctOf(h) === 200 || pctOf(h) === 125) ? 'gx' : 'bo') : f ? 'dm' : t ? 'br' : 'pt';
  return f && t ? 'ti' : f ? 'fz' : t ? 'cu' : '';
}
// The card back with its difficulty marks (cards/backs/, built by tools/make_backs.py): the rank badge shows the rep
// intensity (chevrons, see pctTier), the inner band on Beat the Clock borders shows the minutes (45/30/15).
// The Pyramid's backs are the sandstone pyramid in the same metals; a Monster peak adds a gold capstone.
// A Beat the Clock deck that wasn't cleared in time (copper or titanium) has its inner band drawn only as far as the
// workout got: both arms run down from the badge together, and a bottom piece lights only once its side is full.
// The -x template is loaded once and filled in here; until it arrives the img shows it empty, then gets swapped.
const BACK_TPL = {}, BACK_FILLED = {};
const btcMissed = h => !!(h && h.btc && typeof h.btc === 'object' && h.btc.cleared === false && ['cu', 'ti'].includes(lookOf(h)));
const btcDone = h => Math.min(0.97, (h.cards || 0) / (h.total || 52));
function fillBack(url, frac) {
  const key = url + '#' + frac; if (BACK_FILLED[key]) return BACK_FILLED[key];
  let t = BACK_TPL[url]; const side = +t.match(/data-side="([\d.]+)"/)[1], arm = +t.match(/data-arm="([\d.]+)"/)[1];
  const lim = { 45: [side, 0], 30: [side, side], 15: [arm, arm] }[+url.match(/-(15|30|45)-x\.svg$/)[1]];
  const len = { L: lim[0] * frac, R: lim[1] * frac };
  t = t.replace(/data-arm="(L|R)(h?)" pathLength="([\d.]+)" stroke-dasharray="0 9999" opacity="0"/g, (m, k, hi, pl) =>
    `data-arm="${k}${hi}" pathLength="${pl}" stroke-dasharray="${len[k].toFixed(1)} 9999" opacity="${len[k] > 0.5 ? (hi ? 0.9 : 1) : 0}"`);
  const lit = { sl: len.L > 0.5, sr: len.R > 0.5, cl: len.L >= side - 1, cr: len.R >= side - 1, pl: len.L >= arm - 1, pr: len.R >= arm - 1 };
  t = t.replace(/data-cap="(\w+)" opacity="0"/g, (m, k) => `data-cap="${k}" opacity="${lit[k] ? 1 : 0}"`);
  return BACK_FILLED[key] = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(t);
}
function missedBack(url, frac) {
  url = url.replace(/\.svg$/, '-x.svg'); frac = Math.round(frac * 100) / 100;
  if (BACK_TPL[url]) return fillBack(url, frac);
  if (!BACK_TPL[url + '?']) BACK_TPL[url + '?'] = fetch(url).then(r => r.text()).then(t => {
    BACK_TPL[url] = t;
    document.querySelectorAll('img').forEach(i => { const s = i.getAttribute('src') || ''; if (s.startsWith(url + '#')) i.src = fillBack(url, +s.slice(url.length + 1)); });
  }).catch(() => { delete BACK_TPL[url + '?']; });
  return url + '#' + frac;
}
function backOf(mode, h) {
  const m = mode === 'pyramid' ? (h && h.pyr && h.pyr.kind === 'monster' ? 'monster' : 'pyramid') : CARD_BACKS[mode] ? mode : 'deck', look = lookOf(h);
  if (look === 'gx') return `cards/backs/${m}-gx.svg`;
  const pct = [75, 100, 125, 200][pctTier(pctOf(h)) - 1], min = btcMinOf(h);
  const url = `cards/backs/${m}-${look || 'plain'}-${pct}${['cu', 'ti', 'br', 'bo'].includes(look) ? '-' + ([15, 30, 45].includes(min) ? min : 15) : ''}.svg`;
  return btcMissed(h) ? missedBack(url, btcDone(h)) : url;
}
// The nameplate shown on a hand (results, hand page, history row; short = the history row). Fatigue's level and points,
// Beat the Clock's minutes and time bonus, CLEAN for a clean deck.
function plateOf(h, short) {
  const look = lookOf(h); if (!look) return '';
  // The Pyramid's Fatigue has no levels (it only doubles the top cards), so its plates leave the level out.
  const f = h.fz, t = h.btc, lv = f && h.mode !== 'pyramid' ? `${short ? 'LVL' : 'PEAK LVL'} ${f.top || 0}` : '', min = t ? (BTC_NAME[t.min] || `${t.min} MIN`).toUpperCase() : '';
  const pts = (f ? f.pts || 0 : 0) + (t ? t.bonus || 0 : 0), ptsTxt = `${pts >= 0 ? '+' : ''}${pts} PTS`;
  let [name, bits] = {
    fz: ['FATIGUE', short ? [lv] : [lv, ptsTxt]],
    cu: [short ? 'BtC' : 'BEAT THE CLOCK', short ? [min] : [min, ptsTxt]],
    ti: ['GAUNTLET', short ? [min, lv] : [min, lv, ptsTxt]],
    dm: ['FATIGUE', short ? ['CLEAN', lv] : ['CLEAN DECK', lv]],
    br: [short ? 'BtC' : 'BEAT THE CLOCK', ['CLEAN', min]],
    pt: ['CLEAN DECK', []],
    bo: ['GAUNTLET', short ? ['CLEAN', min] : ['CLEAN', min, lv]],
    gx: ['ZENITH', short ? ['CLEAN', min] : ['CLEAN', min, lv]],
  }[look];
  if (look !== 'fz' && !pts) bits = bits.filter(x => x !== ptsTxt);
  bits = bits.filter(Boolean);
  // At 15 minutes the words on a Beat the Clock plate light up on the card back, so they glow here too.
  const lit = t && t.min === 15 ? ' lit' : '';
  return `<span class="fzplate p-${look}${lit}"><i></i><span class="pn">${name}</span>${bits.length ? `<small>· ${bits.join(' · ')}</small>` : ''}<i></i></span>`;
}
// Tags without Fatigue (it gets the nameplate instead).
const otherTags = h => wsTags(h && h.ws, repsModeOf(h));   // the Flip card on the main menu
const cardImage = (id, mode) => (mode === 'classic' && id[0] !== 'W' ? `cards/classic/${id}.webp` : `cards/${id}.webp`);

// Returns {main, sub} text for a card, with reps doubled when asked.
// pct = rep intensity for this workout (Adjust settings), 100 = normal.
// doubled = the Double Down multiplier waiting on this card: false/1, true/2, or 4 when two Double Downs stacked.
// lvl = Fatigue level (0 when Fatigue is off). It compounds with the rep intensity setting: The Deck multiplies by
// +10% per level, The Classic adds +1 to the card's base before intensity is applied. Doubling comes last.
function cardLabel(id, b, doubled, mode, pct = 100, lvl = 0) {
  const c = cardInfo(id, mode);
  const x = doubled === true ? 2 : doubled || 1, k = pct / 100 * (mode === 'classic' ? 1 : 1 + lvl / 10);
  const dt = x === 2 ? ' · Doubled' : x > 2 ? ` · ×${x}` : '';
  if (id === 'W2') return x > 1 ? { main: `NEXT CARD ×${x * 2}`, sub: 'Stacks on the last Double Down' } : { main: 'NEXT CARD ×2', sub: 'Split into 2 sets if you need to' };
  if (mode === 'classic') {
    const cp = pctMul(pct, 'classic') * 100;
    if (id === 'W1') return { main: `${R(10 + lvl, cp) * x} BURPEES`, sub: `Step-back burpees${dt}` };
    const r = R(c.n + lvl, cp) * x;
    return { main: c.suit === 'A' ? `${r} @ ${showWt(b.lb)} ${unitName().toUpperCase()}` : `${r} REP${r === 1 ? '' : 'S'}`, sub: `${c.name} · Card ${c.n}${dt}` };
  }
  if (id === 'W1') {
    const avg = (b.push + b.sit + b.bridge + b.curl + b.squat) / 5;
    return { main: `${R(avg, 30 * k) * x} BURPEES`, sub: `Step-back burpees · 30% of your average baseline` };
  }
  const base = b[SUITS[c.suit].base];
  const r = R(base, c.pct * k) * x;
  const lb = `${showWt(b.lb)} ${unitName().toUpperCase()}`;
  const main = {
    reps: `${r} REP${r === 1 ? '' : 'S'}`, side: `${r} / SIDE`, steps: `${r} STEPS EACH WAY`, sec: `${r} SEC`,
    secSide: `${r} SEC / SIDE`, hand: `${r} / HAND`, arm: `${r} / ARM`, leg: `${r} / LEG`,
    wt: `${r} @ ${lb}`, armWt: `${r} / ARM @ ${lb}`, secWt: `${r} SEC @ ${lb}`,
  }[c.type];
  return { main, sub: `${SUITS[c.suit].name} · Difficulty ${c.n} / 10${dt}` };
}

// ---------- game ----------
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function newGame(mode, lb, ws, wsFrom, fatigue, btcMin, pyr) {
  ws = wsNorm(ws);
  const plan = mode === 'pyramid' ? buildPyramid(pyr, fatigue, ws.wild) : null;
  const base = (plan ? pyr.deck : mode) === 'classic' ? { lb } : Object.assign({}, currentBaseline());
  if (ws.lb) base.lb = ws.lb;
  const deck = plan ? plan.deck : buildDeck(ws);
  const g = {
    mode,
    started: new Date().toISOString(),
    baseline: base,
    ws, wsFrom: wsFrom || null,   // this workout's settings, and the saved setup they started from
    total: deck.length,
    deck,              // deck[0] is the card showing once flipped
    flipped: false,
    points: 0,
    done: [],          // ids completed
    seq: [],           // suit cards completed since the last skip (for streaks and runs)
    skipChain: [],     // values of cards skipped in a row
    chainPenalty: 0,   // penalty already taken for the current chain
    skips: 0,
    doubleNext: false, // a Double Down was just completed: 2, or 4 when two Double Downs stacked
    repeat: null,      // Double Down was the last card: repeat this card
    lastDone: null,
    log: [],           // {id, pts, note}
    fz: fatigue ? { n: 0, level: 0, top: 0, lost: 0, pts: 0 } : null,   // Fatigue: cards counted, level, best level, levels lost, points earned
    // Beat the Clock: minutes, when time runs out, ms left while paused (null = running), ms left once stopped,
    // paused once (no time bonus), last-minute chime done, time ran out.
    btc: btcMin ? { min: btcMin, lim: btcLimit(btcMin, ws, plan ? pyr.deck : mode, fatigue, plan && pyr), end: Date.now() + btcLimit(btcMin, ws, plan ? pyr.deck : mode, fatigue, plan && pyr) * 60000, paused: null, stopped: null, forfeit: false, chimed: false, out: false } : null,
  };
  // The Pyramid: the climb in order (pm runs alongside deck: peak, column, card in the column), the peaks, and gate =
  // the peak waiting on the between-peaks screen.
  if (plan) { g.pm = plan.pm; g.pyr = { kind: pyr.kind, size: pyr.kind === 'monster' ? 10 : pyr.size, deck: pyr.deck, peaks: plan.peaks, gate: null }; }
  return g;
}

// ---------- Beat the Clock (a per-workout switch on the Shuffled screen) ----------
// Clear the deck before time runs out. Each full minute left is worth +5 (15 min), +2 (30) or +1 (45), times the rep
// intensity, and cut to a half or a quarter for a Half or Quick deck. The rest timer is off. Pausing stops the clock
// but gives up the time bonus.
const BTC_RATE = { 15: 5, 30: 2, 45: 1 };
// The three levels go by name, not minutes, since the real time limit stretches with the workout (btcLimit).
const BTC_NAME = { 15: 'Blitz', 30: 'Rush', 45: 'Steady' };
const btcMult = (ws, rm) => { ws = wsNorm(ws); const f = { full: 1, half: 0.5, quick: 0.25 }[ws.size] || 1, parts = [];
  if (ws.pct !== 100) parts.push(pctTxt(ws.pct, rm)); if (f !== 1) parts.push(f === 0.5 ? '½ deck' : '¼ deck');
  return { k: pctMul(ws.pct, rm) * f, parts }; };
// The time limit: the level's minutes (15/30/45) plus a share for each boost, added together: rep intensity adds
// its extra (1.5x +50%, 2x +100%; 0.5x takes 50% off) and Fatigue adds +50%. In the Pyramid, Fatigue only doubles
// the top cards, so it adds 1 card's worth per peak (+1/size) instead.
function btcLimit(min, ws, rm, fz, pyr) {
  ws = wsNorm(ws);
  const k = pctMul(ws.pct, rm) + (fz ? (pyr ? 1 / (pyr.kind === 'monster' ? 10 : pyr.size) : 0.5) : 0);
  return Math.max(1, Math.ceil(min * k - 1e-9));
}
const btcLim = b => b.lim || b.min;   // workouts before the scaled limit ran for exactly their tier
const btcLeft = g => { const b = g.btc; return b.stopped != null ? b.stopped : b.paused != null ? b.paused : Math.max(0, b.end - Date.now()); };
// The time bonus line: "4 full min × 5 pts × 1.5x".
const btcMath = (b, ws, rm) => `${b.mins} full min × ${BTC_RATE[b.min]} pt${BTC_RATE[b.min] === 1 ? '' : 's'}${btcMult(ws, rm).parts.map(x => ` × ${x}`).join('')}`;

// ---------- Fatigue (a per-workout switch on the Shuffled screen) ----------
// Every 5 cards completed is one level (wildcards count; skips and repeat sets don't). Each level adds +10% reps in
// The Deck or +1 rep in The Classic, and +1 point to every card. Two or more skips in a row drops a level.
const fzLevel = g => (g && g.fz ? g.fz.level : 0);
// One more card counted toward Fatigue; every 5th one levels up (g.fzUp tells play() to show the pop-up).
function fzTick(g) {
  if (!g.fz) return;
  g.fz.n++;
  if (g.fz.n % 5 === 0) { g.fz.level++; g.fz.top = Math.max(g.fz.top, g.fz.level); g.fzUp = g.fz.level; }
}

// Points follow the rep intensity (Advanced Settings): 1.5x reps = 1.5x points, rounded to the nearest point.
const P = (g, v) => Math.round(v * pctMul(g.ws && g.ws.pct, repsMode(g)));

function suitBonus(seq) {
  const tail = (test) => { let k = 1; for (let i = seq.length - 1; i > 0 && test(seq[i - 1], seq[i]); i--) k++; return k; };
  const sameSuit = (a, b) => a.suit === b.suit;
  const upOne = (a, b) => b.n === a.n + 1;
  const sr = tail((a, b) => sameSuit(a, b) && upOne(a, b));
  if (sr >= 3) return { pts: 10 * (sr - 2), note: `Suit Run of ${sr}` };
  const s = tail(sameSuit), r = tail(upOne);
  let pts = 0; const notes = [];
  if (s >= 3) { pts += 5 * (s - 2); notes.push(`Suit streak of ${s}`); }
  if (r >= 3) { pts += 5 * (r - 2); notes.push(`Run of ${r}`); }
  return { pts, note: notes.join(' + ') };
}

// ---------- Reps tally (lifetime total in Workout History) ----------
// A card's label as reps: per side / hand / arm / leg and steps each way count both sides; SEC cards are hold time.
function labReps(lab) {
  const m = lab && /^(\d+)/.exec(lab.main); if (!m) return { reps: 0, secs: 0 };
  const n = +m[1], both = /\/ (SIDE|HAND|ARM|LEG)|EACH WAY/.test(lab.main);
  return / SEC/.test(lab.main) ? { reps: 0, secs: both ? n * 2 : n } : { reps: both ? n * 2 : n, secs: 0 };
}
// Which move a card was, for the per-exercise totals: The Classic's benchmark moves count as the matching Deck card
// (push-ups = Standard Push-Up, and so on); its sit-ups have their own row (C0). W1 = the Finisher's burpees.
const CLASSIC_EX = { U: 'U6', C: 'C0', L: 'L4', A: 'A4', G: 'G2' };
const exKey = (id, rm) => id[0] === 'W' ? id : rm === 'classic' ? CLASSIC_EX[id[0]] : id;
const exName = k => k === 'W1' ? 'Step-Back Burpees' : k === 'C0' ? 'Sit-Ups' : SUITS[k[0]].cards[+k.slice(1) - 1][0];
function addReps(o, id, rm, r) {
  o.reps += r.reps; o.secs += r.secs;
  const n = r.reps + r.secs; if (n) { const k = exKey(id, rm); o.ex[k] = (o.ex[k] || 0) + n; }
}
function tally(g, id, x, lvl, f = 1) {
  const rm = repsMode(g), r = labReps(cardLabel(id, g.baseline, x, rm, wsNorm(g.ws).pct, lvl));
  r.reps = Math.round(r.reps * f); r.secs = Math.round(r.secs * f);
  if (!g.tally) g.tally = { reps: 0, secs: 0, ex: {} };
  addReps(g.tally, id, rm, r);
}
// Workouts from before the tally: rebuilt from their card-by-card log, with the baseline in use that day.
// Older workouts whose log was trimmed can't be counted (reps stays undefined).
function replayReps(h) {
  const rm = repsModeOf(h), pct = wsNorm(h.ws).pct, bs = db.baselines.filter(b => b.date <= h.date);
  const base = rm === 'classic' ? { lb: (h.ws && h.ws.lb) || 0 } : bs[bs.length - 1] || db.baselines[0];
  if (!base) return null;
  const out = { reps: 0, secs: 0, ex: {} }, fz = h.fz && h.mode !== 'pyramid';
  let n = 0, lvl = 0, last = null;
  const add = (id, x, f) => { const r = labReps(cardLabel(id, base, x, rm, pct, lvl)); r.reps = Math.round(r.reps * f); r.secs = Math.round(r.secs * f); addReps(out, id, rm, r); };
  const tick = () => { if (fz && ++n % 5 === 0) lvl++; };
  for (const e of h.log) {
    if (e.bonus) { if (fz && e.note === 'Skip chain of 2' && lvl > 0) lvl--; continue; }
    if (/^Skipped|^Repeat set skipped/.test(e.note || '')) continue;
    const cm = /Fell short: (\d+) of (\d+)/.exec(e.note || ''), f = cm ? cm[1] / cm[2] : 1;
    if (e.id === 'W2') { if (/^Repeat set of/.test(e.note || '')) { if (last) add(last, 1, f); } else tick(); continue; }
    if (!/^[A-Z]\d+$/.test(e.id)) continue;
    const xm = /^×(\d+)/.exec(e.note || ''), x = /^Doubled/.test(e.note || '') ? 2 : xm ? +xm[1] : 1;
    add(e.id, x, f); last = e.id; tick();
  }
  return out;
}
// Fills in reps/secs on any saved workout that can be counted; returns true when something changed.
function backfillReps() {
  let changed = false;
  db.history.forEach(h => { if (h.reps == null && h.log) { const r = replayReps(h); if (r) { Object.assign(h, r); changed = true; } } });
  return changed;
}

// Fell Short: the player did fewer reps than the card asked (g.cut = {done, of}, set just before completing it).
// Points scale by done / of (rounded), the suit streak and run start over, and the deck can't be clean.
const cutOf = g => { const c = g.cut; g.cut = null; if (c) g.short = (g.short || 0) + 1; return c; };
const cutNote = c => c ? `Fell short: ${c.done} of ${c.of}` : '';
const cutF = c => c ? c.done / c.of : 1;
function completeCurrent(g) {
  if (g.pyr) return pyrComplete(g);
  const toasts = [], cut = cutOf(g), f = cutF(cut);
  if (g.repeat) {
    tally(g, g.repeat, 1, fzLevel(g), f);
    // Repeat set after a last-card Double Down: scores the card's points again.
    const c = cardInfo(g.repeat, g.mode), L = fzLevel(g), v = Math.round(P(g, c.value + L) * f);
    if (g.fz) g.fz.pts += v - Math.round(P(g, c.value) * f);
    g.points += v; g.log.push({ id: 'W2', pts: v, note: [`Repeat set of ${c.name}`, cutNote(cut)].filter(Boolean).join(' · ') });
    if (cut) g.seq = [];
    toasts.push(`+${v} repeat set`);
    g.deck.shift(); g.repeat = null;
    checkClean(g, toasts);
    return toasts;
  }
  const id = g.deck.shift();
  const c = cardInfo(id, g.mode);
  g.skipChain = []; g.chainPenalty = 0;
  if (id === 'W2') {
    g.done.push(id); g.log.push({ id, pts: 0, note: g.doubleNext && g.deck.length ? `Next card ×${dblX(g) * 2}` : 'Next card doubled' }); fzTick(g);
    if (g.deck.length === 0 && g.lastDone) {
      // Last card of the deck: do another set of the card just done.
      g.repeat = g.lastDone; g.deck.unshift('REPEAT'); g.doubleNext = false;
    } else {
      g.doubleNext = g.doubleNext ? dblX(g) * 2 : 2;   // a second Double Down in a row stacks: ×4
    }
    checkClean(g, toasts);
    return toasts;
  }
  const x = dblX(g); g.doubleNext = false;
  const L = fzLevel(g), pts = Math.round(P(g, (c.value + L) * x) * f);
  tally(g, id, x, L, f);
  if (g.fz) g.fz.pts += pts - Math.round(P(g, c.value * x) * f);
  g.points += pts; g.done.push(id); g.lastDone = id; fzTick(g);
  g.log.push({ id, pts, note: [x === 2 ? 'Doubled' : x > 2 ? `×${x}` : '', cutNote(cut)].filter(Boolean).join(' · ') });
  if (cut) { g.seq = []; toasts.push(`Fell short: +${pts}. Streak starts over`); }
  else if (x > 1) toasts.push(`${x === 2 ? 'Doubled' : `×${x}`}! +${pts}`);
  if (!c.wild && !cut) {
    g.seq.push(c);
    const b = suitBonus(g.seq);
    if (b.pts) { const v = P(g, b.pts); g.points += v; g.log.push({ id, pts: v, note: b.note, bonus: true }); toasts.push(`${b.note}! +${v}`); }
  }
  checkClean(g, toasts);
  return toasts;
}

// The Double Down multiplier waiting on the next card (1 = none). Older saved games stored true for ×2.
const dblX = g => (g.doubleNext === true ? 2 : g.doubleNext || 1);

function checkClean(g, toasts) {
  if (!g.cleanGiven && g.skips === 0 && !g.short && (g.total || 52) === 52 && g.done.length === 52 && !g.repeat) {
    const v = P(g, 50); g.cleanGiven = true; g.points += v;
    g.log.push({ id: 'CLEAN', pts: v, note: 'Clean deck', bonus: true }); toasts.push(`Clean deck! +${v}`);
  }
}

function skipCurrent(g) {
  if (g.pyr) return pyrSkip(g);
  const toasts = [];
  if (g.repeat) { g.deck.shift(); g.repeat = null; g.log.push({ id: 'W2', pts: 0, note: 'Repeat set skipped' }); return toasts; }
  const id = g.deck.shift();
  const c = cardInfo(id, g.mode);
  g.deck.push(id);            // card goes to the bottom
  g.skips++; g.seq = []; g.doubleNext = false;
  g.skipChain.push(c.value);
  let pts = 0, note = 'Skipped, moved to bottom';
  if (g.skipChain.length >= 2) {
    const total = P(g, Math.ceil(g.skipChain.reduce((a, v) => a + v, 0) / 2));
    pts = -(total - g.chainPenalty); g.chainPenalty = total;
    note = `Skip chain of ${g.skipChain.length}`;
    g.log.push({ id, pts, note, bonus: true });
    g.points += pts;
    // Fatigue: the chain's second skip drops one level (once per chain).
    if (pts) toasts.push(`Skip chain ${pts}`);
    if (g.fz && g.skipChain.length === 2 && g.fz.level > 0) { g.fz.level--; g.fz.lost++; toasts.push(`Fatigue down to level ${g.fz.level}`); }
    return toasts;
  }
  g.points += pts;
  g.log.push({ id, pts, note });
  return toasts;
}

function finishGame(g) {
  // Beat the Clock: stop the clock. The time bonus is only for clearing the deck with time left and no pause.
  let btc = null;
  if (g.btc) {
    const b = g.btc, left = btcLeft(g); b.stopped = left; b.paused = null;
    const cleared = g.deck.length === 0 && !b.out && left > 0, mins = Math.floor(left / 60000);
    const bonus = cleared && !b.forfeit ? Math.round(mins * BTC_RATE[b.min] * btcMult(g.ws, repsMode(g)).k) : 0;
    if (bonus) { g.points += bonus; g.log.push({ id: 'BTC', pts: bonus, note: 'Beat the Clock', bonus: true }); }
    btc = { min: b.min, lim: btcLim(b), used: Math.round((btcLim(b) * 60000 - left) / 1000), left: Math.floor(left / 1000), mins, bonus, cleared, out: b.out, paused: b.forfeit };
  }
  const result = {
    date: new Date().toISOString(), mode: g.mode || 'deck', points: g.points,
    cards: g.done.length, reps: g.tally ? g.tally.reps : 0, secs: g.tally ? g.tally.secs : 0, ex: g.tally ? g.tally.ex : {},
    skips: g.skips, log: g.log,
  };
  // Only keep settings on the record when they differ from Normal (plus the deck size for the cards-of-N line).
  if (g.total && g.total !== 52) result.total = g.total;
  if (g.ws && !wsSame(g.ws, WS_NORMAL)) result.ws = g.ws;
  if (g.wsFrom) result.wsFrom = g.wsFrom;
  if (g.fz) result.fz = { top: g.fz.top, pts: g.fz.pts, lost: g.fz.lost };
  if (btc) result.btc = btc;
  result.ask = askSave(g);
  result.clean = isClean(result); result.run = bestRunOf(result);
  if (g.pyr) {
    const P_ = g.pyr;
    result.pyr = { kind: P_.kind, size: P_.size, deck: P_.deck, peaks: P_.peaks };
    // Clean climb: at least 3 peaks (or the Monster peak), every one finished with no skips.
    result.clean = (P_.peaks.length >= 3 || P_.kind === 'monster') && g.deck.length === 0 && P_.peaks.every(pyrClean);
  }
  if (result.cards > 0) db.history.unshift(result);   // don't log a workout ended before any card
  // Keep every workout for career stats, but only the latest 50 keep their card-by-card log.
  db.history.forEach((h, i) => { if (i >= 50 && h.log) { h.clean = isClean(h); h.run = bestRunOf(h); delete h.log; } });
  if (result.cards === 0) result.ask = null;
  db.game = null; db.lastResult = result; save();
  if (result.cards > 0) Sfx.play(result.clean ? 'fanfareBig' : 'fanfare', 0.15);
  return result;
}


// ---------- The Pyramid (3rd game mode) ----------
// Pick 1-5 peaks and one peak size (7-10). Each peak climbs 1..size, then back down to 1, one card per step.
// Suited = a suit per peak, Mixed = a random suit every step, Monster = one peak of 10 where every step is that number
// from all five suits. Points = the card's number (times the rep intensity); no streaks, bonuses or clean bonus; a skip
// is 0 points and the card is gone. Fatigue only makes you do each top step twice. Burpees (the Finisher) wait at the
// top of one random peak and stay hidden until you get there. Between peaks: a screen with the rest timer if it's on.
const PYR_SUITS = Object.keys(SUITS);
const PYR_DEF = { kind: 'suited', peaks: 3, size: 8, suits: ['U', 'G', 'U', 'C', 'L'], deck: 'deck' };
function pyrNorm(p) {
  p = Object.assign({}, PYR_DEF, p); p.suits = (p.suits || []).slice(0, 5);
  while (p.suits.length < 5) p.suits.push(PYR_DEF.suits[p.suits.length]);
  return p;
}
// Which card set the reps come from: The Pyramid uses The Deck's or The Classic's (its 'Deck' setting).
const repsMode = g => g && g.mode === 'pyramid' ? (g.pyr && g.pyr.deck) || 'deck' : (g && g.mode) || 'deck';
const pyrSteps = (n, fz) => { const a = []; for (let i = 1; i <= n; i++) a.push(i); if (fz) a.push(n); for (let i = n - 1; i >= 1; i--) a.push(i); return a; };
const pyrCount = (p, fz, burp) => (p.kind === 'monster' ? 5 * (19 + (fz ? 1 : 0)) : p.peaks * (2 * p.size - 1 + (fz ? 1 : 0))) + (burp ? 1 : 0);
const pyrClean = pk => pk.skips === 0 && pk.done === pk.n && !pk.short;
// The whole climb in order. Each peak keeps its columns for the bars (a number per step, 'F' for the burpees) and,
// for Mixed, each column's suit (cs).
function buildPyramid(p, fz, burp) {
  const mon = p.kind === 'monster', n = mon ? 1 : p.peaks, size = mon ? 10 : p.size, bp = burp ? Math.floor(Math.random() * n) : -1;
  const deck = [], pm = [], peaks = [];
  for (let pi = 0; pi < n; pi++) {
    const suit = p.kind === 'suited' ? p.suits[pi] : null, cols = [], cs = [];
    let firstTop = true;
    pyrSteps(size, fz).forEach(v => {
      const c = cols.length, top = v === size, extra = top && !firstTop;
      const ids = mon ? shuffle(PYR_SUITS.map(x => x + v)) : [(suit || PYR_SUITS[Math.floor(Math.random() * 5)]) + v];
      cols.push(v); cs.push(mon ? '' : ids[0][0]);
      ids.forEach((id, k) => { deck.push(id); pm.push({ p: pi, c, k, x: extra ? 1 : 0 }); });
      if (top && firstTop) {
        firstTop = false;
        if (pi === bp) { cols.push('F'); cs.push(''); deck.push('W1'); pm.push({ p: pi, c: cols.length - 1, k: 0, w: 1 }); }
      }
    });
    peaks.push({ suit, cols, cs, burp: pi === bp, n: pm.filter(m => m.p === pi).length, done: 0, skips: 0, pts: 0, sk: [], last: -1 });
  }
  return { deck, pm, peaks };
}
function pyrComplete(g) {
  const cut = cutOf(g), f = cutF(cut);
  const id = g.deck.shift(), m = g.pm.shift(), c = cardInfo(id, repsMode(g)), pk = g.pyr.peaks[m.p], pts = Math.round(P(g, c.value) * f);
  tally(g, id, 1, 0, f); if (cut) pk.short = true;
  g.points += pts; g.done.push(id); pk.done++; pk.pts += pts; pk.last = Math.max(pk.last, m.c);
  if (m.x && g.fz) g.fz.pts += pts;   // Fatigue's points = the second time on each top step
  g.log.push({ id, pts, note: [m.x ? 'Top step again' : '', cutNote(cut)].filter(Boolean).join(' · '), pk: m.p });
  pyrNext(g, m.p);
  return [];
}
function pyrSkip(g) {
  const id = g.deck.shift(), m = g.pm.shift(), pk = g.pyr.peaks[m.p];
  g.skips++; pk.skips++; pk.last = Math.max(pk.last, m.c); if (!pk.sk.includes(m.c)) pk.sk.push(m.c);
  g.log.push({ id, pts: 0, note: 'Skipped', pk: m.p });
  pyrNext(g, m.p);
  return [];
}
// Finished a peak: hold the next one on the between-peaks screen (with the rest timer when it's on).
function pyrNext(g, was) {
  if (!g.pm.length || g.pm[0].p === was) return;
  const ws = wsNorm(g.ws);
  g.pyr.gate = g.pm[0].p; g.restUntil = ws.rest && !g.btc ? Date.now() + ws.rest * 1000 : 0;
}
// Names: "3 suited peaks · size 8", "1 mixed peak · size 7", "Monster peak".
const pyrName = p => p.kind === 'monster' ? 'Monster peak' : `${p.peaks.length || p.peaks} ${p.kind} peak${(p.peaks.length || p.peaks) === 1 ? '' : 's'} · size ${p.size}`;
const peakTitle = (pyr, i) => {
  if (pyr.kind === 'monster') return 'Monster peak';
  const pk = pyr.peaks[i];
  return `Peak ${i + 1} · ${pk.suit ? `<span style="color:${SUITS[pk.suit].color}">${SUITS[pk.suit].symbol}</span> ${SUIT_SHORT[pk.suit]}` : 'Mixed'}`;
};
const MONSTER_BG = `linear-gradient(to top,${PYR_SUITS.map((x, i) => `${SUITS[x].color} ${i * 20}% ${(i + 1) * 20}%`).join(',')})`;
const STAR_SVG = n => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 12L9.41 8.44L12.00 1.00L14.59 8.44Z" fill="#B5432F"/><path d="M12 12L14.59 8.44L22.46 8.60L16.18 13.36Z" fill="#C99A1E"/><path d="M12 12L16.18 13.36L18.47 20.90L12.00 16.40Z" fill="#2E8B57"/><path d="M12 12L12.00 16.40L5.53 20.90L7.82 13.36Z" fill="#2F6DB5"/><path d="M12 12L7.82 13.36L1.54 8.60L9.41 8.44Z" fill="#6B4A8A"/></svg>`;
// One peak's bars. o.cur = the step you're on (play), o.flame = show the burpee column, o.after = finished workout
// (skipped steps are outlined, steps never reached stay grey).
function pkBars(pyr, pk, h, o = {}) {
  const colBg = i => pyr.kind === 'monster' ? MONSTER_BG : SUITS[pk.suit || pk.cs[i] || 'U'].color;
  return pk.cols.map((v, i) => {
    const f = v === 'F';
    if (f && !o.flame) return '';
    const ht = f ? h : Math.max(3, Math.round(v / pyr.size * h));
    if (f) return `<i class="f" style="height:${ht}px${o.cur != null && i > o.cur ? ';opacity:.55' : ''}"></i>`;
    let st;
    if (o.cur != null) st = i < o.cur ? `background:${colBg(i)}` : i === o.cur ? 'background:var(--gold)' : 'background:#d9d0bd';
    else if (o.after && i > pk.last) st = 'background:#d9d0bd';
    else if (o.after && pk.sk.includes(i)) st = `background:transparent;box-shadow:inset 0 0 0 1.5px ${pyr.kind === 'monster' ? 'var(--gold-dark)' : colBg(i)}`;
    else st = `background:${colBg(i)}`;
    return `<i style="height:${ht}px;${st}"></i>`;
  }).join('');
}
// The climb strip above the card: which peak, which step, and the mini bars with the current step in gold.
function pyrStrip(g) {
  const P_ = g.pyr, m = g.pm[0]; if (!m) return '';
  const pk = P_.peaks[m.p], size = P_.size, topC = pk.cols.indexOf(size), v = pk.cols[m.c], next = pk.cols[m.c + 1];
  const flame = P_.kind === 'monster' || (pk.burp && m.c >= topC);   // the surprise: no flame until that peak's top step
  let sub, hot = false;
  if (m.w) { sub = 'Burpees 🔥 · then head down'; hot = true; }
  else if (v === size && next === 'F') { sub = 'Top step · burpees next 🔥'; hot = true; }
  else if (v === size) sub = m.x ? 'Top step · one more time' : 'Top step';
  else sub = `Step ${v} of ${size} · ${m.c < topC ? 'climbing ↑' : 'heading down ↓'}`;
  const title = P_.kind === 'monster' ? `Monster peak${m.w ? '' : ` · <small>card ${m.k + 1} of 5</small>`}` : peakTitle(P_, m.p).replace(/^Peak (\d+)/, `Peak $1 of ${P_.peaks.length}`);
  return `<div class="pyr"><div class="t"><b>${title}</b><small class="${hot ? 'hot' : ''}">${sub}</small></div><div class="m${pk.cols.length > 15 ? ' wide' : ''}">${pkBars(P_, pk, 38, { cur: m.c, flame })}</div></div>`;
}
// Between peaks: the peak just climbed, the next one, rest if it's on (it starts the next peak by itself), Start peak.
function peakView(g) {
  const P_ = g.pyr, i = P_.gate, pk = P_.peaks[i], N = P_.peaks.length, ws = wsNorm(g.ws);
  const nm = q => q.suit ? `${SUITS[q.suit].symbol} ${SUIT_SHORT[q.suit]}` : 'Mixed';
  const resting = g.restUntil && g.restUntil > Date.now();
  $app.innerHTML = `
    ${g.btc ? scorebar(g, g.deck.length) : ''}
    <section class="pkgate"><small>Peak ${i} climbed</small><h1>Peak ${i + 1} of ${N}</h1>
      <p>${pk.suit ? SUIT_SHORT[pk.suit] : 'Mixed'} · Size ${P_.size} · ${pk.n} Cards</p>
      <div class="pgtile">${pk.suit ? `<b style="color:${SUITS[pk.suit].color}">${SUITS[pk.suit].symbol}</b>` : STAR_SVG(84)}</div>
      <div class="pgchips">${P_.peaks.map((q, j) => `<span class="${j < i ? 'done' : j === i ? 'next' : ''}">${nm(q)}${j < i ? ' ✓' : ''}</span>`).join('')}</div>
      ${resting ? '<div class="pgrest"><small>Rest</small><b id="pg-n"></b></div>' : ''}
      <p class="pgpts">${n0(g.points)} pts · ${g.done.length} of ${g.total} Cards</p></section>
    <div class="actions"><button class="btn primary big" id="pg-go">Start Peak ${i + 1}</button><button class="btn ghost" id="end">End Workout</button></div>
    <div id="modal"></div>`;
  const start = () => { Rest.stop(); P_.gate = null; g.restUntil = 0; save(); render(); };
  if (resting) {
    const tick = () => {
      const ms = g.restUntil - Date.now(), n = document.getElementById('pg-n');
      if (!n) return Rest.stop();
      if (ms <= 0) { if (ws.chime) { Sfx.play('rest'); Sfx.buzz('zero', [150, 80, 150]); play.delay = 0.5; } return start(); }
      n.textContent = Timer.fmt(Math.ceil(ms / 1000));
    };
    Rest.stop(); Rest.iv = setInterval(tick, 200); tick();
  }
  if (g.btc) Clock.start(g);
  document.getElementById('pg-go').onclick = () => { if (!dealing) start(); };
  document.getElementById('end').onclick = () => {
    document.getElementById('modal').innerHTML = `<div class="modal"><div class="sheet">
      <h2>End Workout?</h2><p>Your last card already counted.</p>
      <button class="btn primary" id="yes">End Workout</button>
      <button class="btn ghost" id="keep">Keep Going</button></div></div>`;
    document.getElementById('yes').onclick = () => { Rest.stop(); toResults(g); };
    document.getElementById('keep').onclick = () => { document.getElementById('modal').innerHTML = ''; };
  };
}
// Results: one row per peak with its bars, clean or skipped, and its points.
function pyrPanel(r) {
  const P_ = r.pyr;
  return `<section class="panel"><h2>Peak by Peak</h2>${P_.peaks.map((pk, i) => `<div class="pyrow"><div class="pk">${pkBars(P_, pk, 40, { after: true, flame: pk.burp })}</div>
    <div class="t"><b>${peakTitle(P_, i)}</b><small>${pyrClean(pk) ? '<span class="ok">✓ Clean</span> · ' : ''}${pk.done} of ${pk.n}${pk.skips ? ` · ${pk.skips} skipped` : ''}${pk.burp ? ' 🔥' : ''}</small></div><em>${pk.pts}</em></div>`).join('')}</section>`;
}
// "2 skips (both on Peak 3)".
function pyrSkipLine(r) {
  const on = r.pyr.peaks.map((pk, i) => pk.skips ? i + 1 : 0).filter(Boolean), n = r.skips;
  if (!n) return '';
  const where = r.pyr.kind === 'monster' ? '' : on.length === 1 ? ` (${n === 1 ? 'on' : n === 2 ? 'both on' : 'all on'} Peak ${on[0]})` : ` (Peaks ${on.slice(0, -1).join(', ')} and ${on[on.length - 1]})`;
  return `${n} skip${n > 1 ? 's' : ''}${where}`;
}

// ---------- Per-workout settings ("Adjust settings" on the Shuffled screen) ----------
// Every workout starts on Normal. Changes only last for that workout, unless they're saved as a named setup
// (db.workoutSets, shown as quick settings). suits is a string of suit letters, one per slot (5 slots; a letter can repeat to double up a suit, e.g. 'UUCAG'); skips -1 = unlimited; lb null = usual weight.
const SUIT_SHORT = { U: 'Upper', C: 'Core', L: 'Lower', A: 'Arms', G: 'Legs' };
// mix = which 2 wildcards: 'each' (Finisher + Double Down), 'fin' (2 Finishers) or 'dd' (2 Double Downs).
// restAt is The Pyramid's: rest between peaks or between every card.
const WS_NORMAL = { rest: 0, chime: true, auto: false, lb: null, wild: true, mix: 'each', suits: Object.keys(SUITS).join(''), size: 'full', pct: 100, skips: -1, restAt: 'peaks' };
const WS_KEYS = Object.keys(WS_NORMAL);
const wsNorm = ws => { const o = Object.assign({}, WS_NORMAL); WS_KEYS.forEach(k => { if (ws && ws[k] !== undefined) o[k] = ws[k]; }); return o; };
const wsSame = (a, b) => { a = wsNorm(a); b = wsNorm(b); return WS_KEYS.every(k => a[k] === b[k]); };
const wsSets = () => (db.workoutSets || []).filter(x => !x.deleted);
const wsSet = id => wsSets().find(x => x.id === id);
// Suit slots: how many copies of each suit, and the slots string rebuilt in suit order from counts.
const suitCounts = suits => { const c = {}; Object.keys(SUITS).forEach(k => { c[k] = suits.split(k).length - 1; }); return c; };
const suitsOf = c => Object.keys(SUITS).map(k => k.repeat(c[k] || 0)).join('');
const SLOTS = 5;
const WILD_MIX = { each: ['W1', 'W2'], fin: ['W1', 'W1'], dd: ['W2', 'W2'] };
const MIX_NAME = { each: '1 each', fin: '2 Finishers', dd: '2 Double Downs' };
const wildTxt = ws => (ws.wild ? (ws.mix === 'each' ? 'wildcards in' : MIX_NAME[ws.mix] || 'wildcards in') : 'no wildcards');
// The suit part of a hand's tags: doubled suits and suits left out (empty when it's one of each).
function suitTags(suits) {
  const c = suitCounts(suits), ks = Object.keys(SUITS), inK = ks.filter(k => c[k]), out = ks.filter(k => !c[k]);
  const nm = k => SUIT_SHORT[k] + (c[k] > 1 ? ` ${c[k]}x` : '');
  if (!out.length && inK.every(k => c[k] === 1)) return [];
  if (inK.length <= 2) return [inK.map(nm).join(' + ') + ' only'];
  return inK.filter(k => c[k] > 1).map(nm).concat(out.map(k => 'No ' + SUIT_SHORT[k]));
}

// How many cards a deck has with these settings. Half and Quick keep the suits even.
function deckCount(ws, size = ws.size) {
  const nW = ws.wild ? 2 : 0, full = ws.suits.length * 10 + nW;
  const t = size === 'half' ? Math.round(full / 2) : size === 'quick' ? Math.round(full / 4) : full;
  return Math.max(ws.suits.length, t - nW) + nW;
}
function buildDeck(ws) {
  const suits = ws.suits.split(''), wild = ws.wild ? (WILD_MIX[ws.mix] || WILD_MIX.each).slice() : [];
  const n = deckCount(ws) - wild.length, per = suits.map(() => Math.floor(n / suits.length));   // cards from each slot
  shuffle(suits.map((_, i) => i)).slice(0, n % suits.length).forEach(i => per[i]++);
  const ids = suits.flatMap((x, i) => shuffle(SUITS[x].cards.map((_, j) => x + (j + 1))).slice(0, per[i]));
  return shuffle(ids.concat(wild));
}
// Short tags for anything that changes how hard or how big the workout is. Shown on the hand in history.
function wsTags(ws, rm) {
  if (!ws) return [];
  ws = wsNorm(ws); const t = [];
  if (ws.size !== 'full') t.push(ws.size === 'half' ? 'Half deck' : 'Quick deck');
  const st = suitTags(ws.suits);
  if (st.length) t.push(st.join(' · '));
  if (!ws.wild) t.push('No wildcards'); else if (WILD_MIX[ws.mix] && ws.mix !== 'each') t.push(MIX_NAME[ws.mix]);
  if (ws.pct !== 100) t.push(pctReps(ws.pct, rm));
  if (ws.skips === 0) t.push('No skips'); else if (ws.skips > 0) t.push(`${ws.skips} skips max`);
  if (ws.lb) t.push(`${showWt(ws.lb)} ${unitName()} weights`);
  return t;
}
// A hand's tags: Fatigue (a modifier, kept apart from the per-workout settings) plus the settings' own tags.
const handTags = h => (h && h.fz ? ['Fatigue'] : []).concat(h && h.btc ? [`BtC ${BTC_NAME[h.btc.min] || h.btc.min}`] : [], wsTags(h && h.ws, repsModeOf(h)));
const tagLine = h => { const t = handTags(h); return t.length ? `<br><small class="wtag">${esc(t.join(' · '))}</small>` : ''; };
function wsSummary(ws) {
  ws = wsNorm(ws);
  const parts = [{ full: 'Full deck', half: 'Half deck', quick: 'Quick deck' }[ws.size] + ` (${deckCount(ws)} cards)`];
  if (suitTags(ws.suits).length) parts.push(suitTags(ws.suits).join(' · '));
  parts.push(wildTxt(ws), ws.rest ? `rest ${ws.rest}s` : 'no rest timer', pctReps(ws.pct),
    ws.skips < 0 ? 'unlimited skips' : ws.skips === 0 ? 'no skips' : `${ws.skips} skips`);
  if (ws.lb) parts.push(`${showWt(ws.lb)} ${unitName()}`);
  return parts.join(' · ');
}
// After a workout: ask to save new settings, or to update the saved setup they came from. null = don't ask.
function askSave(g) {
  if (!g.ws || wsSame(g.ws, WS_NORMAL) || wsSets().some(x => wsSame(x.ws, g.ws))) return null;
  return g.wsFrom && wsSet(g.wsFrom) ? 'update' : 'new';
}
function saveWsSet(name, ws, id) {
  db.workoutSets = db.workoutSets || [];
  const at = new Date().toISOString(), old = id && db.workoutSets.find(x => x.id === id);
  if (old) Object.assign(old, ws ? { ws: wsNorm(ws) } : {}, name ? { name } : {}, { at });
  else db.workoutSets.push({ id: 'ws' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, ws: wsNorm(ws), at });
  save();
}
function deleteWsSet(id) {
  const x = (db.workoutSets || []).find(y => y.id === id); if (!x) return;
  Object.keys(x).forEach(k => { if (k !== 'id') delete x[k]; }); x.deleted = true; x.at = new Date().toISOString(); save();
}
// Highlights for one game mode, shown next to the card back before a workout.
function modeStats(mode) {
  const h = db.history.filter(x => (x.mode || 'deck') === mode);
  if (mode === 'pyramid') {
    const pks = h.flatMap(x => x.pyr ? x.pyr.peaks : []);
    return { best: h.reduce((m, x) => Math.max(m, x.points), 0), peak: pks.reduce((m, p) => Math.max(m, p.pts), 0), climbed: pks.filter(p => p.done + p.skips >= p.n && p.done).length, played: h.length };
  }
  return { best: h.reduce((m, x) => Math.max(m, x.points), 0), combo: h.reduce((m, x) => Math.max(m, bestRunOf(x)), 0), clean: h.filter(isClean).length, played: h.length };
}

// ---------- ui helpers ----------
const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
function toast(lines) {
  if (!lines.length) return;
  const t = document.getElementById('toast');
  t.textContent = lines.join('  ·  '); t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 2600);
}
function fmtDate(iso) { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); }
const suitDots = () => Object.values(SUITS).map(s => `<span style="color:${s.color}">${s.symbol}</span>`).join('');

// ---------- screens ----------
function render() {
  if (render.lock) { render.later = true; return; }   // a transition owns the screen; redraw when it's done
  const view = render.view || (db.game ? 'play' : 'menu');
  document.body.classList.toggle('wood', view === 'trophies');
  document.body.classList.toggle('wood-dim', view === 'trophies' && !!render.trophy && !(db.trophies || {})[render.trophy]);
  ({ menu, flip, mydeck, settings, home, classic, pyramid, baseline, setup, play, results, history, hand, trophies })[view]();
  window.scrollTo(0, 0);
  Awake.set(view === 'play' && pref().awake);
}
function go(view) {
  if (typeof Timer !== 'undefined') Timer.stop();
  if (typeof Clock !== 'undefined') Clock.stop();
  document.querySelectorAll('.btc-ov').forEach(x => x.remove());
  if (typeof Rest !== 'undefined') Rest.stop();
  if (view !== 'settings') { render.setPage = null; render.delAcct = null; }
  if (view !== 'trophies') render.trophy = null;
  if (view === 'baseline' && render.view !== 'baseline') render.bt = null;   // a fresh test each time it's opened
  render.view = view; render.confirmClear = false; render();
}
// Keep the screen on during a workout (Settings > Workout). Phones drop the lock when the app is hidden, so take it again on return.
const Awake = {
  want: false, lock: null,
  set(on) {
    Awake.want = on;
    if (on && !Awake.lock) { try { navigator.wakeLock && navigator.wakeLock.request('screen').then(l => { if (Awake.want) { Awake.lock = l; l.addEventListener('release', () => { if (Awake.lock === l) Awake.lock = null; }); } else l.release(); }).catch(() => {}); } catch (e) {} }
    if (!on && Awake.lock) { try { Awake.lock.release(); } catch (e) {} Awake.lock = null; }
  },
};
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Awake.want) { Awake.lock = null; Awake.set(true); } });

// ---------- sounds and vibration (Settings > Sound & vibration). All sounds are made on the fly, no audio files. ----------
const Sfx = {
  ctx: null,
  audio() { try { Sfx.ctx = Sfx.ctx || new (window.AudioContext || window.webkitAudioContext)(); if (Sfx.ctx.state === 'suspended') Sfx.ctx.resume(); } catch (e) {} return Sfx.ctx; },
  on(name) { const p = pref(); return p.sound && p.sounds[name] !== false; },
  tone(freq, len, at = 0, type = 'sine', vol = 0.18, slideTo) {
    const x = Sfx.ctx; if (!x) return; const o = x.createOscillator(), g = x.createGain(), t0 = x.currentTime + at;
    o.type = type; o.frequency.setValueAtTime(freq, t0); if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + len);
    g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
    o.connect(g).connect(x.destination); o.start(t0); o.stop(t0 + len + 0.02);
  },
  noise(len, at = 0, freq = 2500, vol = 0.25, q = 0.8) {
    const x = Sfx.ctx; if (!x) return; const n = Math.ceil(x.sampleRate * len), buf = x.createBuffer(1, n, x.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3);
    const src = x.createBufferSource(), f = x.createBiquadFilter(), g = x.createGain(), t0 = x.currentTime + at;
    f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q; g.gain.value = vol;
    src.buffer = buf; src.connect(f).connect(g).connect(x.destination); src.start(t0);
  },
  // name: flip, shuffle, bonus, wild, skip, rest, fanfare, fanfareBig. at = delay in seconds.
  play(name, at = 0) {
    if (!Sfx.on(name === 'fanfareBig' ? 'fanfare' : name) || !Sfx.audio()) return;
    const T = Sfx.tone, N = Sfx.noise;
    if (name === 'flip') { N(0.07, at, 3200, 0.35, 1.2); N(0.05, at + 0.05, 1800, 0.2); }
    else if (name === 'shuffle') { for (let i = 0; i < 9; i++) N(0.05, at + i * 0.055 + Math.random() * 0.015, 2200 + Math.random() * 1500, 0.22, 1); N(0.12, at + 0.55, 1500, 0.3); }
    else if (name === 'bonus') { [1046.5, 1318.5, 1568].forEach((f, i) => T(f, 0.22, at + i * 0.08, 'triangle', 0.16)); T(2093, 0.35, at + 0.24, 'sine', 0.08); }
    else if (name === 'wild') { T(523, 0.5, at, 'sine', 0.12, 1568); T(659, 0.5, at + 0.04, 'sine', 0.08, 1976); [1568, 1976, 2349].forEach((f, i) => T(f, 0.18, at + 0.32 + i * 0.06, 'sine', 0.07)); }
    else if (name === 'rest') { [[784, 0], [1175, 0.16]].forEach(([f, t]) => { T(f, 0.9, at + t, 'sine', 0.16); T(f * 2.01, 0.6, at + t, 'sine', 0.04); }); }
    else if (name === 'buzzer') { T(196, 0.7, at, 'sawtooth', 0.12); T(147, 0.7, at, 'square', 0.06); T(196, 0.5, at + 0.8, 'sawtooth', 0.1); }
    else if (name === 'skip') { T(140, 0.22, at, 'sine', 0.35, 55); N(0.08, at, 300, 0.25, 0.7); }
    else if (name === 'fanfare' || name === 'fanfareBig') {
      const notes = name === 'fanfare' ? [[523, 0], [659, 0.14], [784, 0.28], [1046, 0.42, 0.5]] : [[523, 0], [523, 0.12], [523, 0.24], [659, 0.36, 0.25], [784, 0.62], [659, 0.76], [784, 0.9], [1046, 1.04, 0.9]];
      notes.forEach(([f, t, l]) => { T(f, l || 0.16, at + t, 'square', 0.06); T(f * 2, l || 0.16, at + t, 'triangle', 0.05); });
      if (name === 'fanfareBig') [523, 659, 784].forEach(f => T(f, 1, at + 1.04, 'triangle', 0.07));
    }
  },
  // Vibration patterns; iPhones mostly ignore navigator.vibrate.
  buzz(name, pattern) { const p = pref(); if (p.vibrate && p.vibes[name] !== false && navigator.vibrate) try { navigator.vibrate(pattern); } catch (e) {} },
};

const modeName = h => MODES[h.mode || 'deck'].name;
const historyRow = h => `<div class="row"><span>${fmtDate(h.date)}<br><small class="muted">${modeName(h)}</small></span><span>${h.cards} / ${h.total || 52} cards${otherTags(h).length ? `<br><small class="wtag">${esc(otherTags(h).join(' · '))}</small>` : ''}${lookOf(h) ? `<br>${plateOf(h, true)}` : ''}</span><b>${h.points} pts</b></div>`;

const ICON_DECK = '<svg viewBox="0 0 52 52" width="44" height="44" aria-hidden="true"><rect x="10" y="16" width="32" height="26" rx="4" fill="none" stroke="#8e6f27" stroke-width="2.5"/><path d="M13 12h26M16 8h20" stroke="#8e6f27" stroke-width="2.5" stroke-linecap="round"/><path d="M18 33l5-6 4 4 7-9" fill="none" stroke="#2E8B57" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_GEAR = '<svg viewBox="0 0 52 52" width="44" height="44" aria-hidden="true"><g fill="none" stroke="#8e6f27" stroke-width="2.5" stroke-linecap="round"><circle cx="26" cy="26" r="7"/><path d="M26 8v6M26 38v6M8 26h6M38 26h6M13.3 13.3l4.3 4.3M34.4 34.4l4.3 4.3M13.3 38.7l4.3-4.3M34.4 17.6l4.3-4.3"/><circle cx="26" cy="26" r="13"/></g></svg>';
const backTo = (view, label) => `<button class="back" data-go="${view}">‹ ${label}</button>`;

// Main menu: Flip (pick a game mode), MyDeck (history and baselines), Settings (account).
function menu() {
  $app.innerHTML = `
    <header class="menuhead"><div class="suits">${suitDots()}</div><h1>${signedIn ? `Welcome Back${userName() ? `, ${esc(userName())}` : ''}` : 'Welcome, guest'}</h1>${pref().reminder && retestDue() ? '<button class="menutag retest" data-go="baseline">Baseline Retest Due ›</button>' : '<div class="menutag">Play your cards right</div>'}</header>
    <button class="flipcard" data-go="flip" aria-label="Flip: choose a game mode" style="background-image:url(${MENU_BACK})"><span>Flip</span></button>
    <div class="menupair">
      <button class="tile" data-go="mydeck">${ICON_DECK}<b>MyDeck</b><small>History and baselines</small></button>
      <button class="tile" data-go="settings">${ICON_GEAR}<b>Settings</b><small>${signedIn ? 'Email, password and more' : 'Sign in to save your workouts'}</small></button>
    </div>`;
}

function flip() {
  $app.innerHTML = `
    <header class="top">${backTo('menu', 'Menu')}<div class="fliphead"><small>Choose your game</small><h1>Flip</h1><i></i><p>Pick a mode. Shuffle up.</p></div></header>
    <h2 class="label">Game Modes</h2>
    ${Object.entries(MODES).map(([k, m]) => `<button class="mode" data-go="${k === 'deck' ? 'home' : k}">
      <img src="${CARD_BACKS[k]}" alt="">
      <span><b>${m.name}</b><small>${m.blurb}</small></span><i>›</i></button>`).join('')}
    <div class="mode soon"><span class="soonback">+</span><span><b>More Modes</b><small>Coming later</small></span></div>`;
}


// ---------- career stats (player card) ----------
const isClean = h => h.clean != null ? h.clean : !!(h.log && h.log.some(l => l.id === 'CLEAN'));
// Longest suit streak, run or Suit Run in a workout (from its scoring log).
const bestRunOf = h => h.run != null ? h.run : (h.log || []).reduce((m, l) => { const x = /of (\d+)/.exec(l.bonus && l.note || ''); return x ? Math.max(m, +x[1]) : m; }, 0);
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function career() {
  const h = db.history, c = { workouts: h.length, points: 0, cards: 0, best: null, most: 0, clean: 0, run: 0, modes: {}, since: null };
  h.forEach(x => {
    c.points += x.points; c.cards += x.cards; c.most = Math.max(c.most, x.cards);
    if (!c.best || x.points > c.best.points) c.best = x;
    if (isClean(x)) c.clean++; c.run = Math.max(c.run, bestRunOf(x));
    const m = x.mode || 'deck'; c.modes[m] = (c.modes[m] || 0) + 1;
    if (!c.since || x.date < c.since) c.since = x.date;
  });
  const fav = Object.entries(c.modes).sort((p, q) => q[1] - p[1])[0];
  c.fav = fav ? ({ classic: 'Classic', pyramid: 'Pyramid' }[fav[0]] || 'Deck') : '—';
  // Last three months, oldest first, including months with no workouts.
  // Last three months since the player started (first workout or baseline). Until this month has a workout,
  // the three months end with last month.
  const now = new Date(); c.months = [];
  const starts = [...h.map(x => x.date), ...db.baselines.map(x => x.date)].sort();
  const start = starts.length ? new Date(starts[0]) : now, startM = new Date(start.getFullYear(), start.getMonth(), 1);
  const inMonth = d => h.filter(x => { const t = new Date(x.date); return t.getFullYear() === d.getFullYear() && t.getMonth() === d.getMonth(); });
  const e = !inMonth(now).length && startM < new Date(now.getFullYear(), now.getMonth(), 1) ? 1 : 0;
  for (let k = e + 2; k >= e; k--) {
    const d = new Date(now.getFullYear(), now.getMonth() - k, 1);
    if (d < startM) continue;
    const inM = inMonth(d);
    c.months.push({ name: MON[d.getMonth()], w: inM.length, c: inM.reduce((s, x) => s + x.cards, 0), p: inM.reduce((s, x) => s + x.points, 0), best: inM.reduce((s, x) => Math.max(s, x.points), 0) });
  }
  return c;
}
const n0 = v => Number(v).toLocaleString('en-US');
function playerCard() {
  const c = career(), b = currentBaseline(), name = signedIn ? (userName() || 'Player') : 'Guest', ini = esc(name[0].toUpperCase());
  const since = c.since ? `${MON[new Date(c.since).getMonth()]} ’${String(new Date(c.since).getFullYear()).slice(2)}` : 'today';
  const full = iso => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const tot = c.months.reduce((t, m) => ({ w: t.w + m.w, c: t.c + m.c, p: t.p + m.p, best: Math.max(t.best, m.best) }), { w: 0, c: 0, p: 0, best: 0 });
  const stat = (k, v) => `<div><span>${k}</span><b>${v}</b></div>`;
  return `<button class="pcard" id="pcard" type="button" aria-label="Player card. Tap to flip."><div class="pc-in">
    <div class="pc-face pc-front"><div class="pc-frame"></div><div class="pc-idx tl">${ini}<span>✦</span></div><div class="pc-idx br">${ini}<span>✦</span></div>
      <div class="pc-plate"><div class="pc-name">${esc(name)}</div><div class="pc-num">${c.best ? n0(c.best.points) : '0'}</div><div class="pc-cap">Best score</div>
      <div class="pc-sd">${c.best ? `${modeName(c.best)} · ${fmtDate(c.best.date)}` : 'Play a workout to set one'}</div></div></div>
    <div class="pc-face pc-back"><div class="pc-frame"></div>
      <div class="pc-hd"><b>${esc(name)}</b><span>PLAYING SINCE ${since.toUpperCase()}</span></div>
      <h4>Latest baseline${b ? ` · ${full(b.date)}` : ''}</h4>
      <table class="bl"><colgroup><col style="width:15%"><col style="width:14%"><col style="width:20%"><col style="width:31%"><col style="width:20%"></colgroup>
        <tr><th>PUSH</th><th>SIT</th><th>BRIDGE</th><th>CURL</th><th>SQUAT</th></tr>
        <tr>${b ? `<td>${b.push}</td><td>${b.sit}</td><td>${b.bridge}</td><td>${b.curl}@${showWt(b.lb)}${unitName()}</td><td>${b.squat}</td>` : '<td>—</td><td>—</td><td>—</td><td>—</td><td>—</td>'}</tr></table>
      <h4>Career stats</h4>
      <div class="pc-car">${stat('Workouts', c.workouts)}${stat('Total pts', n0(c.points))}${stat('Best score', c.best ? n0(c.best.points) : 0)}${stat('Most cards', c.most)}
        ${stat('Cards done', n0(c.cards))}${stat('Clean decks', c.clean)}${stat('Best combo', c.run)}${stat('Fav mode', c.fav)}</div>
      <h4>Last three months</h4>
      <table><tr><th>MONTH</th><th>WKTS</th><th>CARDS</th><th>PTS</th><th>BEST</th></tr>
        ${c.months.map(m => `<tr><td>${m.name}</td><td>${m.w}</td><td>${m.c}</td><td>${n0(m.p)}</td><td>${m.best}</td></tr>`).join('')}
        <tr class="tot"><td>Total</td><td>${tot.w}</td><td>${n0(tot.c)}</td><td>${n0(tot.p)}</td><td>${tot.best}</td></tr></table>
    </div></div></button><p class="pc-hint">Tap the card to flip it</p>`;
}

function mydeck() {
  const h = db.history, bs = db.baselines, b = currentBaseline(), first = bs[0];
  const hand = h.slice(0, 3).map(x => `<button class="hcard${lookOf(x) ? ' m-' + lookOf(x) : ''}" data-go="hand" data-date="${esc(x.date)}"><img src="${backOf(x.mode || 'deck', x)}" alt="">
      <span><b>${fmtDate(x.date)}</b><small>${modeName(x)}</small></span>
      <span class="hcard-p">${n0(x.points)}<small>POINTS</small></span><span class="hcard-c">${x.cards} / ${x.total || 52} cards</span></button>`).join('');
  const moves = [['Push', 'push'], ['Sit', 'sit'], ['Bridge', 'bridge'], ['Curl', 'curl'], ['Squat', 'squat']];
  const delta = k => { const d = b[k] - first[k]; return bs.length < 2 || !d ? '<span class="eq">–</span>' : d > 0 ? `<span class="up">▲ ${d}</span>` : `<span class="dn">▼ ${-d}</span>`; };
  const left = b ? 7 - daysSince(b.date) : 0;
  $app.innerHTML = `
    <header class="top">${backTo('menu', 'Menu')}<div class="orn"><i></i><b>✦</b><h1>MyDeck</h1><b>✦</b><i></i></div><div class="orn-suits">${suitDots()}</div></header>
    ${signedIn ? '' : `<p class="banner">You're playing as a guest, so this goes away when you close the app.</p>`}
    ${playerCard()}
    <div class="sect"><h2>Recent Hands</h2>${h.length ? '<button class="linkbtn" data-go="history">See All ›</button>' : ''}</div>
    ${hand ? `<div class="hand">${hand}</div>` : '<p class="muted small onfelt">No workouts yet. Tap Flip on the menu to start one.</p>'}
    <div class="sect"><h2>Baseline Progress</h2></div>
    <section class="panel">
      ${b ? `<p class="muted small sub">${bs.length > 1 ? `Since your first test (${new Date(first.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })})` : 'Your first test. Changes show after your next one.'}</p>
        <div class="prog">${moves.map(([l, k]) => `<div><small>${l}</small><b>${b[k]}</b>${k === 'curl' ? `<em>@${showWt(b.lb)}${unitName()}</em>` : ''}${delta(k)}</div>`).join('')}</div>
        <button class="due" data-go="baseline"><span>${left > 0 ? `Retest due in ${left} day${left === 1 ? '' : 's'}` : 'Retest due now'}</span><span>›</span></button>`
      : '<p class="muted small">No baseline yet. You take it the first time you play The Deck.</p>'}</section>
    ${trophyShelf()}
    ${render.confirmClear ? `<section class="panel confirm"><h2>Are You Sure?</h2>
        <p class="small">This deletes all ${h.length} workout${h.length === 1 ? '' : 's'} and resets your career stats. Your baselines are kept. This can't be undone.</p>
        <button class="btn danger" id="clear-yes">Yes, Delete All Workouts</button><button class="btn ghost" id="clear-no">Cancel</button></section>`
    : render.baseDel === 'choose' ? `<section class="panel confirm"><h2>Delete Baseline</h2>
        <p class="small">Choose what to delete.</p>
        <button class="btn danger" id="base-prev"${bs.length > 1 ? '' : ' disabled'}>Delete Previous Baselines</button>
        <p class="muted small">${bs.length > 1 ? `Keeps your current baseline from ${fmtDate(b.date)}.` : 'You only have one baseline, so there are no previous ones.'}</p>
        <button class="btn danger" id="base-all">Delete All Baseline Data</button>
        <p class="muted small">Includes your current baseline. The Deck will ask for a new baseline test.</p>
        <button class="btn ghost" id="base-no">Cancel</button></section>`
    : render.baseDel ? `<section class="panel confirm"><h2>Are You Sure?</h2>
        <p class="small">${render.baseDel === 'prev'
          ? `This deletes ${bs.length - 1} previous baseline${bs.length === 2 ? '' : 's'} and keeps your current one from ${fmtDate(b.date)}. Your progress will count from that test.`
          : `This deletes all ${bs.length} baseline${bs.length === 1 ? '' : 's'}, including your current one. You'll take a new baseline test before your next game of The Deck.`} Your workouts are kept. This can't be undone.</p>
        <button class="btn danger" id="base-yes">${render.baseDel === 'prev' ? 'Yes, delete previous baselines' : 'Yes, delete all baselines'}</button><button class="btn ghost" id="base-no">Cancel</button></section>`
    : `<div class="tilepair"><button class="tile2 danger" id="clear-hist"${h.length ? '' : ' disabled'}><b>Clear History</b><small>${h.length ? 'Delete all workouts' : 'No workouts to clear'}</small></button>
        <button class="tile2 danger" id="base-del"${bs.length ? '' : ' disabled'}><b>Delete Baseline</b><small>${bs.length ? 'Remove baseline data' : 'No baselines to delete'}</small></button></div>
      <div class="tile2 soon wide"><b>Customize</b><small>Coming later</small></div>`}`;
}

// ---------- Trophy Case: ultra rare achievement backs (cards/trophies/). Looks only; never used in a workout. ----------
// A trophy is earned from the borders your saved workouts carry (lookOf). Once earned it is kept in db.trophies
// ({id: date}), so clearing or deleting workouts never takes a trophy away.
const TRO_MODES = [['deck', 'The Deck'], ['classic', 'The Classic'], ['pyramid', 'The Pyramid']];
const TRO_LOOKS = [['plain', 'Plain'], ['fz', 'Iron (Fatigue)'], ['cu', 'Copper (Beat the Clock)'], ['ti', 'Titanium (Gauntlet)'], ['pt', 'Platinum (clean deck)'],
  ['dm', 'Damascus'], ['br', 'Brass'], ['bo', 'Blackout'], ['gx', 'Galaxy']];
const gxNeed = (...ms) => ms.map(m => ({ label: `Galaxy in ${TRO_MODES.find(x => x[0] === m)[1]}`, keys: [`${m}:gx`] }));
const allLooks = m => TRO_LOOKS.map(([k, l]) => ({ label: l, keys: [`${m}:${k}`] }));
const TROPHIES = [
  { id: 'dz-dc', group: 'Double Zenith', name: 'Double Zenith', what: 'Galaxy in The Deck and The Classic', need: gxNeed('deck', 'classic') },
  { id: 'dz-dp', group: 'Double Zenith', name: 'Double Zenith', what: 'Galaxy in The Deck and The Pyramid', need: gxNeed('deck', 'pyramid') },
  { id: 'dz-cp', group: 'Double Zenith', name: 'Double Zenith', what: 'Galaxy in The Classic and The Pyramid', need: gxNeed('classic', 'pyramid') },
  { id: 'fs-deck', group: 'Full Set', name: 'Full Set', what: 'every border in The Deck', need: allLooks('deck') },
  { id: 'fs-classic', group: 'Full Set', name: 'Full Set', what: 'every border in The Classic', need: allLooks('classic') },
  { id: 'fs-pyramid', group: 'Full Set', name: 'Full Set', what: 'every border in The Pyramid', need: allLooks('pyramid') },
  { id: 'aether', group: 'Legends', name: 'Aether', what: 'Galaxy in all three modes', need: gxNeed('deck', 'classic', 'pyramid') },
  { id: 'hof', group: 'Legends', name: 'Hall of Fame', what: 'every border in every mode',
    need: TRO_MODES.map(([m, n]) => ({ label: `Every border in ${n}`, keys: TRO_LOOKS.map(([k]) => `${m}:${k}`) })) },
];
// First date each mode:look border was earned, from the saved workouts.
function borderDates() {
  const got = {};
  for (const h of db.history) {
    const k = `${h.mode === 'pyramid' ? 'pyramid' : h.mode === 'classic' ? 'classic' : 'deck'}:${lookOf(h) || 'plain'}`;
    if (!got[k] || h.date < got[k]) got[k] = h.date;
  }
  return got;
}
// Adds any newly earned trophy to db.trophies. Returns the trophies earned just now.
function checkTrophies() {
  const got = borderDates(), had = db.trophies || {}, fresh = [];
  for (const t of TROPHIES) {
    if (had[t.id]) continue;
    const keys = t.need.flatMap(n => n.keys);
    if (keys.every(k => got[k])) { had[t.id] = keys.map(k => got[k]).sort().pop(); fresh.push(t); }
  }
  if (fresh.length) { db.trophies = had; save(); }
  return fresh;
}
const troImg = id => `cards/trophies/${id}.webp`;
const troCard = (t, earned, cls = '') => earned ? `<img class="tro ${cls}" src="${troImg(t.id)}" alt="${esc(t.name)}">` : `<span class="tro lockd ${cls}"></span>`;
// MyDeck: a glass shelf under Baseline Progress. Earned backs first (newest first), then blacked-out slots, five in all.
function trophyShelf() {
  checkTrophies();
  const had = db.trophies || {};
  const won = TROPHIES.filter(t => had[t.id]).sort((a, b) => had[b.id].localeCompare(had[a.id]));
  const slots = [...won.slice(0, 5), ...TROPHIES.filter(t => !had[t.id])].slice(0, 5);
  return `<div class="sect"><h2>Trophy Case</h2></div>
    <button class="tshelf" data-go="trophies" aria-label="Open the trophy case"><span class="tshelf-row">${slots.map(t => troCard(t, had[t.id])).join('')}</span><span class="tshelf-ledge"></span></button>`;
}
// The case: a lit wood cabinet with three shelves. Tapping a trophy puts it on a pedestal (render.trophy).
function trophies() {
  checkTrophies();
  const had = db.trophies || {}, n = TROPHIES.filter(t => had[t.id]).length;
  if (render.trophy) return trophyPage(TROPHIES.find(t => t.id === render.trophy), had);
  const groups = [...new Set(TROPHIES.map(t => t.group))];
  $app.innerHTML = `
    <header class="top tcase-head">${backTo('mydeck', 'MyDeck')}<h1>Trophy Case</h1><p class="tcount">${n} OF ${TROPHIES.length} EARNED</p></header>
    <div class="cabinet">${groups.map(g => `<h3>${g.toUpperCase()}</h3>
      <div class="cshelf">${TROPHIES.filter(t => t.group === g).map(t => `<button class="cslot${had[t.id] ? ' won ' + t.id.split('-')[0] : ''}" data-trophy="${t.id}">${troCard(t, had[t.id])}</button>`).join('')}</div>
      <div class="cledge"></div>`).join('')}<span class="cglass"></span></div>`;
}
function trophyPage(t, had) {
  const won = had[t.id], got = borderDates();
  $app.innerHTML = `
    <header class="top tcase-head"><button class="back" id="tro-back">‹ Trophy Case</button></header>
    <div class="pedestal${won ? ' won' : ''}">${won ? '<span class="beam"></span>' : ''}${troCard(t, won, 'big')}
      <span class="ped-top"></span><span class="ped-base"><b class="${won ? '' : 'blur'}">${esc(t.name.toUpperCase())}</b></span></div>
    <p class="tro-what">${won ? 'Earned' : 'Earn'} ${esc(t.what)}</p>
    ${won ? `<p class="tro-date">${new Date(won).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</p>`
    : `<div class="tro-need">${t.need.map(x => { const d = x.keys.filter(k => got[k]).length; return `<div><span>${esc(x.label)}</span>${x.keys.length > 1 ? `<em>${d}/${x.keys.length}</em>` : d ? '<em class="ok">✓</em>' : '<em>–</em>'}</div>`; }).join('')}</div>`}`;
}

// ---------- Settings: a list of same-size category rows, each opening its own page (render.setPage) ----------
const SI = (d) => `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const SET_ICONS = {
  account: SI('<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20c1.2-3.8 4-5.6 7.5-5.6s6.3 1.8 7.5 5.6"/>'),
  workout: SI('<circle cx="12" cy="13.5" r="7"/><path d="M12 13.5V9.5M10 3h4M12 3v3.5M18.2 7.2l1.3-1.3"/>'),
  display: SI('<path d="M3.5 18.5L8 6l4.5 12.5M5.2 14h5.6"/><path d="M14.5 12.2c.6-1.2 1.7-1.7 2.9-1.7 1.8 0 2.9 1 2.9 2.8v5.2M20.3 15.2c-.9-.4-1.9-.5-2.8-.5-1.8 0-3.1.8-3.1 2.1 0 1.2 1 1.9 2.3 1.9 1.6 0 2.8-.9 3.6-2"/>'),
  sound: SI('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.2 6.5a7.8 7.8 0 0 1 0 11"/>'),
  data: SI('<path d="M12 4v10.5M7.5 10.5L12 15l4.5-4.5"/><path d="M4.5 15.5v3a1.5 1.5 0 0 0 1.5 1.5h12a1.5 1.5 0 0 0 1.5-1.5v-3"/>'),
  help: SI('<circle cx="12" cy="12" r="8.5"/><path d="M9.6 9.6a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.1-2.4 3.7M12 17.2v.1"/>'),
};
const SET_PAGES = {
  account: ['Account', () => signedIn ? 'Username, email, sign out' : 'Sign in or sign up', 'Your sign-in details.'],
  workout: ['Workout', () => 'Timer, lb/kg, reminders', 'How workouts look and run.'],
  display: ['Display', () => 'Text size, animations', 'How the app looks.'],
  sound: ['Sound & Vibration', () => 'Sounds and buzzes', 'Pick what you hear and feel.'],
  data: ['Your Data', () => 'Export, delete account', 'Download or delete what you\'ve saved.'],
  help: ['Help', () => 'How to play, feedback', 'Rules and ways to reach us.'],
};
function settings() {
  const page = render.setPage;
  if (page && setPage[page]) return setPage[page]();
  $app.innerHTML = `
    <header class="top">${backTo('menu', 'Menu')}<h1>Settings</h1><p class="muted">Your account and app options.</p></header>
    ${Object.entries(SET_PAGES).map(([k, [t, sub]]) => `<button class="cat" data-set="${k}"><span class="ic">${SET_ICONS[k]}</span><span class="tx"><b>${esc(t)}</b><small>${esc(sub())}</small></span><i>›</i></button>`).join('')}`;
}
const setTop = (k, back = '', label = 'Settings') => `<header class="top"><button class="back" data-set="${back}">‹ ${label}</button><h1>${esc(SET_PAGES[k] ? SET_PAGES[k][0] : k)}</h1><p class="muted">${SET_PAGES[k] ? SET_PAGES[k][2] : ''}</p></header>`;
const sw = (path, on, label, sub = '', off = false) => `<label class="switch${off ? ' off' : ''}"><span>${label}${sub ? `<small>${sub}</small>` : ''}</span><input type="checkbox" data-pref="${path}"${on ? ' checked' : ''}${off ? ' disabled' : ''}><i></i></label>`;
const segPref = (path, cur, opts, cls = '') => `<div class="seg ${cls}">${opts.map(([v, l]) => `<button class="${cur === v ? 'on' : ''}" data-pref="${path}" data-val="${v}">${l}</button>`).join('')}</div>`;
const setPage = {
  account() {
    $app.innerHTML = setTop('account') + (signedIn && window.Sync ? Sync.panel() : `<section class="panel"><h2>Playing as a Guest</h2>
      <p class="muted small">Nothing is saved while you're a guest. Sign in or create an account to keep your workouts and baselines.</p>
      <button class="btn primary" id="guest-signin">Sign In or Sign Up</button></section>`);
  },
  workout() {
    const p = pref();
    $app.innerHTML = setTop('workout') + timerPanel() + `<section class="panel"><h2>During a Workout</h2>
      ${sw('awake', p.awake, 'Keep screen awake', 'Stops your phone dimming while a workout is on screen')}
      ${sw('howTo', p.howTo, 'Show how-to text on cards', 'Turn off once you know the moves')}
      <div class="switch static"><span>Weight unit<small>For dumbbell cards and your baseline</small></span>${segPref('unit', p.unit, [['lb', 'lb'], ['kg', 'kg']], 'mini')}</div>
      ${sw('reminder', p.reminder, 'Retest reminder', 'Shows on the menu when your weekly baseline test is due')}</section>
      <section class="panel"><h2>Saved Setups</h2>
      ${wsSets().length ? wsSets().map(x => `<button class="linkrow" data-wsm="${x.id}"><span>${esc(x.name)}<small>${esc(wsSummary(x.ws))}</small></span><i>›</i></button>`).join('')
        : '<p class="muted small">None yet. Change the settings before a workout, and afterwards you can save them here with a name.</p>'}</section>
      <div id="modal"></div>`;
  },
  display() {
    const p = pref();
    $app.innerHTML = setTop('display') + `<section class="panel"><h2>Text Size</h2>
      ${segPref('text', p.text, [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']], 'seg3')}
      <p class="muted small">Makes everything in the app smaller or bigger.</p>
      ${sw('motion', p.motion, 'Animations and transitions', matchMedia('(prefers-reduced-motion: reduce)').matches ? 'Your phone is set to reduce motion, so these stay off' : 'Turn off for instant screen changes')}</section>`;
  },
  sound() {
    const p = pref(), s = !p.sound, v = !p.vibrate;
    $app.innerHTML = setTop('sound') + `<section class="panel">
      ${sw('sound', p.sound, 'Sounds')}
      ${sw('vibrate', p.vibrate, 'Vibration', 'Most iPhones ignore this')}</section>
      <h2 class="label">Advanced</h2>
      <section class="panel adv"><h3>Sounds</h3>
      ${sw('sounds.flip', p.sounds.flip, 'Card flip', '', s)}
      ${sw('sounds.shuffle', p.sounds.shuffle, 'Shuffle at workout start', '', s)}
      ${sw('sounds.beeps', p.sounds.beeps, 'Timer beeps', '', s)}
      ${sw('sounds.bonus', p.sounds.bonus, 'Bonus chime', 'Streak, run and Suit Run', s)}
      ${sw('sounds.wild', p.sounds.wild, 'Wildcard sound', '', s)}
      ${sw('sounds.skip', p.sounds.skip, 'Skip thud', '', s)}
      ${sw('sounds.fanfare', p.sounds.fanfare, 'End-of-workout fanfare', 'Bigger for a clean deck', s)}
      ${sw('sounds.rest', p.sounds.rest, 'Rest timer chime', 'When the chime is on for a workout', s)}
      <h3>Vibration</h3>
      ${sw('vibes.zero', p.vibes.zero, 'Timer hits zero', '', v)}
      ${sw('vibes.lead', p.vibes.lead, '3-2-1 lead-in buzz', '', v)}
      ${sw('vibes.bonus', p.vibes.bonus, 'Bonus buzz', '', v)}
      <p class="muted small note2">Turning a sound on plays it. iPhone home-screen apps mostly can't vibrate; Android phones can.</p></section>`;
  },
  data() {
    const n = db.history.length;
    $app.innerHTML = setTop('data') + `<section class="panel"><h2>Export Workout History</h2>
      <p class="muted small">${n ? `Saves all ${n} workout${n === 1 ? '' : 's'} as a spreadsheet file (CSV) you can open in Numbers, Excel or Google Sheets.` : 'No workouts to export yet.'}</p>
      <button class="btn" id="export-hist"${n ? '' : ' disabled'}>Export History</button></section>
      ${!signedIn ? `<section class="panel"><h2>Delete Account</h2><p class="muted small">You're playing as a guest, so there's no account or saved data to delete.</p></section>`
      : render.delAcct === 'busy' ? `<section class="panel confirm"><h2>Deleting…</h2><p class="small">Deleting your account. Keep the app open.</p></section>`
      : render.delAcct ? `<section class="panel confirm"><h2>Are You Sure?</h2>
        <p class="small">This permanently deletes your account, all ${n} workout${n === 1 ? '' : 's'} and all your baselines, on every device. You'll be signed out. This can't be undone.</p>
        ${n ? '<p class="muted small">Tip: export your history first if you want to keep a copy.</p>' : ''}
        <button class="btn danger" id="del-yes">Yes, Delete My Account</button><button class="btn ghost" id="del-no">Cancel</button></section>`
      : `<section class="panel"><h2>Delete Account</h2><p class="muted small">Removes your account and everything saved to it.</p>
        <button class="btn danger" id="del-acct">Delete Account</button></section>`}`;
  },
  help() {
    $app.innerHTML = setTop('help') + `<section class="panel">
      <button class="linkrow" data-set="rules"><span>How to Play<small>Rules, scoring, modes and card backs</small></span><i>›</i></button>
      <button class="linkrow" data-set="feedback"><span>Send Feedback<small>Tell us what to fix or add</small></span><i>›</i></button></section>`;
  },
  rules() {
    $app.innerHTML = `<header class="top"><button class="back" data-set="help">‹ Help</button><h1>How to Play</h1><p class="muted">The short version of the rulebook.</p></header>${RULES_HTML}`;
  },
  feedback() {
    $app.innerHTML = `<header class="top"><button class="back" data-set="help">‹ Help</button><h1>Send Feedback</h1><p class="muted">Found a bug or have an idea? Tell us.</p></header>
      <section class="panel">${signedIn ? `<form id="fb-form"><textarea class="email fb" name="msg" maxlength="4000" rows="7" placeholder="What should we fix or add?" required>${esc(render.fbDraft || '')}</textarea>
        <button class="btn primary" type="submit">Send Feedback</button></form>`
      : `<p class="muted small">Sign in to send feedback, so we know who it's from and can follow up.</p><button class="btn primary" id="guest-signin">Sign In or Sign Up</button>`}</section>`;
  },
};
const RULES_HTML = `
  <section class="panel rules howto"><h2>The Idea</h2>
    <p>Shuffle the deck, flip a card, do what it says, and move on. The goal is the whole deck in one workout. Stop whenever you like with End Workout. Your result is your points and how many of the 52 cards you completed.</p></section>
  <section class="panel rules howto"><h2>The Deck</h2>
    <p>Five suits of 10 cards, plus 2 wildcards.</p>
    <ul><li><b style="color:#B5432F">▲</b> Upper Body</li><li><b style="color:#C99A1E">●</b> Core</li><li><b style="color:#2E8B57">◆</b> Lower Body</li><li><b style="color:#2F6DB5">✚</b> Arms</li><li><b style="color:#6B4A8A">■</b> Legs</li></ul></section>
  <section class="panel rules howto"><h2>Baseline Test</h2>
    <p>Your baseline is one max set in good form of each suit's benchmark move: push-ups, sit-ups, glute bridges, dumbbell curls (with weight you choose) and bodyweight squats.</p>
    <p>The Deck sets every card's reps from it: each card is a percentage of its suit's baseline, rounded up. Your curl weight is used on every dumbbell card. The Classic doesn't use a baseline.</p>
    <p>Retest every week. Your numbers can go up or down.</p></section>
  <section class="panel rules howto"><h2>Scoring</h2>
    <ul><li><b>Card points:</b> the card's number.</li>
    <li><b>Suit streak:</b> 3 or more cards of the same suit in a row. +5 for the 3rd, +10 for the 4th, +15 for the 5th, and so on.</li>
    <li><b>Run:</b> 3 or more cards going up by one in a row (any suits). Same +5, +10, +15 ladder.</li>
    <li><b>Suit Run:</b> a run in one suit. Scores double (+10, +20, +30…) and replaces the streak and run bonus.</li>
    <li><b>Clean deck:</b> all 52 cards, no skips, in The Deck or The Classic. +50. Half and Quick decks don't earn it.</li></ul></section>
  <section class="panel rules howto"><h2>Skips</h2>
    <ul><li>Skip a card: 0 points, and it goes to the bottom of the deck.</li>
    <li>Skip 2 or more in a row: you lose half the total of those cards' numbers, rounded up.</li>
    <li>A skip breaks any streak or run.</li>
    <li>Fell Short: enter the reps you did. Points scale to match, your streak and run start over, and the deck can't be clean.</li></ul></section>
  <section class="panel rules howto"><h2>Wildcards</h2>
    <ul><li><b>Full-Body Finisher</b> (15 points): step-back burpees, 30% of the average of your five baselines.</li>
    <li><b>Double Down</b>: the next card's reps and points are doubled. You can split it into 2 sets. If it's the last card, repeat the card you just did. Skipping the doubled card loses the double. Two Double Downs in a row stack: the next card is ×4.</li>
    <li>Normally you get one of each. In Advanced Settings you can pick 2 Finishers or 2 Double Downs instead.</li>
    <li>Wildcards don't break or add to streaks and runs.</li></ul></section>
  <section class="panel rules howto"><h2>The Classic</h2>
    <p>No baseline test. Every card is its suit's benchmark move and the reps are the card's number. Pick your curl weight before you start. The Finisher is 10 burpees. Scoring is the same as The Deck. Fatigue adds +1 rep per level. Rep intensity works the same as The Deck.</p></section>
  <section class="panel rules howto"><h2>The Pyramid</h2>
    <ul>${RULES.pyramid.map(t => `<li>${esc(t)}</li>`).join('')}</ul></section>
  <section class="panel rules howto"><h2>Workout Settings</h2>
    <p>Set these in Advanced Settings before you start. Deck size: Full (52), Half (26) or Quick (13). Rep intensity: 0.5x, 1x, 1.5x or 2x your reps (rounded up), and points scale with it. Skip limit, rest timer between cards, wildcards in or out (and which 2: one of each, 2 Finishers or 2 Double Downs), and your 5 suit slots (drop a suit and double up another, up to 5x). Save a setup to reuse it from Quick Settings.</p></section>
  <section class="panel rules howto"><h2>Fatigue</h2>
    <p>Every 5 cards you complete, you go up a level, with no cap. Each level adds 10% to your reps (The Classic: +1 rep) and +1 point to every card. Wildcards count toward a level and skips don't. Skip 2 or more in a row and you drop a level. In the Pyramid, Fatigue doubles the top card of each peak instead.</p></section>
  <section class="panel rules howto"><h2>Beat the Clock</h2>
    <p>Pick a pace: Blitz (15 minutes), Rush (30) or Steady (45). Boosts add time: 1.5x reps +50%, 2x +100%, Fatigue +50% (0.5x takes 50% off). The rest timer is off. When time runs out, the workout ends. Finish the deck first and every full minute left earns a bonus: +5 a minute (Blitz), +2 (Rush) or +1 (Steady). That's multiplied by your rep intensity, halved for a Half deck and quartered for a Quick deck. Pausing the clock gives up the bonus.</p></section>
  <section class="panel rules howto"><h2>Card Backs</h2>
    <p>Every workout saves a card back that shows how it went. Fatigue: iron. Beat the Clock: copper. Both: titanium (Gauntlet). A clean deck (all 52, no skips) upgrades it: platinum, Damascus with Fatigue, brass with Beat the Clock, Blackout with both. The badge at the top shows your rep intensity: 1 to 3 chevrons for 0.5x to 1.5x, and at 2x the shield turns your card's color with a gold rim (on Blackout it goes solid gold). On Beat the Clock backs, the inner band fills more the faster the pace you chose. Clear the deck in time and the plate lights up; run out of time and the band only fills as far as you got. Rumor has it there's one card nobody's seen yet…</p></section>`;
// Workout timer preferences live on this device (with the rest of the local data; guests keep them until the app closes).
function timerPref() { db.prefs = db.prefs || {}; return Object.assign({ style: 'full', leadIn: true }, db.prefs.timer); }
function setTimerPref(k, v) { db.prefs = db.prefs || {}; db.prefs.timer = Object.assign(timerPref(), { [k]: v }); save(); render(); }
function timerPanel() {
  const p = timerPref(), seg = (v, label) => `<button class="${p.style === v ? 'on' : ''}" data-timer-style="${v}">${label}</button>`;
  return `<section class="panel"><h2>Workout Timer</h2>
    <p class="muted small">Timed cards like planks and the wall sit get a countdown that beeps at the end.</p>
    <div class="seg">${seg('full', 'Full screen')}${seg('integrated', 'Integrated')}</div>
    <p class="muted small">${p.style === 'full' ? 'A big countdown fills the screen, easy to read from the floor.' : 'A slim timer bar sits under the card.'}</p>
    <label class="switch"><span>3-2-1 countdown before it starts</span><input type="checkbox" id="timer-lead"${p.leadIn ? ' checked' : ''}><i></i></label></section>`;
}

// ---------- Your data: export workout history (CSV, one row per workout) ----------
function historyCsv() {
  const q = v => { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const rows = [['Date', 'Time', 'Mode', 'Points', 'Cards completed', 'Deck size', 'Skips', 'Clean deck', 'Best combo', 'Settings']];
  db.history.slice().reverse().forEach(h => {
    const d = new Date(h.date), clean = h.log ? isClean(h) : h.clean, run = h.log ? bestRunOf(h) : h.run;
    rows.push([d.toLocaleDateString('en-CA'), d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }), modeName(h),
      h.points, h.cards, h.total || 52, h.skips || 0, clean ? 'Yes' : 'No', run || 0, handTags(h).join(' · ') || 'Normal']);
  });
  return rows.map(r => r.map(q).join(',')).join('\r\n');
}
async function exportHistory() {
  if (!db.history.length) return toast(['No workouts to export yet']);
  const name = `the-deck-history-${new Date().toLocaleDateString('en-CA')}.csv`, blob = new Blob([historyCsv()], { type: 'text/csv' });
  // Phones: open the share sheet (Save to Files, email, etc.). Elsewhere: a normal download.
  try {
    const file = new File([blob], name, { type: 'text/csv' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'The Deck workout history' }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
// ---------- Help: send feedback (saved to the feedback table in Supabase; Caleb reads it in the Table Editor) ----------
async function sendFeedback(text) {
  text = String(text || '').trim();
  if (!text) return toast(['Write something first']);
  if (!signedIn || !window.Sync) return toast(['Sign in to send feedback']);
  const ok = await Sync.sendFeedback(text, `${navigator.userAgent}`.slice(0, 300));
  toast([ok ? 'Thanks! Feedback sent' : "Couldn't send. Check your connection and try again"]);
  return ok;
}

// ---------- login splash, sign in and sign up ----------
const Splash = {
  el: () => document.getElementById('intro'),
  show() { const el = Splash.el(); if (!el) return; el.classList.remove('leaving', 'signedin'); el.hidden = false; Splash.welcome(true); window.__splash.toSplash(true); },
  leave() { if (window.__splash) window.__splash.leave(); },
  formOpen() { const el = Splash.el(); return !!el && !el.hidden && !el.querySelector('.sheet-form').hidden; },
  // Swap what the bottom sheet holds: the sheet slides down, changes, and slides back up.
  async swap(fill, instant) {
    const el = Splash.el(), sheet = el.querySelector('.intro-sheet');
    const motion = !instant && !el.hidden && motionOn();
    if (motion) await sheet.animate([{ transform: 'none' }, { transform: 'translateY(105%)' }], { duration: 260, easing: 'cubic-bezier(.5,0,.8,.4)', fill: 'both' }).finished;
    fill(el); window.__splash.place();
    if (motion) await sheet.animate([{ transform: 'translateY(105%)' }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.2,.9,.3,1)', fill: 'both' }).finished;
    sheet.getAnimations().forEach(a => { if (!(a instanceof CSSAnimation)) a.cancel(); });
  },
  form(kind) {
    authStatus = '';
    return Splash.swap(el => { const f = el.querySelector('.sheet-form');
      f.innerHTML = kind === 'signin' ? signinForm() : signupForm(); f.hidden = false; el.querySelector('.sheet-welcome').hidden = true; });
  },
  welcome(instant) {
    const el = Splash.el(); if (!el || !Splash.formOpen() && !instant) return;
    return Splash.swap(el => { const f = el.querySelector('.sheet-form'); f.hidden = true; f.innerHTML = ''; el.querySelector('.sheet-welcome').hidden = false; }, instant);
  },
};
let authStatus = '', authEmail = '', authName = '';
function authBack() { return `<button class="back center-back" type="button" id="auth-back">‹ Back</button>`; }
const statusLine = () => `<p class="status" id="auth-status"${authStatus ? '' : ' hidden'}>${authStatus}</p>`;
function signinForm() {
  return `<h2>Sign In</h2>
    <form id="signin-form">
      <label class="lbl" for="si-email">Email</label><input class="email" id="si-email" type="email" name="email" autocomplete="email" placeholder="you@example.com" value="${esc(authEmail)}" required>
      <label class="lbl" for="si-pw">Password</label><input class="email" id="si-pw" type="password" name="password" autocomplete="current-password" minlength="6" required>
      <button class="btn primary big" type="submit">Sign In</button>
      <p class="note">Forgot your password? <button class="linkbtn" type="button" id="send-link">Email Me a Sign-In Link</button></p>
      ${statusLine()}
    </form>${authBack()}`;
}
function signupForm() {
  return `<h2>Sign Up</h2>
    <form id="signup-form">
      <label class="lbl" for="su-name">Username</label><input class="email" id="su-name" type="text" name="username" autocomplete="nickname" maxlength="20" placeholder="What should we call you?" value="${esc(authName)}" required>
      <label class="lbl" for="su-email">Email</label><input class="email" id="su-email" type="email" name="email" autocomplete="email" placeholder="you@example.com" value="${esc(authEmail)}" required>
      <label class="lbl" for="su-pw">Password</label><input class="email" id="su-pw" type="password" name="password" autocomplete="new-password" minlength="6" placeholder="6 or more characters" required>
      <label class="lbl" for="su-pw2">Confirm password</label><input class="email" id="su-pw2" type="password" name="password2" autocomplete="new-password" minlength="6" placeholder="Type it again" required>
      <button class="btn primary big" type="submit">Create Account</button>
      <p class="note">We'll email you a link to confirm your account.</p>
      ${statusLine()}
    </form>${authBack()}`;
}
// Update the message under the form in place, so what's been typed (passwords too) stays put.
function setAuthStatus(msg) {
  authStatus = msg; const st = document.getElementById('auth-status'); if (!st) return;
  st.innerHTML = msg; st.hidden = !msg; if (window.__splash) window.__splash.place();
}
// ---------- Splash to menu ("Gather & Turn"): the fan gathers into one card, turns over to the Art Deco back
// and settles into the Flip spot. Used by "Continue as guest" and when a signed-in person opens the app. ----------
async function gatherToMenu() {
  const intro = document.getElementById('intro');
  if (dealing || !intro || intro.hidden) { Splash.leave(); return; }
  dealing = true;
  const ease = 'cubic-bezier(.2,.8,.2,1)';
  const anim = (el, k, o) => el.animate(k, Object.assign({ easing: ease, fill: 'both' }, o)).finished;
  const P = (base, rect) => `translate(${rect.left - base.left}px,${rect.top - base.top}px) scale(${rect.width / base.width},${rect.height / base.height})`;
  const minis = [...intro.querySelectorAll('.intro-fan .mini')], words = [...intro.querySelectorAll('.intro-title,.intro-tag,.intro-liv')];
  const sheet = intro.querySelector('.intro-sheet');
  const fl = []; let deco;
  try {
    if (document.activeElement) document.activeElement.blur();   // put the keyboard away first
    render.view = null; render(); render.lock = true;
    const card = $app.querySelector('.flipcard');
    if (!card) {   // a game in progress opens on the play screen: just fade the intro away
      await anim(intro, [{ opacity: 1 }, { opacity: 0 }], { duration: 400 }); throw 0;
    }
    const r = card.getBoundingClientRect(), parts = [...$app.querySelectorAll('.menuhead,.menupair')];
    card.style.visibility = 'hidden'; parts.forEach(e => e.style.opacity = 0);
    if (intro.classList.contains('splash')) anim(sheet, [{ transform: 'none' }, { transform: 'translateY(105%)' }], { duration: 380, easing: 'cubic-bezier(.5,0,.8,.4)' });
    words.forEach(e => anim(e, [{ opacity: getComputedStyle(e).opacity }, { opacity: 0, transform: 'translateY(-10px)' }], { duration: 300 }));
    // Lift the five fan cards out as free cards at their exact spots, then let the felt behind them go.
    const fanEl = intro.querySelector('.intro-fan'), fan = fanEl.getBoundingClientRect(), k = fan.width / fanEl.offsetWidth;   // k: logo shrunk for a tall sheet
    const px = v => v.split(' ').map(x => parseFloat(x) * k + 'px').join(' ');
    minis.forEach(m => { const cs = getComputedStyle(m), f = m.cloneNode(true); f.classList.add('fly');
      Object.assign(f.style, { left: fan.left + m.offsetLeft * k + 'px', top: fan.top + m.offsetTop * k + 'px', width: m.offsetWidth * k + 'px', height: m.offsetHeight * k + 'px',
        padding: px(cs.padding), fontSize: px(cs.fontSize), borderRadius: px(cs.borderRadius), transform: cs.transform, transformOrigin: '50% 150%' });
      document.body.appendChild(f); m.style.visibility = 'hidden'; fl.push(f); });
    intro.style.background = 'transparent';
    await Promise.all(fl.map(f => anim(f, [{ transform: getComputedStyle(f).transform }, { transform: 'rotate(0deg)' }], { duration: 420, easing: 'cubic-bezier(.5,0,.3,1)' })));
    intro.hidden = true;
    // Keep the top card of the stack (the purple one) so the face you see is the one that turns.
    const c = fl[fl.length - 1], fr = c.getBoundingClientRect();
    fl.slice(0, -1).forEach(f => f.remove());
    c.style.transformOrigin = '50% 50%';
    await anim(c, [{ transform: 'none' }, { transform: 'scaleX(0.001)' }], { duration: 180, easing: 'cubic-bezier(.6,0,1,1)' }); c.remove();
    deco = document.createElement('div'); deco.className = 'flyer';
    Object.assign(deco.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', backgroundImage: `url(${MENU_BACK})`, transform: P(r, fr), zIndex: 60 });
    document.body.appendChild(deco);
    const cc = `translate(${r.width / 2}px,0)`, uc = `translate(${-r.width / 2}px,0)`;
    await deco.animate([{ transform: `${cc} scaleX(0.001) ${uc}` }, { transform: `${cc} scaleX(1) ${uc}` }], { duration: 180, easing: 'cubic-bezier(0,0,.4,1)', composite: 'add', fill: 'both' }).finished;
    await anim(deco, [{ transform: P(r, fr) }, { transform: P(r, r) }], { duration: 520, easing: 'cubic-bezier(.3,.7,.2,1)' });
    card.style.visibility = ''; deco.remove();
    await Promise.all(parts.map((e, i) => anim(e, [{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], { duration: 360, delay: i * 100 })));
  } catch (e) {}
  // Tidy up so the splash can be shown again later (after signing out).
  fl.forEach(f => f.remove()); if (deco) deco.remove();
  Splash.leave(); intro.style.background = ''; Splash.welcome(true);
  [intro, sheet, ...words, ...minis].forEach(e => { if (!e) return; e.style.visibility = ''; e.getAnimations().forEach(a => { if (!(a instanceof CSSAnimation)) a.cancel(); }); });
  $app.querySelectorAll('*').forEach(e => { e.style.opacity = ''; e.style.visibility = ''; e.getAnimations().forEach(a => a.cancel()); });
  render.lock = false; if (render.later) { render.later = false; render(); }
  dealing = false;
}
window.__gather = gatherToMenu;
// ---------- Menu <-> MyDeck ("Deal the Hand"): the menu slides off, the player card and recent hands are dealt in.
// Back sweeps them off to the right and slides the menu back in. ----------
async function dealToDeck() {
  if (dealing) return; dealing = true;
  const anim = (el, k, o) => el.animate(k, Object.assign({ easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }, o)).finished;
  const wait = ms => new Promise(r => setTimeout(r, ms)), W = innerWidth, flyers = [];
  try {
    await Promise.all([...$app.querySelectorAll('.menuhead,.flipcard,.menupair')].map((e, i) =>
      anim(e, [{ transform: 'none', opacity: 1 }, { transform: 'translateX(-110%)', opacity: 0 }], { duration: 300, delay: i * 50, easing: 'cubic-bezier(.5,0,.8,.4)' })));
    go('mydeck');
    const pc = $app.querySelector('.pcard'), hand = $app.querySelector('.hand'), cards = [...$app.querySelectorAll('.hcard')];
    const parts = [...$app.querySelectorAll('.top,.banner,.pc-hint,.sect,.hand,.onfelt,.panel,.tshelf,.tilepair,.tile2.wide')];
    parts.forEach(e => e.style.opacity = 0); pc.style.opacity = 0;
    const top = parts.shift(); anim(top, [{ opacity: 0, transform: 'translateY(-14px)' }, { opacity: 1, transform: 'none' }], { duration: 320 });
    await anim(pc, [{ opacity: 1, transform: `translate(${W}px,40px) rotate(18deg)` }, { opacity: 1, transform: 'none' }], { duration: 520, delay: 80, easing: 'cubic-bezier(.2,.8,.25,1)' });
    // Deal free-floating copies of the recent hands so nothing clips them on the way in.
    cards.forEach(c => { const r = c.getBoundingClientRect(), f = c.cloneNode(true); f.classList.add('flyhand');
      Object.assign(f.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', opacity: 0 });
      document.body.appendChild(f); flyers.push([f, r]); c.style.visibility = 'hidden'; });
    parts.forEach(e => { e.style.opacity = ''; e.getAnimations().forEach(a => a.cancel()); });
    parts.filter(e => e !== hand).forEach((e, i) => {
      // The baseline panel and tiles glide up from lower down, in step with the hands being dealt.
      const glide = e.matches('.panel,.tshelf,.tilepair,.tile2.wide');
      anim(e, [{ opacity: 0, transform: `translateY(${glide ? 70 : 16}px)` }, { opacity: 1, transform: 'none' }],
        glide ? { duration: 700, delay: 120 + i * 40, easing: 'cubic-bezier(.2,.7,.2,1)' } : { duration: 340, delay: i * 60 });
    });
    await Promise.all(flyers.map(([f, r], i) => wait(i * 110).then(() => {
      const c = `translate(${r.width / 2}px,${r.height / 2}px)`, u = `translate(${-r.width / 2}px,${-r.height / 2}px)`, o = { duration: 440, easing: 'cubic-bezier(.2,.8,.25,1)' };
      return Promise.all([anim(f, [{ opacity: 1, transform: `translate(${W - r.left + 20}px,30px)` }, { opacity: 1, transform: 'none' }], o),
        f.animate([{ transform: `${c} rotate(16deg) ${u}` }, { transform: `${c} rotate(0deg) ${u}` }], Object.assign({ composite: 'add', fill: 'both' }, o)).finished]);
    }).then(() => { cards[i].style.visibility = ''; f.remove(); })));
  } catch (e) { if (render.view !== 'mydeck') go('mydeck'); }
  flyers.forEach(([f]) => f.remove());
  $app.querySelectorAll('*').forEach(e => { e.style.opacity = ''; e.style.visibility = ''; e.getAnimations().forEach(a => a.cancel()); });
  dealing = false;
}
async function sweepToMenu() {
  if (dealing) return; dealing = true;
  const anim = (el, k, o) => el.animate(k, Object.assign({ easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }, o)).finished;
  const W = innerWidth, flyers = [], out = 'cubic-bezier(.5,0,.8,.4)';
  try {
    window.scrollTo(0, 0);
    const pc = $app.querySelector('.pcard'), hand = $app.querySelector('.hand');
    const parts = [...$app.querySelectorAll('.banner,.pc-hint,.sect,.onfelt,.panel,.tshelf,.tilepair,.tile2.wide')];
    if (hand) [...hand.children].forEach(c => { const r = c.getBoundingClientRect(), f = c.cloneNode(true); f.classList.add('flyhand');
      Object.assign(f.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
      document.body.appendChild(f); flyers.push([f, r]); });
    if (hand) hand.style.visibility = 'hidden';
    // The baseline panel and tiles glide back down as they fade (the reverse of how they came in); the rest just fades.
    parts.forEach(e => e.matches('.panel,.tshelf,.tilepair,.tile2.wide')
      ? anim(e, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(70px)' }], { duration: 460, easing: 'cubic-bezier(.6,0,.8,.3)' })
      : anim(e, [{ opacity: 1 }, { opacity: 0 }], { duration: 220 }));
    flyers.slice().reverse().forEach(([f, r], i) => {
      const c = `translate(${r.width / 2}px,${r.height / 2}px)`, u = `translate(${-r.width / 2}px,${-r.height / 2}px)`, o = { duration: 320, delay: i * 60, easing: out };
      anim(f, [{ transform: 'none' }, { transform: `translate(${W - r.left + 20}px,30px)` }], o).then(() => f.remove());   // gone once off screen
      f.animate([{ transform: `${c} rotate(0deg) ${u}` }, { transform: `${c} rotate(16deg) ${u}` }], Object.assign({ composite: 'add', fill: 'both' }, o));
    });
    if (pc) await anim(pc, [{ transform: 'none' }, { transform: `translate(${W}px,40px) rotate(18deg)` }], { duration: 380, delay: 150, easing: out });
    go('menu');
    await Promise.all([...$app.querySelectorAll('.menuhead,.flipcard,.menupair')].map((e, i) =>
      anim(e, [{ transform: 'translateX(-110%)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 380, delay: i * 60 })));
  } catch (e) { if (render.view !== 'menu') go('menu'); }
  flyers.forEach(([f]) => f.remove());
  $app.querySelectorAll('*').forEach(e => { e.style.opacity = ''; e.style.visibility = ''; e.getAnimations().forEach(a => a.cancel()); });
  dealing = false;
}
// ---------- Menu <-> Settings ("Gear Open"): the gear turns and the Settings tile opens up into the first panel.
// Back, the panel folds down into the tile and the gear turns back. ----------
function tileBox(r) { const d = document.createElement('div'); d.className = 'tilebox';
  Object.assign(d.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' }); document.body.appendChild(d); return d; }
const boxAt = r => ({ left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
async function gearOpen() {
  if (dealing) return; dealing = true;
  const anim = (el, k, o) => el.animate(k, Object.assign({ easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }, o)).finished;
  const wait = ms => new Promise(r => setTimeout(r, ms));
  let b;
  try {
    const tile = $app.querySelector('[data-go=settings]'), tr = tile.getBoundingClientRect(), gear = tile.querySelector('svg');
    if (gear) anim(gear, [{ transform: 'rotate(0)' }, { transform: 'rotate(120deg)' }], { duration: 420 });
    $app.querySelectorAll('.menuhead,.flipcard').forEach(e => anim(e, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(12px)' }], { duration: 260 }));
    [...tile.parentNode.children].forEach(c => { if (c !== tile) anim(c, [{ opacity: 1 }, { opacity: 0 }], { duration: 200 }); });
    await wait(300);
    b = tileBox(tr); go('settings');
    const parts = [...$app.querySelectorAll('.top,.panel,.cat')], first = $app.querySelector('.panel,.cat'), fr = first.getBoundingClientRect();
    parts.forEach(e => e.style.opacity = 0);
    await anim(b, [boxAt(tr), boxAt(fr)], { duration: 480, easing: 'cubic-bezier(.3,.7,.2,1)' });
    first.style.opacity = ''; b.remove();
    [...first.children].forEach((e, i) => anim(e, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: i * 35 }));
    await Promise.all(parts.filter(e => e !== first).map((e, i) =>
      anim(e, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: i * 80 })));
  } catch (e) { if (render.view !== 'settings') go('settings'); }
  if (b) b.remove();
  $app.querySelectorAll('*').forEach(e => { e.style.opacity = ''; e.style.visibility = ''; e.getAnimations().forEach(a => a.cancel()); });
  dealing = false;
}
async function gearClose() {
  if (dealing) return; dealing = true;
  const anim = (el, k, o) => el.animate(k, Object.assign({ easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }, o)).finished;
  let b;
  try {
    window.scrollTo(0, 0);
    const first = $app.querySelector('.panel,.cat'), fr = first.getBoundingClientRect();
    $app.querySelectorAll('.top,.panel,.cat').forEach(e => { if (e !== first) anim(e, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(12px)' }], { duration: 220 }); });
    await Promise.all([...first.children].map(e => anim(e, [{ opacity: 1 }, { opacity: 0 }], { duration: 180 })));
    b = tileBox(fr); first.style.opacity = 0;
    go('menu');
    const tile = $app.querySelector('[data-go=settings]'), tr = tile.getBoundingClientRect(), pair = $app.querySelector('.menupair');
    const others = [...$app.querySelectorAll('.menuhead,.flipcard')];
    others.forEach(e => e.style.opacity = 0); pair.style.opacity = 0;
    await anim(b, [boxAt(fr), boxAt(tr)], { duration: 440, easing: 'cubic-bezier(.4,0,.2,1)' });
    pair.style.opacity = ''; b.remove();
    [...pair.children].forEach(c => { if (c !== tile) anim(c, [{ opacity: 0 }, { opacity: 1 }], { duration: 260 }); });
    [...tile.children].forEach(c => { if (c.tagName.toLowerCase() !== 'svg') anim(c, [{ opacity: 0 }, { opacity: 1 }], { duration: 220 }); });
    const gear = tile.querySelector('svg'); if (gear) anim(gear, [{ transform: 'rotate(120deg)' }, { transform: 'rotate(0)' }], { duration: 420 });
    await Promise.all(others.map((e, i) => anim(e, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: i * 80 })));
  } catch (e) { if (render.view !== 'menu') go('menu'); }
  if (b) b.remove();
  $app.querySelectorAll('*').forEach(e => { e.style.opacity = ''; e.style.visibility = ''; e.getAnimations().forEach(a => a.cancel()); });
  dealing = false;
}
// ---------- MyDeck hand <-> its page ("Flip & Spread"): the hand lifts, turns over and spreads into the cards played.
// Back, the cards fan back in, turn face down, the hand turns back over and returns to its spot. ----------
function handFlyer(card, r) { const c = card.cloneNode(true); c.classList.add('flyhand');
  Object.assign(c.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', transformOrigin: '50% 50%', visibility: 'visible' });
  document.body.appendChild(c); return c; }
const MYDECK_PARTS = '.top,.banner,.pcard,.pc-hint,.sect,.hand,.onfelt,.panel,.tshelf,.tilepair,.tile2.wide';
// Where the fan's cards stack up when gathered (the unrotated card spot), and the move from a hand card to there.
const fanPile = f => { const r = f.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.bottom - 44, w: 62 }; };
const toPile = (r, p) => `translate(${p.x - (r.left + r.width / 2)}px,${p.y - (r.top + r.height / 2)}px) scale(${p.w / r.width})`;
async function handOpen(card) {
  if (dealing) return; dealing = true;
  const anim = (el, k, o) => el.animate(k, Object.assign({ easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }, o)).finished;
  const IN = 'cubic-bezier(.5,0,.8,.4)';
  let fl;
  try {
    render.handDate = card.dataset.date; render.handFrom = 'mydeck';
    const r = card.getBoundingClientRect(); fl = handFlyer(card, r); card.style.visibility = 'hidden';
    $app.querySelectorAll(MYDECK_PARTS).forEach(e => anim(e, [{ opacity: 1 }, { opacity: 0 }], { duration: 240 }));
    await anim(fl, [{ transform: 'none' }, { transform: 'translateY(-14px) scale(1.06)' }], { duration: 180 });
    go('hand');
    const parts = [...$app.querySelectorAll('.top,.hp-tiles,.panel,.hand-del')], f = $app.querySelector('.hp-fan');
    parts.forEach(e => e.style.opacity = 0);
    if (f) {
      const cs = [...f.children], tf = cs.map(c => c.style.transform); f.style.visibility = 'hidden';
      await anim(fl, [{ transform: 'translateY(-14px) scale(1.06)' }, { transform: `${toPile(r, fanPile(f))} rotateY(90deg)` }], { duration: 320, easing: IN });
      fl.remove(); f.style.visibility = '';
      anim(parts[0], [{ opacity: 0, transform: 'translateY(-10px)' }, { opacity: 1, transform: 'none' }], { duration: 300 });
      await Promise.all(cs.map((c, i) => anim(c, [{ transform: 'rotateY(-90deg)' }, { transform: 'rotate(0deg)', offset: .35 }, { transform: tf[i] }], { duration: 620, easing: 'cubic-bezier(.3,.8,.3,1)' })));
    } else fl.remove();
    await Promise.all(parts.slice(f ? 1 : 0).map((e, i) => anim(e, [{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }], { duration: 340, delay: i * 80 })));
  } catch (e) { if (render.view !== 'hand') go('hand'); }
  if (fl) fl.remove();
  $app.querySelectorAll('*').forEach(e => { e.style.opacity = ''; e.style.visibility = ''; e.getAnimations().forEach(a => a.cancel()); });
  centerFan(); dealing = false;
}
async function handClose() {
  if (dealing) return; dealing = true;
  const anim = (el, k, o) => el.animate(k, Object.assign({ easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }, o)).finished;
  let fl;
  try {
    window.scrollTo(0, 0);
    const f = $app.querySelector('.hp-fan'), parts = [...$app.querySelectorAll('.top,.hp-tiles,.panel,.hand-del')];
    parts.forEach(e => anim(e, [{ opacity: 1 }, { opacity: 0 }], { duration: 220 }));
    let pile = null;
    if (f) {
      const cs = [...f.children], tf = cs.map(c => c.style.transform);
      await Promise.all(cs.map((c, i) => anim(c, [{ transform: tf[i] }, { transform: 'rotate(0deg)' }], { duration: 440, easing: 'cubic-bezier(.5,0,.3,1)' })));   // fan back in
      await Promise.all(cs.map(c => anim(c, [{ transform: 'rotate(0deg) rotateY(0deg)' }, { transform: 'rotate(0deg) rotateY(90deg)' }], { duration: 220, easing: 'cubic-bezier(.5,0,.8,.4)' })));   // turn face down
      pile = fanPile(f);
    }
    const date = render.handDate; go('mydeck');
    const card = $app.querySelector(`.hcard[data-date="${CSS.escape(date || '')}"]`), dp = [...$app.querySelectorAll(MYDECK_PARTS)];
    if (card && pile) {
      const r = card.getBoundingClientRect(); dp.forEach(e => e.style.opacity = 0); card.style.visibility = 'hidden';
      const hand = $app.querySelector('.hand'); hand.style.opacity = '';
      // The rest of MyDeck rises back in, top to bottom, while the hand travels home (same pace as opening).
      [...hand.children].forEach(c => { if (c !== card) anim(c, [{ opacity: 0 }, { opacity: 1 }], { duration: 400, delay: 520 }); });
      dp.filter(e => e !== hand).forEach((e, i) => anim(e, [{ opacity: 0, transform: 'translateY(18px)' }, { opacity: 1, transform: 'none' }], { duration: 400, delay: 300 + i * 70 }));
      fl = handFlyer(card, r); const from = toPile(r, pile);
      await anim(fl, [{ transform: `${from} rotateY(90deg)` }, { transform: `${from} rotateY(0deg)` }], { duration: 300, easing: 'cubic-bezier(0,0,.4,1)' });   // the hand turns back over
      await anim(fl, [{ transform: from }, { transform: 'translateY(-14px) scale(1.06)' }], { duration: 640, easing: 'cubic-bezier(.3,.7,.2,1)' });   // goes home
      await anim(fl, [{ transform: 'translateY(-14px) scale(1.06)' }, { transform: 'none' }], { duration: 200 });   // and settles into its slot
    } else await Promise.all(dp.map(e => anim(e, [{ opacity: 0 }, { opacity: 1 }], { duration: 280 })));
  } catch (e) { if (render.view !== 'mydeck') go('mydeck'); }
  if (fl) fl.remove();
  $app.querySelectorAll('*').forEach(e => { e.style.opacity = ''; e.style.visibility = ''; e.getAnimations().forEach(a => a.cancel()); });
  dealing = false;
}
// ---------- Game modes <-> Shuffled: the mode's card back glides from its row into the big card on Shuffled.
// Cancel on Shuffled sends it back to its row. ----------
function cardFlyer(img) { const r = cardBox(img), c = document.createElement('img'); c.src = img.src; c.className = 'cardfly';
  Object.assign(c.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' }); document.body.appendChild(c); return c; }
// Card backs are 600x840, so sizes come from the width (an image that hasn't been drawn yet can measure 0 tall,
// which made the card shrink to a sliver on the way). The card lifts a little mid-flight.
const cardBox = el => { const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.width * 1.4 }; };
const flyKF = (r, t) => { const sx = t.width / r.width, dx = t.left - r.left, dy = t.top - r.top;
  return [{ transform: 'none' }, { transform: `translate(${dx / 2}px,${dy / 2 - 24}px) scale(${(1 + sx) / 2 * 1.06}) rotate(-4deg)`, offset: .5 }, { transform: `translate(${dx}px,${dy}px) scale(${sx})` }]; };
async function modeToSetup(row) {
  if (dealing) return; dealing = true;
  const anim = (el, k, o) => el.animate(k, Object.assign({ easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }, o)).finished;
  let fl, ghost;
  try {
    const img = row.querySelector('img'), r = cardBox(img);
    fl = cardFlyer(img); img.style.visibility = 'hidden';
    // Draw Shuffled right away so the card can start moving at once (on a phone the redraw takes a moment, which
    // left the card sitting still). A copy of the mode list fades out on top while the card flies.
    const ar = $app.getBoundingClientRect(); ghost = $app.cloneNode(true); ghost.removeAttribute('id'); ghost.classList.add('ghostapp');
    Object.assign(ghost.style, { position: 'fixed', left: ar.left + 'px', top: ar.top + 'px', width: ar.width + 'px', margin: 0, zIndex: 35, pointerEvents: 'none' });
    document.body.appendChild(ghost);
    go(row.dataset.go);
    anim(ghost, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(12px)' }], { duration: 260 }).then(() => ghost.remove(), () => ghost.remove());
    const target = $app.querySelector('.hlcard img'), parts = [...$app.children].filter(e => e.id !== 'modal');
    parts.forEach(e => e.style.opacity = 0);
    if (target) {
      const t = cardBox(target);
      await anim(fl, flyKF(r, t), { duration: 560, easing: 'cubic-bezier(.3,.7,.2,1)' });
      const hl = target.closest('.panel'); hl.style.opacity = '';
      [...hl.querySelectorAll('.hlside,.hlcard p')].forEach(x => anim(x, [{ opacity: 0 }, { opacity: 1 }], { duration: 260 }));
      anim(hl, [{ backgroundColor: 'rgba(0,0,0,0)', boxShadow: 'none' }, { backgroundColor: getComputedStyle(hl).backgroundColor }], { duration: 260 });
      fl.remove();
      await Promise.all(parts.filter(e => e !== hl).map((e, i) => anim(e, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: i * 60 })));
    } else { fl.remove(); await Promise.all(parts.map((e, i) => anim(e, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: i * 60 }))); }
  } catch (e) { if (render.view === 'flip') go(row.dataset.go); }
  if (fl) fl.remove(); if (ghost) ghost.remove();
  $app.querySelectorAll('*').forEach(e => { e.style.opacity = ''; e.style.visibility = ''; e.getAnimations().forEach(a => a.cancel()); });
  dealing = false;
}
async function setupToFlip(mode) {
  if (dealing) return; dealing = true;
  const anim = (el, k, o) => el.animate(k, Object.assign({ easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }, o)).finished;
  let fl;
  try {
    window.scrollTo(0, 0);
    const img = $app.querySelector('.hlcard img'), r = cardBox(img);
    fl = cardFlyer(img); img.style.visibility = 'hidden';
    await Promise.all([...$app.children].map(e => anim(e, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(12px)' }], { duration: 220 })));
    go('flip');
    const row = $app.querySelector(`.mode[data-go="${mode === 'deck' ? 'home' : mode}"]`), fp = [...$app.querySelectorAll('.top,.label,.mode')];
    if (!row) throw 0;
    const ri = row.querySelector('img'), t = cardBox(ri);
    fp.forEach(e => e.style.opacity = 0); ri.style.visibility = 'hidden';
    await anim(fl, flyKF(r, t), { duration: 540, easing: 'cubic-bezier(.4,0,.2,1)' });
    row.style.opacity = ''; ri.style.visibility = ''; fl.remove();
    [...row.children].filter(c => c !== ri).forEach(c => anim(c, [{ opacity: 0 }, { opacity: 1 }], { duration: 240 }));
    anim(row, [{ backgroundColor: 'rgba(0,0,0,0)', boxShadow: 'none' }, { backgroundColor: getComputedStyle(row).backgroundColor }], { duration: 240 });
    await Promise.all(fp.filter(e => e !== row).map((e, i) => anim(e, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: i * 70 })));
  } catch (e) { if (render.view !== 'flip') go('flip'); }
  if (fl) fl.remove();
  $app.querySelectorAll('*').forEach(e => { e.style.opacity = ''; e.style.visibility = ''; e.getAnimations().forEach(a => a.cancel()); });
  dealing = false;
}
// ---------- Back to the menu: the mode screen clears and the Flip card drops back in with a spin ----------
async function dropToMenu(leaving) {
  if (dealing) return; dealing = true;
  const anim = (el, k, o) => el.animate(k, Object.assign({ easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }, o)).finished;
  const P = (base, rect, dy = 0) => `translate(${rect.left - base.left}px,${rect.top - base.top + dy}px) scale(${rect.width / base.width},${rect.height / base.height})`;
  let deco;
  try {
    const rs = leaving || [...$app.querySelectorAll('.top,.label,.mode')];
    await Promise.all(rs.map((e, i) => anim(e, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(24px)' }], { duration: 260, delay: i * 40 })));
    go('menu');
    const card = $app.querySelector('.flipcard'), r = card.getBoundingClientRect(), parts = [...$app.querySelectorAll('.menuhead,.menupair')];
    card.style.visibility = 'hidden'; parts.forEach(e => e.style.opacity = 0);
    deco = document.createElement('div'); deco.className = 'flyer';
    Object.assign(deco.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', backgroundImage: `url(${MENU_BACK})` });
    document.body.appendChild(deco);
    const above = { left: r.left + r.width * .2, top: -r.height * 1.3, width: r.width, height: r.height };
    const c = `translate(${r.width / 2}px,${r.height / 2}px)`, uc = `translate(${-r.width / 2}px,${-r.height / 2}px)`;
    await Promise.all([
      anim(deco, [{ transform: P(r, above) }, { transform: P(r, r, 10), offset: .75 }, { transform: P(r, r, -4), offset: .88 }, { transform: P(r, r) }], { duration: 620, easing: 'cubic-bezier(.3,.6,.4,1)' }),
      deco.animate([{ transform: `${c} rotate(-160deg) ${uc}` }, { transform: `${c} rotate(0deg) ${uc}` }], { duration: 500, easing: 'cubic-bezier(.2,.7,.3,1)', composite: 'add', fill: 'both' }).finished]);
    card.style.visibility = ''; deco.remove();
    await Promise.all(parts.map((e, i) => anim(e, [{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], { duration: 340, delay: i * 90 })));
  } catch (e) { if (render.view !== 'menu') go('menu'); }
  if (deco) deco.remove();
  $app.querySelectorAll('*').forEach(e => { e.style.opacity = ''; e.style.visibility = ''; e.getAnimations().forEach(a => a.cancel()); });
  dealing = false;
}

document.addEventListener('click', e => {
  const id = e.target.closest('button') && e.target.closest('button').id;
  if (id === 'splash-in' || id === 'splash-up') Splash.form(id === 'splash-in' ? 'signin' : 'signup');
  else if (id === 'splash-guest') {
    if (!motionOn()) { Splash.leave(); render.view = null; render(); } else gatherToMenu();
  }
  else if (id === 'auth-back') Splash.welcome();
  else if (id === 'guest-signin') { Splash.show(); }
  else if (id === 'send-link') {
    const email = document.getElementById('si-email').value.trim();
    if (!email) return setAuthStatus('Type your email above first.');
    authEmail = email;
    if (window.Sync) Sync.sendLink(email);
  }
});
document.addEventListener('submit', e => {
  if (e.target.id !== 'signin-form' && e.target.id !== 'signup-form') return;
  e.preventDefault();
  const fd = new FormData(e.target);
  const email = String(fd.get('email')).trim(), pw = String(fd.get('password'));
  authEmail = email;
  if (e.target.id === 'signup-form') authName = String(fd.get('username') || '').trim().slice(0, 20);
  if (!window.Sync) return setAuthStatus("Can't reach the sign-in service. Check your connection and try again.");
  if (e.target.id === 'signin-form') Sync.signIn(email, pw);
  else if (pw !== String(fd.get('password2'))) setAuthStatus("The two passwords don't match.");
  else Sync.signUp(email, pw, authName);
});

// The Deck and The Classic go straight to the Shuffled screen. The Deck needs a baseline first; The Classic
// uses the curl weight from last time (changed on Shuffled). Old links to 'home'/'classic' land here too.
function classic() {
  if (!db.classicLb) db.classicLb = (currentBaseline() || {}).lb || 20;
  startSetup('classic');
}
function home() {
  if (!currentBaseline()) { render.baseFrom = 'flip'; render.view = 'baseline'; render.bt = null; return baseline(); }
  startSetup('deck');
}
function pyramid() {
  if (!db.classicLb) db.classicLb = (currentBaseline() || {}).lb || 20;
  startSetup('pyramid');
}

// Where the baseline test's Back and Save go: back where it was opened from. Only the test The Deck asks for
// before a first game ('flip') carries on into The Deck; Back from there returns to the mode list.
const BASE_BACK = { menu: 'menu', mydeck: 'mydeck', setup: 'setup', pyramid: 'setup', flip: 'flip' };
const BASE_SAVE = { menu: 'menu', mydeck: 'mydeck', setup: 'setup', pyramid: 'setup', flip: 'home' };
const baseBack = () => BASE_BACK[render.baseFrom] || 'menu';
// One card per suit to show how a new number changes the deck: [card index, unit].
const BT_PREVIEW = { U: 5, C: 3, L: 3, A: 2, G: 3 };
const BT_SHORT = { push: 'Push-Ups', sit: 'Sit-Ups', bridge: 'Bridges', curl: 'Curls', squat: 'Squats' };
const BT_MOVES = BASELINE_FIELDS.filter(f => f.key !== 'lb');
const btPrev = () => currentBaseline();
const btPreview = (suit, base) => { const [name, pct, unit] = SUITS[suit].cards[BT_PREVIEW[suit]]; return { name, n: BT_PREVIEW[suit] + 1, v: R(base, pct), u: unit === 'sec' ? 'sec' : 'reps' }; };
const btDelta = (d, cls = '') => d > 0 ? `<em class="bt-dl up${cls}">▲ +${d}</em>` : d < 0 ? `<em class="bt-dl dn${cls}">▼ ${d}</em>` : `<em class="bt-dl eq${cls}">= same</em>`;
// Best earlier number for a move (curls only count tests at the same weight).
const btBest = (key, lb) => Math.max(0, ...db.baselines.filter(b => key !== 'curl' || b.lb === lb).map(b => b[key] || 0));
function btFeedback(f, v) {
  const p = btPrev(), s = f.suit, pv = btPreview(s, v), cur = render.bt.vals;
  if (!(v >= 1)) return '<div class="bt-fb none">Enter your number to see how it compares.</div>';
  if (!p) return `<div class="bt-fb first">First test<small>Your ${pv.name} card (${pv.n}) will be ${pv.v} ${pv.u}.</small></div>`;
  const d = v - p[f.key], old = btPreview(s, p[f.key]), at = f.key === 'curl' ? ` @ ${showWt(p.lb)} ${unitName()}` : '';
  const wtUp = f.key === 'curl' && cur.lb > p.lb, wtDn = f.key === 'curl' && cur.lb < p.lb;
  const best = d > 0 && v > btBest(f.key, cur.lb) ? (f.key === 'curl' ? ` New best at ${showWt(cur.lb)} ${unitName()}.` : ' New best.') : '';
  const card = old.v === pv.v ? `Your ${pv.name} card stays at ${pv.v} ${pv.u}.` : `Your ${pv.name} card goes ${old.v} → ${pv.v} ${pv.u}.`;
  const note = wtUp ? ` Heavier weight than last time (${showWt(p.lb)} → ${showWt(cur.lb)} ${unitName()}).` : wtDn ? ` Lighter weight than last time (${showWt(p.lb)} → ${showWt(cur.lb)} ${unitName()}).` : '';
  const line = d > 0 ? `▲ +${d} since ${fmtDate(p.date)} (${p[f.key]}${at})` : d < 0 ? `▼ ${d} since ${fmtDate(p.date)} (${p[f.key]}${at})` : `= Same as ${fmtDate(p.date)} (${p[f.key]}${at})`;
  const sub = d < 0 && !wtUp ? ' Retests can dip. Your cards just follow along.' : '';
  return `<div class="bt-fb ${d > 0 ? 'up' : d < 0 ? 'dn' : 'eq'}">${line}<small>${best ? best.trim() + ' ' : ''}${card}${note}${sub}</small></div>`;
}
// Header for both the test and the report: small gold label, big title, date line.
function btHead(title) {
  const p = btPrev(), now = new Date().toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  return `<header class="top bt-head"><button class="back" data-go="${baseBack()}">‹ Back</button><div class="bt-eb">Baseline Test</div><h1>${title}</h1>
    <div class="bt-meta"><span>${now}</span><span>${p ? `Last test ${fmtDate(p.date)} · ${daysSince(p.date)} day${daysSince(p.date) === 1 ? '' : 's'}` : 'Your first test'}</span></div>`;
}
const btTitle = () => db.baselines.length ? `Week ${db.baselines.length + 1} Retest` : 'First Baseline';
function baseline() {
  const p = btPrev();
  if (!render.bt) { const v = {}; for (const f of BASELINE_FIELDS) v[f.key] = p ? p[f.key] : (f.key === 'lb' ? db.classicLb || 20 : ''); render.bt = { step: 0, vals: v, dir: 0 }; }
  const bt = render.bt, vals = bt.vals;
  if (bt.step >= BT_MOVES.length) return btReport();
  const f = BT_MOVES[bt.step], S = SUITS[f.suit];
  const row = BT_MOVES.map((m, i) => {
    const s = SUITS[m.suit];
    if (i === bt.step) return `<div class="bt-mc cur"><span style="color:${s.color}">${s.symbol}</span><b>NOW</b></div>`;
    if (i < bt.step) return `<button class="bt-mc up" data-btstep="${i}" aria-label="${m.label}"><span style="color:${s.color}">${s.symbol}</span><b>${vals[m.key]}</b>${p ? btDelta(vals[m.key] - p[m.key]) : '<em class="bt-dl eq">first</em>'}</button>`;
    return `<div class="bt-mc dn"></div>`;
  }).join('');
  const num = (k, mode) => `<div class="bt-stp${mode === 'w' ? ' w' : ''}"><button type="button" data-btadj="${k}:-1" aria-label="Less">−</button>
    <input type="number" inputmode="${mode === 'w' ? 'decimal' : 'numeric'}" step="any" min="${mode === 'w' ? 0.5 : 1}" max="999" data-btin="${k}" value="${mode === 'w' ? showWt(vals.lb) : vals[k]}">
    <button type="button" data-btadj="${k}:1" aria-label="More">+</button></div>`;
  const next = BT_MOVES[bt.step + 1];
  $app.innerHTML = `${btHead(btTitle())}<div class="bt-row">${row}</div></header>
    <section class="bt-card">
      <div class="bt-band" style="background:${S.color}"><span>${S.symbol} ${S.name}</span><span>Move ${bt.step + 1} of ${BT_MOVES.length}</span></div>
      <h2>${f.label.replace(/\b\w/g, c => c.toUpperCase())}</h2><p class="bt-cue">${f.hint}</p>
      ${f.key === 'curl' ? `<div class="bt-nums">${num('curl')}<span class="bt-at">@</span>${num('lb', 'w')}</div><div class="bt-lab"><span>reps</span><span>${unitName()}</span></div>`
        : `<div class="bt-nums">${num(f.key)}</div><div class="bt-lab"><span>reps</span></div>`}
      <div class="bt-fbw">${btFeedback(f, +vals[f.key])}</div>
    </section>
    <div class="bt-nav">${bt.step ? `<button class="btn ghost" id="bt-prev">‹ ${BT_SHORT[BT_MOVES[bt.step - 1].key]}</button>` : ''}
      <button class="btn primary" id="bt-next">${next ? `Next: ${BT_SHORT[next.key]} ›` : 'See Report ›'}</button></div>`;
  const card = $app.querySelector('.bt-card');
  if (bt.dir && motionOn()) card.animate([{ opacity: 0, transform: `translateX(${bt.dir * 40}px)` }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'cubic-bezier(.2,.9,.3,1)' });
  bt.dir = 0;
  const ok = () => +vals[f.key] >= 1 && (f.key !== 'curl' || +vals.lb > 0);
  const refresh = () => { $app.querySelector('.bt-fbw').innerHTML = btFeedback(f, +vals[f.key]); $app.querySelector('#bt-next').disabled = !ok(); };
  const setVal = (k, raw) => { if (k === 'lb') { const w = readWt(raw); if (w > 0) vals.lb = w; } else vals[k] = raw === '' ? '' : Math.max(1, Math.min(999, Math.round(+raw))); };
  $app.querySelectorAll('[data-btin]').forEach(inp => inp.oninput = () => { setVal(inp.dataset.btin, inp.value); refresh(); });
  $app.querySelectorAll('[data-btadj]').forEach(b => b.onclick = () => {
    const [k, d] = b.dataset.btadj.split(':'), inp = $app.querySelector(`[data-btin="${k}"]`);
    if (k === 'lb') { const step = unitName() === 'kg' ? 1 : 5; const v = Math.max(step, (+showWt(vals.lb) || 0) + step * d); inp.value = String(v); setVal('lb', v); }
    else { const v = Math.max(1, (+vals[k] || 0) + +d); vals[k] = v; inp.value = v; }
    refresh();
  });
  $app.querySelectorAll('[data-btstep]').forEach(b => b.onclick = () => { bt.dir = -1; bt.step = +b.dataset.btstep; render(); });
  const prev = $app.querySelector('#bt-prev'); if (prev) prev.onclick = () => { bt.dir = -1; bt.step--; render(); };
  $app.querySelector('#bt-next').onclick = () => { if (!ok()) return; bt.dir = 1; bt.step++; render(); };
  refresh();
}
// After the fifth move: how this test compares with the last one, and how the deck changes. Nothing is saved until Save.
function btReport() {
  const p = btPrev(), v = render.bt.vals;
  const ds = BT_MOVES.map(f => p ? v[f.key] - p[f.key] : 0);
  const mx = Math.max(...BT_MOVES.map(f => Math.max(v[f.key], p ? p[f.key] : 0))) * 1.12;
  const total = ds.reduce((a, b) => a + b, 0), upN = ds.filter(d => d > 0).length, bi = ds.indexOf(Math.max(...ds));
  const big = BT_MOVES[bi], sg = n => (n > 0 ? '+' : '') + n;
  const hl = p ? `<section class="panel"><div class="bt-hl"><div><b>${sg(total)} rep${Math.abs(total) === 1 ? '' : 's'}</b>total, all moves</div>
      <div>${ds[bi] > 0 ? `<b><i style="color:${SUITS[big.suit].color}">${SUITS[big.suit].symbol}</i> +${ds[bi]}</b>biggest gain` : '<b>None</b>no gains this time'}</div>
      <div><b>${upN} of ${BT_MOVES.length}</b>moves up</div></div></section>` : '';
  const bars = BT_MOVES.map((f, i) => { const s = SUITS[f.suit]; return `<button class="bt-br" data-btstep="${i}" aria-label="Edit ${f.label}"><span class="bt-sb" style="background:${s.color}">${s.symbol}</span>
      <span class="bt-tr"><span style="width:${v[f.key] / mx * 100}%;background:${s.color}"></span>${p ? `<i style="left:${p[f.key] / mx * 100}%"></i>` : ''}</span>
      <b>${v[f.key]}</b>${p ? btDelta(ds[i]) : '<em class="bt-dl eq">first</em>'}</button>`; }).join('');
  const deck = BT_MOVES.map(f => { const s = SUITS[f.suit], n = btPreview(f.suit, v[f.key]), o = p ? btPreview(f.suit, p[f.key]) : null;
    return `<div class="bt-imp"><span><i style="color:${s.color}">${s.symbol}</i> ${n.name} (${n.n})</span><b>${o && o.v !== n.v ? `${o.v} → ` : ''}${n.v} ${n.u}</b></div>`; }).join('');
  $app.innerHTML = `${btHead('Baseline Report')}</header>
    ${hl}
    <section class="panel"><h2>Move by Move</h2>${bars}
      <p class="muted small bt-key">Curls at ${showWt(v.lb)} ${unitName()}.${p ? ' Black tick = last test.' : ''} Tap a move to change it.</p></section>
    <section class="panel"><h2>Your Deck Next Game</h2>${deck}</section>
    <button class="btn primary big" id="bt-save">Save Baseline</button>
    <button class="btn ghost" id="bt-edit">Edit a Number</button>`;
  if (motionOn()) $app.querySelectorAll('.bt-tr > span').forEach((b, i) => b.animate([{ transform: 'scaleX(0)' }, { transform: 'none' }], { duration: 600, delay: 120 + i * 80, easing: 'cubic-bezier(.2,.9,.3,1)', fill: 'backwards' }));
  $app.querySelectorAll('[data-btstep]').forEach(b => b.onclick = () => { render.bt.dir = -1; render.bt.step = +b.dataset.btstep; render(); });
  $app.querySelector('#bt-edit').onclick = () => { render.bt.dir = -1; render.bt.step = BT_MOVES.length - 1; render(); };
  $app.querySelector('#bt-save').onclick = () => {
    const nb = { date: new Date().toISOString() };
    for (const f of BASELINE_FIELDS) nb[f.key] = f.key === 'lb' ? Math.max(0.5, v.lb) : Math.max(1, Math.round(+v[f.key]));
    db.baselines.push(nb); save(); render.bt = null;
    toast(['Baseline saved']); go(BASE_SAVE[render.baseFrom] || 'menu');
  };
}

// The Shuffled screen: this mode's highlights, quick settings (Normal + saved setups), optional Adjust settings, Begin.
// The deck is dealt when Begin is tapped, so changing settings here costs nothing.
function startSetup(mode) {
  if (mode === 'pyramid') render.pyr = pyrNorm(db.pyrLast || { deck: currentBaseline() ? 'deck' : 'classic' });
  render.mode = mode; render.ws = wsNorm(); render.fz = false; render.btc = 0; render.modOpen = false; render.wsFrom = null; render.wsOpen = false; render.wsSec = 'rest';
  go('setup');
}
function setup() {
  const mode = render.mode || 'deck', ws = render.ws = wsNorm(render.ws), st = modeStats(mode), open = render.wsOpen;
  // The Pyramid always uses every suit and builds its own climb, so suits and deck size don't apply.
  const pyr = mode === 'pyramid' ? (render.pyr = pyrNorm(render.pyr)) : null, lbm = pyr ? pyr.deck : mode;
  if (pyr) { ws.suits = WS_NORMAL.suits; ws.size = 'full'; ws.mix = 'each'; }
  const nCards = pyr ? pyrCount(pyr, render.fz, ws.wild) : deckCount(ws);
  const sc = suitCounts(ws.suits), slotsFull = ws.suits.length === SLOTS;   // suit slots must add up to 5 before Begin
  const defLb = lbm === 'classic' ? db.classicLb : (currentBaseline() || {}).lb;
  const from = render.wsFrom && wsSet(render.wsFrom);
  const custom = from ? !wsSame(ws, from.ws) : !wsSame(ws, WS_NORMAL);
  const chip = (id, name, on) => `<button class="${on ? 'on' : ''}" data-qs="${id}">${esc(name)}</button>`;
  const seg = (k, opts, cls = '') => `<div class="seg ${cls}">${opts.map(([v, l]) => `<button class="${ws[k] === v ? 'on' : ''}" data-ws="${k}" data-val="${v}">${l}</button>`).join('')}</div>`;
  const tog = (k, label, sub = '') => `<label class="switch"><span>${label}${sub ? `<small>${sub}</small>` : ''}</span><input type="checkbox" data-ws="${k}"${ws[k] ? ' checked' : ''}><i></i></label>`;
  const row = (label, inner, sub = '') => `<div class="wsrow"><b>${label}${sub ? ` <small>${sub}</small>` : ''}</b>${inner}</div>`;
  const sec = (k, title, sum, body) => `<button class="acc${render.wsSec === k ? ' open' : ''}" data-wsec="${k}"><span><b>${title}</b><small>${sum}</small></span><i>›</i></button>${render.wsSec === k ? `<div class="accbody">${body}</div>` : ''}`;
  const lbNow = ws.lb || defLb;
  const tags = wsTags(ws, lbm);
  const settingsPanel = `<section class="panel wspanel">
    ${render.btc ? sec('rest', 'Rest &amp; Timers', `Rest off (Beat the Clock) · auto-start ${ws.auto ? 'on' : 'off'}`,
      `<div class="lockbanner"><span class="lbic">${CLOCK_ICON}</span><span><b>Rest timer is off</b><small>Beat the Clock is on. Turn it off in Modifiers to use a rest timer.</small><button class="lblink" id="go-mods">Go to Modifiers ›</button></span></div>`
      + tog('auto', 'Auto-start timed cards', 'Planks, wall sits and holds start when the card flips'))
    : sec('rest', 'Rest &amp; Timers', `${ws.rest ? `Rest ${ws.rest}s${pyr ? ` between ${ws.restAt}` : ''}` : 'No rest'} · chime ${ws.chime ? 'on' : 'off'} · auto-start ${ws.auto ? 'on' : 'off'}`,
      row(pyr ? 'Rest timer' : 'Rest between cards', seg('rest', [[0, 'Off'], [15, '15s'], [30, '30s'], [45, '45s'], [60, '60s'], [90, '90s']], 'seg6'), 'tap to skip')
      + (pyr && ws.rest ? row('Rest between', seg('restAt', [['peaks', 'Peaks'], ['cards', 'Cards']]), 'cards includes between peaks') : '')
      + tog('chime', 'Chime when rest ends', ws.rest ? '' : 'Turn on a rest timer to use this')
      + tog('auto', 'Auto-start timed cards', 'Planks, wall sits and holds start when the card flips'))}
    ${pyr ? `<div class="wsline">${tog('wild', 'Burpees', 'Full-body finisher at the top of a random peak (or the monster peak)')}</div>` : sec('deck', 'Cards in Play', `${deckCount(ws)} cards · ${slotsFull ? (suitTags(ws.suits).join(' · ') || 'all 5 suits') : `${ws.suits.length} of ${SLOTS} slots`} · ${ws.wild ? (ws.mix === 'each' ? 'wildcards in' : MIX_NAME[ws.mix]) : 'wildcards out'}`,
      `<div class="wsrow"><b>Suits in play <small class="slots${slotsFull ? '' : ' bad'}">${ws.suits.length} of ${SLOTS} slots filled</small></b><div class="sfa">${Object.keys(SUITS).map(x => `<div class="sfa-r${sc[x] ? '' : ' out'}"><span class="sfa-s" style="color:${SUITS[x].color}">${SUITS[x].symbol}</span><span class="sfa-n">${SUIT_SHORT[x]}</span>
        <div class="wstep sm"><button data-wsuit="${x}" data-d="-1" aria-label="Fewer ${SUIT_SHORT[x]}"${sc[x] ? '' : ' disabled'}>−</button><b>${sc[x]}x</b><button data-wsuit="${x}" data-d="1" aria-label="More ${SUIT_SHORT[x]}"${slotsFull ? ' disabled' : ''}>+</button></div></div>`).join('')}</div></div>`
      + row('Deck size', seg('size', [['full', `Full ${deckCount(ws, 'full')}`], ['half', `Half ${deckCount(ws, 'half')}`], ['quick', `Quick ${deckCount(ws, 'quick')}`]], 'seg3'))
      + tog('wild', 'Wildcards', ws.wild ? 'Pick your mix of 2' : 'Finisher and Double Down')
      + (ws.wild ? `<div class="wmix">${[['each', 'W1', 'W2', '1 Each', 'Normal'], ['fin', 'W1', 'W1', '2× Finisher', 'more burpees'], ['dd', 'W2', 'W2', '2× Double Down', 'more doubles']].map(([v, a, b, t, sub]) =>
        `<button class="${ws.mix === v ? 'on' : ''}" data-ws="mix" data-val="${v}"><span class="wpr"><img src="cards/${a}.webp" alt=""><img src="cards/${b}.webp" alt=""></span>${t}<small>${sub}</small></button>`).join('')}</div>` : ''))}
    ${sec('challenge', 'Challenge', `${pctReps(ws.pct, lbm)} · ${ws.skips < 0 ? 'unlimited skips' : ws.skips === 0 ? 'no skips' : ws.skips + ' skips'}`,
      (pyr ? row('Deck', `<div class="seg"><button class="${pyr.deck === 'deck' ? 'on' : ''}" data-pyr="deck" data-val="deck">The Deck</button><button class="${pyr.deck === 'classic' ? 'on' : ''}" data-pyr="deck" data-val="classic">The Classic</button></div>
        <p class="muted small pyrnote">The Deck: 10 exercises per suit, reps from your baseline. The Classic: one move per suit, reps = card number.</p>`, 'sets how reps work') : '')
      + row('Rep intensity', seg('pct', PCTS.map(v => [v, pctTxt(v)]), 'seg4'), 'points scale too')
      + row('Skip limit', seg('skips', [[-1, 'Unlimited'], [3, '3'], [0, 'None']], 'seg3')))}
    ${tags.length ? `<p class="wstagnote">This hand will be tagged <b>${esc(tags.join(' · '))}</b> in your history.</p>` : ''}
    ${custom || from ? '<button class="wsreset" data-qs="normal">Back to Normal</button>' : ''}</section>`;
  // Modifiers: Fatigue and Beat the Clock. Switches for this workout only (not part of quick settings), folded up by default.
  const em = '<em>+PTS</em>', mul = btcMult(ws, lbm);
  const modSum = [render.fz ? 'Fatigue on' : '', render.btc ? `BtC ${BTC_NAME[render.btc]} · ${btcLimit(render.btc, ws, lbm, render.fz, pyr)} min` : ''].filter(Boolean).join(' · ') || 'Fatigue and Beat the Clock are off';
  const modsPanel = `<section class="panel mods"><button class="acc${render.modOpen ? ' open' : ''}" id="mods-acc"><span><b class="ttl">Modifiers</b><small class="ttlsub">${modSum}</small></span><i>›</i></button>
    ${render.modOpen ? `<label class="switch"><span><b>Fatigue ${em}</b><small>${pyr ? 'Do the top card of every peak twice' : `Every 5 cards: ${mode === 'classic' ? '+1 rep' : 'reps +10%'} and +1 point per card`}</small></span><input type="checkbox" data-fz="1"${render.fz ? ' checked' : ''}><i></i></label>
    <label class="switch"><span><b>Beat the Clock ${em}</b><small>${pyr ? 'Finish the climb' : 'Clear the deck'} before time runs out. Rest timer is off.</small></span><input type="checkbox" data-btc="1"${render.btc ? ' checked' : ''}><i></i></label>
    ${render.btc ? `<div class="seg seg3">${[15, 30, 45].map(m => `<button class="${render.btc === m ? 'on' : ''}" data-btcmin="${m}">${BTC_NAME[m]}<small>${btcLimit(m, ws, lbm, render.fz, pyr)} min</small></button>`).join('')}</div>
    ${(() => { const lim = btcLimit(render.btc, ws, lbm, render.fz, pyr), why = [ws.pct !== 100 ? pctReps(ws.pct, lbm) : '', render.fz ? 'Fatigue' : ''].filter(Boolean);
      return lim === render.btc ? '' : `<p class="btcnote">Time limit: <b>${lim} min</b> · ${BTC_NAME[render.btc]} ${render.btc} min${why.map(x => ` ${ws.pct < 100 && x !== 'Fatigue' ? '−' : '+'} ${x}`).join('')}</p>`; })()}
    <p class="btcnote">Each full minute left: <b>+${BTC_RATE[render.btc]} pt${BTC_RATE[render.btc] === 1 ? '' : 's'}</b>${mul.parts.length ? ` × ${mul.parts.join(' × ')}` : ''}</p>` : ''}` : ''}</section>`;
  const pseg = (k, opts, cls = '') => `<div class="seg ${cls}">${opts.map(([v, l]) => `<button class="${pyr[k] === v ? 'on' : ''}" data-pyr="${k}" data-val="${v}">${l}</button>`).join('')}</div>`;
  const nPk = pyr && (pyr.kind === 'monster' ? 1 : pyr.peaks), perPk = pyr && (pyr.kind === 'monster' ? 95 : 2 * pyr.size - 1) + (render.fz ? (pyr.kind === 'monster' ? 5 : 1) : 0);
  const prevPyr = pyr && (() => { const plan = { kind: pyr.kind, size: pyr.kind === 'monster' ? 10 : pyr.size };   // a preview: steps only, no burpees (they're a surprise)
    const peaks = Array.from({ length: nPk }, (_, i) => ({ suit: pyr.kind === 'suited' ? pyr.suits[i] : null, cols: pyrSteps(plan.size, false), cs: pyrSteps(plan.size, false).map((_, j) => PYR_SUITS[(i * 2 + j * 3) % 5]), sk: [] }));
    if (pyr.kind === 'monster' && ws.wild) peaks[0].cols.splice(10, 0, 'F');
    return peaks.map(pk => `<div class="pk">${pkBars(plan, pk, nPk > 3 ? 40 : 56, { flame: pyr.kind === 'monster' })}</div>`).join(''); })();
  const pyrSum = pyr && (pyr.kind === 'monster'
    ? (render.fz ? `Fatigue on: all five 10s twice${ws.wild ? ', burpees in between' : ''}` : ws.wild ? 'burpees at the top before you head down' : 'no burpees')
    : `${nPk} peak${nPk === 1 ? '' : 's'} of ${perPk} · ${ws.wild ? `burpees at the top of ${nPk === 1 ? 'the peak' : 'a random peak'}` : 'no burpees'}`);
  const buildPanel = pyr ? `<section class="panel pyrbuild"><b class="ttl">Build Your Pyramid</b>
    ${pseg('kind', [['suited', 'Suited'], ['mixed', 'Mixed'], ['monster', 'Monster']], 'seg3')}
    ${pyr.kind !== 'monster' ? row('Peaks', pseg('peaks', [1, 2, 3, 4, 5].map(n => [n, n]), 'seg5')) : ''}
    ${pyr.kind === 'suited' ? Array.from({ length: pyr.peaks }, (_, i) => `<div class="pkrow"><b>Peak ${i + 1}</b><div class="wchips">${PYR_SUITS.map(x => `<button class="${pyr.suits[i] === x ? 'on' : ''}" style="color:${SUITS[x].color}" data-pyrsuit="${i}" data-val="${x}">${SUITS[x].symbol}<small>${SUIT_SHORT[x]}</small></button>`).join('')}</div></div>`).join('') : ''}
    ${pyr.kind === 'mixed' ? '<p class="muted small pyrnote">Every step draws a card from a random suit.</p>' : ''}
    ${pyr.kind === 'monster' ? '<p class="muted small pyrnote">One peak of 10. Every step is that level from all five suits, shuffled. Burpees at the top before you head down.</p>' : ''}
    ${pyr.kind !== 'monster' ? row('Peak size', pseg('size', [7, 8, 9, 10].map(n => [n, n]), ''), 'same for every peak') : ''}
    <div class="pyrprev${pyr.kind === 'monster' ? ' mon' : ''}">${prevPyr}</div>
    <p class="pyrsum"><b>${nCards} cards</b> · ${pyrSum}</p>
    <div class="pyrdeck"><span>Deck: <b>${pyr.deck === 'classic' ? 'The Classic' : 'The Deck'}</b> <small>(${pyr.deck === 'classic' ? 'reps = card number' : 'baseline reps'})</small></span><button class="lblink" id="pyr-deck">Change ›</button></div></section>` : '';
  const qsum = pyr ? [pyrName(pyr), ws.wild ? 'burpees on' : 'no burpees', ws.rest ? `rest ${ws.rest}s between ${ws.restAt}` : 'no rest timer'].concat(ws.pct !== 100 ? [pctReps(ws.pct, lbm)] : [],
    [ws.skips < 0 ? 'unlimited skips' : ws.skips === 0 ? 'no skips' : `${ws.skips} skips`], ws.lb ? [`${showWt(ws.lb)} ${unitName()}`] : []).join(' · ') : wsSummary(ws);
  $app.innerHTML = `
    <header class="top shead"><div><small>${MODES[mode].name}</small><h1>Shuffled</h1><p>${pyr ? 'Climb to the peak.' : 'Cut the deck. Begin.'}</p></div>
      <div class="scol"><div class="sfan" id="sfan" aria-hidden="true"><span style="color:${SUITS.U.color}">${SUITS.U.symbol}</span><span style="color:${SUITS.A.color}">${SUITS.A.symbol}</span><span style="color:${SUITS.G.color}">${SUITS.G.symbol}</span></div>
      <button class="rulesbtn" id="rules">${RULES_ICON}Rules</button></div></header>
    ${mode === 'deck' && pref().reminder && retestDue() ? `<button class="duebar" data-go="baseline"><span>Your baseline is ${daysSince(currentBaseline().date)} days old.</span><b>Retest ›</b></button>` : ''}
    <section class="panel hlwrap"><div class="hlcard"><img src="${backOf(mode, { fz: render.fz, btc: render.btc, ws, pyr })}" alt="Card back"><p class="muted small">${nCards} cards ready</p></div>
      <div class="hlside"><div class="wslbl">Your ${{ classic: 'Classic', pyramid: 'Pyramid' }[mode] || 'Deck'} stats</div><div class="hlgrid">
        ${pyr ? `<div><small>Best score</small><b>${n0(st.best)}</b></div><div><small>Best peak</small><b>${st.peak}</b></div>
        <div><small>Peaks climbed</small><b>${st.climbed}</b></div><div><small>Times played</small><b>${st.played}</b></div>`
        : `<div><small>Best score</small><b>${n0(st.best)}</b></div><div><small>Best combo</small><b>${st.combo}</b></div>
        <div><small>Clean decks</small><b>${st.clean}</b></div><div><small>Times played</small><b>${st.played}</b></div>`}</div></div></section>
    ${buildPanel}
    ${modsPanel}
    <section class="panel"><b class="ttl">Quick Settings</b>
      <div class="qs">${chip('normal', 'Normal', !from && !custom)}${wsSets().map(x => chip(x.id, x.name, from && from.id === x.id && !custom)).join('')}${custom ? '<button class="on cus" data-qs="custom">Custom</button>' : ''}</div>
      ${open ? '' : `<p class="muted small qsum">${esc(qsum)}</p>`}
      ${wsSets().length && !open ? '<p class="muted small qhint">Press and hold a saved setup to rename or delete it.</p>' : ''}
      <div class="wtrow"><span><i style="color:${SUITS.A.color}">${SUITS.A.symbol}</i> Curl weight</span>
        <div class="wstep sm"><button data-wstep="-1" aria-label="Lighter">−</button><b>${showWt(lbNow || 0)} ${unitName()}</b><button data-wstep="1" aria-label="Heavier">+</button></div></div></section>
    ${open ? settingsPanel : `<button class="panel adjust" id="ws-open"><span><b>Advanced Settings</b><small>${pyr ? 'Rest timer, burpees, deck, reps and more' : 'Rest timer, suits, deck size, reps and more'}</small></span><i>›</i></button>`}
    ${slotsFull ? '' : `<p class="begnote">Fill all ${SLOTS} suit slots to begin</p>`}
    <button class="btn primary big${slotsFull ? '' : ' dis'}" id="begin">Begin</button>
    <button class="btn ghost" id="cancel">Cancel</button>
    <div id="modal"></div>`;
  document.getElementById('begin').onclick = () => {
    if (!slotsFull) { toast([`Fill all ${SLOTS} suit slots to begin`]); render.wsOpen = true; render.wsSec = 'deck'; return refreshSetup(); }
    if (pyr && pyr.deck === 'deck' && !currentBaseline()) { render.baseFrom = 'pyramid'; toast(['Take your baseline test first. The Deck needs it for reps.']); return go('baseline'); }
    if (pyr) db.pyrLast = pyr;
    db.game = newGame(mode, db.classicLb, render.ws, render.wsFrom, render.fz, render.btc, pyr); db.game.flipped = true; save();
    Sfx.play('shuffle');
    if (motionOn()) return cutToPlay(mode);
    play.delay = 0.7; go('play');
  };
  document.getElementById('cancel').onclick = () => { if (dealing) return; motionOn() ? setupToFlip(mode) : go('flip'); };
  const o = document.getElementById('ws-open'); if (o) o.onclick = () => { render.wsOpen = true; refreshSetup(); };
  document.getElementById('rules').onclick = () => showRules(mode);
  document.getElementById('mods-acc').onclick = () => { render.modOpen = !render.modOpen; refreshSetup(); };
  const pd = document.getElementById('pyr-deck');
  if (pd) pd.onclick = () => { render.wsOpen = true; render.wsSec = 'challenge'; setup(); const el = $app.querySelector('.wspanel'); if (el) el.scrollIntoView({ block: 'start', behavior: motionOn() ? 'smooth' : 'auto' }); };
  document.getElementById('sfan').onclick = () => cardTrick(mode);
  const gm = document.getElementById('go-mods');
  if (gm) gm.onclick = () => { render.modOpen = true; setup(); const el = $app.querySelector('.mods'); if (el) el.scrollIntoView({ block: 'start', behavior: motionOn() ? 'smooth' : 'auto' }); };
  wireQsHold();
  if (!db.rulesSeen && !document.querySelector('.coach')) setTimeout(rulesCoach, motionOn() ? 1300 : 50);
}
// Tap the little fanned cards on the Shuffled screen for a card trick: a shuffle, a fan and snap, or a flip to this
// mode's card back. Picked at random, never the same one twice in a row.
const FAN_AT = [[-18, -16], [0, 0], [18, 16]];
const sfanT = (i, dx = 0, dy = 0, dr = 0, extra = '') => `translateX(${FAN_AT[i][0] + dx}px) translateY(${dy}px) rotate(${FAN_AT[i][1] + dr}deg)${extra}`;
async function cardTrick(mode) {
  const fan = document.getElementById('sfan');
  if (!fan || cardTrick.busy || !motionOn()) return;
  cardTrick.busy = true;
  const cs = [...fan.children], pick = [0, 1, 2].filter(k => k !== cardTrick.last), t = pick[Math.floor(Math.random() * pick.length)];
  cardTrick.last = t;
  const run = (el, k, o) => el.animate(k, Object.assign({ easing: 'cubic-bezier(.3,.7,.3,1)' }, o)).finished;
  try {
    if (t === 0) {   // shuffle: the outside cards swap through the middle while the middle one pops up, twice
      Sfx.play('shuffle');
      await Promise.all([
        run(cs[0], [{ transform: sfanT(0) }, { transform: sfanT(0, 36, -6, 32), offset: .25 }, { transform: sfanT(0) , offset: .5 }, { transform: sfanT(0, 36, -6, 32), offset: .75 }, { transform: sfanT(0) }], { duration: 760 }),
        run(cs[2], [{ transform: sfanT(2) }, { transform: sfanT(2, -36, -6, -32), offset: .25 }, { transform: sfanT(2), offset: .5 }, { transform: sfanT(2, -36, -6, -32), offset: .75 }, { transform: sfanT(2) }], { duration: 760 }),
        run(cs[1], [{ transform: sfanT(1) }, { transform: sfanT(1, 0, -16), offset: .25 }, { transform: sfanT(1), offset: .5 }, { transform: sfanT(1, 0, -16), offset: .75 }, { transform: sfanT(1) }], { duration: 760 })]);
    } else if (t === 1) {   // fan and snap: spread wide, wobble, snap shut
      Sfx.play('flip');
      await Promise.all(cs.map((c, i) => run(c, [{ transform: sfanT(i) }, { transform: sfanT(i, (i - 1) * 22, i === 1 ? -10 : 0, (i - 1) * 22), offset: .35 },
        { transform: sfanT(i, (i - 1) * 18, i === 1 ? -8 : 0, (i - 1) * 16 + 6), offset: .5 }, { transform: sfanT(i, (i - 1) * 22, i === 1 ? -10 : 0, (i - 1) * 22 - 6), offset: .65 },
        { transform: sfanT(i, -(i - 1) * 4, 0, -(i - 1) * 4), offset: .88 }, { transform: sfanT(i) }], { duration: 900 })));
    } else {   // flip: each card turns over to show this mode's back, then turns back
      const back = backOf(mode, { ws: render.ws, fz: render.fz, btc: render.btc, pyr: render.pyr });
      await Promise.all(cs.map(async (c, i) => {
        await new Promise(r => setTimeout(r, i * 110));
        Sfx.play('flip');
        await run(c, [{ transform: sfanT(i, 0, 0, 0, ' rotateY(0deg)') }, { transform: sfanT(i, 0, -6, 0, ' rotateY(90deg)') }], { duration: 160, easing: 'ease-in' });
        c.classList.add('bk'); c.style.backgroundImage = `url("${back}")`;
        await run(c, [{ transform: sfanT(i, 0, -6, 0, ' rotateY(-90deg)') }, { transform: sfanT(i, 0, 0, 0, ' rotateY(0deg)') }], { duration: 160, easing: 'ease-out' });
        await new Promise(r => setTimeout(r, 650 - i * 110));
        await run(c, [{ transform: sfanT(i, 0, 0, 0, ' rotateY(0deg)') }, { transform: sfanT(i, 0, -6, 0, ' rotateY(90deg)') }], { duration: 160, easing: 'ease-in' });
        c.classList.remove('bk'); c.style.backgroundImage = '';
        await run(c, [{ transform: sfanT(i, 0, -6, 0, ' rotateY(-90deg)') }, { transform: sfanT(i, 0, 0, 0, ' rotateY(0deg)') }], { duration: 160, easing: 'ease-out' });
      }));
    }
  } catch (e) {}
  cs.forEach(c => { c.classList.remove('bk'); c.style.backgroundImage = ''; });
  cardTrick.busy = false;
}
const RULES_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5M19 19v2H6"/></svg>';
// The Rules sheet: the mode's fixed rules summary, one suit symbol per line.
function showRules(mode) {
  const m = document.getElementById('modal'); if (!m) return;
  const marks = Object.keys(SUITS);
  m.innerHTML = `<div class="modal" id="rules-bg"><div class="sheet rules"><span class="rk">Rules</span><h2>${MODES[mode].name}</h2>
    <ul>${RULES[mode].map((t, i, a) => `<li>${mode === 'pyramid' && i === a.length - 1 ? `<span>${STAR_SVG(20)}</span>` : `<span style="color:${SUITS[marks[i % marks.length]].color}">${SUITS[marks[i % marks.length]].symbol}</span>`}${esc(t)}</li>`).join('')}</ul>
    <button class="btn primary" id="rules-ok">Got It</button></div></div>`;
  const close = () => { m.innerHTML = ''; };
  document.getElementById('rules-ok').onclick = close;
  document.getElementById('rules-bg').onclick = e => { if (e.target.id === 'rules-bg') close(); };
}
// First time ever on the Shuffled screen: dim everything, ring the Rules button and point an arrow at it. Never shown again.
function rulesCoach() {
  const b = document.getElementById('rules');
  if (render.view !== 'setup' || !b || db.rulesSeen || document.querySelector('.coach')) return;
  window.scrollTo(0, 0);
  const r = b.getBoundingClientRect(), pad = 7, W = window.innerWidth;
  const ring = { l: r.left - pad, t: r.top - pad, w: r.width + pad * 2, h: r.height + pad * 2 };
  const tipTop = ring.t + ring.h + 90;
  // Arrow: a gentle curve from the top of the tip box up to just under the ring. The head follows the curve's final direction.
  const x2 = r.left + r.width / 2, y2 = ring.t + ring.h + 8, x1 = W / 2 + (x2 - W / 2) * 0.35, y1 = tipTop - 6;
  const cx = (x1 + x2) / 2 - 30, cy = (y1 + y2) / 2, ang = Math.atan2(y2 - cy, x2 - cx), L = 13;
  const wing = s => `${(x2 - L * Math.cos(ang + s)).toFixed(1)},${(y2 - L * Math.sin(ang + s)).toFixed(1)}`;
  document.body.insertAdjacentHTML('beforeend', `<div class="coach" role="dialog" aria-label="Rules tip">
    <div class="ring" style="left:${ring.l}px;top:${ring.t}px;width:${ring.w}px;height:${ring.h}px"></div>
    <svg class="arrow" width="${W}" height="${tipTop}" aria-hidden="true"><path d="M${x1},${y1} Q${cx},${cy} ${x2},${y2}" class="shaft"/>
      <polyline points="${wing(0.5)} ${x2},${y2} ${wing(-0.5)}"/></svg>
    <div class="tip" style="top:${tipTop}px"><h3>Every Mode Has Rules</h3><p>Tap <b>Rules</b> any time to see how this mode is played and scored.</p>
      <button class="btn primary" id="coach-ok">Got It</button></div></div>`);
  document.getElementById('coach-ok').onclick = () => { db.rulesSeen = true; save(); document.querySelector('.coach').remove(); };
}
// Redraw the Shuffled screen without jumping back to the top.
function refreshSetup() { const y = window.scrollY; setup(); window.scrollTo(0, y); }
function setupClick(e) {
  const q = e.target.closest('[data-qs]');
  if (q) {
    if (wireQsHold.fired) { wireQsHold.fired = false; return true; }
    const id = q.dataset.qs;
    if (id === 'normal') { render.ws = wsNorm(); render.wsFrom = null; }
    else if (id !== 'custom' && wsSet(id)) { render.ws = wsNorm(wsSet(id).ws); if (pctOld(render.ws.pct)) render.ws.pct = render.ws.pct === 75 ? 50 : 150; /* a setup saved before 4 slots */ render.wsFrom = id; }
    refreshSetup(); return true;
  }
  const a = e.target.closest('[data-wsec]');
  if (a) { render.wsSec = render.wsSec === a.dataset.wsec ? '' : a.dataset.wsec; refreshSetup(); return true; }
  const b = e.target.closest('button[data-ws]');
  if (b) { const k = b.dataset.ws, v = b.dataset.val; render.ws[k] = typeof WS_NORMAL[k] === 'number' ? +v : v; refreshSetup(); return true; }
  const su = e.target.closest('[data-wsuit]');
  if (su) {
    const x = su.dataset.wsuit, c = suitCounts(render.ws.suits);
    c[x] = Math.max(0, Math.min(SLOTS - (render.ws.suits.length - c[x]), c[x] + +su.dataset.d));
    render.ws.suits = suitsOf(c);
    refreshSetup(); return true;
  }
  const py = e.target.closest('[data-pyr]');
  if (py) { const k = py.dataset.pyr, v = py.dataset.val; render.pyr[k] = ['peaks', 'size'].includes(k) ? +v : v; refreshSetup(); return true; }
  const ps = e.target.closest('[data-pyrsuit]');
  if (ps) { render.pyr.suits[+ps.dataset.pyrsuit] = ps.dataset.val; refreshSetup(); return true; }
  const bm = e.target.closest('[data-btcmin]');
  if (bm) { render.btc = +bm.dataset.btcmin; refreshSetup(); return true; }
  const w = e.target.closest('[data-wstep]');
  if (w) {
    const lbm = render.mode === 'pyramid' ? render.pyr.deck : render.mode;
    const def = lbm === 'classic' ? db.classicLb : (currentBaseline() || {}).lb;
    const step = unitName() === 'kg' ? 1 : 2.5, cur = +showWt(render.ws.lb || def || 0);
    const lb = Math.max(1, readWt(Math.max(step, cur + step * +w.dataset.wstep)));
    if (lbm === 'classic') { db.classicLb = lb; render.ws.lb = null; save(); }   // The Classic remembers its weight
    else render.ws.lb = Math.abs(lb - def) < 0.3 ? null : lb;
    refreshSetup(); return true;
  }
  return false;
}
document.addEventListener('change', e => {
  // Fatigue is a modifier on top of the settings: it isn't part of quick settings and resets to off each workout.
  const f = e.target.closest('input[data-fz]'); if (f && render.view === 'setup') { render.fz = f.checked; refreshSetup(); return; }
  // Beat the Clock works the same way; turning it on starts at 15 minutes.
  const t = e.target.closest('input[data-btc]'); if (t && render.view === 'setup') { render.btc = t.checked ? 15 : 0; refreshSetup(); return; }
  const i = e.target.closest('input[data-ws]'); if (!i || render.view !== 'setup') return;
  render.ws[i.dataset.ws] = i.checked; refreshSetup();
});
// Press and hold a saved setup's chip to rename or delete it.
function wireQsHold() {
  $app.querySelectorAll('.qs [data-qs^="ws"]').forEach(b => {
    let t = null;
    const stop = () => { clearTimeout(t); t = null; };
    b.addEventListener('pointerdown', () => { wireQsHold.fired = false; t = setTimeout(() => { wireQsHold.fired = true; wsManage(b.dataset.qs); }, 550); });
    ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, stop));
    b.addEventListener('contextmenu', e => e.preventDefault());
  });
}
// Sheet for one saved setup: rename it or delete it. Used from the Shuffled screen and Settings > Workout.
function wsManage(id, confirmDel) {
  const x = wsSet(id), m = document.getElementById('modal'); if (!x || !m) return;
  m.innerHTML = `<div class="modal"><div class="sheet">
    ${confirmDel ? `<h2>Delete "${esc(x.name)}"?</h2><p class="muted small">It comes off your quick settings. Workouts you already played with it stay in your history.</p>
      <button class="btn danger" id="wsm-del2">Yes, Delete It</button><button class="btn ghost" id="wsm-close">Cancel</button>`
    : `<h2>${esc(x.name)}</h2><p class="muted small">${esc(wsSummary(x.ws))}</p>
      <form id="wsm-form"><label class="field"><span>Name</span><input class="email" name="n" maxlength="24" value="${esc(x.name)}" required></label>
      <button class="btn primary" type="submit">Save Name</button></form>
      <button class="btn danger" id="wsm-del">Delete</button><button class="btn ghost" id="wsm-close">Close</button>`}</div></div>`;
  const close = () => { m.innerHTML = ''; };
  m.querySelector('#wsm-close').onclick = close;
  m.querySelector('.modal').onclick = e => { if (e.target.classList.contains('modal')) close(); };
  if (confirmDel) m.querySelector('#wsm-del2').onclick = () => {
    deleteWsSet(id); if (render.wsFrom === id) render.wsFrom = null; close(); toast([`Deleted ${x.name}`]); render.view === 'setup' ? refreshSetup() : render();
  };
  else {
    m.querySelector('#wsm-del').onclick = () => wsManage(id, true);
    m.querySelector('#wsm-form').onsubmit = e => {
      e.preventDefault(); const n = e.target.n.value.trim().slice(0, 24); if (!n) return;
      saveWsSet(n, null, id); close(); toast(['Renamed']); render.view === 'setup' ? refreshSetup() : render();
    };
  }
}

// The line under the reps stays between the two corner numbers. If its top line can't fit on one line, it
// drops to a slightly smaller size (still readable mid-set).
function fitSub(el) {
  const m = el && el.querySelector('.m'); if (!m) return;
  el.classList.remove('tight');
  if (m.getClientRects().length > 1) el.classList.add('tight');
}

function play() {
  const g = db.game;
  if (!g) return go('menu');
  if (!g.flipped) { g.flipped = true; save(); }
  if (g.deck.length === 0) { if (play.flipFrom) { play.flipFrom.remove(); play.flipFrom = null; } return toResults(g, true); }
  if (g.pyr && g.pyr.gate != null) return peakView(g);
  if (g.restUntil && g.restUntil > Date.now()) return restView(g);
  g.restUntil = 0;
  const ws = wsNorm(g.ws), skipsLeft = ws.skips < 0 ? Infinity : Math.max(0, ws.skips - g.skips);
  const isRepeat = !!g.repeat;
  const id = isRepeat ? g.repeat : g.deck[0];
  const RM = repsMode(g), c = cardInfo(id, RM);
  // A Double Down as the very last card turns into a repeat set, so it shows no stacking.
  const L = fzLevel(g), dbl = isRepeat || (id === 'W2' && g.deck.length === 1) ? 1 : dblX(g);
  const lab = cardLabel(id, g.baseline, dbl, RM, ws.pct, L);
  // Fell Short works on any card with a count of 2 or more (not the Double Down instruction itself).
  const cutOf0 = (/^(\d+)/.exec(lab.main) || [0, 0])[1] * 1, canCut = (id !== 'W2' || isRepeat) && cutOf0 >= 2;
  // The card's line under the reps spells out anything changing them: Fatigue's level and the rep intensity
  // (applied in that order, then Double Down), plus what the card is worth.
  const inten = ws.pct !== 100 ? ` × ${pctTxt(ws.pct, RM)}` : '';
  if (id !== 'W2' && ((g.fz && L) || inten)) {
    const worth = P(g, (c.value + L) * dbl);
    const base = id === 'W1' ? (RM === 'classic' ? 10 : 0) : c.n;
    let add;
    if (RM === 'classic') add = L ? (inten ? `(${base} + ${L} fatigue)${inten}` : `${base} + ${L} fatigue`) : `${base}${inten}`;
    else add = [L ? `+${L * 10}% fatigue` : '', inten ? pctReps(ws.pct, RM) : ''].filter(Boolean).join(' · ');
    // Two planned lines: the math on top, what the card is worth underneath (keeps clear of the corner numbers).
    lab.sub = `${add}${dbl === 2 ? ' · doubled' : dbl > 2 ? ` · ×${dbl}` : ''}`;
    lab.worth = `worth ${worth} pt${worth === 1 ? "" : "s"}`;
  }
  const left = g.deck.length - 1;
  // Timed cards (planks, wall sit, farmer's hold) get a countdown timer, in the style picked in Settings.
  const secs = c.type && c.type.startsWith('sec') ? parseInt(lab.main, 10) : 0;
  $app.innerHTML = `
    ${scorebar(g, left)}${g.pyr ? pyrStrip(g) : fzRibbon(g)}
    ${dbl > 1 ? `<p class="banner dd">${id === 'W2' ? `Double Down again! Next card is ×${dbl * 2}: reps and points.` : dbl === 2 ? 'Double Down! Reps and points are doubled on this card.' : `Double Double! Reps and points ×${dbl} on this card.`}</p>` : ''}
    ${isRepeat ? `<p class="banner dd">Double Down was the last card. Do another set of this card.</p>` : ''}
    <div class="card${g.fz || g.pyr ? ' fzcard' : ''}${secs && timerPref().style === 'integrated' ? ' timed' : ''}${!pref().howTo && id[0] !== 'W' ? ' nohow' : ''}${RM === 'classic' && id[0] !== 'W' ? ' cls' : ''}">
      <img src="${cardImage(id, RM)}" alt="${esc(c.name)}">
      <div class="pill${lab.main.length > 14 ? ' long' : ''}">${esc(lab.main)}</div>
      <div class="sub"><span class="m">${esc(lab.sub)}</span>${lab.worth ? `<span class="w">${esc(lab.worth)}</span>` : ''}</div>
    </div>
    ${secs ? Timer.markup(secs, c) : ''}
    <div class="actions">
      <button class="btn primary big" id="done">${id === 'W2' && !isRepeat ? 'Got It, Flip Next Card' : 'Done, Next Card'}</button>
      <div class="two${canCut ? ' three' : ''}">
        ${canCut ? '<button class="btn ghost" id="short">Fell Short</button>' : ''}
        <button class="btn ghost" id="skip"${skipsLeft ? '' : ' disabled'}>${!skipsLeft ? (ws.skips === 0 ? 'No skips' : 'No skips left') : skipsLeft < Infinity ? `Skip (${skipsLeft} left)` : 'Skip'}</button>
        <button class="btn ghost" id="end">End Workout</button>
      </div>
    </div>
    <div id="modal"></div>`;
  fitSub($app.querySelector('.card .sub'));
  if (secs) Timer.wire(secs, c);
  if (g.btc) Clock.start(g);
  // A new card on screen: flip sound, or the wildcard sound. play.delay lets a bonus/skip/shuffle sound go first.
  const key = `${g.done.length}-${g.skips}-${g.deck.length}-${id}`;
  const fresh = play.key !== key;
  if (fresh) { play.key = key; Sfx.play(id[0] === 'W' && !isRepeat ? 'wild' : 'flip', play.delay || 0); }
  play.delay = 0;
  // Deal & Flip: a new card is dealt face down from the deck (top right) and flips up. Coming out of rest, the
  // face-down rest card just flips over.
  const cardEl = $app.querySelector('.card');
  if (play.flipFrom) { const fl = play.flipFrom; play.flipFrom = null; if (fresh && motionOn()) flipUp(fl, cardEl); else fl.remove(); }
  else if (play.noDeal) play.noDeal = false;
  else if (fresh && motionOn()) dealIn(cardEl, g.mode);
  // Auto-start timed cards (Adjust settings): the countdown starts as soon as the card is up.
  if (fresh && secs && ws.auto) Timer.start(secs, c);
  const short = document.getElementById('short');
  if (short) short.onclick = () => {
    if (dealing) return;
    const of = cutOf0, unit = / SEC/.test(lab.main) ? 'sec' : 'reps'; let n = of - 1;
    const full = g.pyr ? P(g, c.value) : P(g, (c.value + L) * dbl), worth = () => Math.round(full * n / of);
    const draw = () => { document.getElementById('modal').innerHTML = `<div class="modal" id="cut-bg"><div class="sheet"><h2>Fell Short?</h2>
      <p>How many did you finish? Points scale with your ${unit}, and your streak and run start over.</p>
      <div class="wstep cutstep"><button id="cut-m" aria-label="Fewer"${n <= 1 ? ' disabled' : ''}>−</button><b>${n} <small>of ${of} ${unit}</small></b><button id="cut-p" aria-label="More"${n >= of - 1 ? ' disabled' : ''}>+</button></div>
      <p class="cutworth"><b>Worth ${worth()} pts</b> <span class="muted">(full card ${full})</span></p>
      <button class="btn primary" id="cut-ok">Save, Next Card</button><button class="btn ghost" id="cut-no">Cancel</button></div></div>`;
      document.getElementById('cut-m').onclick = () => { if (n > 1) { n--; draw(); } };
      document.getElementById('cut-p').onclick = () => { if (n < of - 1) { n++; draw(); } };
      document.getElementById('cut-no').onclick = () => { document.getElementById('modal').innerHTML = ''; };
      document.getElementById('cut-ok').onclick = () => { document.getElementById('modal').innerHTML = ''; g.cut = { done: n, of }; document.getElementById('done').click(); }; };
    draw();
  };
  document.getElementById('done').onclick = () => {
    if (dealing) return;
    const wasW2 = id === 'W2' && !isRepeat;
    discard(false); Timer.stop(); const n = g.log.length, t = completeCurrent(g);
    // Rest timer between cards (not after Double Down, which is just an instruction, and not after the last card).
    if (ws.rest && !g.btc && !wasW2 && g.deck.length && (!g.pyr || ws.restAt === 'cards')) g.restUntil = Date.now() + ws.rest * 1000;
    save();
    if (g.log.slice(n).some(l => l.bonus)) { Sfx.play('bonus'); Sfx.buzz('bonus', [60, 40, 90]); play.delay = 0.45; }
    toast(t); render(); fzLevelUp(g);
  };
  document.getElementById('skip').onclick = () => { if (!skipsLeft || dealing) return; discard(true); const t = skipCurrent(g); save(); Sfx.play('skip'); play.delay = 0.25; toast(t.length ? t : [g.pyr ? 'Skipped. That card is gone' : 'Skipped. Card moved to the bottom']); render(); };
  document.getElementById('end').onclick = () => {
    document.getElementById('modal').innerHTML = `<div class="modal"><div class="sheet">
      <h2>End Workout?</h2><p>Did you finish the card that's showing (${esc(c.name)})?</p>
      <button class="btn primary" id="yes">Yes, Count It</button>
      <button class="btn" id="no">No, Don't Count It</button>
      <button class="btn ghost" id="keep">Keep Playing</button></div></div>`;
    document.getElementById('yes').onclick = () => { completeCurrent(g); toResults(g); };
    document.getElementById('no').onclick = () => toResults(g);
    document.getElementById('keep').onclick = () => { document.getElementById('modal').innerHTML = ''; };
  };
}

// ---------- Beat the Clock during a workout: the clock in the top bar, pausing, and time running out ----------
const CLOCK_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9 2h6"/></svg>';
const PAUSE_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>';
const clockStat = g => { const ms = btcLeft(g), red = ms <= 60000;
  return `<div class="clk${red ? ' red' : ''}"><b><span id="btc-t">${Timer.fmt(Math.ceil(ms / 1000))}</span><button class="pz" id="btc-pause" aria-label="Pause the clock">${PAUSE_ICON}</button></b><small id="btc-l">${red ? 'last minute' : 'clock'}</small></div>`; };
const Clock = {
  iv: null,
  stop() { clearInterval(Clock.iv); Clock.iv = null; },
  start(g) {
    Clock.stop();
    const pb = document.getElementById('btc-pause'); if (pb) pb.onclick = () => btcPause(g);
    if (g.btc.out) return timeUp(g);
    if (g.btc.paused != null) return pausedView(g);
    Clock.iv = setInterval(() => Clock.tick(g), 250); Clock.tick(g);
  },
  tick(g) {
    if (db.game !== g || !g.btc || g.btc.paused != null) return Clock.stop();
    const ms = btcLeft(g), t = document.getElementById('btc-t'), red = ms <= 60000;
    if (t) { t.textContent = Timer.fmt(Math.ceil(ms / 1000)); const k = t.closest('.clk'); k.classList.toggle('red', red); document.getElementById('btc-l').textContent = red ? 'last minute' : 'clock'; }
    // One chime with a minute to go.
    if (!g.btc.chimed && red && ms > 0) { g.btc.chimed = true; save(); Sfx.play('rest'); Sfx.buzz('zero', [150, 80, 150]); }
    if (ms <= 0) timeUp(g);
  },
};
// Pause: the first time, ask first, because pausing gives up the time bonus.
function btcPause(g) {
  if (dealing || g.btc.out) return;
  const doPause = () => { g.btc.paused = btcLeft(g); g.btc.forfeit = true; save(); Clock.stop(); const m = document.getElementById('modal'); if (m) m.innerHTML = ''; pausedView(g); };
  if (g.btc.forfeit) return doPause();
  document.getElementById('modal').innerHTML = `<div class="modal"><div class="sheet"><h2>Pause the Clock?</h2>
    <p class="muted">The clock stops, but you'll lose the time bonus for this workout. Clearing the deck still earns the clean-deck bonus.</p>
    <button class="btn primary" id="pz-yes">Pause</button><button class="btn ghost" id="pz-no">Keep Going</button></div></div>`;
  document.getElementById('pz-yes').onclick = doPause;
  document.getElementById('pz-no').onclick = () => { document.getElementById('modal').innerHTML = ''; };
}
function pausedView(g) {
  document.querySelectorAll('.btc-ov').forEach(x => x.remove());
  document.body.insertAdjacentHTML('beforeend', `<div class="btc-ov pz-dim"><div class="k">PAUSED</div><b>${Timer.fmt(Math.ceil(g.btc.paused / 1000))}</b>
    <p>The clock is stopped. Time bonus is off for this workout.</p><button class="btn primary big" id="pz-resume">Resume</button><button class="btn ghost" id="pz-end">End Workout</button></div>`);
  document.getElementById('pz-resume').onclick = () => { g.btc.end = Date.now() + g.btc.paused; g.btc.paused = null; save(); document.querySelectorAll('.btc-ov').forEach(x => x.remove()); Clock.start(g); };
  document.getElementById('pz-end').onclick = () => { document.querySelectorAll('.btc-ov').forEach(x => x.remove()); const e = document.getElementById('end'); if (e) e.click(); };
}
// Time's up: a TIME! stamp, then "Did you finish this card?" Yes counts it. Either way the workout ends.
function timeUp(g) {
  Clock.stop(); Timer.stop();
  const first = !g.btc.out;
  if (first) { g.btc.out = true; g.btc.stopped = 0; save(); Sfx.play('buzzer'); Sfx.buzz('zero', [400, 120, 400]); }
  document.querySelectorAll('.btc-ov').forEach(x => x.remove());
  const m = document.getElementById('modal'); if (m) m.innerHTML = '';
  const gate = g.pyr && g.pyr.gate != null;   // between peaks there's no card showing
  const id = gate ? null : g.repeat || g.deck[0], c = id && id !== 'REPEAT' ? cardInfo(id, repsMode(g)) : null;
  const lab = c ? cardLabel(id, g.baseline, g.repeat ? 1 : dblX(g), repsMode(g), wsNorm(g.ws).pct, fzLevel(g)) : null;
  const t = document.getElementById('btc-t'); if (t) { t.textContent = '0:00'; t.closest('.clk').classList.add('red'); }
  document.body.insertAdjacentHTML('beforeend', `<div class="btc-ov tu-dim"></div><div class="btc-ov tu-stamp${first && motionOn() ? ' pop' : ''}">TIME!</div>
    <div class="btc-ov tu-bar"><p>${c ? 'Did you finish this card?' : 'Time ran out between peaks.'}</p>${c ? `<div class="muted small">${esc(c.name)}${lab && id !== 'W2' ? ` · ${esc(lab.main.toLowerCase())}` : ''}</div>` : ''}
    ${c ? `<button class="btn primary" id="tu-yes">Yes, Count It</button><button class="btn" id="tu-no">No, Don't Count It</button>` : '<button class="btn primary" id="tu-no">See Results</button>'}</div>`);
  const end = yes => { if (yes && c && g.deck.length) completeCurrent(g); toResults(g); };
  if (c) document.getElementById('tu-yes').onclick = () => end(true);
  document.getElementById('tu-no').onclick = () => end(false);
}

// ---------- Card transitions during a workout ("Deal & Flip") ----------
const cardAnim = (el, k, o) => el.animate(k, Object.assign({ easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }, o)).finished;
const flipKF = (from, to) => [{ transform: `perspective(1200px) rotateY(${from}deg)` }, { transform: `perspective(1200px) rotateY(${to}deg)` }];
// A fixed copy of an element at its spot on screen, so it can move after the page under it changes.
function fixedCopy(el, cls) { const r = el.getBoundingClientRect(), c = el.cloneNode(true); c.classList.add(cls);
  Object.assign(c.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', margin: 0, zIndex: 30, pointerEvents: 'none', visibility: 'visible' });
  document.body.appendChild(c); return c; }
// The finished card slides off to the left; a skipped card sinks down to the bottom of the deck.
function discard(skip) {
  const card = $app.querySelector('.card'); if (!card || !motionOn()) return;
  const c = fixedCopy(card, 'flycard'), r = card.getBoundingClientRect();
  cardAnim(c, skip ? [{ transform: 'none', opacity: 1 }, { transform: `translateY(${innerHeight - r.top}px) scale(.9)`, opacity: 0 }]
    : [{ transform: 'none' }, { transform: `translate(${-innerWidth * .9}px,30px) rotate(-14deg)` }],
    { duration: skip ? 360 : 340, easing: 'cubic-bezier(.5,0,.8,.4)' }).then(() => c.remove(), () => c.remove());
}
// End of a workout ("Gather the Deck"): the last card goes to the pile, the played cards sweep in from the left,
// square up into a stack and rise to become the card back at the top of Results, which then deals in.
// slid = the finished card has already slid off (Done on the last card). Tap anywhere to skip to the end.
function toResults(g, slid) {
  const m = document.getElementById('modal');
  if (!motionOn()) { finishGame(g); return go('results'); }
  // Copy what's on screen now (workout screen, plus a time-up stamp) so it can fade while Results renders underneath.
  const ar = $app.getBoundingClientRect(), old = $app.cloneNode(true);
  old.removeAttribute('id'); old.classList.add('tr-old');
  Object.assign(old.style, { position: 'fixed', left: ar.left + 'px', top: ar.top + 'px', width: ar.width + 'px', margin: 0, zIndex: 30, pointerEvents: 'none' });
  const om = old.querySelector('#modal'); if (om) om.removeAttribute('id');
  const card = $app.querySelector('.card'), cr = card && card.getBoundingClientRect();
  const oc = old.querySelector('.card'); if (oc) oc.style.visibility = 'hidden';
  [...old.querySelectorAll('[id]')].forEach(x => x.removeAttribute('id'));
  const ovs = [...document.querySelectorAll('.btc-ov')].map(o => { const c = o.cloneNode(true); c.classList.remove('pop'); c.style.animation = 'none';
    c.style.zIndex = c.classList.contains('tu-bar') ? 62 : c.classList.contains('tu-stamp') ? 61 : 60; c.querySelectorAll('[id]').forEach(x => x.removeAttribute('id')); return c; });
  let fly = null;
  if (card && !slid) fly = fixedCopy(card, 'flycard');
  if (m) m.innerHTML = '';
  finishGame(g);
  let done; results.wait = new Promise(r => { done = r; });
  go('results');
  const R = { back: $app.querySelector('.rhead .rback'), h1: $app.querySelector('.rhead h1'), rk: $app.querySelector('.rhead .rk'),
    orn: $app.querySelector('.rhead .rorn, .rhead .fzwrap'), panels: [...$app.querySelectorAll('section.panel'), $app.querySelector('.rfoot')].filter(Boolean),
    big: [...$app.querySelectorAll('.bigscore b')] };
  if (!R.back) { old.remove(); results.wait = null; done(); return; }
  document.body.appendChild(old); ovs.forEach(c => document.body.appendChild(c));
  const A = [], extra = [old, ...ovs];
  const an = (el, k, o) => { const a = el.animate(k, Object.assign({ easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }, o)); A.push(a); return a; };
  const easeIn = 'cubic-bezier(.5,0,.8,.4)';
  // 1. The workout screen fades and drops a little; a time-up stamp fades and its bar slides away.
  an(old, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(26px)' }], { duration: 320, easing: easeIn });
  ovs.forEach(o => o.classList.contains('tu-bar') ? an(o, [{ transform: 'translateY(0)' }, { transform: 'translateY(110%)' }], { duration: 300, easing: easeIn })
    : an(o, [{ opacity: 1 }, { opacity: 0 }], { duration: 280, delay: 60 }));
  if (fly) { extra.push(fly); an(fly, [{ transform: 'none' }, { transform: `translate(${-innerWidth * 1.3}px,30px) rotate(-14deg)` }], { duration: 340, easing: easeIn }); }
  // 2. The pile (one card back per card played, up to 8) sweeps in from the left and lands in a loose spread...
  const n = Math.max(1, Math.min(8, g.done.length)), cw = Math.min(170, ar.width * .44), ch = cw * 840 / 600;
  const cx = ar.left + ar.width / 2 - cw / 2, cy = Math.min(300, innerHeight * .36) - ch / 2;
  const br = R.back.getBoundingClientRect(), sr = { left: cx, top: cy, width: cw, height: ch };
  const onto = `translate(${br.left + br.width / 2 - (cx + cw / 2)}px,${br.top + br.height / 2 - (cy + ch / 2)}px) rotate(-5deg) scale(${br.width / cw})`;
  const T0 = 300, SQ = T0 + 55 * n + 340, UP = SQ + 480, LAND = UP + 560;
  for (let i = 0; i < n; i++) {
    const im = document.createElement('img'); im.src = R.back.src; im.alt = ''; im.className = 'trpile'; extra.push(im);
    Object.assign(im.style, { left: cx + 'px', top: cy + 'px', width: cw + 'px', height: ch + 'px', zIndex: 45 + i });
    document.body.appendChild(im);
    const k = i - n / 2, spread = `translate(${k * 26 + (i % 2 ? 10 : -10)}px,${(i % 3) * 8}px) rotate(${k * 7 + (i % 3 - 1) * 4}deg)`;
    const top = i === n - 1, squared = `translate(0px,${-i * 1.5}px) rotate(${top ? 0 : i % 2 ? 1.5 : -1.5}deg)`;
    an(im, [{ transform: `translate(${-innerWidth - 60}px,${40 + i * 6}px) rotate(-30deg)` }, { transform: spread }], { duration: 420, delay: T0 + i * 55, easing: 'cubic-bezier(.2,.8,.3,1)' });
    // 3. ...gets tapped square into a stack...
    an(im, [{ transform: spread }, { transform: squared }], { duration: 360, delay: SQ, easing: 'cubic-bezier(.5,0,.2,1)', fill: 'forwards' });
    // 4. ...and the stack rises into the header spot; the cards under the top one fade on the way.
    an(im, [{ transform: squared }, { transform: onto }], { duration: 560, delay: UP, easing: 'cubic-bezier(.6,0,.2,1)', fill: 'forwards' });
    an(im, [{ opacity: 1 }, { opacity: 0 }], { duration: top ? 1 : 300, delay: top ? LAND : UP + 140, fill: 'forwards' });
  }
  an(R.back, [{ opacity: 0 }, { opacity: 1 }], { duration: 1, delay: LAND });
  an(R.back, [{ transform: 'rotate(-5deg) scale(1)' }, { transform: 'rotate(-5deg) scale(1.12)', offset: .35 }, { transform: 'rotate(-5deg) scale(1)' }], { duration: 300, delay: LAND, easing: 'ease-out' });
  // 5. Results deal in: title, mode line, ornament or nameplate, then each panel rises; points and cards count up.
  const t0 = LAND - 70;
  an(R.h1, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 380, delay: t0 });
  if (R.rk) an(R.rk, [{ opacity: 0, letterSpacing: '10px' }, { opacity: 1, letterSpacing: '4px' }], { duration: 420, delay: t0 + 120 });
  if (R.orn) an(R.orn, [{ opacity: 0, transform: 'scaleX(.2)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: t0 + 200 });
  R.panels.forEach((p, i) => an(p, [{ opacity: 0, transform: 'translateY(70px)' }, { opacity: 1, transform: 'none' }], { duration: 420, delay: t0 + 260 + i * 120, easing: 'cubic-bezier(.2,.9,.3,1.15)' }));
  const cnt = R.big.map(b => { const x = /^(\d+)(.*)$/.exec(b.textContent); return x && { b, n: +x[1], rest: x[2], full: b.textContent }; }).filter(Boolean);
  const C0 = performance.now() + t0 + 380, CD = 800;
  let raf = 0; const count = now => { const k = Math.max(0, Math.min(1, (now - C0) / CD)), e = 1 - Math.pow(1 - k, 3);
    cnt.forEach(c => { c.b.textContent = Math.round(c.n * e) + c.rest; }); if (k < 1) raf = requestAnimationFrame(count); };
  raf = requestAnimationFrame(count);
  const END = t0 + 260 + R.panels.length * 120 + 420;
  // Tap anywhere to skip ahead. Either way, clean up and let any pop-up (You beat the clock!, save settings) show.
  const shield = document.createElement('div'); shield.className = 'trshield'; document.body.appendChild(shield); extra.push(shield);
  let over = false;
  const finish = () => { if (over) return; over = true; clearTimeout(tm); cancelAnimationFrame(raf); cnt.forEach(c => { c.b.textContent = c.full; });
    A.forEach(a => { try { a.cancel(); } catch (e) {} }); extra.forEach(x => x.remove()); results.wait = null; done(); };
  shield.onclick = finish;
  const tm = setTimeout(finish, END);
}
// Results -> Main Menu ("Turn & Settle"): the panels sink away, the card back at the top of Results comes down to
// the Flip spot, grows, turns over to the Art Deco back and settles, then the menu rises in. Tap anywhere to skip.
function settleToMenu() {
  const back = $app.querySelector('.rhead .rback');
  if (!back) return go('menu');
  dealing = true;
  // Copy Results so it can leave while the menu renders underneath. Layout sizes are read before it's replaced.
  const ar = $app.getBoundingClientRect(), old = $app.cloneNode(true), brr = back.getBoundingClientRect(), bw = back.offsetWidth, bh = back.offsetHeight;
  old.removeAttribute('id'); [...old.querySelectorAll('[id]')].forEach(x => x.removeAttribute('id'));
  Object.assign(old.style, { position: 'fixed', left: ar.left + 'px', top: ar.top + 'px', width: ar.width + 'px', margin: 0, zIndex: 30, pointerEvents: 'none' });
  go('menu');
  const card = $app.querySelector('.flipcard');
  if (!card) { dealing = false; return; }
  document.body.appendChild(old);
  const O = { back: old.querySelector('.rback'), words: [...old.querySelectorAll('.rhead h1, .rhead .rk, .rhead .rorn, .rhead .fzwrap')],
    panels: [...old.querySelectorAll('section.panel'), old.querySelector('.rfoot')].filter(Boolean) };
  const parts = [...$app.querySelectorAll('.menuhead,.menupair')], fr = card.getBoundingClientRect();
  // A free copy of the header card at its exact spot (a rotated element's rect is its rotated box, so centre the layout size on it).
  const bx = brr.left + brr.width / 2 - bw / 2, by = brr.top + brr.height / 2 - bh / 2;
  const fly = document.createElement('img'); fly.src = back.src; fly.alt = ''; fly.className = 'trpile';
  Object.assign(fly.style, { left: bx + 'px', top: by + 'px', width: bw + 'px', height: bh + 'px', zIndex: 50, transformOrigin: '50% 50%', borderRadius: '6px' });
  O.back.style.visibility = 'hidden';
  const deco = document.createElement('div'); deco.className = 'flyer';
  Object.assign(deco.style, { left: fr.left + 'px', top: fr.top + 'px', width: fr.width + 'px', height: fr.height + 'px', backgroundImage: `url(${MENU_BACK})`, zIndex: 51, transformOrigin: '50% 50%' });
  const shield = document.createElement('div'); shield.className = 'trshield';
  document.body.append(fly, deco, shield);
  const A = [], extra = [old, fly, deco, shield];
  const an = (el, k, o) => { const a = el.animate(k, Object.assign({ easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }, o)); A.push(a); return a; };
  const show = (el, at) => an(el, [{ opacity: 0 }, { opacity: 1 }], { duration: 1, delay: at });
  // 1. The panels sink back down (the reverse of how they dealt in); the title and mode line lift and fade.
  O.panels.slice().reverse().forEach((p, i) => an(p, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(80px)' }], { duration: 380, delay: i * 70, easing: 'cubic-bezier(.6,0,.8,.3)' }));
  O.words.forEach((e, i) => an(e, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-12px)' }], { duration: 300, delay: 120 + i * 40, easing: 'cubic-bezier(.5,0,.8,.4)' }));
  an(old, [{ opacity: 1 }, { opacity: 0 }], { duration: 1, delay: 700, fill: 'forwards' });
  // 2. The header card comes down to the Flip spot and grows, straightening as it goes...
  const to = (extra = '') => `translate(${fr.left + fr.width / 2 - (bx + bw / 2)}px,${fr.top + fr.height / 2 - (by + bh / 2)}px) scale(${fr.width / bw}) ${extra}`;
  const T1 = 260, T2 = T1 + 560, T3 = T2 + 170, T4 = T3 + 190;
  an(fly, [{ transform: 'rotate(-5deg)' }, { transform: to() }], { duration: 560, delay: T1, easing: 'cubic-bezier(.45,0,.2,1)' });
  // 3. ...turns over to the Art Deco back (same turn as Gather & Turn) and settles with a small press.
  an(fly, [{ transform: to('scaleX(1)') }, { transform: to('scaleX(0.001)') }], { duration: 170, delay: T2, easing: 'cubic-bezier(.6,0,1,1)', fill: 'forwards' });
  an(fly, [{ opacity: 1 }, { opacity: 0 }], { duration: 1, delay: T3, fill: 'forwards' });
  show(deco, T3);
  an(deco, [{ transform: 'scaleX(0.001)' }, { transform: 'scaleX(1)' }], { duration: 190, delay: T3, easing: 'cubic-bezier(0,0,.4,1)' });
  an(deco, [{ transform: 'none' }, { transform: 'translateY(6px) scale(.985)', offset: .4 }, { transform: 'none' }], { duration: 260, delay: T4, easing: 'ease-out', fill: 'forwards' });
  show(card, T4 + 260); an(deco, [{ opacity: 1 }, { opacity: 0 }], { duration: 1, delay: T4 + 261, fill: 'forwards' });
  // 4. The menu's header and tiles rise in.
  parts.forEach((e, i) => an(e, [{ opacity: 0, transform: 'translateY(16px)' }, { opacity: 1, transform: 'none' }], { duration: 360, delay: T4 + 120 + i * 100 }));
  const END = T4 + 120 + (parts.length - 1) * 100 + 360;
  let over = false;
  const finish = () => { if (over) return; over = true; clearTimeout(tm);
    A.forEach(a => { try { a.cancel(); } catch (e) {} }); extra.forEach(x => x.remove()); dealing = false; };
  shield.onclick = finish;
  const tm = setTimeout(finish, END);
}
// Begin -> workout, "Cut & Flip" with the Triple Cut: the Shuffled card back lifts out as the deck and comes down
// into the card spot, the top and middle packets whip out to each side and slap back down in swapped order, a gold
// shine sweeps the deck, then the top card turns over (Deal & Flip's turn). Tap anywhere to skip.
function cutToPlay(mode) {
  const hl = $app.querySelector('.hlcard img');
  if (!hl) { play.delay = 0.7; return go('play'); }
  dealing = true;
  const ar = $app.getBoundingClientRect(), old = $app.cloneNode(true), hr = hl.getBoundingClientRect();
  old.removeAttribute('id'); [...old.querySelectorAll('[id]')].forEach(x => x.removeAttribute('id'));
  Object.assign(old.style, { position: 'fixed', left: ar.left + 'px', top: ar.top + 'px', width: ar.width + 'px', margin: 0, zIndex: 30, pointerEvents: 'none' });
  // The first card's flip sound lands with the flip; play() skips its own deal-in.
  play.delay = 2; play.noDeal = true; go('play'); scrollTo(0, 0);
  const card = $app.querySelector('.card');
  if (!card) { play.noDeal = false; dealing = false; return; }
  document.body.appendChild(old);
  const oh = old.querySelector('.hlcard img'); if (oh) oh.style.visibility = 'hidden';
  const O = { head: old.querySelector('.shead'), parts: [...old.children].filter(e => !e.classList.contains('shead')) };
  const cr = card.getBoundingClientRect(), cw = cr.width, ch = cw * 1.4, BACK = backOf(mode, db.game);
  const extra = [old];
  const mk = (z, dim) => { const d = document.createElement('div'); d.className = 'flyback';
    Object.assign(d.style, { left: cr.left + 'px', top: cr.top + 'px', width: cw + 'px', height: ch + 'px', backgroundImage: `url("${BACK}")`, zIndex: z, transformOrigin: '50% 50%' });
    if (dim) d.style.filter = 'brightness(.55)';
    document.body.appendChild(d); extra.push(d); return d; };
  const P = [0, 1, 2].map(i => mk(50 + i)), edge = [3, 2, 1].map(i => [mk(47, true), i]);
  const sw = document.createElement('div'); sw.className = 'trshine';
  Object.assign(sw.style, { left: cr.left + 'px', top: cr.top + 'px', width: cw + 'px', height: ch + 'px' });
  const band = document.createElement('i'); sw.appendChild(band);
  const shield = document.createElement('div'); shield.className = 'trshield';
  document.body.append(sw, shield); extra.push(sw, shield);
  const A = [];
  const an = (el, k, o) => { const a = el.animate(k, Object.assign({ easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }, o)); A.push(a); return a; };
  const easeIn = 'cubic-bezier(.5,0,.8,.4)', ez = 'cubic-bezier(.45,0,.2,1)';
  const fromHl = `translate(${hr.left + hr.width / 2 - (cr.left + cw / 2)}px,${hr.top + hr.height / 2 - (cr.top + ch / 2)}px) scale(${hr.width / cw})`;
  // 1. Shuffled clears: panels sink, the header lifts; the deck travels from the Shuffled card into the card spot.
  O.parts.slice().reverse().forEach((p, i) => an(p, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(80px)' }], { duration: 360, delay: i * 55, easing: 'cubic-bezier(.6,0,.8,.3)' }));
  if (O.head) an(O.head, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-14px)' }], { duration: 300, delay: 100, easing: easeIn });
  an(old, [{ opacity: 1 }, { opacity: 0 }], { duration: 1, delay: 600, fill: 'forwards' });
  const T1 = 120, T2 = T1 + 520;
  P.forEach(e => an(e, [{ transform: fromHl }, { transform: 'none' }], { duration: 520, delay: T1, easing: ez }));
  edge.forEach(([e, i]) => an(e, [{ transform: fromHl, opacity: 0 }, { transform: `translate(${i * 2}px,${i * 2.5}px)`, opacity: 1 }], { duration: 520, delay: T1, easing: ez }));
  an(card, [{ opacity: 0 }, { opacity: 0 }], { duration: 1 });
  // 2. The Triple Cut: top packet whips out up-right, middle out left, the bottom hops...
  const C = T2 + 40, out1 = `translate(${cw * .7}px,${-ch * .16}px) rotate(14deg)`, out2 = `translate(${-cw * .7}px,${-ch * .06}px) rotate(-12deg)`, pop = 'cubic-bezier(.2,.9,.3,1.25)';
  an(P[2], [{ transform: 'none' }, { transform: out1 }], { duration: 230, delay: C, easing: pop, fill: 'forwards' });
  an(P[1], [{ transform: 'none' }, { transform: out2 }], { duration: 230, delay: C + 90, easing: pop, fill: 'forwards' });
  an(P[0], [{ transform: 'none' }, { transform: 'translateY(-10px) rotate(-1.5deg)' }, { transform: 'none' }], { duration: 300, delay: C + 200, easing: 'ease-in-out', fill: 'forwards' });
  // ...then they slap back down in swapped order, each with a thump.
  const thump = (t, k) => [...P, ...edge.map(x => x[0])].forEach(e => an(e, [{ scale: '1' }, { scale: `${1 - .035 * k}` }, { scale: '1' }], { duration: 170, delay: t, easing: 'ease-out', fill: 'forwards' }));
  const L1 = C + 430, L2 = L1 + 200, slam = 'cubic-bezier(.5,0,.9,.5)';
  an(P[2], [{ transform: out1, zIndex: 51 }, { transform: 'translateY(-24px) rotate(3deg) scale(1.06)', zIndex: 51, offset: .7 }, { transform: 'none', zIndex: 51 }], { duration: 200, delay: L1, easing: slam, fill: 'forwards' });
  thump(L1 + 200, .8);
  an(P[1], [{ transform: out2, zIndex: 52 }, { transform: 'translateY(-30px) rotate(-3deg) scale(1.08)', zIndex: 52, offset: .7 }, { transform: 'none', zIndex: 52 }], { duration: 200, delay: L2, easing: slam, fill: 'forwards' });
  thump(L2 + 200, 1.3);
  const E = L2 + 200;
  // 3. Gold shine across the squared deck, then the top card turns over into the first card.
  an(band, [{ left: '-60%' }, { left: '120%' }], { duration: 380, delay: E + 80, easing: 'ease-in-out' });
  const F = E + 420;
  an(P[1], [{ transform: 'perspective(1200px) rotateY(0deg)' }, { transform: 'perspective(1200px) rotateY(90deg)' }], { duration: 150, delay: F, easing: easeIn, fill: 'forwards' });
  an(P[1], [{ opacity: 1 }, { opacity: 0 }], { duration: 1, delay: F + 150, fill: 'forwards' });
  [P[0], P[2], ...edge.map(x => x[0])].forEach(e => an(e, [{ opacity: 1 }, { opacity: 0 }], { duration: 160, delay: F + 50, fill: 'forwards' }));
  an(card, [{ opacity: 0 }, { opacity: 1 }], { duration: 1, delay: F + 150 });
  an(card, [{ transform: 'perspective(1200px) rotateY(-90deg)' }, { transform: 'perspective(1200px) rotateY(0deg)' }], { duration: 220, delay: F + 150 });
  // 4. The score bar drops in above, the buttons rise in below.
  const kids = [...$app.children].filter(e => e !== card && e.id !== 'modal'), ci = [...$app.children].indexOf(card);
  kids.forEach(e => { const above = [...$app.children].indexOf(e) < ci;
    an(e, [{ opacity: 0, transform: `translateY(${above ? -16 : 40}px)` }, { opacity: 1, transform: 'none' }], { duration: above ? 340 : 380, delay: F + 40 + (above ? 0 : 90) }); });
  const END = Math.max(F + 370, F + 40 + 90 + 380);
  let over = false;
  const finish = () => { if (over) return; over = true; clearTimeout(tm);
    A.forEach(a => { try { a.cancel(); } catch (e) {} }); extra.forEach(x => x.remove()); dealing = false; };
  shield.onclick = finish;
  const tm = setTimeout(finish, END);
}
// Deal a card face down from the top right into the card's spot, then (unless it stays face down) flip it up.
async function dealIn(card, mode, stayDown) {
  if (!card) return;
  dealing = true; let b;
  try {
    const r = card.getBoundingClientRect(), W = innerWidth;
    const from = `translate(${W - r.left}px,${-r.top - 40}px) rotate(16deg) scale(.6)`;
    if (stayDown) { await cardAnim(card, [{ transform: from }, { transform: 'none' }], { duration: 440, delay: 160, easing: 'cubic-bezier(.2,.8,.3,1)' }); }
    else {
      card.style.visibility = 'hidden';
      b = document.createElement('div'); b.className = 'flyback';
      Object.assign(b.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.width * 1.4 + 'px', backgroundImage: `url("${backOf(mode, db.game)}")` });
      document.body.appendChild(b);
      await cardAnim(b, [{ transform: from }, { transform: 'none' }], { duration: 440, delay: 160, easing: 'cubic-bezier(.2,.8,.3,1)' });
      await cardAnim(b, flipKF(0, 90), { duration: 150, easing: 'cubic-bezier(.5,0,.8,.4)' });
      b.remove(); card.style.visibility = '';
      await cardAnim(card, flipKF(-90, 0), { duration: 220 });
    }
  } catch (e) {}
  if (b) b.remove();
  card.style.visibility = ''; card.getAnimations().forEach(x => x.cancel());
  dealing = false;
}
// Rest is over: the face-down rest card turns over into the new card.
function restFlyer() { const rc = $app.querySelector('.restcard'); return rc && motionOn() ? fixedCopy(rc, 'flyrest') : null; }
async function flipUp(fl, card) {
  if (!card) { fl.remove(); return; }
  dealing = true;
  try {
    card.style.visibility = 'hidden';
    await cardAnim(fl, flipKF(0, 90), { duration: 160, easing: 'cubic-bezier(.5,0,.8,.4)' });
    fl.remove(); card.style.visibility = '';
    await cardAnim(card, flipKF(-90, 0), { duration: 240 });
  } catch (e) {}
  fl.remove(); card.style.visibility = ''; card.getAnimations().forEach(x => x.cancel());
  dealing = false;
}

// Fatigue ribbon above the card: what the level adds, 5 dots toward the next level, and the level badge.
function fzRibbon(g) {
  if (!g.fz) return '';
  const L = g.fz.level, pips = g.fz.n % 5;
  const reps = g.mode === 'classic' ? `+${L} rep${L === 1 ? '' : 's'}` : `+${L * 10}% reps`;
  return `<div class="fzr"><span><b>Fatigue</b> <small>${reps} · +${L} pt${L === 1 ? '' : 's'}</small></span>
    <span class="fzp" aria-label="${pips} of 5 cards to the next level">${[0, 1, 2, 3, 4].map(i => `<i class="${i < pips ? 'on' : ''}"></i>`).join('')}<em>LV ${L}</em></span></div>`;
}
// Level-up pop-up, shown once when a completed card reaches a new Fatigue level.
function fzLevelUp(g) {
  if (!g.fzUp || db.game !== g) return;
  const L = g.fzUp; g.fzUp = null; save();
  const m = document.getElementById('modal'); if (!m) return;
  Sfx.play('bonus', 0.2); Sfx.buzz('bonus', [60, 40, 90]);
  m.innerHTML = `<div class="modal fzmodal" id="fz-bg"><div class="fzpop"><small>Level up</small><b>Level ${L}</b>
    <p>You're ${g.fz.n} cards in. It gets harder from here.</p>
    <div class="fzchips"><span>${g.mode === 'classic' ? `+${L} rep${L === 1 ? '' : 's'} per card` : `Reps +${L * 10}%`}</span><span>+${L} pt${L === 1 ? '' : 's'} per card</span></div>
    <button class="btn primary" id="fz-ok">Keep Going</button></div></div>`;
  const close = () => { m.innerHTML = ''; };
  document.getElementById('fz-ok').onclick = close;
  document.getElementById('fz-bg').onclick = e => { if (e.target.id === 'fz-bg') close(); };
}
const scorebar = (g, left) => `<div class="scorebar${g.btc ? ' c4' : ''}"><div><b>${g.points}</b><small>points</small></div><div><b>${g.done.length}</b><small>of ${g.total || 52} done</small></div><div><b>${left}</b><small>left</small></div>${g.btc ? clockStat(g) : ''}</div>`;
// Rest between cards (Adjust settings > Rest timer). Counts down, chimes if asked, then flips the next card. Tap to skip.
const Rest = { iv: null, stop() { clearInterval(Rest.iv); Rest.iv = null; } };
function restView(g) {
  const ws = wsNorm(g.ws), total = ws.rest || 1;
  $app.innerHTML = `
    ${scorebar(g, g.deck.length)}${g.pyr ? pyrStrip(g) : fzRibbon(g)}
    <div class="card restcard${g.fz || g.pyr ? ' fzcard' : ''}"><div class="rback" style="background-image:url('${backOf(g.mode, g)}')">
      <section class="restbox"><small>Rest</small>
      <div class="dial">${Timer.ring(150, 1, 8)}<b id="rest-n"></b></div>
      <p>Next card coming up</p></section></div></div>
    <div class="actions">
      <button class="btn primary big" id="rest-skip">Skip Rest</button>
      <div class="two"><button class="btn ghost" id="rest-add">+15 sec</button><button class="btn ghost" id="end">End Workout</button></div>
    </div>
    <div id="modal"></div>`;
  const tick = () => {
    const ms = g.restUntil - Date.now(), n = document.getElementById('rest-n'), arc = $app.querySelector('.restbox .arc');
    if (!n) return Rest.stop();
    if (ms <= 0) {
      Rest.stop(); g.restUntil = 0; save();
      if (ws.chime) { Sfx.play('rest'); Sfx.buzz('zero', [150, 80, 150]); play.delay = 0.5; }
      play.flipFrom = restFlyer(); return render();
    }
    n.textContent = Timer.fmt(Math.ceil(ms / 1000));
    if (arc) arc.style.strokeDashoffset = arc.dataset.c * (1 - Math.min(1, ms / (total * 1000)));
  };
  Rest.stop(); Rest.iv = setInterval(tick, 200); tick();
  // The face-down card is dealt in when rest starts (not when the app is reopened mid-rest).
  const rk = `${g.done.length}-${g.skips}`;
  if (restView.key !== rk) { restView.key = rk; if (motionOn()) dealIn($app.querySelector('.restcard'), g.mode, true); }
  document.getElementById('rest-skip').onclick = () => { if (dealing) return; Rest.stop(); g.restUntil = 0; save(); play.flipFrom = restFlyer(); render(); };
  document.getElementById('rest-add').onclick = () => { g.restUntil += 15000; save(); tick(); };
  document.getElementById('end').onclick = () => {
    document.getElementById('modal').innerHTML = `<div class="modal"><div class="sheet">
      <h2>End Workout?</h2><p>Your last card already counted.</p>
      <button class="btn primary" id="yes">End Workout</button>
      <button class="btn ghost" id="keep">Keep Going</button></div></div>`;
    document.getElementById('yes').onclick = () => { Rest.stop(); toResults(g); };
    document.getElementById('keep').onclick = () => { document.getElementById('modal').innerHTML = ''; };
  };
}

// ---------- Countdown timer for timed cards: "integrated" (a strip under the card) or "full" (fills the screen) ----------
// Small line icons for the timer buttons, all drawn the same size as the button text.
const TI = {
  play: '<svg class="ti" viewBox="0 0 16 16"><path d="M4.5 2.8v10.4L13 8z" fill="currentColor"/></svg>',
  pause: '<svg class="ti" viewBox="0 0 16 16"><rect x="4" y="3" width="2.6" height="10" rx=".8" fill="currentColor"/><rect x="9.4" y="3" width="2.6" height="10" rx=".8" fill="currentColor"/></svg>',
  stop: '<svg class="ti" viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
  again: '<svg class="ti" viewBox="0 0 16 16"><path d="M3.2 8a4.8 4.8 0 1 0 1.5-3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M3 2.2v3.4h3.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  clock: '<svg class="ti" viewBox="0 0 16 16"><circle cx="8" cy="9" r="5.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 6.4V9l1.8 1.2M6.4 1.8h3.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
};
const Timer = {
  t: null, ctx: null, lock: null,
  ring(sz, frac, stroke) { const r = (sz - stroke) / 2, c = 2 * Math.PI * r;
    return `<svg width="${sz}" height="${sz}" viewBox="0 0 ${sz} ${sz}" aria-hidden="true"><circle cx="${sz / 2}" cy="${sz / 2}" r="${r}" fill="none" stroke="rgba(245,239,223,.15)" stroke-width="${stroke}"/>
      <circle class="arc" cx="${sz / 2}" cy="${sz / 2}" r="${r}" fill="none" stroke="#c8a24a" stroke-width="${stroke}" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - frac)}" transform="rotate(-90 ${sz / 2} ${sz / 2})" data-c="${c}"/></svg>`; },
  fmt: s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`,
  markup(secs, c) {
    if (timerPref().style === 'integrated') return `<div class="tstrip" id="tstrip">${Timer.ring(56, 1, 6)}<div class="tx"><b>${Timer.fmt(secs)}</b><small>${c.type === 'secSide' ? 'Each side' : 'Timer'}</small></div><button class="tbtn" id="tgo">${TI.play}Start</button></div>`;
    return `<button class="tstart" id="tgo">${TI.clock}Start ${secs} sec timer</button>`;
  },
  wire(secs, c) { document.getElementById('tgo').onclick = () => Timer.start(secs, c); },
  // Sounds: a short tick for 3-2-1 and a triple beep at the end. The audio is unlocked by the Start tap (needed on iPhone).
  beep(freq, len, at = 0) { if (!Sfx.on('beeps')) return; const x = Timer.ctx; if (!x) return; const o = x.createOscillator(), g = x.createGain(), t0 = x.currentTime + at;
    o.frequency.value = freq; o.type = 'sine'; g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.4, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
    o.connect(g); g.connect(x.destination); o.start(t0); o.stop(t0 + len + 0.02); },
  start(secs, c) {
    Timer.stop();
    Timer.ctx = Sfx.audio();
    try { navigator.wakeLock && navigator.wakeLock.request('screen').then(l => Timer.lock = l).catch(() => {}); } catch (e) {}
    const full = timerPref().style !== 'integrated', lead = timerPref().leadIn ? 3 : 0;
    if (full) {
      document.body.insertAdjacentHTML('beforeend', `<div class="tfull" id="tfull"><div class="nm">${esc(c.name)}</div><div class="sb">${lead ? 'Get in position' : `${secs} sec${c.type === 'secSide' ? ' · each side' : ''}`}</div>
        <div class="dial">${Timer.ring(250, 1, 10)}<b></b></div><div class="hint"></div><div class="brow"></div></div>`);
    }
    Timer.t = { secs, c, full, phase: lead ? 'lead' : 'run', end: Date.now() + (lead || secs) * 1000, paused: 0, last: -1 };
    Timer.t.iv = setInterval(Timer.tick, 100); Timer.tick(); Timer.buttons();
  },
  el(sel) { return document.querySelector((Timer.t && Timer.t.full ? '#tfull ' : '#tstrip ') + sel); },
  tick() {
    const T = Timer.t; if (!T || T.paused) return;
    if (!T.full && !document.getElementById('tstrip')) return Timer.stop();
    const left = Math.max(0, Math.ceil((T.end - Date.now()) / 1000)), arc = Timer.el('.arc'), num = Timer.el(T.full ? '.dial b' : '.tx b');
    if (T.phase === 'lead') {
      if (left !== T.last && left > 0) { Timer.beep(660, 0.12); Sfx.buzz('lead', 40); }
      num.textContent = left || 'Go'; num.classList.add('lead'); if (arc) arc.style.strokeDashoffset = 0;
      if (T.full) Timer.el('.hint').textContent = left ? `Starting in ${left}…` : '';
      T.last = left;
      if (Date.now() >= T.end) { T.phase = 'run'; T.end = Date.now() + T.secs * 1000; T.last = -1; num.classList.remove('lead'); Timer.beep(990, 0.25);
        if (T.full) { Timer.el('.sb').textContent = `${T.secs} sec${T.c.type === 'secSide' ? ' · each side' : ''}`; Timer.el('.hint').textContent = ''; }
        Timer.buttons(); }
      return;
    }
    const frac = Math.max(0, (T.end - Date.now()) / (T.secs * 1000));
    num.textContent = Timer.fmt(left); if (arc) arc.style.strokeDashoffset = arc.dataset.c * (1 - frac);
    if (!T.full) Timer.el('.tx small').textContent = 'Hold it…';
    if (Date.now() >= T.end) Timer.finish();
  },
  finish() {
    const T = Timer.t; clearInterval(T.iv); T.phase = 'done';
    [0, 0.3, 0.6].forEach(d => Timer.beep(1046, 0.22, d)); Sfx.buzz('zero', [200, 100, 200, 100, 300]);
    const num = Timer.el(T.full ? '.dial b' : '.tx b'); num.textContent = 'Time!'; num.classList.add('time');
    if (T.full) Timer.el('.hint').textContent = T.c.type === 'secSide' ? 'Switch sides and go again, or move on.' : 'Beep! Nice hold.';
    else Timer.el('.tx small').textContent = `${T.secs} seconds done`;
    Timer.release(); Timer.buttons();
  },
  buttons() {
    const T = Timer.t; if (!T) return;
    const again = TI.again + (T.c.type === 'secSide' ? 'Other side' : 'Again');
    if (T.full) {
      const row = Timer.el('.brow');
      row.innerHTML = T.phase === 'done' ? `<button class="ghost" data-t="again">${again}</button><button data-t="next">Done, Next Card</button>`
        : T.phase === 'lead' ? `<button class="ghost" data-t="close">${TI.stop}Cancel</button>`
        : `<button class="ghost" data-t="pause">${T.paused ? TI.play + 'Resume' : TI.pause + 'Pause'}</button><button class="ghost" data-t="close">${TI.stop}Stop</button>`;
      row.onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; Timer.act(b.dataset.t); };
    } else {
      const b = document.getElementById('tgo');
      b.className = 'tbtn' + (T.phase === 'run' ? ' ghost' : '');
      b.innerHTML = T.phase === 'done' ? again : T.phase === 'lead' ? TI.stop + 'Cancel' : T.paused ? TI.play + 'Resume' : TI.pause + 'Pause';
      b.onclick = () => Timer.act(T.phase === 'done' ? 'again' : T.phase === 'lead' ? 'reset' : 'pause');
    }
  },
  act(what) {
    const T = Timer.t; if (!T) return;
    if (what === 'pause') { if (T.paused) { T.end += Date.now() - T.paused; T.paused = 0; } else T.paused = Date.now(); Timer.buttons(); }
    else if (what === 'again') Timer.start(T.secs, T.c);
    else if (what === 'close') Timer.stop();
    else if (what === 'next') { Timer.stop(); document.getElementById('done').click(); }
    else if (what === 'reset') { const { secs, c } = T; Timer.stop(); const s = document.getElementById('tstrip'); if (s) { s.outerHTML = Timer.markup(secs, c); Timer.wire(secs, c); } }
  },
  release() { try { Timer.lock && Timer.lock.release(); } catch (e) {} Timer.lock = null; },
  stop() {
    if (Timer.t) clearInterval(Timer.t.iv); Timer.t = null; Timer.release();
    const f = document.getElementById('tfull'); if (f) f.remove();
  },
};

// Results: the Fatigue panel (how high the level climbed, points Fatigue added, levels lost to skips).
function fzPanel(f) {
  const n = Math.max(10, f.top), bars = Array.from({ length: n }, (_, i) => `<i class="${i < f.top ? 'on' : ''}" style="height:${Math.round((i + 1) / n * 100)}%"></i>`).join('');
  return `<section class="panel"><h2>Fatigue</h2><div class="fzclimb" aria-hidden="true">${bars}</div>
    <div class="row"><span>Top level reached</span><b>Level ${f.top}</b></div>
    <div class="row"><span>Fatigue points</span><b>${f.pts >= 0 ? '+' : ''}${f.pts}</b></div>
    <div class="row last"><span>Levels lost to skips</span><b>${f.lost}</b></div></section>`;
}
function results() {
  const r = db.lastResult;
  if (!r) return go('menu');
  const bonus = r.log.filter(l => l.bonus && l.pts !== 0);
  // The gold line under the title: mode and settings. Fatigue and Beat the Clock are left to the nameplate below it.
  const rtags = (r.pyr ? [pyrName(r.pyr)] : []).concat(otherTags(r));
  const bmath = l => l.id === 'BTC' && r.btc ? `<small class="bm">${Timer.fmt(r.btc.left)} left → ${esc(btcMath(r.btc, r.ws, repsModeOf(r)))}</small>` : '';
  $app.innerHTML = `
    <header class="top rhead"><img class="rback" src="${backOf(r.mode || 'deck', r)}" alt=""><h1>Workout Complete</h1>
      <small class="rk">${esc([modeName(r)].concat(rtags).join(' · '))}</small>${lookOf(r) ? `<div class="fzwrap">${plateOf(r)}</div>` : '<div class="rorn"><i></i><b>✦</b><i></i></div>'}</header>
    <section class="panel center">
      <div class="bigscore"><b>${r.points}</b><span>points</span></div>
      <div class="bigscore small"><b>${r.cards} / ${r.total || 52}</b><span>cards completed</span></div>
      ${r.skips ? `<p class="muted">${r.pyr ? pyrSkipLine(r) : `${r.skips} skip${r.skips > 1 ? 's' : ''}`}</p>` : ''}
    </section>
    ${r.pyr ? pyrPanel(r) : ''}
    ${r.btc ? btcPanel(r) : ''}
    ${r.fz ? fzPanel(r.fz) : ''}
    ${bonus.length ? `<section class="panel"><h2>Bonuses and Penalties</h2>${bonus.map(l => `<div class="row"><span>${esc(l.note)}${bmath(l)}</span><b>${l.pts > 0 ? '+' : ''}${l.pts}</b></div>`).join('')}</section>` : ''}
    <div class="rfoot"><button class="btn primary big" data-go="menu">Main Menu</button></div>
    <div id="modal"></div>`;
  render.view = null;
  // Pop-ups wait until the Gather the Deck transition has landed (results.wait is its promise).
  const pops = () => { if (db.lastResult !== r || !$app.querySelector('.rhead')) return;
    if (r.btc && r.btc.cleared && !r.btc.paused && !r.btc.seen) { r.btc.seen = true; save(); btcClearedPop(r); }
    else if (r.ask && signedIn) askSaveSheet(r); };
  if (results.wait) results.wait.then(pops); else pops();
}
// Results: the Beat the Clock panel (time used against time left, and the time bonus).
function btcPanel(r) {
  const b = r.btc, total = btcLim(b) * 60, w = Math.min(100, Math.round(b.used / total * 100));
  const why = b.out ? 'Clear the deck before time runs out to earn it' : b.paused ? 'The clock was paused, so there is no time bonus'
    : !b.cleared ? 'Clear the whole deck to earn it' : esc(btcMath(b, r.ws, repsModeOf(r)));
  return `<section class="panel btcp"><h2>Beat the Clock · ${BTC_NAME[b.min] || b.min + ' min'}</h2><div class="tbar${b.out ? ' out' : ''}"><i style="width:${b.out ? 100 : w}%"></i></div>
    <div class="tlbl"><span>${Timer.fmt(b.used)} used</span><span>${b.out ? 'Time ran out' : `${Timer.fmt(b.left)} left`}</span></div>
    <div class="row last"><span>Time bonus<small>${why}</small></span><b>${b.bonus ? '+' + b.bonus : 0}</b></div></section>`;
}
// The moment the deck is cleared in time: minutes left, the bonus math and the total.
function btcClearedPop(r) {
  const m = document.getElementById('modal'); if (!m) return;
  const b = r.btc, parts = btcMult(r.ws, repsModeOf(r)).parts;
  Sfx.play('bonus', 0.3);
  m.innerHTML = `<div class="modal fzmodal" id="tb-bg"><div class="fzpop tbpop"><small>Deck cleared</small><b>${Timer.fmt(b.left)} left</b><p>You beat the clock!</p>
    <div class="tbmath"><span>${b.mins} min</span><i>×</i><span>${BTC_RATE[b.min]} pt${BTC_RATE[b.min] === 1 ? '' : 's'}</span>${parts.map(x => `<i>×</i><span>${x}</span>`).join('')}</div>
    <div class="tbtot">+${b.bonus} pts</div><button class="btn primary" id="tb-ok">See Results</button></div></div>`;
  const close = () => { m.innerHTML = ''; if (r.ask && signedIn) askSaveSheet(r); };
  document.getElementById('tb-ok').onclick = close;
  document.getElementById('tb-bg').onclick = e => { if (e.target.id === 'tb-bg') close(); };
}
// After a workout with changed settings: save them as a named quick setting, or update the saved setup they came from.
function askSaveSheet(r, asNew) {
  const m = document.getElementById('modal'); if (!m) return;
  const from = r.ws && db.game == null && r.wsFrom ? wsSet(r.wsFrom) : null;
  const done = msg => { r.ask = null; save(); m.innerHTML = ''; if (msg) toast([msg]); };
  const pills = wsTags(r.ws, repsModeOf(r)).concat(r.ws.rest ? [`Rest ${r.ws.rest}s`] : [], r.ws.rest && r.ws.chime ? ['Chime on'] : [], r.ws.auto ? ['Auto-start'] : []);
  if (r.ask === 'update' && from && !asNew) {
    m.innerHTML = `<div class="modal"><div class="sheet wsheet"><h2>You changed "${esc(from.name)}"</h2>
      <p class="muted small center">Keep these changes for next time?</p><div class="wpills">${pills.map(x => `<span>${esc(x)}</span>`).join('')}</div>
      <button class="btn primary" id="as-up">Update "${esc(from.name)}"</button><button class="btn" id="as-new">Save as a New One</button><button class="btn ghost" id="as-no">Keep It as It Was</button></div></div>`;
    m.querySelector('#as-up').onclick = () => { saveWsSet(null, r.ws, from.id); done(`Updated ${from.name}`); };
    m.querySelector('#as-new').onclick = () => askSaveSheet(r, true);
    m.querySelector('#as-no').onclick = () => done();
    return;
  }
  const guess = (wsTags(r.ws, repsModeOf(r)).slice(0, 2).join(' · ') || (r.ws.rest ? `Rest ${r.ws.rest}s` : 'My setup')).slice(0, 24);
  m.innerHTML = `<div class="modal"><div class="sheet wsheet"><h2>Save These Settings?</h2>
    <p class="muted small center">You changed the settings for this workout. Save them to use again with one tap.</p>
    <div class="wpills">${pills.map(x => `<span>${esc(x)}</span>`).join('')}</div>
    <form id="as-form"><label class="field"><span>Name</span><input class="email" name="n" maxlength="24" value="${esc(guess)}" required></label>
    <button class="btn primary" type="submit">Save to Quick Settings</button></form>
    <button class="btn ghost" id="as-no">No Thanks</button></div></div>`;
  m.querySelector('#as-form').onsubmit = e => { e.preventDefault(); const n = e.target.n.value.trim().slice(0, 24); if (!n) return; saveWsSet(n, r.ws); done(`Saved ${n} to quick settings`); };
  m.querySelector('#as-no').onclick = () => done();
}

// ---------- One workout's page ("Laid-out Hand"): the cards you played fanned out, stat tiles, then play by play ----------
const SUIT_LOOK = id => id[0] === 'W' ? { sym: '★', col: 'var(--gold-dark)' } : { sym: SUITS[id[0]].symbol, col: SUITS[id[0]].color };
function hand() {
  const h = db.history.find(x => x.date === render.handDate);
  if (!h) return go('mydeck');
  const d = new Date(h.date), mode = h.pyr ? h.pyr.deck : h.mode || 'deck';
  const log = h.log || [], played = log.filter(l => !l.bonus && !/^Skipped/.test(l.note) && l.note !== 'Repeat set skipped');
  const n = played.length, step = n > 1 ? Math.min(6.5, 110 / (n - 1)) : 0;
  const fan = played.map((l, i) => { const c = cardInfo(l.id, mode), k = SUIT_LOOK(l.id), num = c.wild ? 'W' : c.n;
    return `<div class="hp-c" style="transform:rotate(${((i - (n - 1) / 2) * step).toFixed(2)}deg)"><i style="color:${k.col}">${num}<br>${k.sym}</i><em style="color:${k.col}">${k.sym}</em></div>`; }).join('');
  // Play by play: one row per card. A bonus or penalty is shown under the card that earned it, not as a row of its own.
  const sign = v => `${v > 0 ? '+' : ''}${v}`, items = [], extras = [];
  log.forEach(l => {
    if (l.id === 'CLEAN' || l.id === 'BTC') return extras.push(l);
    if (/^Skip chain/.test(l.note)) return items.push({ id: l.id, pts: 0, note: 'Skipped, moved to bottom', adds: [l] });
    if (l.bonus) { const last = items[items.length - 1]; return last ? last.adds.push(l) : extras.push(l); }
    items.push(Object.assign({ adds: [] }, l));
  });
  const addLine = a => `<div class="hp-add${a.pts < 0 ? ' neg' : ''}"><span>✦ ${esc(a.note)}</span><b>${sign(a.pts)}</b></div>`;
  // The Pyramid: a gold header over each peak's cards.
  let pkAt = null;
  const pkHead = l => { if (!h.pyr || l.pk == null || l.pk === pkAt) return ''; pkAt = l.pk; const pk = h.pyr.peaks[l.pk];
    return `<div class="pkh"><span>${peakTitle(h.pyr, l.pk)}<small class="${pyrClean(pk) ? '' : 'no'}">${pyrClean(pk) ? '✓ Clean' : pk.skips ? `${pk.skips} skipped` : `${pk.done} of ${pk.n}`}</small></span><em>${pk.pts} pts</em></div>`; };
  const rows = items.map(l => { const c = cardInfo(l.id, mode), k = SUIT_LOOK(l.id);
    return `${pkHead(l)}<div class="row hp-row"><div class="hp-main"><span><i style="color:${k.col}">${k.sym}</i> ${esc(c.name)}${l.note ? ` <small class="muted">· ${esc(l.note)}</small>` : ''}</span><b>${sign(l.pts)}</b></div>${l.adds.map(addLine).join('')}</div>`; }).join('')
    + extras.map(a => `<div class="row hp-row">${addLine(a)}</div>`).join('');
  $app.innerHTML = `
    <header class="top">${render.handFrom === 'history' ? backTo('history', 'History') : backTo('mydeck', 'MyDeck')}<div class="orn"><i></i><b>✦</b><h1>${MON[d.getMonth()]} ${d.getDate()}</h1><b>✦</b><i></i></div>
      <p class="hp-sub">${modeName(h)}${h.pyr ? ` · ${pyrName(h.pyr)}` : ''}${otherTags(h).length ? ` · ${esc(otherTags(h).join(' · '))}` : ''} · ${d.toLocaleDateString('en-US', { weekday: 'long' })}${d.getFullYear() !== new Date().getFullYear() ? `, ${d.getFullYear()}` : ''}</p>${lookOf(h) ? `<div class="fzwrap">${plateOf(h)}</div>` : ''}</header>
    ${n ? `<div class="hp-fan${lookOf(h) ? ' m-' + lookOf(h) : ''}">${fan}</div>` : ''}
    <div class="hp-tiles"><div><b>${n0(h.points)}</b><small>Points</small></div><div><b>${h.cards}</b><small>Cards</small></div><div><b>${h.skips || 0}</b><small>Skips</small></div>${h.pyr ? `<div><b>${h.pyr.peaks.filter(pyrClean).length} / ${h.pyr.peaks.length}</b><small>Clean peaks</small></div>` : `<div><b>${bestRunOf(h)}</b><small>Best combo</small></div>`}</div>
    <section class="panel"><h2>Play by Play</h2>${rows || '<p class="muted small">Card-by-card detail is only kept for your 50 most recent workouts.</p>'}</section>
    ${render.confirmDelHand ? `<section class="panel confirm" id="hand-del-panel"><h2>Delete This Workout?</h2>
        <p class="small">This removes the ${MON[d.getMonth()]} ${d.getDate()} workout (${n0(h.points)} points, ${h.cards} cards) from your history and career stats. This can't be undone.</p>
        <button class="btn danger" id="hand-del-yes">Yes, Delete Workout</button><button class="btn ghost" id="hand-del-no">Cancel</button></section>`
      : `<button class="tile2 danger hand-del" id="hand-del"><b>Delete This Workout</b><small>Remove it from your history</small></button>`}`;
  requestAnimationFrame(centerFan);
  if (render.confirmDelHand) requestAnimationFrame(() => { const p = document.getElementById('hand-del-panel'); if (p) p.scrollIntoView({ block: 'center' }); });
}
// Hand page: tap the fanned hand and it gathers, flips over and grows into the card back this workout earned.
// Tap again and the back flips to the face and the hand fans out again.
let fanBusy = false;
async function fanFlip(f) {
  const h = db.history.find(x => x.date === render.handDate); if (!h || fanBusy) return;
  const cards = [...f.querySelectorAll('.hp-c')], top = cards[cards.length - 1], open = f.classList.contains('shown');
  let back = f.querySelector('.hp-back');
  if (!back) { back = document.createElement('img'); back.className = 'hp-back'; back.alt = ''; back.src = backOf(h.mode || 'deck', h); f.appendChild(back); }
  // Grow the back into the open space between the title plate and the stat tiles, centred in it.
  const sub = $app.querySelector('header.top') || $app.querySelector('.hp-sub'), tiles = $app.querySelector('.hp-tiles');
  // Measure the back at its small size: once it's shown it is scaled up, so reuse the numbers worked out when it opened.
  if (!open) { back.style.cssText = 'display:block'; const r = back.getBoundingClientRect(); back.style.display = ''; back._r = { top: r.top, height: r.height }; }
  const br = back._r;
  const gapTop = sub ? sub.getBoundingClientRect().bottom : br.top - 120, gapBot = tiles ? tiles.getBoundingClientRect().top : br.top + br.height + 120;
  const s = Math.max(1, Math.min(2.4, (gapBot - gapTop - 44) / br.height)), dy = (gapTop + gapBot) / 2 - (br.top + br.height / 2);
  // Lay the back out at its full grown size so it draws sharp, and shrink it down with a transform when small
  // (scaling a small picture up is what made it blurry). Its centre stays where the small card's centre was.
  Object.assign(back.style, { width: 62 * s + 'px', height: 88 * s + 'px', marginLeft: -31 * s + 'px', bottom: -44 * (s - 1) + 'px', borderRadius: 5 * s + 'px' });
  const k = 1 / s, SMALL = `scale(${k}) scaleX(0.001)`, MID = `translateY(${dy * .4}px) scale(${1.15 * k}) scaleX(1)`;
  const rot = c => c.style.transform, ease = 'cubic-bezier(.5,0,.3,1)', BIG = `translateY(${dy}px) scale(1)`;
  const go = (el, k, o) => el.animate(k, Object.assign({ easing: ease, fill: 'forwards' }, o)).finished;
  if (!motionOn()) { f.classList.toggle('shown'); cards.forEach(c => c.style.visibility = open ? '' : 'hidden'); if (open) back.style.cssText = ''; else Object.assign(back.style, { display: 'block', transform: BIG }); return; }
  fanBusy = true;
  try {
    if (!open) {
      await Promise.all(cards.map(c => go(c, [{ transform: rot(c) }, { transform: 'rotate(0deg)' }], { duration: 420 })));
      cards.slice(0, -1).forEach(c => c.style.visibility = 'hidden');
      await go(top, [{ transform: 'rotate(0deg) scaleX(1)' }, { transform: 'rotate(0deg) scaleX(0.001)' }], { duration: 160, easing: 'cubic-bezier(.6,0,1,1)' });
      top.style.visibility = 'hidden'; back.style.display = 'block';
      await go(back, [{ transform: SMALL }, { transform: MID, offset: .45 }, { transform: BIG }], { duration: 560, easing: 'cubic-bezier(.2,.8,.2,1)' });
      f.classList.add('shown');
    } else {
      await go(back, [{ transform: BIG }, { transform: MID, offset: .6 }, { transform: SMALL }], { duration: 460, easing: 'cubic-bezier(.5,0,.8,.6)' });
      back.style.display = ''; back.getAnimations().forEach(x => x.cancel());
      top.style.visibility = '';
      await go(top, [{ transform: 'rotate(0deg) scaleX(0.001)' }, { transform: 'rotate(0deg) scaleX(1)' }], { duration: 160, easing: 'cubic-bezier(0,0,.4,1)' });
      cards.forEach(c => c.style.visibility = '');
      await Promise.all(cards.map(c => go(c, [{ transform: 'rotate(0deg)' }, { transform: rot(c) }], { duration: 480, easing: 'cubic-bezier(.3,1.3,.5,1)' })));
      cards.forEach(c => c.getAnimations().forEach(x => x.cancel()));
      f.classList.remove('shown');
    }
  } finally { fanBusy = false; }
}
// Centre the fanned hand in the open space between the title and the stat tiles.
function centerFan() {
  const f = $app.querySelector('.hp-fan'), a = $app.querySelector('.hp-sub'), b = $app.querySelector('.hp-tiles');
  if (!f || !a || !b) return;
  f.style.transform = ''; const cs = [...f.children].map(c => c.getBoundingClientRect());
  const top = Math.min(...cs.map(r => r.top)), bot = Math.max(...cs.map(r => r.bottom));
  f.style.transform = `translateY(${(a.getBoundingClientRect().bottom + b.getBoundingClientRect().top) / 2 - (top + bot) / 2}px)`;
}

// Lifetime totals for the workouts in view: reps (holds apart), then every move grouped by suit in folding rows
// (one suit open at a time, the first one to start).
const holdTxt = s => s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min` : s >= 60 ? `${Math.round(s / 60)} min` : `${s} sec`;
const isHold = k => k[0] !== 'W' && k !== 'C0' && /sec/i.test(SUITS[k[0]].cards[+k.slice(1) - 1][2]);
function lifePanel(list, f) {
  const counted = list.filter(x => x.reps != null), reps = counted.reduce((a, x) => a + x.reps, 0), secs = counted.reduce((a, x) => a + (x.secs || 0), 0);
  const ex = {}; counted.forEach(x => Object.entries(x.ex || {}).forEach(([k, n]) => { ex[k] = (ex[k] || 0) + n; }));
  const groups = Object.keys(SUITS).map(su => ({ su, keys: Object.keys(ex).filter(k => k[0] === su).sort((a, b) => ex[b] - ex[a]) })).concat([{ su: 'W', keys: ex.W1 ? ['W1'] : [] }]).filter(g => g.keys.length);
  const tot = g => { const r = g.keys.filter(k => !isHold(k)).reduce((a, k) => a + ex[k], 0), h = g.keys.filter(isHold).reduce((a, k) => a + ex[k], 0);
    return [r ? `${n0(r)} reps` : '', h ? holdTxt(h) : ''].filter(Boolean).join(' · '); };
  const sym = su => su === 'W' ? '<i class="lsym" style="color:var(--gold)">★</i>' : `<i class="lsym" style="color:${SUITS[su].color}">${SUITS[su].symbol}</i>`;
  const nm = su => su === 'W' ? 'Finisher' : SUITS[su].name;
  const rows = g => g.keys.map(k => `<div class="lex"><span>${exName(k)}</span><b>${isHold(k) ? holdTxt(ex[k]) : n0(ex[k])}</b></div>`).join('');
  const open = render.lifeOpen || (groups[0] && groups[0].su);
  const body = groups.map(g => `<button class="lgrp acc2${g.su === open ? ' open' : ''}" data-life="${g.su}">${sym(g.su)}<b>${nm(g.su)}</b><em>${tot(g)}</em><u>›</u></button>${g.su === open ? rows(g) : ''}`).join('');
  return `<section class="panel lifereps"><small>${f === 'all' ? 'Lifetime' : HIST_MODES.find(m => m[0] === f)[1]}</small><b>${n0(reps)}<em>reps</em></b>
    <p>${holdTxt(secs)} of holds · ${counted.length} workout${counted.length === 1 ? '' : 's'}${counted.length < list.length ? ` (${list.length - counted.length} too old to count)` : ''}</p>
    <div class="lbreak">${body}</div></section>`;
}
// Workout History: filter chips by mode, workouts grouped by week (tap one for its hand page), then every baseline test.
const HIST_MODES = [['all', 'All'], ['deck', 'The Deck'], ['classic', 'The Classic'], ['pyramid', 'The Pyramid']];
function weekStart(iso) { const d = new Date(iso); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - d.getDay()); return d; }
function weekLabel(ws) {
  const now = weekStart(new Date().toISOString()), days = Math.round((now - ws) / 864e5);
  return days === 0 ? 'This week' : days === 7 ? 'Last week' : `Week of ${fmtDate(ws.toISOString())}`;
}
function history() {
  if (backfillReps()) save();
  const f = render.histMode || 'all';
  const list = db.history.filter(x => f === 'all' || (x.mode || 'deck') === f);
  const life = list.length ? lifePanel(list, f) : '';
  const weeks = [];
  list.forEach(x => { const ws = weekStart(x.date).getTime(); let w = weeks[weeks.length - 1]; if (!w || w.ws !== ws) weeks.push(w = { ws, items: [] }); w.items.push(x); });
  const row = x => `<button class="lrow" data-go="hand" data-date="${esc(x.date)}"><img src="${backOf(x.mode || 'deck', x)}" alt="">
    <span class="mid"><b>${modeName(x)}</b><small>${fmtDate(x.date)} · ${x.cards} / ${x.total || 52} cards</small>${lookOf(x) ? plateOf(x, true) : ''}</span>
    <span class="pts"><b>${n0(x.points)}</b><small>PTS</small></span><i>›</i></button>`;
  const moves = [['Push', 'push'], ['Sit', 'sit'], ['Bridge', 'bridge'], ['Curl', 'curl'], ['Squat', 'squat']];
  const base = db.baselines.slice().reverse().map(b => `<div class="blrow"><b>${fmtDate(b.date)}</b><span>${moves.map(([l, k]) => `<i><small>${l.toUpperCase()}</small>${b[k]}${k === 'curl' ? `<em>@${showWt(b.lb)}</em>` : ''}</i>`).join('')}</span></div>`).join('');
  $app.innerHTML = `
    <header class="top">${backTo('mydeck', 'MyDeck')}<h1>Workout History</h1></header>
    ${db.history.length ? `<div class="hchips">${HIST_MODES.map(([k, l]) => `<button data-hmode="${k}"${k === f ? ' class="on"' : ''}>${l}</button>`).join('')}</div>` : ''}
    ${life}
    ${weeks.map(w => `<div class="hweek">${weekLabel(new Date(w.ws))}<em>${w.items.length} workout${w.items.length > 1 ? 's' : ''} · ${n0(w.items.reduce((s, x) => s + x.points, 0))} pts</em></div>${w.items.map(row).join('')}`).join('')
      || `<section class="panel"><p class="muted">${db.history.length ? 'No workouts in this mode yet.' : 'No workouts yet.'}</p></section>`}
    <div class="hweek">Baseline Tests<em>${db.baselines.length} test${db.baselines.length === 1 ? '' : 's'}</em></div>
    <section class="panel">${base || '<p class="muted">No baseline tests yet.</p>'}</section>`;
}


// ---------- Flip transition: the Flip card fans out into the mode card backs and deals them into place ----------
let dealing = false;
async function dealToFlip(card) {
  if (dealing) return; dealing = true;
  const ease = 'cubic-bezier(.2,.8,.2,1)', wait = ms => new Promise(r => setTimeout(r, ms));
  const anim = (el, k, o) => el.animate(k, Object.assign({ easing: ease, fill: 'both' }, o)).finished;
  const delta = (a, b) => `translate(${b.left - a.left}px,${b.top - a.top}px) scale(${b.width / a.width},${b.height / a.height})`;
  const flyer = (src, r) => { const d = document.createElement('div'); d.className = 'flyer';
    Object.assign(d.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', backgroundImage: `url(${src})` });
    document.body.appendChild(d); return d; };
  const fs = [];
  try {
    const r = card.getBoundingClientRect();
    $app.querySelectorAll('.menuhead,.menupair').forEach(e => anim(e, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(20px)' }], { duration: 260 }));
    const W = innerWidth, H = innerHeight, w = r.width * .7, h = r.height * .7, centre = { left: W / 2 - w / 2, top: H * .45 - h / 2, width: w, height: h };
    // One card back per game mode, plus the Flip card itself on top (index NM).
    const NM = Object.keys(MODES).length, mid = NM / 2, ks = [...Array(NM).keys()];
    [...Object.keys(MODES).map(k => CARD_BACKS[k]), MENU_BACK].forEach(s => fs.push(flyer(s, r))); fs[NM].style.zIndex = 6; card.style.visibility = 'hidden';
    const fanT = k => delta(r, centre) + ` translate(${(k - mid) * w * (1 / NM)}px,${Math.abs(k - mid) * 10}px) rotate(${(k - mid) * (40 / NM)}deg)`;
    await Promise.all(fs.map(f => anim(f, [{ transform: 'none' }, { transform: delta(r, centre) }], { duration: 360 })));
    await Promise.all(fs.map((f, k) => anim(f, [{ transform: delta(r, centre) }, { transform: fanT(k) }], { duration: 360, easing: 'cubic-bezier(.3,1.4,.5,1)' })));
    await wait(250);
    go('flip');
    const imgs = [...$app.querySelectorAll('.mode img')], rs = [...$app.querySelectorAll('.top,.label,.mode')];
    rs.forEach(e => e.style.opacity = 0); imgs.forEach(i => i.style.visibility = 'hidden');
    rs.slice(0, 2).forEach((e, i) => anim(e, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: i * 80 }));
    const jobs = ks.map(k => wait(120 + k * 220).then(() => { const b = imgs[k].getBoundingClientRect();
        anim(rs[2 + k], [{ opacity: 0, transform: 'translateX(-14px)' }, { opacity: 1, transform: 'none' }], { duration: 340, delay: 240 });
        return anim(fs[k], [{ transform: fanT(k) }, { transform: fanT(k) + ' translateY(-18px)', offset: .15 }, { transform: delta(r, b) + ' rotate(-8deg)', offset: .7 }, { transform: delta(r, b) }], { duration: 600 }); })
      .then(() => { imgs[k].style.visibility = ''; fs[k].remove(); }));
    // The Flip card itself is dealt up and off the screen with a little spin.
    const c = `translate(${r.width / 2}px,${r.height / 2}px)`, uc = `translate(${-r.width / 2}px,${-r.height / 2}px)`;
    const tail = wait(120 + NM * 220).then(() => Promise.all([
      anim(fs[NM], [{ transform: fanT(NM) }, { transform: fanT(NM) + ' translateY(-18px)', offset: .15 },
        { transform: delta(r, { left: W / 2 - w / 2 + w * .35, top: -h * 1.5, width: w, height: h }) + ' rotate(28deg)' }], { duration: 560, easing: 'cubic-bezier(.4,0,.7,.2)' }),
      fs[NM].animate([{ transform: `${c} rotate(0deg) ${uc}` }, { transform: `${c} rotate(0deg) ${uc}`, offset: .15 }, { transform: `${c} rotate(160deg) ${uc}` }],
        { duration: 560, easing: 'cubic-bezier(.45,0,.75,.4)', composite: 'add', fill: 'both' }).finished,
      anim(rs[rs.length - 1], [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 340, delay: 200 })]));
    await Promise.all([...jobs, tail]);
  } catch (e) { if (render.view !== 'flip') go('flip'); }
  fs.forEach(f => f.remove());
  $app.querySelectorAll('*').forEach(e => { e.style.opacity = ''; e.style.visibility = ''; e.getAnimations().forEach(a => a.cancel()); });
  dealing = false;
}

document.addEventListener('click', e => {
  const pc = e.target.closest('#pcard'); if (pc) { pc.classList.toggle('flipped'); return; }
  if (e.target.closest('#clear-hist')) { render.confirmClear = true; render.baseDel = null; render(); return; }
  if (e.target.closest('#clear-no')) { render.confirmClear = false; render(); return; }
  if (e.target.closest('#base-del')) { render.baseDel = 'choose'; render(); return; }
  if (e.target.closest('#base-prev')) { render.baseDel = 'prev'; render(); return; }
  if (e.target.closest('#base-all')) { render.baseDel = 'all'; render(); return; }
  if (e.target.closest('#base-no')) { render.baseDel = null; render(); return; }
  if (e.target.closest('#base-yes')) {
    // Remember a cutoff so syncing doesn't bring deleted baselines back from other devices.
    const all = render.baseDel === 'all', latest = currentBaseline();
    db.baselinesFrom = all ? new Date().toISOString() : latest.date;
    db.baselines = all ? [] : db.baselines.filter(x => x.date >= latest.date);
    render.baseDel = null; save(); render(); toast([all ? 'All baselines deleted' : 'Previous baselines deleted']); return;
  }
  if (e.target.closest('#hand-del')) { render.confirmDelHand = true; render(); return; }
  if (e.target.closest('#hand-del-no')) { render.confirmDelHand = false; render(); return; }
  if (e.target.closest('#hand-del-yes')) {
    // Remember the deleted workout so syncing doesn't bring it back from other devices.
    const date = render.handDate;
    db.history = db.history.filter(x => x.date !== date);
    db.deletedWorkouts = [...new Set([...(db.deletedWorkouts || []), date])];
    render.confirmDelHand = false; save(); go(render.handFrom === 'history' ? 'history' : 'mydeck'); toast(['Workout deleted']); return;
  }
  if (e.target.closest('#clear-yes')) {
    // Remember when history was cleared so syncing doesn't bring old workouts back from other devices.
    db.history = []; db.clearedAt = new Date().toISOString(); render.confirmClear = false; save(); render(); toast(['History cleared']); return;
  }
  const ts = e.target.closest('[data-timer-style]'); if (ts) { setTimerPref('style', ts.dataset.timerStyle); return; }
  if (render.view === 'setup' && setupClick(e)) return;
  const wm = e.target.closest('[data-wsm]'); if (wm) { wsManage(wm.dataset.wsm); return; }
  const sp = e.target.closest('[data-set]'); if (sp && !dealing) { openSetPage(sp.dataset.set); return; }
  const pv = e.target.closest('button[data-pref]');
  if (pv) { setPref(pv.dataset.pref, pv.dataset.val); [...pv.parentNode.children].forEach(b => b.classList.toggle('on', b === pv)); return; }
  if (e.target.closest('#export-hist')) { exportHistory(); return; }
  if (e.target.closest('#del-acct')) { render.delAcct = 'confirm'; render(); return; }
  if (e.target.closest('#del-no')) { render.delAcct = null; render(); return; }
  if (e.target.closest('#del-yes')) { deleteAccount(); return; }
  if (e.target.id === 'timer-lead') { setTimerPref('leadIn', e.target.checked); return; }
  const hf = e.target.closest('.hp-fan'); if (hf) { fanFlip(hf); return; }
  const hm = e.target.closest('[data-hmode]'); if (hm) { render.histMode = hm.dataset.hmode; render(); return; }
  const lf = e.target.closest('[data-life]'); if (lf) { render.lifeOpen = render.lifeOpen === lf.dataset.life ? '-' : lf.dataset.life; render(); return; }
  const tr = e.target.closest('[data-trophy]'); if (tr) { render.trophy = tr.dataset.trophy; render(); return; }
  if (e.target.closest('#tro-back')) { render.trophy = null; render(); return; }
  const t = e.target.closest('[data-go]');
  if (!t || dealing) return;
  if (t.dataset.go === 'hand') { render.handDate = t.dataset.date; render.confirmDelHand = false; render.handFrom = render.view === 'history' ? 'history' : 'mydeck'; }
  // The menu is the default screen, so render.view can still be empty there.
  if (t.dataset.go === 'baseline' && render.view !== 'baseline') render.baseFrom = render.view || (db.game ? 'play' : 'menu');
  const motion = motionOn();
  if (motion && t.classList.contains('flipcard')) dealToFlip(t);
  else if (motion && render.view === 'flip' && t.dataset.go === 'menu') dropToMenu();
  else if (motion && $app.querySelector('.menuhead') && t.dataset.go === 'mydeck') dealToDeck();
  else if (motion && render.view === 'mydeck' && t.dataset.go === 'menu') sweepToMenu();
  else if (motion && $app.querySelector('.rhead .rback') && t.dataset.go === 'menu') settleToMenu();
  else if (motion && $app.querySelector('.menuhead') && t.dataset.go === 'settings') gearOpen();
  else if (motion && render.view === 'settings' && t.dataset.go === 'menu') gearClose();
  else if (motion && render.view === 'mydeck' && t.dataset.go === 'hand') handOpen(t);
  else if (motion && render.view === 'hand' && t.dataset.go === 'mydeck') handClose();
  else if (motion && render.view === 'flip' && t.classList.contains('mode') && ['home', 'classic', 'pyramid'].includes(t.dataset.go)) modeToSetup(t);
  else go(t.dataset.go);
});

// Settings switches: save right away, and dim the advanced rows when a master switch is off. No redraw, so the page keeps its scroll.
document.addEventListener('change', e => {
  const i = e.target.closest('input[data-pref]'); if (!i) return;
  const path = i.dataset.pref; setPref(path, i.checked);
  if (path === 'sound' || path === 'vibrate') {
    $app.querySelectorAll(`input[data-pref^="${path === 'sound' ? 'sounds.' : 'vibes.'}"]`).forEach(x => { x.disabled = !i.checked; x.closest('.switch').classList.toggle('off', !i.checked); });
    if (i.checked && path === 'sound') Sfx.play('flip'); if (i.checked && path === 'vibrate' && navigator.vibrate) navigator.vibrate(60);
  }
  if (i.checked && path.startsWith('sounds.')) { const n = path.slice(7); if (n === 'beeps') { Timer.ctx = Sfx.audio(); Timer.beep(990, 0.25); } else Sfx.play(n); }
  if (i.checked && path.startsWith('vibes.')) Sfx.buzz(path.slice(6), 60);
});
document.addEventListener('submit', async e => {
  if (e.target.id !== 'fb-form') return;
  e.preventDefault();
  const ta = e.target.querySelector('textarea'), btn = e.target.querySelector('button');
  render.fbDraft = ta.value; btn.disabled = true; btn.textContent = 'Sending…';
  const ok = await sendFeedback(ta.value);
  if (ok) { render.fbDraft = ''; if (render.setPage === 'feedback') openSetPage('help'); }
  else { btn.disabled = false; btn.textContent = 'Send Feedback'; }
});
function openSetPage(k) {
  render.setPage = k || null; render.delAcct = null; render();
  if (motionOn()) $app.querySelectorAll('.top,.panel,.cat,h2.label').forEach((el, i) =>
    el.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 240, delay: i * 40, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' }));
}
async function deleteAccount() {
  if (!window.Sync) return toast(["Can't reach your account. Check your connection and try again"]);
  render.delAcct = 'busy'; render();
  const err = await Sync.deleteAccount();
  if (err) { render.delAcct = 'confirm'; render(); toast([`Couldn't delete your account: ${err}`]); return; }
  toast(['Your account was deleted']);
}

// Preload all card images so play works offline once opened.
ALL_IDS.forEach(id => { for (const m of ['deck', 'classic']) { const i = new Image(); i.src = cardImage(id, m); } });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
applyPrefs();
render();
