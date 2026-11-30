// The Deck: optional cross-device sync through Supabase.
// Baselines and workout history are stored in one row per user (table user_data).
'use strict';
const SB_URL = 'https://bpobcolqbylzzksktktk.supabase.co';
const SB_KEY = 'sb_publishable_cayWOjt6yKb7M8opwwYYtQ_weQIE1JA';

window.Sync = (() => {
  let lastEmail = '', showPw = false;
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
      <p class="muted small">Sign in to keep your baselines and history the same on every device. You stay signed in on each device.</p>
      <form id="pw-form">
        <input class="email" type="email" name="email" placeholder="you@example.com" autocomplete="email" value="${esc(lastEmail)}" required>
        <input class="email" type="password" name="password" placeholder="Password (6+ characters)" autocomplete="current-password" minlength="6" required style="margin-top:8px">
        <button class="btn primary" type="submit" value="in">Sign in</button>
        <button class="btn" type="submit" value="up">Create account</button>
      </form>
      <button class="btn ghost small" id="link-btn">Email me a sign-in link instead</button>
      ${status ? `<p class="small">${status}</p>` : ''}</section>`;
    const hasPw = !!(user.user_metadata && user.user_metadata.has_password);
    return `<section class="panel" id="sync-panel"><h2>Sync across devices</h2>
      <p class="small">Signed in as <b>${esc(user.email || '')}</b>${status ? ` · ${status}` : ''}</p>
      ${hasPw ? '' : `<details${showPw ? ' open' : ''}><summary class="small">Set a password so you can sign in on your other devices</summary>
        <form id="setpw-form"><input class="email" type="password" name="password" placeholder="New password (6+ characters)" autocomplete="new-password" minlength="6" required style="margin-top:8px">
        <button class="btn" type="submit">Save password</button></form></details>`}
      <button class="btn ghost" id="sync-out">Sign out</button></section>`;
  }

  document.addEventListener('submit', async e => {
    if (e.target.id !== 'pw-form') return;
    e.preventDefault();
    const fd = new FormData(e.target);
    const email = String(fd.get('email')).trim(), password = String(fd.get('password'));
    lastEmail = email;
    const signUp = e.submitter && e.submitter.value === 'up';
    status = signUp ? 'Creating account…' : 'Signing in…'; refresh();
    if (signUp) {
      const { data, error } = await client.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname, data: { has_password: true } } });
      if (error) status = `Couldn't create account: ${esc(error.message)}`;
      else if (!data.session) status = `Almost done. Tap the confirm link we emailed to ${esc(email)} (any browser is fine), then come back here and tap Sign in.`;
      else status = '';
    } else {
      const { error } = await client.auth.signInWithPassword({ email, password });
      status = error ? `Couldn't sign in: ${esc(error.message)}. If you first signed in with an email link, sign in that way once and set a password.` : '';
    }
    refresh();
  });
  document.addEventListener('submit', async e => {
    if (e.target.id !== 'setpw-form') return;
    e.preventDefault();
    const password = String(new FormData(e.target).get('password'));
    status = 'Saving password…'; showPw = true; refresh();
    const { error } = await client.auth.updateUser({ password, data: { has_password: true } });
    status = error ? `Couldn't save password: ${esc(error.message)}` : 'Password saved. Use it to sign in on your other devices.';
    showPw = !!error; refresh();
  });
  document.addEventListener('click', async e => {
    if (e.target.id === 'link-btn') {
      const input = document.querySelector('#pw-form input[name=email]');
      const email = input && input.value.trim();
      if (!email) { status = 'Type your email above first.'; refresh(); return; }
      lastEmail = email; status = 'Sending…'; refresh();
      const { error } = await client.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
      status = error ? `Couldn't send: ${esc(error.message)}` : `Check ${esc(email)} for a sign-in link. On iPhone, the link signs in Safari, not the home-screen app.`;
      refresh(); return;
    }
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
