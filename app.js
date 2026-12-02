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
    if (Splash.formOpen() && !matchMedia('(prefers-reduced-motion: reduce)').matches) gatherToMenu();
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
const CARD_BACKS = { deck: 'cards/back-deck.svg', classic: 'cards/back-classic.svg' };
const MENU_BACK = 'cards/back-menu.svg';   // the Flip card on the main menu
const cardImage = (id, mode) => (mode === 'classic' && id[0] !== 'W' ? `cards/classic/${id}.webp` : `cards/${id}.webp`);

// Returns {main, sub} text for a card, with reps doubled when asked.
function cardLabel(id, b, doubled, mode) {
  const c = cardInfo(id, mode);
  const x = doubled ? 2 : 1;
  if (id === 'W2') return { main: 'NEXT CARD ×2', sub: 'Split into 2 sets if you need to' };
  if (mode === 'classic') {
    if (id === 'W1') return { main: `${10 * x} BURPEES`, sub: `Step-back burpees${doubled ? ' · Doubled' : ''}` };
    const r = c.n * x;
    return { main: c.suit === 'A' ? `${r} @ ${b.lb} LB` : `${r} REP${r === 1 ? '' : 'S'}`, sub: `${c.name} · Card ${c.n}${doubled ? ' · Doubled' : ''}` };
  }
  if (id === 'W1') {
    const avg = (b.push + b.sit + b.bridge + b.curl + b.squat) / 5;
    return { main: `${R(avg, 30) * x} BURPEES`, sub: `Step-back burpees · 30% of your average baseline` };
  }
  const base = b[SUITS[c.suit].base];
  const r = R(base, c.pct) * x;
  const lb = b.lb;
  const main = {
    reps: `${r} REP${r === 1 ? '' : 'S'}`, side: `${r} / SIDE`, steps: `${r} STEPS EACH WAY`, sec: `${r} SEC`,
    secSide: `${r} SEC / SIDE`, hand: `${r} / HAND`, arm: `${r} / ARM`, leg: `${r} / LEG`,
    wt: `${r} @ ${lb} LB`, armWt: `${r} / ARM @ ${lb} LB`, secWt: `${r} SEC @ ${lb} LB`,
  }[c.type];
  return { main, sub: `${SUITS[c.suit].name} · Difficulty ${c.n} / 10${doubled ? ' · Doubled' : ''}` };
}

// ---------- game ----------
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function newGame(mode, lb) {
  return {
    mode,
    started: new Date().toISOString(),
    baseline: mode === 'classic' ? { lb } : currentBaseline(),
    deck: shuffle(ALL_IDS.slice()),  // deck[0] is the card showing once flipped
    flipped: false,
    points: 0,
    done: [],          // ids completed
    seq: [],           // suit cards completed since the last skip (for streaks and runs)
    skipChain: [],     // values of cards skipped in a row
    chainPenalty: 0,   // penalty already taken for the current chain
    skips: 0,
    doubleNext: false, // a Double Down was just completed
    repeat: null,      // Double Down was the last card: repeat this card
    lastDone: null,
    log: [],           // {id, pts, note}
  };
}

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

function completeCurrent(g) {
  const toasts = [];
  if (g.repeat) {
    // Repeat set after a last-card Double Down: scores the card's points again.
    const c = cardInfo(g.repeat, g.mode);
    g.points += c.value; g.log.push({ id: 'W2', pts: c.value, note: `Repeat set of ${c.name}` });
    toasts.push(`+${c.value} repeat set`);
    g.deck.shift(); g.repeat = null;
    checkClean(g, toasts);
    return toasts;
  }
  const id = g.deck.shift();
  const c = cardInfo(id, g.mode);
  g.skipChain = []; g.chainPenalty = 0;
  if (id === 'W2') {
    g.done.push(id); g.log.push({ id, pts: 0, note: 'Next card doubled' });
    if (g.deck.length === 0 && g.lastDone) {
      // Last card of the deck: do another set of the card just done.
      g.repeat = g.lastDone; g.deck.unshift('REPEAT');
    } else {
      g.doubleNext = true;
    }
    checkClean(g, toasts);
    return toasts;
  }
  const doubled = g.doubleNext; g.doubleNext = false;
  const pts = c.value * (doubled ? 2 : 1);
  g.points += pts; g.done.push(id); g.lastDone = id;
  g.log.push({ id, pts, note: doubled ? 'Doubled' : '' });
  if (doubled) toasts.push(`Doubled! +${pts}`);
  if (!c.wild) {
    g.seq.push(c);
    const b = suitBonus(g.seq);
    if (b.pts) { g.points += b.pts; g.log.push({ id, pts: b.pts, note: b.note, bonus: true }); toasts.push(`${b.note}! +${b.pts}`); }
  }
  checkClean(g, toasts);
  return toasts;
}

function checkClean(g, toasts) {
  if (!g.cleanGiven && g.skips === 0 && g.done.length === 52 && !g.repeat) {
    g.cleanGiven = true; g.points += 50;
    g.log.push({ id: 'CLEAN', pts: 50, note: 'Clean deck', bonus: true }); toasts.push('Clean deck! +50');
  }
}

function skipCurrent(g) {
  const toasts = [];
  if (g.repeat) { g.deck.shift(); g.repeat = null; g.log.push({ id: 'W2', pts: 0, note: 'Repeat set skipped' }); return toasts; }
  const id = g.deck.shift();
  const c = cardInfo(id, g.mode);
  g.deck.push(id);            // card goes to the bottom
  g.skips++; g.seq = []; g.doubleNext = false;
  g.skipChain.push(c.value);
  let pts = 0, note = 'Skipped, moved to bottom';
  if (g.skipChain.length >= 2) {
    const total = Math.ceil(g.skipChain.reduce((a, v) => a + v, 0) / 2);
    pts = -(total - g.chainPenalty); g.chainPenalty = total;
    note = `Skip chain of ${g.skipChain.length}`;
    g.log.push({ id, pts, note, bonus: true });
    g.points += pts;
    return toasts.concat(pts ? [`Skip chain ${pts}`] : []);
  }
  g.points += pts;
  g.log.push({ id, pts, note });
  return toasts;
}

function finishGame(g) {
  const result = {
    date: new Date().toISOString(), mode: g.mode || 'deck', points: g.points,
    cards: g.done.length,
    skips: g.skips, log: g.log,
  };
  result.clean = isClean(result); result.run = bestRunOf(result);
  if (result.cards > 0) db.history.unshift(result);   // don't log a workout ended before any card
  // Keep every workout for career stats, but only the latest 50 keep their card-by-card log.
  db.history.forEach((h, i) => { if (i >= 50 && h.log) { h.clean = isClean(h); h.run = bestRunOf(h); delete h.log; } });
  db.game = null; db.lastResult = result; save();
  return result;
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
  ({ menu, flip, mydeck, settings, home, classic, baseline, setup, play, results, history, hand })[view]();
  window.scrollTo(0, 0);
}
function go(view) { if (typeof Timer !== 'undefined') Timer.stop(); render.view = view; render.confirmClear = false; render(); }

const modeName = h => MODES[h.mode || 'deck'].name;
const historyRow = h => `<div class="row"><span>${fmtDate(h.date)}<br><small class="muted">${modeName(h)}</small></span><span>${h.cards} / 52 cards</span><b>${h.points} pts</b></div>`;

const ICON_DECK = '<svg viewBox="0 0 52 52" width="44" height="44" aria-hidden="true"><rect x="10" y="16" width="32" height="26" rx="4" fill="none" stroke="#8e6f27" stroke-width="2.5"/><path d="M13 12h26M16 8h20" stroke="#8e6f27" stroke-width="2.5" stroke-linecap="round"/><path d="M18 33l5-6 4 4 7-9" fill="none" stroke="#2E8B57" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ICON_GEAR = '<svg viewBox="0 0 52 52" width="44" height="44" aria-hidden="true"><g fill="none" stroke="#8e6f27" stroke-width="2.5" stroke-linecap="round"><circle cx="26" cy="26" r="7"/><path d="M26 8v6M26 38v6M8 26h6M38 26h6M13.3 13.3l4.3 4.3M34.4 34.4l4.3 4.3M13.3 38.7l4.3-4.3M34.4 17.6l4.3-4.3"/><circle cx="26" cy="26" r="13"/></g></svg>';
const backTo = (view, label) => `<button class="back" data-go="${view}">‹ ${label}</button>`;

// Main menu: Flip (pick a game mode), MyDeck (history and baselines), Settings (account).
function menu() {
  $app.innerHTML = `
    <header class="menuhead"><div class="suits">${suitDots()}</div><h1>${signedIn ? `Welcome back${userName() ? `, ${esc(userName())}` : ''}` : 'Welcome, guest'}</h1><div class="menutag">Play your cards right</div></header>
    <button class="flipcard" data-go="flip" aria-label="Flip: choose a game mode" style="background-image:url(${MENU_BACK})"><span>Flip</span></button>
    <div class="menupair">
      <button class="tile" data-go="mydeck">${ICON_DECK}<b>MyDeck</b><small>History and baselines</small></button>
      <button class="tile" data-go="settings">${ICON_GEAR}<b>Settings</b><small>${signedIn ? 'Email, password and more' : 'Sign in to save your workouts'}</small></button>
    </div>`;
}

function flip() {
  $app.innerHTML = `
    <header class="top">${backTo('menu', 'Menu')}<div class="fliphead"><small>Choose your game</small><h1>Flip</h1><i></i><p>Pick a mode. Shuffle up.</p></div></header>
    <h2 class="label">Game modes</h2>
    ${Object.entries(MODES).map(([k, m]) => `<button class="mode" data-go="${k === 'deck' ? 'home' : 'classic'}">
      <img src="${CARD_BACKS[k]}" alt="">
      <span><b>${m.name}</b><small>${m.blurb}</small></span><i>›</i></button>`).join('')}
    <div class="mode soon"><span class="soonback">+</span><span><b>More modes</b><small>Coming later</small></span></div>`;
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
  c.fav = fav ? (fav[0] === 'classic' ? 'Classic' : 'Deck') : '—';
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
        <tr>${b ? `<td>${b.push}</td><td>${b.sit}</td><td>${b.bridge}</td><td>${b.curl}@${b.lb}lbs</td><td>${b.squat}</td>` : '<td>—</td><td>—</td><td>—</td><td>—</td><td>—</td>'}</tr></table>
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
  const hand = h.slice(0, 3).map(x => `<button class="hcard" data-go="hand" data-date="${esc(x.date)}"><img src="${CARD_BACKS[x.mode || 'deck']}" alt="">
      <span><b>${fmtDate(x.date)}</b><small>${modeName(x)}</small></span>
      <span class="hcard-p">${n0(x.points)}<small>POINTS</small></span><span class="hcard-c">${x.cards} / 52 cards</span></button>`).join('');
  const moves = [['Push', 'push'], ['Sit', 'sit'], ['Bridge', 'bridge'], ['Curl', 'curl'], ['Squat', 'squat']];
  const delta = k => { const d = b[k] - first[k]; return bs.length < 2 || !d ? '<span class="eq">–</span>' : d > 0 ? `<span class="up">▲ ${d}</span>` : `<span class="dn">▼ ${-d}</span>`; };
  const left = b ? 7 - daysSince(b.date) : 0;
  $app.innerHTML = `
    <header class="top">${backTo('menu', 'Menu')}<div class="orn"><i></i><b>✦</b><h1>MyDeck</h1><b>✦</b><i></i></div><div class="orn-suits">${suitDots()}</div></header>
    ${signedIn ? '' : `<p class="banner">You're playing as a guest, so this goes away when you close the app.</p>`}
    ${playerCard()}
    <div class="sect"><h2>Recent hands</h2>${h.length ? '<button class="linkbtn" data-go="history">See all ›</button>' : ''}</div>
    ${hand ? `<div class="hand">${hand}</div>` : '<p class="muted small onfelt">No workouts yet. Tap Flip on the menu to start one.</p>'}
    <section class="panel"><h2>Baseline progress</h2>
      ${b ? `<p class="muted small sub">${bs.length > 1 ? `Since your first test (${new Date(first.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })})` : 'Your first test. Changes show after your next one.'}</p>
        <div class="prog">${moves.map(([l, k]) => `<div><small>${l}</small><b>${b[k]}</b>${k === 'curl' ? `<em>@${b.lb}lbs</em>` : ''}${delta(k)}</div>`).join('')}</div>
        <button class="due" data-go="baseline"><span>${left > 0 ? `Retest due in ${left} day${left === 1 ? '' : 's'}` : 'Retest due now'}</span><span>›</span></button>`
      : '<p class="muted small">No baseline yet. You take it the first time you play The Deck.</p>'}</section>
    ${render.confirmClear ? `<section class="panel confirm"><h2>Are you sure?</h2>
        <p class="small">This deletes all ${h.length} workout${h.length === 1 ? '' : 's'} and resets your career stats. Your baselines are kept. This can't be undone.</p>
        <button class="btn danger" id="clear-yes">Yes, delete all workouts</button><button class="btn ghost" id="clear-no">Cancel</button></section>`
    : render.baseDel === 'choose' ? `<section class="panel confirm"><h2>Delete baseline</h2>
        <p class="small">Choose what to delete.</p>
        <button class="btn danger" id="base-prev"${bs.length > 1 ? '' : ' disabled'}>Delete previous baselines</button>
        <p class="muted small">${bs.length > 1 ? `Keeps your current baseline from ${fmtDate(b.date)}.` : 'You only have one baseline, so there are no previous ones.'}</p>
        <button class="btn danger" id="base-all">Delete all baseline data</button>
        <p class="muted small">Includes your current baseline. The Deck will ask for a new baseline test.</p>
        <button class="btn ghost" id="base-no">Cancel</button></section>`
    : render.baseDel ? `<section class="panel confirm"><h2>Are you sure?</h2>
        <p class="small">${render.baseDel === 'prev'
          ? `This deletes ${bs.length - 1} previous baseline${bs.length === 2 ? '' : 's'} and keeps your current one from ${fmtDate(b.date)}. Your progress will count from that test.`
          : `This deletes all ${bs.length} baseline${bs.length === 1 ? '' : 's'}, including your current one. You'll take a new baseline test before your next game of The Deck.`} Your workouts are kept. This can't be undone.</p>
        <button class="btn danger" id="base-yes">${render.baseDel === 'prev' ? 'Yes, delete previous baselines' : 'Yes, delete all baselines'}</button><button class="btn ghost" id="base-no">Cancel</button></section>`
    : `<div class="tilepair"><button class="tile2 danger" id="clear-hist"${h.length ? '' : ' disabled'}><b>Clear history</b><small>${h.length ? 'Delete all workouts' : 'No workouts to clear'}</small></button>
        <button class="tile2 danger" id="base-del"${bs.length ? '' : ' disabled'}><b>Delete baseline</b><small>${bs.length ? 'Remove baseline data' : 'No baselines to delete'}</small></button></div>
      <div class="tile2 soon wide"><b>Customize</b><small>Coming later</small></div>`}`;
}

function settings() {
  $app.innerHTML = `
    <header class="top">${backTo('menu', 'Menu')}<h1>Settings</h1><p class="muted">Your account and app options.</p></header>
    ${signedIn && window.Sync ? Sync.panel() : `<section class="panel"><h2>Playing as a guest</h2>
        <p class="muted small">Nothing is saved while you're a guest. Sign in or create an account to keep your workouts and baselines.</p>
        <button class="btn primary" id="guest-signin">Sign in or sign up</button></section>`}
    ${timerPanel()}
    <section class="panel soon"><h2>More settings</h2><p class="muted small">Coming later</p></section>`;
}
// Workout timer preferences live on this device (with the rest of the local data; guests keep them until the app closes).
function timerPref() { db.prefs = db.prefs || {}; return Object.assign({ style: 'full', leadIn: true }, db.prefs.timer); }
function setTimerPref(k, v) { db.prefs = db.prefs || {}; db.prefs.timer = Object.assign(timerPref(), { [k]: v }); save(); render(); }
function timerPanel() {
  const p = timerPref(), seg = (v, label) => `<button class="${p.style === v ? 'on' : ''}" data-timer-style="${v}">${label}</button>`;
  return `<section class="panel"><h2>Workout timer</h2>
    <p class="muted small">Timed cards like planks and the wall sit get a countdown that beeps at the end.</p>
    <div class="seg">${seg('full', 'Full screen')}${seg('integrated', 'Integrated')}</div>
    <p class="muted small">${p.style === 'full' ? 'A big countdown fills the screen, easy to read from the floor.' : 'A slim timer bar sits under the card.'}</p>
    <label class="switch"><span>3-2-1 countdown before it starts</span><input type="checkbox" id="timer-lead"${p.leadIn ? ' checked' : ''}><i></i></label></section>`;
}

// ---------- Your data: export workout history (CSV, one row per workout) ----------
function historyCsv() {
  const q = v => { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  const rows = [['Date', 'Time', 'Mode', 'Points', 'Cards completed', 'Skips', 'Clean deck', 'Best combo']];
  db.history.slice().reverse().forEach(h => {
    const d = new Date(h.date), clean = h.log ? isClean(h) : h.clean, run = h.log ? bestRunOf(h) : h.run;
    rows.push([d.toLocaleDateString('en-CA'), d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }), modeName(h),
      h.points, h.cards, h.skips || 0, clean ? 'Yes' : 'No', run || 0]);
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
  show() { const el = Splash.el(); if (!el) return; el.classList.remove('leaving'); el.hidden = false; Splash.welcome(true); window.__splash.toSplash(true); },
  leave() { if (window.__splash) window.__splash.leave(); },
  formOpen() { const el = Splash.el(); return !!el && !el.hidden && !el.querySelector('.sheet-form').hidden; },
  // Swap what the bottom sheet holds: the sheet slides down, changes, and slides back up.
  async swap(fill, instant) {
    const el = Splash.el(), sheet = el.querySelector('.intro-sheet');
    const motion = !instant && !el.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches;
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
      <p class="note">Forgot your password? <button class="linkbtn" type="button" id="send-link">Email me a sign-in link</button></p>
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
      <button class="btn primary big" type="submit">Create account</button>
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
  const minis = [...intro.querySelectorAll('.intro-fan .mini')], words = [...intro.querySelectorAll('.intro-title,.intro-tag')];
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
    const parts = [...$app.querySelectorAll('.top,.banner,.pc-hint,.sect,.hand,.onfelt,.panel,.tilepair,.tile2.wide')];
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
      const glide = e.matches('.panel,.tilepair,.tile2.wide');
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
    const parts = [...$app.querySelectorAll('.banner,.pc-hint,.sect,.onfelt,.panel,.tilepair,.tile2.wide')];
    if (hand) [...hand.children].forEach(c => { const r = c.getBoundingClientRect(), f = c.cloneNode(true); f.classList.add('flyhand');
      Object.assign(f.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
      document.body.appendChild(f); flyers.push([f, r]); });
    if (hand) hand.style.visibility = 'hidden';
    // The baseline panel and tiles glide back down as they fade (the reverse of how they came in); the rest just fades.
    parts.forEach(e => e.matches('.panel,.tilepair,.tile2.wide')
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
    const parts = [...$app.querySelectorAll('.top,.panel')], first = $app.querySelector('.panel'), fr = first.getBoundingClientRect();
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
    const first = $app.querySelector('.panel'), fr = first.getBoundingClientRect();
    $app.querySelectorAll('.top,.panel').forEach(e => { if (e !== first) anim(e, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(12px)' }], { duration: 220 }); });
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
const MYDECK_PARTS = '.top,.banner,.pcard,.pc-hint,.sect,.hand,.onfelt,.panel,.tilepair,.tile2.wide';
// Where the fan's cards stack up when gathered (the unrotated card spot), and the move from a hand card to there.
const fanPile = f => { const r = f.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.bottom - 44, w: 62 }; };
const toPile = (r, p) => `translate(${p.x - (r.left + r.width / 2)}px,${p.y - (r.top + r.height / 2)}px) scale(${p.w / r.width})`;
async function handOpen(card) {
  if (dealing) return; dealing = true;
  const anim = (el, k, o) => el.animate(k, Object.assign({ easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }, o)).finished;
  const IN = 'cubic-bezier(.5,0,.8,.4)';
  let fl;
  try {
    render.handDate = card.dataset.date;
    const r = card.getBoundingClientRect(); fl = handFlyer(card, r); card.style.visibility = 'hidden';
    $app.querySelectorAll(MYDECK_PARTS).forEach(e => anim(e, [{ opacity: 1 }, { opacity: 0 }], { duration: 240 }));
    await anim(fl, [{ transform: 'none' }, { transform: 'translateY(-14px) scale(1.06)' }], { duration: 180 });
    go('hand');
    const parts = [...$app.querySelectorAll('.top,.hp-tiles,.panel')], f = $app.querySelector('.hp-fan');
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
    const f = $app.querySelector('.hp-fan'), parts = [...$app.querySelectorAll('.top,.hp-tiles,.panel')];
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
// ---------- Game modes <-> a mode's screen ("Row Opens"): the mode's row opens up into the first panel of its screen.
// Back, the panel folds down into the row. Uses tileBox/boxAt from the Settings transition. ----------
async function rowOpen(row) {
  if (dealing) return; dealing = true;
  const anim = (el, k, o) => el.animate(k, Object.assign({ easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }, o)).finished;
  let b;
  try {
    const r = row.getBoundingClientRect();
    $app.querySelectorAll('.top,.label,.mode').forEach(e => { if (e !== row) anim(e, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(12px)' }], { duration: 240 }); });
    await Promise.all([...row.children].map(ch => anim(ch, [{ opacity: 1 }, { opacity: 0 }], { duration: 200 })));
    b = tileBox(r); row.style.visibility = 'hidden';
    go(row.dataset.go);
    const parts = [...$app.querySelectorAll('.top,.panel')], first = $app.querySelector('.panel'), fr = first.getBoundingClientRect();
    parts.forEach(e => e.style.opacity = 0);
    await anim(b, [boxAt(r), boxAt(fr)], { duration: 460, easing: 'cubic-bezier(.3,.7,.2,1)' });
    first.style.opacity = ''; b.remove();
    [...first.children].forEach((e, i) => anim(e, [{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: i * 40 }));
    await Promise.all(parts.filter(e => e !== first).map((e, i) => anim(e, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: i * 80 })));
  } catch (e) { if (!['home', 'classic'].includes(render.view)) go(row.dataset.go); }
  if (b) b.remove();
  $app.querySelectorAll('*').forEach(e => { e.style.opacity = ''; e.style.visibility = ''; e.getAnimations().forEach(a => a.cancel()); });
  dealing = false;
}
async function rowClose() {
  if (dealing) return; dealing = true;
  const anim = (el, k, o) => el.animate(k, Object.assign({ easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }, o)).finished;
  let b;
  try {
    window.scrollTo(0, 0);
    const from = render.view, first = $app.querySelector('.panel'), fr = first.getBoundingClientRect();
    $app.querySelectorAll('.top,.panel').forEach(e => { if (e !== first) anim(e, [{ opacity: 1 }, { opacity: 0, transform: 'translateY(12px)' }], { duration: 220 }); });
    await Promise.all([...first.children].map(e => anim(e, [{ opacity: 1 }, { opacity: 0 }], { duration: 180 })));
    b = tileBox(fr); first.style.opacity = 0;
    go('flip');
    const row = $app.querySelector(`.mode[data-go="${from}"]`), fp = [...$app.querySelectorAll('.top,.label,.mode')];
    if (!row) throw 0;
    const r = row.getBoundingClientRect(); fp.forEach(e => e.style.opacity = 0);
    await anim(b, [boxAt(fr), boxAt(r)], { duration: 440, easing: 'cubic-bezier(.4,0,.2,1)' });
    b.remove(); row.style.opacity = '';
    [...row.children].forEach(ch => anim(ch, [{ opacity: 0 }, { opacity: 1 }], { duration: 240 }));
    await Promise.all(fp.filter(e => e !== row).map((e, i) => anim(e, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], { duration: 320, delay: i * 70 })));
  } catch (e) { if (render.view !== 'flip') go('flip'); }
  if (b) b.remove();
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
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { Splash.leave(); render.view = null; render(); } else gatherToMenu();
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

function classic() {
  const last = db.classicLb || (currentBaseline() || {}).lb || '';
  $app.innerHTML = `
    <header class="top"><button class="back" data-go="flip">‹ Flip</button><h1>The Classic</h1>
      <p class="muted">${MODES.classic.blurb}</p></header>
    <section class="panel">
      <ul class="baselines">
        ${Object.keys(CLASSIC).map(s => `<li><span style="color:${SUITS[s].color}">${SUITS[s].symbol}</span> ${SUITS[s].name}<b>${CLASSIC[s]}</b></li>`).join('')}
        <li><span>★</span> Full-Body Finisher<b>10 burpees</b></li>
      </ul>
      <p class="muted small">Scoring, streaks, runs, skips and Double Down work the same as The Deck. A full deck is 55 reps per suit.</p>
    </section>
    <form class="panel" id="cf">
      <label class="field"><span><i style="color:${SUITS.A.color}">${SUITS.A.symbol}</i> Curl weight for this workout (lb)</span>
        <input type="number" inputmode="numeric" min="1" max="999" name="lb" value="${last}" required>
        <small class="muted">Used for every Arms card in this workout.</small></label>
      <button class="btn primary big" type="submit">Set-up Workout</button>
    </form>`;
  document.getElementById('cf').onsubmit = e => {
    e.preventDefault();
    db.classicLb = Math.max(1, Math.round(+new FormData(e.target).get('lb')));
    render.mode = 'classic'; go('setup');
  };
}

function home() {
  const b = currentBaseline();
  const due = b && daysSince(b.date) >= 7;
  $app.innerHTML = `
    <header class="top"><button class="back" data-go="flip">‹ Flip</button><h1>The Deck</h1><p class="muted">${MODES.deck.blurb}</p></header>
    ${!b ? `<section class="panel"><h2>Start with your baseline test</h2>
        <p>Do one max set with good form of each benchmark move. Every card's reps come from these numbers.</p>
        <button class="btn primary" data-go="baseline">Take baseline test</button></section>`
      : `<section class="panel">
        ${due ? `<p class="banner">It's been ${daysSince(b.date)} days. Time for your weekly baseline test.</p>` : ''}
        <h2>Your baseline <span class="muted small">from ${fmtDate(b.date)}</span></h2>
        <ul class="baselines">
          ${BASELINE_FIELDS.filter(f => f.key !== 'lb').map(f => `<li><span style="color:${SUITS[f.suit].color}">${SUITS[f.suit].symbol}</span> ${f.label}<b>${b[f.key]}${f.key === 'curl' ? ` @ ${b.lb} lb` : ''}</b></li>`).join('')}
        </ul>
        <button class="btn primary big" id="deck-setup">Set-up Workout</button>
        <button class="btn ghost" data-go="baseline">${due ? 'Take this week\'s baseline test' : 'Retest baseline'}</button>
      </section>`}
  `;
  const ds = document.getElementById('deck-setup');
  if (ds) ds.onclick = () => { render.mode = 'deck'; go('setup'); };
}

function baseline() {
  const b = currentBaseline() || {};
  $app.innerHTML = `
    <header class="top"><button class="back" data-go="home">‹ Back</button><h1>Baseline test</h1>
      <p class="muted">One max set of each move, in good form. Stop at the first rep where form breaks. The last clean rep is your number.</p></header>
    <form class="panel" id="bf">
      ${BASELINE_FIELDS.map(f => `<label class="field"><span><i style="color:${SUITS[f.suit].color}">${SUITS[f.suit].symbol}</i> ${f.label}</span>
        <input type="number" inputmode="numeric" min="1" max="999" name="${f.key}" value="${b[f.key] || ''}" required>
        <small class="muted">${f.hint}</small></label>`).join('')}
      <button class="btn primary big" type="submit">Save baseline</button>
    </form>`;
  document.getElementById('bf').onsubmit = e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const nb = { date: new Date().toISOString() };
    for (const f of BASELINE_FIELDS) nb[f.key] = Math.max(1, Math.round(+fd.get(f.key)));
    db.baselines.push(nb); save();
    toast(['Baseline saved']); go('home');
  };
}

function setup() {
  const mode = render.mode || 'deck';
  db.game = newGame(mode, db.classicLb); save();
  $app.innerHTML = `
    <header class="top"><div class="suits">${suitDots()}</div><h1>Deck shuffled</h1>
      <p class="muted">${mode === 'classic' ? 'The Classic: 52 cards are ready. The number on each card is your reps' : '52 cards are ready, with this week\'s reps filled in'}. Finish the whole deck for a +50 clean deck bonus, or stop whenever you like.</p></header>
    <section class="panel center">
      ${CARD_BACKS[mode] ? `<img class="deckimg" src="${CARD_BACKS[mode]}" alt="Card back">` : `<div class="deckback"><span>${suitDots()}</span></div>`}
      <button class="btn primary big" id="begin">Begin</button>
      <button class="btn ghost" id="cancel">Cancel</button>
    </section>`;
  document.getElementById('begin').onclick = () => { db.game.flipped = true; save(); go('play'); };
  document.getElementById('cancel').onclick = () => { db.game = null; save(); go(mode === 'classic' ? 'classic' : 'home'); };
}

function play() {
  const g = db.game;
  if (!g) return go('menu');
  if (!g.flipped) { g.flipped = true; save(); }
  if (g.deck.length === 0) { finishGame(g); return go('results'); }
  const isRepeat = !!g.repeat;
  const id = isRepeat ? g.repeat : g.deck[0];
  const c = cardInfo(id, g.mode);
  const lab = cardLabel(id, g.baseline, g.doubleNext && !isRepeat, g.mode);
  const left = g.deck.length - 1;
  // Timed cards (planks, wall sit, farmer's hold) get a countdown timer, in the style picked in Settings.
  const secs = c.type && c.type.startsWith('sec') ? parseInt(lab.main, 10) : 0;
  $app.innerHTML = `
    <div class="scorebar"><div><b>${g.points}</b><small>points</small></div><div><b>${g.done.length}</b><small>of 52 done</small></div><div><b>${left}</b><small>left</small></div></div>
    ${g.doubleNext && !isRepeat ? `<p class="banner dd">Double Down! Reps and points are doubled on this card.</p>` : ''}
    ${isRepeat ? `<p class="banner dd">Double Down was the last card. Do another set of this card.</p>` : ''}
    <div class="card flip${secs && timerPref().style === 'integrated' ? ' timed' : ''}">
      <img src="${cardImage(id, g.mode)}" alt="${esc(c.name)}">
      <div class="pill${lab.main.length > 14 ? ' long' : ''}">${esc(lab.main)}</div>
      <div class="sub">${esc(lab.sub)}</div>
    </div>
    ${secs ? Timer.markup(secs, c) : ''}
    <div class="actions">
      <button class="btn primary big" id="done">${id === 'W2' && !isRepeat ? 'Got it, flip next card' : 'Done, next card'}</button>
      <div class="two">
        <button class="btn ghost" id="skip">Skip</button>
        <button class="btn ghost" id="end">End workout</button>
      </div>
    </div>
    <div id="modal"></div>`;
  if (secs) Timer.wire(secs, c);
  document.getElementById('done').onclick = () => { Timer.stop(); const t = completeCurrent(g); save(); toast(t); render(); };
  document.getElementById('skip').onclick = () => { const t = skipCurrent(g); save(); toast(t.length ? t : ['Skipped. Card moved to the bottom']); render(); };
  document.getElementById('end').onclick = () => {
    document.getElementById('modal').innerHTML = `<div class="modal"><div class="sheet">
      <h2>End workout?</h2><p>Did you finish the card that's showing (${esc(c.name)})?</p>
      <button class="btn primary" id="yes">Yes, count it</button>
      <button class="btn" id="no">No, don't count it</button>
      <button class="btn ghost" id="keep">Keep playing</button></div></div>`;
    document.getElementById('yes').onclick = () => { completeCurrent(g); finishGame(g); go('results'); };
    document.getElementById('no').onclick = () => { finishGame(g); go('results'); };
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
  beep(freq, len, at = 0) { const x = Timer.ctx; if (!x) return; const o = x.createOscillator(), g = x.createGain(), t0 = x.currentTime + at;
    o.frequency.value = freq; o.type = 'sine'; g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.4, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + len);
    o.connect(g); g.connect(x.destination); o.start(t0); o.stop(t0 + len + 0.02); },
  start(secs, c) {
    Timer.stop();
    try { Timer.ctx = Timer.ctx || new (window.AudioContext || window.webkitAudioContext)(); Timer.ctx.resume(); } catch (e) {}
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
      if (left !== T.last && left > 0) { Timer.beep(660, 0.12); if (navigator.vibrate) navigator.vibrate(40); }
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
    [0, 0.3, 0.6].forEach(d => Timer.beep(1046, 0.22, d)); if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 300]);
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
      row.innerHTML = T.phase === 'done' ? `<button class="ghost" data-t="again">${again}</button><button data-t="next">Done, next card</button>`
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

function results() {
  const r = db.lastResult;
  if (!r) return go('menu');
  const bonus = r.log.filter(l => l.bonus && l.pts !== 0);
  $app.innerHTML = `
    <header class="top"><div class="suits">${suitDots()}</div><h1>Workout complete</h1><p class="muted">${modeName(r)}</p></header>
    <section class="panel center">
      <div class="bigscore"><b>${r.points}</b><span>points</span></div>
      <div class="bigscore small"><b>${r.cards} / 52</b><span>cards completed</span></div>
      ${r.skips ? `<p class="muted">${r.skips} skip${r.skips > 1 ? 's' : ''}</p>` : ''}
    </section>
    ${bonus.length ? `<section class="panel"><h2>Bonuses and penalties</h2>${bonus.map(l => `<div class="row"><span>${esc(l.note)}</span><b>${l.pts > 0 ? '+' : ''}${l.pts}</b></div>`).join('')}</section>` : ''}
    <section class="panel"><button class="btn primary big" data-go="menu">Main menu</button></section>`;
  render.view = null;
}

// ---------- One workout's page ("Laid-out Hand"): the cards you played fanned out, stat tiles, then play by play ----------
const SUIT_LOOK = id => id[0] === 'W' ? { sym: '★', col: 'var(--gold-dark)' } : { sym: SUITS[id[0]].symbol, col: SUITS[id[0]].color };
function hand() {
  const h = db.history.find(x => x.date === render.handDate);
  if (!h) return go('mydeck');
  const d = new Date(h.date), mode = h.mode || 'deck';
  const log = h.log || [], played = log.filter(l => !l.bonus && !/^Skipped/.test(l.note) && l.note !== 'Repeat set skipped');
  const n = played.length, step = n > 1 ? Math.min(6.5, 110 / (n - 1)) : 0;
  const fan = played.map((l, i) => { const c = cardInfo(l.id, mode), k = SUIT_LOOK(l.id), num = c.wild ? 'W' : c.n;
    return `<div class="hp-c" style="transform:rotate(${((i - (n - 1) / 2) * step).toFixed(2)}deg)"><i style="color:${k.col}">${num}<br>${k.sym}</i><em style="color:${k.col}">${k.sym}</em></div>`; }).join('');
  // Play by play: one row per card. A bonus or penalty is shown under the card that earned it, not as a row of its own.
  const sign = v => `${v > 0 ? '+' : ''}${v}`, items = [], extras = [];
  log.forEach(l => {
    if (l.id === 'CLEAN') return extras.push(l);
    if (/^Skip chain/.test(l.note)) return items.push({ id: l.id, pts: 0, note: 'Skipped, moved to bottom', adds: [l] });
    if (l.bonus) { const last = items[items.length - 1]; return last ? last.adds.push(l) : extras.push(l); }
    items.push(Object.assign({ adds: [] }, l));
  });
  const addLine = a => `<div class="hp-add${a.pts < 0 ? ' neg' : ''}"><span>✦ ${esc(a.note)}</span><b>${sign(a.pts)}</b></div>`;
  const rows = items.map(l => { const c = cardInfo(l.id, mode), k = SUIT_LOOK(l.id);
    return `<div class="row hp-row"><div class="hp-main"><span><i style="color:${k.col}">${k.sym}</i> ${esc(c.name)}${l.note ? ` <small class="muted">· ${esc(l.note)}</small>` : ''}</span><b>${sign(l.pts)}</b></div>${l.adds.map(addLine).join('')}</div>`; }).join('')
    + extras.map(a => `<div class="row hp-row">${addLine(a)}</div>`).join('');
  $app.innerHTML = `
    <header class="top">${backTo('mydeck', 'MyDeck')}<div class="orn"><i></i><b>✦</b><h1>${MON[d.getMonth()]} ${d.getDate()}</h1><b>✦</b><i></i></div>
      <p class="hp-sub">${modeName(h)} · ${d.toLocaleDateString('en-US', { weekday: 'long' })}${d.getFullYear() !== new Date().getFullYear() ? `, ${d.getFullYear()}` : ''}</p></header>
    ${n ? `<div class="hp-fan">${fan}</div>` : ''}
    <div class="hp-tiles"><div><b>${n0(h.points)}</b><small>Points</small></div><div><b>${h.cards}</b><small>Cards</small></div><div><b>${h.skips || 0}</b><small>Skips</small></div><div><b>${bestRunOf(h)}</b><small>Best combo</small></div></div>
    <section class="panel"><h2>Play by play</h2>${rows || '<p class="muted small">Card-by-card detail is only kept for your 50 most recent workouts.</p>'}</section>`;
  requestAnimationFrame(centerFan);
}
// Centre the fanned hand in the open space between the title and the stat tiles.
function centerFan() {
  const f = $app.querySelector('.hp-fan'), a = $app.querySelector('.hp-sub'), b = $app.querySelector('.hp-tiles');
  if (!f || !a || !b) return;
  f.style.transform = ''; const cs = [...f.children].map(c => c.getBoundingClientRect());
  const top = Math.min(...cs.map(r => r.top)), bot = Math.max(...cs.map(r => r.bottom));
  f.style.transform = `translateY(${(a.getBoundingClientRect().bottom + b.getBoundingClientRect().top) / 2 - (top + bot) / 2}px)`;
}

function history() {
  $app.innerHTML = `
    <header class="top"><button class="back" data-go="mydeck">‹ MyDeck</button><h1>Workout history</h1></header>
    <section class="panel">${db.history.map(historyRow).join('') || '<p class="muted">No workouts yet.</p>'}</section>
    <section class="panel"><h2>Baseline history</h2>${db.baselines.slice().reverse().map(b => `<div class="row"><span>${fmtDate(b.date)}</span><span class="small">${b.push} · ${b.sit} · ${b.bridge} · ${b.curl}@${b.lb} · ${b.squat}</span></div>`).join('')}
    <p class="muted small">Push-ups · sit-ups · bridges · curls@lb · squats</p></section>`;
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
    [CARD_BACKS.deck, CARD_BACKS.classic, MENU_BACK].forEach(s => fs.push(flyer(s, r))); fs[2].style.zIndex = 6; card.style.visibility = 'hidden';
    const angles = [-20, 0, 20], fanT = k => delta(r, centre) + ` translate(${(k - 1) * w * .5}px,${Math.abs(k - 1) * 12}px) rotate(${angles[k]}deg)`;
    await Promise.all(fs.map(f => anim(f, [{ transform: 'none' }, { transform: delta(r, centre) }], { duration: 360 })));
    await Promise.all(fs.map((f, k) => anim(f, [{ transform: delta(r, centre) }, { transform: fanT(k) }], { duration: 360, easing: 'cubic-bezier(.3,1.4,.5,1)' })));
    await wait(250);
    go('flip');
    const imgs = [...$app.querySelectorAll('.mode img')], rs = [...$app.querySelectorAll('.top,.label,.mode')];
    rs.forEach(e => e.style.opacity = 0); imgs.forEach(i => i.style.visibility = 'hidden');
    rs.slice(0, 2).forEach((e, i) => anim(e, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: i * 80 }));
    const jobs = [0, 1].map(k => wait(120 + k * 260).then(() => { const b = imgs[k].getBoundingClientRect();
        anim(rs[2 + k], [{ opacity: 0, transform: 'translateX(-14px)' }, { opacity: 1, transform: 'none' }], { duration: 340, delay: 240 });
        return anim(fs[k], [{ transform: fanT(k) }, { transform: fanT(k) + ' translateY(-18px)', offset: .15 }, { transform: delta(r, b) + ' rotate(-8deg)', offset: .7 }, { transform: delta(r, b) }], { duration: 600 }); })
      .then(() => { imgs[k].style.visibility = ''; fs[k].remove(); }));
    // The Flip card itself is dealt up and off the screen with a little spin.
    const c = `translate(${r.width / 2}px,${r.height / 2}px)`, uc = `translate(${-r.width / 2}px,${-r.height / 2}px)`;
    const tail = wait(120 + 2 * 260).then(() => Promise.all([
      anim(fs[2], [{ transform: fanT(2) }, { transform: fanT(2) + ' translateY(-18px)', offset: .15 },
        { transform: delta(r, { left: W / 2 - w / 2 + w * .35, top: -h * 1.5, width: w, height: h }) + ' rotate(28deg)' }], { duration: 560, easing: 'cubic-bezier(.4,0,.7,.2)' }),
      fs[2].animate([{ transform: `${c} rotate(0deg) ${uc}` }, { transform: `${c} rotate(0deg) ${uc}`, offset: .15 }, { transform: `${c} rotate(160deg) ${uc}` }],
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
  if (e.target.closest('#clear-yes')) {
    // Remember when history was cleared so syncing doesn't bring old workouts back from other devices.
    db.history = []; db.clearedAt = new Date().toISOString(); render.confirmClear = false; save(); render(); toast(['History cleared']); return;
  }
  const ts = e.target.closest('[data-timer-style]'); if (ts) { setTimerPref('style', ts.dataset.timerStyle); return; }
  if (e.target.id === 'timer-lead') { setTimerPref('leadIn', e.target.checked); return; }
  const t = e.target.closest('[data-go]');
  if (!t || dealing) return;
  if (t.dataset.go === 'hand') render.handDate = t.dataset.date;
  const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (motion && t.classList.contains('flipcard')) dealToFlip(t);
  else if (motion && render.view === 'flip' && t.dataset.go === 'menu') dropToMenu();
  else if (motion && $app.querySelector('.menuhead') && t.dataset.go === 'mydeck') dealToDeck();
  else if (motion && render.view === 'mydeck' && t.dataset.go === 'menu') sweepToMenu();
  else if (motion && $app.querySelector('.menuhead') && t.dataset.go === 'settings') gearOpen();
  else if (motion && render.view === 'settings' && t.dataset.go === 'menu') gearClose();
  else if (motion && render.view === 'mydeck' && t.dataset.go === 'hand') handOpen(t);
  else if (motion && render.view === 'hand' && t.dataset.go === 'mydeck') handClose();
  else if (motion && render.view === 'flip' && t.classList.contains('mode') && ['home', 'classic'].includes(t.dataset.go)) rowOpen(t);
  else if (motion && ['home', 'classic'].includes(render.view) && t.dataset.go === 'flip') rowClose();
  else go(t.dataset.go);
});

// Preload all card images so play works offline once opened.
ALL_IDS.forEach(id => { for (const m of ['deck', 'classic']) { const i = new Image(); i.src = cardImage(id, m); } });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
render();
