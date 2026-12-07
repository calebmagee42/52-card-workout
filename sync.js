// The Deck: optional cross-device sync through Supabase.
// Baselines and workout history are stored in one row per user (table user_data).
'use strict';
const SB_URL = 'https://bpobcolqbylzzksktktk.supabase.co';
const SB_KEY = 'sb_publishable_cayWOjt6yKb7M8opwwYYtQ_weQIE1JA';

window.Sync = (() => {
  let lastEmail = '', open = '';
  let client = null, user = null, status = '', lastSig = null, timer = null, busy = false;
  try { client = supabase.createClient(SB_URL, SB_KEY); } catch (e) { return null; }

  const errText = e => [e && e.code, e && (e.message || e.error_description || String(e))].filter(Boolean).join(' ');
  const sig = () => JSON.stringify([db.baselines, db.history, db.clearedAt, db.baselinesFrom, db.workoutSets, db.deletedWorkouts, db.rulesSeen, db.trophies]);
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
      // "Keep only latest baseline" on any device wins: drop baselines dated before the latest cutoff.
      const from = [db.baselinesFrom, remote.baselinesFrom].filter(Boolean).sort().pop();
      if (from) db.baselinesFrom = from;
      db.baselines = union(db.baselines, remote.baselines).filter(x => !from || x.date >= from).sort(byDate);
      // A Clear history on any device wins: drop workouts from before the latest clear.
      const cleared = [db.clearedAt, remote.clearedAt].filter(Boolean).sort().pop();
      if (cleared) db.clearedAt = cleared;
      // Workouts deleted one at a time on any device stay deleted.
      const gone = new Set([...(db.deletedWorkouts || []), ...(remote.deletedWorkouts || [])]);
      if (gone.size) db.deletedWorkouts = [...gone];
      db.history = union(db.history, remote.history).filter(x => (!cleared || x.date > cleared) && !gone.has(x.date)).sort(byDate).reverse();
      // Saved workout setups: one entry per id, the most recently changed copy wins (a delete is kept as a marker so it spreads).
      const sets = new Map();
      for (const x of [...(remote.workoutSets || []), ...(db.workoutSets || [])]) if (x && x.id && (!sets.has(x.id) || (x.at || '') >= (sets.get(x.id).at || ''))) sets.set(x.id, x);
      if (sets.size) db.workoutSets = [...sets.values()];
      if (remote.rulesSeen) db.rulesSeen = true;
      // Trophies are never taken away: keep every one either side has, with the earliest date.
      const tro = { ...(remote.trophies || {}) };
      for (const [k, v] of Object.entries(db.trophies || {})) if (!tro[k] || v < tro[k]) tro[k] = v;
      if (Object.keys(tro).length) db.trophies = tro;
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
        user_id: user.id, data: { baselines: db.baselines, history: db.history, clearedAt: db.clearedAt || null, deletedWorkouts: db.deletedWorkouts || [], baselinesFrom: db.baselinesFrom || null, workoutSets: db.workoutSets || [], rulesSeen: !!db.rulesSeen, trophies: db.trophies || {} }, updated_at: new Date().toISOString(),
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

  // Account section on the Settings screen, shown only while signed in.
  function panel() {
    if (!user) return '';
    const hasPw = !!(user.user_metadata && user.user_metadata.has_password);
    const uname = (user.user_metadata && user.user_metadata.username) || '';
    return `<section class="panel" id="sync-panel"><h2>Account</h2>
      <details class="set"${open === 'name' || !uname ? ' open' : ''}><summary><span>Username<small>${uname ? esc(uname) : 'Add a name for your main menu greeting'}</small></span><i>›</i></summary>
        <form id="name-form"><input class="email" type="text" name="username" placeholder="Username" autocomplete="nickname" maxlength="20" value="${esc(uname)}" required>
        <button class="btn" type="submit">${uname ? 'Change username' : 'Save username'}</button></form></details>
      <details class="set"${open === 'email' ? ' open' : ''}><summary><span>Email<small>${esc(user.email || '')}</small></span><i>›</i></summary>
        <form id="email-form"><input class="email" type="email" name="email" placeholder="New email address" autocomplete="email" required>
        <button class="btn" type="submit">Change email</button>
        <p class="muted small">We'll email a confirmation link to the new address. Your email changes once you tap it.</p></form></details>
      <details class="set"${open === 'pw' || !hasPw ? ' open' : ''}><summary><span>Password<small>${hasPw ? 'Change your password' : 'Set a password so you can sign in on your other devices'}</small></span><i>›</i></summary>
        <form id="setpw-form"><input class="email" type="password" name="password" placeholder="New password (6+ characters)" autocomplete="new-password" minlength="6" required>
        <button class="btn" type="submit">${hasPw ? 'Change password' : 'Save password'}</button></form></details>
      <div class="set"><span>Sync<small>${status || 'Your workouts are backed up to your account.'}</small></span></div>
      <button class="btn" id="sync-out">Sign out</button></section>`;
  }

  // Settings > Help > Send feedback. Insert-only: the app can't read feedback back.
  async function sendFeedback(message, device) {
    if (!user) return false;
    const { error } = await client.from('feedback').insert({ user_id: user.id, message, device });
    return !error;
  }

  // Settings > Your data > Delete account. Runs the delete_account function in Supabase (see supabase-setup.sql),
  // then signs out, which clears this phone's copy. Returns an error message, or '' when it worked.
  async function deleteAccount() {
    if (!user) return 'Not signed in';
    const { error } = await client.rpc('delete_account');
    if (error) return error.message || 'Something went wrong';
    try { localStorage.removeItem('the-deck-v1'); } catch (e) {}
    await client.auth.signOut({ scope: 'local' }).catch(() => {});
    try { localStorage.removeItem('the-deck-v1'); } catch (e) {}
    return '';
  }

  async function signIn(email, password) {
    setAuthStatus('Signing in…');
    const { error } = await client.auth.signInWithPassword({ email, password });
    setAuthStatus(error ? `Couldn't sign in: ${esc(error.message)}. If you first signed in with an email link, use "Email me a sign-in link" once, then set a password from the menu.` : '');
  }
  async function signUp(email, password, username) {
    setAuthStatus('Creating account…');
    const { data, error } = await client.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname, data: { has_password: true, username } } });
    if (error) setAuthStatus(`Couldn't create account: ${esc(error.message)}`);
    else if (!data.session) setAuthStatus(`Almost done. Tap the confirm link we emailed to <b>${esc(email)}</b> (any browser is fine), then come back and sign in.`);
    else setAuthStatus('');
  }
  async function sendLink(email) {
    setAuthStatus('Sending…');
    const { error } = await client.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
    setAuthStatus(error ? `Couldn't send: ${esc(error.message)}` : `Check <b>${esc(email)}</b> for a sign-in link. On iPhone, the link signs in Safari, not the home-screen app.`);
  }

  document.addEventListener('submit', async e => {
    if (e.target.id !== 'setpw-form') return;
    e.preventDefault();
    const password = String(new FormData(e.target).get('password'));
    status = 'Saving password…'; open = 'pw'; refresh();
    const { error } = await client.auth.updateUser({ password, data: { has_password: true } });
    status = error ? `Couldn't save password: ${esc(error.message)}` : 'Password saved. Use it to sign in on your other devices.';
    open = error ? 'pw' : ''; refresh();
  });
  document.addEventListener('submit', async e => {
    if (e.target.id !== 'name-form') return;
    e.preventDefault();
    const username = String(new FormData(e.target).get('username')).trim().slice(0, 20);
    if (!username) return;
    status = 'Saving username…'; open = 'name'; refresh();
    const { error } = await client.auth.updateUser({ data: { username } });
    status = error ? `Couldn't save username: ${esc(error.message)}` : 'Username saved.';
    open = error ? 'name' : ''; refresh();
  });
  document.addEventListener('submit', async e => {
    if (e.target.id !== 'email-form') return;
    e.preventDefault();
    const email = String(new FormData(e.target).get('email')).trim();
    status = 'Sending confirmation…'; open = 'email'; refresh();
    const { error } = await client.auth.updateUser({ email }, { emailRedirectTo: location.origin + location.pathname });
    status = error ? `Couldn't change email: ${esc(error.message)}` : `Check ${esc(email)} for a confirmation link to finish the change.`;
    open = error ? 'email' : ''; refresh();
  });
  document.addEventListener('click', async e => {
    if (e.target.id !== 'sync-out') return;
    status = '';
    await client.auth.signOut();
  });

  client.auth.onAuthStateChange((event, session) => {
    const was = user && user.id;
    user = session ? session.user : null;
    setSignedIn(!!user);
    if (user && user.id !== was) { setTimeout(() => pull().then(() => { if (!db.game && !['signin', 'signup'].includes(render.view)) render(); }), 0); }
    refresh();
  });
  window.addEventListener('online', () => pull());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') pull(); });

  return {
    panel, sendFeedback, deleteAccount, signIn, signUp, sendLink,
    changed() { clearTimeout(timer); timer = setTimeout(() => push(false), 800); },
  };
})();

if (window.Sync && typeof db !== 'undefined' && !db.game && !render.view) render();
