// The Deck: optional cross-device sync through Supabase.
// Baselines and workout history are stored in one row per user (table user_data).
'use strict';
const SB_URL = 'https://bpobcolqbylzzksktktk.supabase.co';
const SB_KEY = 'sb_publishable_cayWOjt6yKb7M8opwwYYtQ_weQIE1JA';

window.Sync = (() => {
  let pendingEmail = '';
  let client = null, user = null, status = '', lastSig = null, timer = null, busy = false;
  try { client = supabase.createClient(SB_URL, SB_KEY); } catch (e) { return null; }

  const errText = e => [e && e.code, e && (e.message || e.error_description || String(e))].filter(Boolean).join(' ');
  const sig = () => JSON.stringify([db.baselines, db.history]);
  const byDate = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
  function union(local, remote) {
    const map = new Map();
    for (const x of [...(remote || []), ...(local || [])]) if (x && x.date) map.set(x.date, x);
    return [...map.values()];
  }

  async function pull() {
    if (!user || busy) return;
    busy = true; status = 'Syncing…'; refresh();
    try {
      const { data, error } = await client.from('user_data').select('data').eq('user_id', user.id).maybeSingle();
      if (error) throw error;
      const remote = (data && data.data) || {};
      db.baselines = union(db.baselines, remote.baselines).sort(byDate);
      db.history = union(db.history, remote.history).sort(byDate).reverse().slice(0, 200);
      try { localStorage.setItem(STORE, JSON.stringify(db)); } catch (e) {}
      busy = false;
      await push(true);
    } catch (e) {
      busy = false; status = 'Sync failed: ' + esc(errText(e)); refresh();
    }
  }

  async function push(force) {
    if (!user || busy) return;
    const s = sig();
    if (!force && s === lastSig) return;
    busy = true;
    try {
      const { error } = await client.from('user_data').upsert({
        user_id: user.id, data: { baselines: db.baselines, history: db.history }, updated_at: new Date().toISOString(),
      });
      if (error) throw error;
      lastSig = s; status = 'Synced ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    } catch (e) {
      status = 'Sync failed: ' + esc(errText(e));
    }
    busy = false; refresh();
  }

  function refresh() {
    const el = document.getElementById('sync-panel');
    if (el) el.outerHTML = panel();
  }

  function panel() {
    if (!user) return `<section class="panel" id="sync-panel"><h2>Sync across devices</h2>
      <p class="muted small">Sign in with your email to keep your baselines and history the same on every device.</p>
      ${pendingEmail ? `<form id="code-form"><input class="email" type="text" name="code" inputmode="numeric" autocomplete="one-time-code" placeholder="6-digit code" maxlength="10" required>
      <button class="btn primary" type="submit">Sign in with code</button>
      <button class="btn ghost" type="button" id="code-back">Use a different email</button></form>`
      : `<form id="sync-form"><input class="email" type="email" name="email" placeholder="you@example.com" autocomplete="email" required>
      <button class="btn" type="submit">Email me a sign-in code</button></form>`}
      ${status ? `<p class="small">${status}</p>` : ''}</section>`;
    return `<section class="panel" id="sync-panel"><h2>Sync across devices</h2>
      <p class="small">Signed in as <b>${esc(user.email || '')}</b>${status ? ` · ${status}` : ''}</p>
      <button class="btn ghost" id="sync-out">Sign out</button></section>`;
  }

  document.addEventListener('submit', async e => {
    if (e.target.id !== 'sync-form') return;
    e.preventDefault();
    const email = new FormData(e.target).get('email');
    status = 'Sending…'; refresh();
    const { error } = await client.auth.signInWithOtp({
      email, options: { emailRedirectTo: location.origin + location.pathname },
    });
    if (error) status = `Couldn't send: ${esc(error.message)}`;
    else { pendingEmail = email; status = `We emailed ${esc(email)}. Type the code from the email here, or tap the link in it on this device.`; }
    refresh();
  });
  document.addEventListener('submit', async e => {
    if (e.target.id !== 'code-form') return;
    e.preventDefault();
    const token = String(new FormData(e.target).get('code')).replace(/\s/g, '');
    status = 'Checking code…'; refresh();
    const { error } = await client.auth.verifyOtp({ email: pendingEmail, token, type: 'email' });
    if (error) status = `That code didn't work: ${esc(error.message)}`;
    else { pendingEmail = ''; status = ''; }
    refresh();
  });
  document.addEventListener('click', async e => {
    if (e.target.id === 'code-back') { pendingEmail = ''; status = ''; refresh(); return; }
    if (e.target.id !== 'sync-out') return;
    await client.auth.signOut(); status = 'Signed out. Your data stays on this device.'; refresh();
  });

  client.auth.onAuthStateChange((event, session) => {
    const was = user && user.id;
    user = session ? session.user : null;
    if (user && user.id !== was) { setTimeout(() => pull().then(() => { if (!db.game) render(); }), 0); }
    refresh();
  });
  window.addEventListener('online', () => pull());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pull(); });

  return {
    panel,
    changed() { clearTimeout(timer); timer = setTimeout(() => push(false), 800); },
  };
})();

if (window.Sync && typeof db !== 'undefined' && !db.game && !render.view) render();
