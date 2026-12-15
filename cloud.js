/* GRIT cloud: sign-in (emailed code or link), two-way sync, coach targets & messages,
   invites, coach dashboard. Works on top of the local-first app: everything still runs
   offline, and changes sync when online. Server rules live in supabase/schema.sql. */
(function () {
  'use strict';
  let C, sb = null;
  let user = null, profile = null, coach = null;
  let meta = { userId: null, snap: {}, lastPull: null, lastSync: null };
  let notes = [];
  let pushTimer = null, pushing = false, pulling = false, pullIv = null;
  let cloudPlans = null; // [{id, data, visibility, published, sort}]
  const S = () => C.getState();
  const esc = (s) => C.esc(s);
  const ARR = ['food', 'workouts', 'body', 'journal', 'goals', 'habits', 'savedMeals'];
  const INVITE_KEY = 'grit-invite';

  // ---------- records <-> state ----------
  function toRecords(st) {
    const m = new Map();
    ARR.forEach((k) => (st[k] || []).forEach((r) => { if (r && r.id) m.set(k + '/' + r.id, { kind: k, id: String(r.id), data: r }); }));
    Object.entries(st.habitLog || {}).forEach(([d, ids]) => { if (ids && ids.length) m.set('habitday/' + d, { kind: 'habitday', id: d, data: { ids } }); });
    Object.entries(st.health || {}).forEach(([d, v]) => m.set('health/' + d, { kind: 'health', id: d, data: v }));
    m.set('settings/main', { kind: 'settings', id: 'main', data: st.settings });
    m.set('program/main', { kind: 'program', id: 'main', data: { program: (st.programs && st.programs[0]) || st.program || null, programs: st.programs || (st.program ? [st.program] : []), programHistory: st.programHistory || [] } });
    if (st.nutrition) m.set('nutrition/main', { kind: 'nutrition', id: 'main', data: st.nutrition });
    Object.entries(st.sharedPhotos || {}).forEach(([id, v]) => m.set('photo/' + id, { kind: 'photo', id, data: v }));
    return m;
  }
  function applyRecord(st, kind, id, data, deleted) {
    if (ARR.includes(kind)) {
      const list = st[kind] || (st[kind] = []);
      const i = list.findIndex((r) => String(r.id) === id);
      if (deleted) { if (i >= 0) list.splice(i, 1); }
      else if (i >= 0) list[i] = data; else list.push(data);
    } else if (kind === 'habitday') {
      if (deleted || !data) delete st.habitLog[id]; else st.habitLog[id] = data.ids || [];
    } else if (kind === 'health') {
      if (deleted) delete st.health[id]; else st.health[id] = data;
    } else if (kind === 'settings' && !deleted && data) {
      st.settings = Object.assign({}, st.settings, data);
    } else if (kind === 'nutrition') {
      st.nutrition = deleted ? null : data;
    } else if (kind === 'photo') {
      st.sharedPhotos = st.sharedPhotos || {};
      if (deleted) delete st.sharedPhotos[id]; else st.sharedPhotos[id] = data;
    } else if (kind === 'program' && !deleted && data) {
      st.programs = Array.isArray(data.programs) ? data.programs.slice(0, 3) : (data.program ? [data.program] : []); st.program = st.programs[0] || null; st.programHistory = data.programHistory || [];
    }
  }
  const J = (x) => JSON.stringify(x === undefined ? null : x);

  // ---------- sync ----------
  const saveMeta = () => DB.setKV('sync', meta).catch(() => {});
  function changed() {
    if (!user || C.ui.viewAs) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(push, 1500);
  }
  async function push() {
    if (!user || pushing || C.ui.viewAs) return;
    pushing = true;
    try {
      const recs = toRecords(S());
      const rows = [], after = {};
      recs.forEach((r, key) => {
        const j = J(r.data);
        if (meta.snap[key] !== j) { rows.push({ user_id: user.id, kind: r.kind, id: r.id, data: r.data, deleted: false }); after[key] = j; }
      });
      Object.keys(meta.snap).forEach((key) => {
        if (!recs.has(key)) { const [kind, ...rest] = key.split('/'); rows.push({ user_id: user.id, kind, id: rest.join('/'), data: null, deleted: true }); after[key] = undefined; }
      });
      for (let i = 0; i < rows.length; i += 200) {
        const { error } = await sb.from('entries').upsert(rows.slice(i, i + 200), { onConflict: 'user_id,kind,id' });
        if (error) throw error;
      }
      Object.entries(after).forEach(([k, v]) => { if (v === undefined) delete meta.snap[k]; else meta.snap[k] = v; });
      if (rows.length) { meta.lastSync = new Date().toISOString(); await saveMeta(); }
      setStatus('ok');
    } catch (e) {
      setStatus('error', e.message);
    } finally { pushing = false; }
  }
  // initial = first sync of this account on this device: the account's copy wins over this
  // device's (things only on this device are kept and uploaded afterwards).
  async function pull(initial = false) {
    if (!user || pulling || C.ui.viewAs) return 0;
    pulling = true;
    let applied = 0;
    try {
      const st = S();
      const local = toRecords(st);
      // 10s overlap guards against rows committed slightly out of order
      const since = meta.lastPull ? new Date(Date.parse(meta.lastPull) - 10000).toISOString() : '1970-01-01T00:00:00Z';
      let from = 0, maxTs = meta.lastPull;
      for (;;) {
        const { data, error } = await sb.from('entries').select('kind,id,data,deleted,updated_at').eq('user_id', user.id)
          .gt('updated_at', since).order('updated_at').range(from, from + 999);
        if (error) throw error;
        for (const row of data) {
          const key = row.kind + '/' + row.id;
          const lj = local.has(key) ? J(local.get(key).data) : undefined;
          // dirty = changed (or deleted) on this device since the last sync
          const dirty = lj !== undefined ? lj !== meta.snap[key] : meta.snap[key] !== undefined;
          const rj = row.deleted ? undefined : J(row.data);
          if (!maxTs || row.updated_at > maxTs) maxTs = row.updated_at;
          if (dirty && lj !== rj && !(initial && !row.deleted)) continue; // local change not yet pushed wins; it will push next
          if (lj === rj) { if (rj === undefined) delete meta.snap[key]; else meta.snap[key] = rj; continue; }
          applyRecord(st, row.kind, row.id, row.data, row.deleted);
          if (rj === undefined) delete meta.snap[key]; else meta.snap[key] = rj;
          applied++;
        }
        if (data.length < 1000) break;
        from += 1000;
      }
      meta.lastPull = maxTs;
      meta.lastSync = new Date().toISOString();
      await saveMeta();
      if (applied) { await C.saveLocal(); C.softRender(); }
      setStatus('ok');
    } catch (e) {
      setStatus('error', e.message);
    } finally { pulling = false; }
    return applied;
  }
  async function syncNow() {
    if (!meta.lastPull) { const n = await pull(true); await push(); return n; }
    await push(); const n = await pull(); await push(); return n;
  }

  let status = { state: 'idle', msg: '' };
  function setStatus(state, msg = '') { status = { state, msg }; }

  // ---------- auth ----------
  async function onSignedIn(u) {
    if (user && user.id === u.id) return;
    user = u;
    if (meta.userId && meta.userId !== u.id) {
      // This device holds someone else's data: start clean for the new account.
      await C.replaceState(C.defaultState());
      await DB.clearPhotos().catch(() => {});
      meta = { userId: u.id, snap: {}, lastPull: null, lastSync: null };
      C.toast('Signed in as a different person. This device now shows their data.');
    }
    if (meta.userId !== u.id) { meta.userId = u.id; await saveMeta(); }
    await loadProfile();
    const pending = (() => { try { return localStorage.getItem(INVITE_KEY); } catch (_) { return null; } })();
    if (pending && profile && !profile.coach_id && profile.role !== 'coach') await acceptInvite(pending, true);
    await syncNow();
    await loadNotes();
    applyTargets();
    loadRecipes(true).catch(() => {});
    sb.from('profiles').update({ last_seen: new Date().toISOString() }).eq('id', u.id).then(() => {});
    if (window.Training) Training.resetPlans();
    clearInterval(pullIv);
    pullIv = setInterval(() => { if (document.visibilityState === 'visible') pull(); }, 60000);
    if (window.Chat) Chat.onSignedIn();
    if (window.Assign) Assign.onSignedIn();
    if (window.ExLib) ExLib.onSignedIn();
    if (window.MealPlans) MealPlans.onSignedIn();
    if (window.Notify) Notify.onSignedIn();
    C.softRender();
  }
  function onSignedOut() {
    user = null; profile = null; coach = null; notes = []; cloudPlans = null;
    clearInterval(pullIv);
    if (window.Training) Training.resetPlans();
    if (window.Chat) Chat.onSignedOut();
    if (window.Assign) Assign.onSignedOut();
    if (window.ExLib) ExLib.onSignedOut();
    if (window.MealPlans) MealPlans.onSignedOut();
    if (window.Import) Import.reset();
    if (window.Notify) Notify.onSignedOut();
    C.softRender();
  }
  let profileError = '';
  async function loadProfile() {
    profileError = '';
    for (let i = 0; i < 3; i++) {
      const { data, error } = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
      if (data) { profile = data; break; }
      if (error) profileError = error.message;
      // missing profile (e.g. account created before the database was set up): create it
      const r = await sb.rpc('ensure_profile');
      if (r.error && /ensure_profile|function/i.test(r.error.message)) profileError = 'Database setup is out of date. Run supabase/schema.sql again in Supabase → SQL Editor.';
      await new Promise((res) => setTimeout(res, 600));
    }
    if (profile) profileError = '';
    coach = null;
    if (profile && profile.coach_id) {
      const { data } = await sb.from('profiles').select('id,full_name,email,targets').eq('id', profile.coach_id).maybeSingle();
      coach = data || null;
    }
  }
  function applyTargets() {
    const t = profile && profile.targets;
    const st = S();
    if (!t || !t.v || st.settings.coachTargetsV === t.v) return;
    ['calorieTarget', 'proteinTarget', 'carbTarget', 'fatTarget', 'workoutsPerWeek'].forEach((k) => { if (t[k] != null && t[k] !== '') st.settings[k] = Number(t[k]); });
    // GRIT Nutrition plan adjustments (calories ± and protein) live with the plan
    st.nutrition = st.nutrition || { overrides: {} };
    st.nutrition.coach = { kcalAdjust: Number(t.kcalAdjust) || 0, protein: t.nProtein ? Number(t.nProtein) : null,
      method: t.nMethod || null, style: t.nStyle || null, macros: t.nMacros || null, cal: t.nCal ? Number(t.nCal) : null,
      window: t.nWinStart && t.nWinEnd ? { start: t.nWinStart, end: t.nWinEnd } : null, mealPlan: t.nMealPlan || null, blocks: t.nBlocks ? Number(t.nBlocks) : null };
    st.settings.coachTargetsV = t.v;
    C.save();
    C.toast('Your coach updated your targets');
  }
  async function loadNotes() {
    if (!profile || profile.role === 'coach') { notes = []; return; }
    const { data } = await sb.from('coach_notes').select('id,body,created_at,read_at').eq('client_id', user.id).order('created_at', { ascending: false }).limit(20);
    notes = data || [];
  }
  async function acceptInvite(code, quiet) {
    const { data, error } = await sb.rpc('accept_invite', { p_code: code });
    try { localStorage.removeItem(INVITE_KEY); } catch (_) { /* ignore */ }
    if (error) { C.toast(error.message); return false; }
    await loadProfile();
    if (window.Training) Training.resetPlans();
    C.toast(`You're connected with your coach${data ? ', ' + data : ''} 🎉`);
    if (!quiet) C.softRender();
    return true;
  }

  // ---------- plans (used by training.js) ----------
  const usesCloudPlans = () => !!(user && profile && (profile.role === 'coach' || profile.coach_id));
  async function fetchPlans() {
    const { data, error } = await sb.from('plans').select('id,data,visibility,published,sort').order('sort').order('id');
    if (error) throw error;
    cloudPlans = data || [];
    return cloudPlans;
  }

  async function savePlan(row, grantTo) {
    const { error } = await sb.from('plans').upsert(row);
    if (error) throw error;
    if (grantTo) {
      const r = await sb.from('plan_access').upsert({ plan_id: row.id, client_id: grantTo }, { onConflict: 'plan_id,client_id' });
      if (r.error) throw r.error;
    }
    coachData = null;
  }
  async function deletePlan(id) {
    const { error } = await sb.from('plans').delete().eq('id', id);
    if (error) throw error;
    coachData = null;
  }

  // ---------- recipes (coach library; clients read their coach's published ones) ----------
  let recipeCache = null;
  async function loadRecipes(force) {
    if (!user || !profile || (profile.role !== 'coach' && !profile.coach_id)) { recipeCache = []; return recipeCache; }
    if (recipeCache && !force) return recipeCache;
    const { data, error } = await sb.from('recipes').select('id,data,published').order('id');
    if (error) throw error;
    recipeCache = profile.role === 'coach' ? data : data.filter((r) => r.published);
    return recipeCache;
  }
  async function saveRecipe(row) { const { error } = await sb.from('recipes').upsert(row); if (error) throw error; recipeCache = null; }
  async function saveRecipes(rows) { const { error } = await sb.from('recipes').upsert(rows); if (error) throw error; recipeCache = null; }
  async function deleteRecipe(id) { const { error } = await sb.from('recipes').delete().eq('id', id); if (error) throw error; recipeCache = null; }

  // ---------- progress photos shared with the coach (private storage) ----------
  const BUCKET = 'progress-photos';
  const canSharePhotos = () => !!(user && profile && profile.coach_id);
  async function sharePhoto(photo) {
    if (!canSharePhotos()) throw new Error('Connect with your coach first');
    const path = `${user.id}/${photo.id}.jpg`;
    const { error } = await sb.storage.from(BUCKET).upload(path, photo.blob, { upsert: true, contentType: 'image/jpeg' });
    if (error) throw error;
    return { date: photo.date, pose: photo.pose || '', path, sharedAt: new Date().toISOString() };
  }
  async function unsharePhoto(id, meta) {
    const path = (meta && meta.path) || `${user.id}/${id}.jpg`;
    const { error } = await sb.storage.from(BUCKET).remove([path]);
    if (error) throw error;
  }
  async function photoUrl(path) {
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, 3600);
    return error ? null : data.signedUrl;
  }

  // ---------- coach: view a client's app read-only ----------
  async function loadClientState(clientId) {
    const st = C.defaultState();
    st.habits = [];
    let from = 0;
    for (;;) {
      const { data, error } = await sb.from('entries').select('kind,id,data,deleted').eq('user_id', clientId).eq('deleted', false).range(from, from + 999);
      if (error) throw error;
      data.forEach((r) => applyRecord(st, r.kind, r.id, r.data, false));
      if (data.length < 1000) break;
      from += 1000;
    }
    return st;
  }

  // ---------- UI: settings section ----------
  function settingsSection() {
    if (!sb) return '';
    if (!user) {
      return `<div class="sub" style="font-weight:700;margin:10px 0 8px">Account</div>
        <p class="hint"><strong>You're not signed in.</strong> Sign in to sync your data, connect with your coach, or (coach) open your dashboard.</p>
        <button class="btn primary block" data-modal-action="cloud-signin" style="margin-bottom:12px">Sign in with email</button>`;
    }
    const role = profile && profile.role === 'coach' ? 'Coach' : 'Client';
    const last = meta.lastSync ? new Date(meta.lastSync).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'not yet';
    return `<div class="sub" style="font-weight:700;margin:10px 0 8px">Account</div>
      <div class="card" style="background:var(--surface-2);margin-bottom:10px">
        <div><strong>${esc(user.email)}</strong> <span class="chip">${role}</span></div>
        ${coach ? `<div class="sub">Coach: ${esc(coach.full_name || coach.email)}</div>` : ''}
        <div class="sub">Last synced: ${last}${status.state === 'error' ? ` · <span class="bad">${esc(status.msg)}</span>` : ''}</div>
        ${!profile ? `<p class="bad" style="margin:8px 0">Your account profile didn't load${profileError ? ': ' + esc(profileError) : ''}.</p><button class="btn small" data-modal-action="cloud-retry">Try again</button>` : ''}
        ${field('Your name', `<input type="text" name="cloud_name" value="${esc((profile && profile.full_name) || '')}" placeholder="Shown to your coach">`)}
        <div class="row"><button class="btn small" data-modal-action="cloud-sync">Sync now</button>
        ${profile && profile.role === 'coach' ? '<button class="btn small primary" data-modal-action="cloud-coach">Coach dashboard</button>' : ''}
        ${profile && profile.role !== 'coach' && !profile.coach_id ? '<button class="btn small" data-modal-action="cloud-invite">Enter invite code</button>' : ''}
        <button class="btn small" data-modal-action="cloud-notify">🔔 Notifications</button>
        <button class="btn small" data-modal-action="cloud-signout">Sign out</button></div>
        ${profile && profile.role !== 'coach' && !profile.coach_id ? '<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--line)"><p class="hint" style="margin:0 0 8px">Are you the coach? This works once, for the first account only.</p><button class="btn block" data-modal-action="cloud-claim">🧢 Set up this account as the coach</button></div>' : ''}
      </div>`;
  }
  const field = (l, i) => C.field(l, i);
  async function saveName(fd) {
    if (!user || !profile) return;
    const n = (fd.get('cloud_name') || '').trim();
    if (n !== (profile.full_name || '')) {
      await sb.from('profiles').update({ full_name: n || null }).eq('id', user.id);
      profile.full_name = n || null;
    }
  }

  // ---------- UI: sign in ----------
  function signInForm(prefillEmail = '') {
    let invite = null; try { invite = localStorage.getItem(INVITE_KEY); } catch (_) { /* ignore */ }
    C.openModal(`<h2>Sign in to GRIT</h2>
      ${invite ? `<p class="hint" style="margin-top:0">Invite code <strong>${esc(invite)}</strong> will connect you with your coach.</p>` : ''}
      <div id="signin-step1">
        ${field('Email', `<input type="email" name="email" value="${esc(prefillEmail)}" autocomplete="email" inputmode="email" placeholder="you@example.com" autofocus>`)}
        <button class="btn primary block" data-modal-action="cloud-send">Email me a sign-in code</button>
        <p class="hint" style="margin-top:10px">No password. We email you a code (and a link). On a phone, type the code here so you stay signed in inside the app.</p>
      </div>
      <div id="signin-step2" hidden>
        <p class="sub" id="signin-sent" style="margin-top:0"></p>
        ${field('Code from the email', '<input type="text" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="10" placeholder="123456">')}
        <button class="btn primary block" data-modal-action="cloud-verify">Sign in</button>
        <button class="link-btn" data-modal-action="cloud-back">Use a different email</button>
      </div>`, null, { hideSave: true });
    const form = document.getElementById('modal-form');
    form.elements.email.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); modalActions['cloud-send'](); } });
    form.elements.code.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); modalActions['cloud-verify'](); } });
  }

  // Workout/program files made by other tools (e.g. ChatGPT): {title, sections:[{name, format, rounds,
  // exercises|stations:[{name|exercise, reps|distance|duration…, sets, cue}]}]} or {weeks:[{days:[…]}]}.
  // Turned into a GRIT plan so it can be uploaded; the coach can tidy it in the plan editor.
  function adaptForeign(raw) {
    const slugify = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'x';
    const listOf = (o) => (o && (o.exercises || o.stations || o.movements || o.items || o.moves)) || null;
    const secsOf = (o) => (o && (o.sections || o.blocks || o.parts || o.segments)) || null;
    const qty = (e) => {
      const r = e.reps ?? e.rep ?? e.distance ?? e.calories ?? e.time ?? e.duration ?? null;
      if (r != null && r !== '') return String(r);
      if (e.duration_minutes) return e.duration_minutes + ' min';
      if (e.duration_seconds || e.seconds) return (e.duration_seconds || e.seconds) + ' sec';
      return 'as written';
    };
    const isEasy = (n) => /warm|cool|stretch|mobility|recovery|prep|activation/i.test(n || '');
    function toDay(o, i, plan) {
      if (typeof o === 'string') {
        // a workout written as text: reuse the quick-workout reader
        const p = window.Assign && Assign.parseText ? Assign.parseText(o) : { blocks: [], instructions: o };
        return Object.assign({ id: `d${i + 1}`, label: `Day ${i + 1}`, name: o.split(/\n/)[0].slice(0, 60) || `Day ${i + 1}`, region: 'full', blocks: p.blocks }, p.instructions ? { instructions: p.instructions } : {}, p.blocks.length ? {} : { freeform: true });
      }
      const used = {}, uid = (n) => { let id = slugify(n); used[id] = (used[id] || 0) + 1; return used[id] > 1 ? `${id}-${used[id]}` : id; };
      const blocks = [], instr = [];
      const name = o.title || o.name || o.focus || `Day ${i + 1}`;
      const secs = secsOf(o) || (listOf(o) ? [{ name: '', exercises: listOf(o) }] : []);
      let wu = null;
      secs.forEach((sec) => {
        const items = listOf(sec) || [];
        const label = sec.name || sec.title || '';
        const fmtTxt = [sec.format, sec.scheme, sec.type].filter((x) => typeof x === 'string').join(' · ');
        const lines = items.map((e) => `${qty(e) !== 'as written' ? qty(e) + ' ' : ''}${e.name || e.exercise || e.movement || ''}${e.cue || e.notes ? ` (${e.cue || e.notes})` : ''}`);
        if (isEasy(label)) {
          if (/warm|prep|activation/i.test(label) && !wu) {
            wu = { name: label || 'Warm-up', note: [fmtTxt, sec.instructions, sec.note].filter(Boolean).join('. '), items: items.map((e) => ({ name: e.name || e.exercise || e.movement || 'Move', dose: qty(e) === 'as written' ? '' : qty(e) })) };
          } else instr.push(`${label}${sec.duration_minutes ? ` (${sec.duration_minutes} min)` : ''}: ${lines.join(' · ')}`);
          return;
        }
        if (!items.length && typeof sec === 'string') { instr.push(sec); return; }
        if (!items.length) { if (label || sec.instructions) instr.push([label, sec.instructions || sec.note].filter(Boolean).join(': ')); return; }
        const rounds = +sec.rounds || +sec.sets || 1;
        const every = /every\s*minute|emom/i.test(fmtTxt + ' ' + label);
        const mins = sec.duration_minutes || (every ? rounds * items.length : null);
        const head = [label, every ? `EMOM x ${mins || rounds * items.length} min` : fmtTxt && !/^\d+\s*rounds?/i.test(fmtTxt) ? fmtTxt : rounds > 1 ? `${rounds} rounds` : ''].filter(Boolean).join(' · ');
        const exs = items.map((e) => {
          const nm = String(e.name || e.exercise || e.movement || 'Exercise').trim();
          const x = { id: uid(nm), name: nm, sets: +e.sets || (every ? rounds : rounds), reps: qty(e).replace(/-/g, '–'), role: 'accessory' };
          const n = [e.cue, e.notes, e.note, e.load ? 'Load: ' + e.load : '', e.weight ? 'Load: ' + e.weight : '', e.tempo ? 'Tempo ' + e.tempo : ''].filter(Boolean).join('. ');
          if (n) x.notes = n;
          if (e.rest) x.rest = String(e.rest);
          if (/each|per side|per leg|per arm/i.test(x.reps)) x.each = true;
          return x;
        });
        const note = [sec.instructions, sec.note, sec.work_target_seconds ? `Work ${sec.work_target_seconds} sec` : '', sec.rest_target_seconds ? `Rest ${sec.rest_target_seconds} sec` : ''].filter(Boolean).map((x) => String(x).trim().replace(/\.+$/, '')).join('. ') + '.';
        blocks.push(Object.assign({ type: exs.length > 1 ? 'superset' : 'single', name: head || undefined, exercises: exs }, note ? { note } : {}, sec.rest ? { rest: String(sec.rest) } : {}));
      });
      const day = { id: `d${i + 1}`, label: o.label || `Day ${i + 1}`, name, region: 'full', blocks };
      if (instr.length) day.instructions = instr.join('\n');
      if (wu) { const k = `wu-${i + 1}`; plan.warmups[k] = wu; day.warmup = k; }
      if (!blocks.length) day.freeform = true;
      return day;
    }
    const title = raw.title || raw.name || raw.program || raw.program_name || 'Imported plan';
    const plan = { schema: 1, id: slugify(title), name: String(title), coach: '', phase: '', weeks: 1, daysPerWeek: '1', tags: ['Imported'], warmups: {},
      summary: raw.description || raw.summary || raw.goal || (raw.duration_minutes || raw.total_duration_minutes ? `${raw.total_duration_minutes || raw.duration_minutes}-minute session.` : ''), days: [] };
    if (Array.isArray(raw.equipment) && raw.equipment.length) plan.summary = `${plan.summary} Equipment: ${raw.equipment.join(', ')}.`.trim();
    const weeks = Array.isArray(raw.weeks) ? raw.weeks : null;
    const dayList = (w) => (w && (w.days || w.workouts || w.sessions)) || null;
    if (weeks && weeks.some(dayList)) {
      plan.schedule = weeks.map((w, wi) => ({ weeks: [+w.week || wi + 1], days: (dayList(w) || []).map((d, i) => toDay(d, i, plan)) }));
      plan.weeks = plan.schedule.length; plan.days = plan.schedule[0].days; plan.daysPerWeek = String(plan.days.length);
    } else if (dayList(raw)) {
      plan.days = dayList(raw).map((d, i) => toDay(d, i, plan)); plan.daysPerWeek = String(plan.days.length); plan.weeks = +raw.weeks_count || +raw.length_weeks || 4;
    } else if (secsOf(raw) || listOf(raw)) {
      plan.days = [toDay(raw, 0, plan)]; plan.subtitle = 'Single workout';
    } else return null;
    return plan.days.length ? plan : null;
  }
  // Work out what a dropped-in JSON file holds: one plan, several plans, or recipes. Fixes small format
  // differences (missing id, week-by-week plans without base days) and explains anything else.
  function planFileContents(raw) {
    if (!raw || typeof raw !== 'object') throw new Error("isn't a GRIT plan file");
    if (raw.app === 'gritty-fit' && raw.state) throw new Error('is a GRIT backup, not a plan. Restore it from Settings → Backup instead');
    const recipeList = Array.isArray(raw.recipes) ? raw.recipes : Array.isArray(raw) && raw.length && raw.every((r) => r && (r.ingredients || r.per)) ? raw : null;
    if (recipeList) return { recipes: recipeList };
    let list = Array.isArray(raw) ? raw : Array.isArray(raw.plans) && raw.plans.some((p) => p && (p.days || p.schedule)) ? raw.plans : raw.plan ? [raw.plan] : [raw];
    if (Array.isArray(raw.plans) && !list.some((p) => p && (p.days || p.schedule))) throw new Error('is a plan list (index) without the plans themselves. Upload the individual GRIT-plan-….json files');
    const slugify = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
    const plans = list.map((p) => {
      if (!p || typeof p !== 'object') return null;
      const d = Object.assign({}, p);
      if (!d.name && d.title) d.name = d.title;
      if ((!Array.isArray(d.days) || !d.days.length) && Array.isArray(d.schedule) && d.schedule[0] && Array.isArray(d.schedule[0].days)) d.days = JSON.parse(JSON.stringify(d.schedule[0].days));
      if (!(Array.isArray(d.days) && d.days.length)) { const ad = adaptForeign(p); if (ad) return ad; }
      if (!d.id && d.name) d.id = slugify(d.name);
      d.schema = d.schema || 1;
      const missing = [!d.name && 'a name', !(Array.isArray(d.days) && d.days.length) && 'workout days'].filter(Boolean);
      if (missing.length) throw new Error(`isn't in GRIT's plan format (missing ${missing.join(' and ')}). If it's a program from somewhere else, send it to Claude to convert`);
      return d;
    }).filter(Boolean);
    if (!plans.length) throw new Error("doesn't contain any plans");
    return { plans };
  }
  const modalActions = {
    'cloud-signin': () => { C.closeModal(); setTimeout(() => signInForm(), 0); },
    'cloud-send': async (b) => {
      const form = document.getElementById('modal-form');
      const email = form.elements.email.value.trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) { C.toast('Enter your email address'); return; }
      const btn = b && b.tagName ? b : form.querySelector('[data-modal-action=cloud-send]');
      btn.disabled = true; btn.textContent = 'Sending…';
      const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: location.origin + location.pathname } });
      btn.disabled = false; btn.textContent = 'Email me a sign-in code';
      if (error) {
        C.toast(/rate|limit|seconds/i.test(error.message) ? 'Too many emails right now. Wait a minute and try again.' : /not authorized|authorized/i.test(error.message) ? 'Email sending isn\'t set up for this address yet (coach: see README → Email).' : error.message);
        return;
      }
      document.getElementById('signin-step1').hidden = true;
      document.getElementById('signin-step2').hidden = false;
      document.getElementById('signin-sent').textContent = `We sent a code to ${email}. It can take a minute; check spam too.`;
      form.dataset.email = email;
      setTimeout(() => form.elements.code.focus(), 50);
    },
    'cloud-back': () => { document.getElementById('signin-step1').hidden = false; document.getElementById('signin-step2').hidden = true; },
    'cloud-verify': async () => {
      const form = document.getElementById('modal-form');
      const token = form.elements.code.value.replace(/\D/g, '');
      if (token.length < 6) { C.toast('Enter the code from the email'); return; }
      const { data, error } = await sb.auth.verifyOtp({ email: form.dataset.email, token, type: 'email' });
      if (error) { C.toast(/expired|invalid/i.test(error.message) ? 'That code is wrong or expired. Request a new one.' : error.message); return; }
      C.closeModal();
      C.toast('Signed in ✓ Syncing…');
      if (data && data.user) await onSignedIn(data.user);
    },
    'cloud-retry': async () => { await loadProfile(); C.closeModal(); setTimeout(() => C.actions['open-settings'](), 0); },
    'cloud-sync': async () => { C.toast('Syncing…'); const n = await syncNow(); await loadProfile(); await loadNotes(); applyTargets(); C.toast(status.state === 'error' ? 'Sync failed: ' + status.msg : `Synced${n ? ` · ${n} update${n > 1 ? 's' : ''}` : ''} ✓`); },
    'cloud-signout': async () => {
      if (!confirm('Sign out? Your data stays on this device, and syncing stops until you sign in again.')) return;
      await push();
      if (window.Notify) await Notify.beforeSignOut();
      await sb.auth.signOut();
      C.closeModal(); onSignedOut(); C.toast('Signed out');
    },
    'cloud-notify': () => { C.closeModal(); setTimeout(() => C.actions['notify-settings'](), 0); },
    'cloud-invite': () => {
      C.closeModal();
      setTimeout(() => C.openModal(`<h2>Join your coach</h2>${field('Invite code', '<input type="text" name="code" autocapitalize="characters" autocomplete="off" placeholder="ABC123" autofocus>')}`,
        async (fd) => { const ok = await acceptInvite(String(fd.get('code') || '')); return ok ? undefined : false; }, { saveLabel: 'Join' }), 0);
    },
    'cloud-claim': async () => {
      if (!confirm('Make this account the coach account? Only one coach account can exist.')) return;
      const { error } = await sb.rpc('claim_coach');
      if (error) { C.toast(error.message); return; }
      await loadProfile();
      if (window.Training) Training.resetPlans();
      C.closeModal(); C.toast('You\'re set up as the coach 🧢'); C.setTab('coach');
    },
    'cloud-coach': () => { C.closeModal(); C.setTab('coach'); },
    // coach dashboard modals
    'coach-send-note': async (b) => {
      const form = document.getElementById('modal-form');
      const body = form.elements.note.value.trim();
      if (!body) return;
      const { error } = await sb.from('coach_notes').insert({ client_id: b.dataset.id, body });
      if (error) { C.toast(error.message); return; }
      C.toast('Message sent'); C.closeModal(); refreshCoach();
    },
  };

  // ---------- UI: Today cards ----------
  function todayCards() {
    if (!sb) return '';
    if (C.ui.viewAs) return '';
    if (!user) {
      let invite = null; try { invite = localStorage.getItem(INVITE_KEY); } catch (_) { /* ignore */ }
      if (!invite && S().settings.hideSignInCard) return '';
      return `<div class="card" ${invite ? 'style="border-color:var(--accent)"' : ''}><div class="row" style="flex-wrap:nowrap"><div style="flex:1"><strong>${invite ? 'Join your coach' : 'Sign in to sync'}</strong>
        <div class="sub">${invite ? `Invite code ${esc(invite)} is ready. Sign in to connect.` : 'Back up your data and connect with your coach.'}</div></div>
        <button class="btn primary" data-action="cloud-signin-open">Sign in</button></div>
        ${invite ? '' : '<button class="link-btn" data-action="cloud-hide-card" style="color:var(--muted);font-size:13px">Not now</button>'}</div>`;
    }
    let h = '';
    if (profile && profile.role === 'coach') {
      h += `<div class="card" data-action="goto" data-tab="coach" style="cursor:pointer"><div class="row" style="flex-wrap:nowrap"><div style="flex:1"><strong>🧢 Coach dashboard</strong><div class="sub">Clients, plans, invites</div></div><span class="sub">›</span></div></div>`;
    }
    const unread = notes.filter((n) => !n.read_at);
    if (unread.length) {
      h += `<div class="card" style="border-color:var(--accent)"><div class="card-head"><h2>💬 From ${esc(coach ? (coach.full_name || 'your coach') : 'your coach')}</h2></div>
        ${unread.slice(0, 3).map((n) => `<p style="white-space:pre-wrap;margin:0 0 8px">${esc(n.body)}</p><div class="sub" style="font-size:12px;margin-bottom:10px">${new Date(n.created_at).toLocaleDateString([], { month: 'short', day: 'numeric' })}</div>`).join('')}
        <button class="btn small" data-action="notes-read">Got it</button></div>`;
    }
    return h;
  }
  const actions = {
    'cloud-signin-open': () => signInForm(),
    'cloud-hide-card': () => { S().settings.hideSignInCard = true; C.save(); C.render(); },
    'notes-read': async () => { await sb.rpc('mark_notes_read'); notes.forEach((n) => { n.read_at = n.read_at || new Date().toISOString(); }); C.render(); },
    'coach-refresh': () => refreshCoach(),
    'coach-invite': () => {
      C.openModal(`<h2>Invite a client</h2>${field('Client name (for your list)', '<input type="text" name="label" placeholder="e.g. Denise" autofocus>')}
        ${field('Their email or phone (optional)', '<input type="text" name="to" placeholder="denise@email.com or 555-123-4567" autocomplete="off">')}
        <p class="hint">Creates a one-time invite code. <strong>GRIT doesn't send it for you</strong>: on the next screen, tap Email or Text and your phone opens a ready-to-send message.</p>`, async (fd) => {
        const code = Array.from(crypto.getRandomValues(new Uint8Array(6)), (x) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[x % 32]).join('');
        const { error } = await sb.from('invites').insert({ code, label: (fd.get('label') || '').trim() || null });
        if (error) { C.toast(error.message); return false; }
        setTimeout(() => showInvite(code, (fd.get('label') || '').trim(), (fd.get('to') || '').trim()), 0);
        refreshCoach();
      }, { saveLabel: 'Create invite' });
    },
    'coach-show-invite': (el) => showInvite(el.dataset.code, el.dataset.label),
    'coach-del-invite': async (el) => { if (!confirm('Delete this invite?')) return; await sb.from('invites').delete().eq('code', el.dataset.code); refreshCoach(); },
    'coach-view': async (el) => {
      C.toast('Loading…');
      try {
        const st = await loadClientState(el.dataset.id);
        if (window.Assign && Assign.loadFor) { try { await Assign.loadFor(el.dataset.id); } catch (_) { /* still show the rest */ } }
        C.enterViewAs(st, el.dataset.name);
      } catch (e) { C.toast('Couldn\'t load: ' + e.message); }
    },
    'coach-note': async (el) => {
      const { data } = await sb.from('coach_notes').select('body,created_at,read_at').eq('client_id', el.dataset.id).order('created_at', { ascending: false }).limit(10);
      C.openModal(`<h2>Message ${esc(el.dataset.name)}</h2>
        <textarea name="note" placeholder="Feedback, adjustments, encouragement…" autofocus></textarea>
        <button class="btn primary block" data-modal-action="coach-send-note" data-id="${el.dataset.id}" style="margin-top:10px">Send</button>
        ${data && data.length ? `<div class="res-head">Sent</div><ul class="list">${data.map((n) => `<li><div class="grow"><div style="white-space:pre-wrap">${esc(n.body)}</div><div class="meta">${new Date(n.created_at).toLocaleDateString([], { month: 'short', day: 'numeric' })} · ${n.read_at ? 'read ✓' : 'unread'}</div></div></li>`).join('')}</ul>` : ''}`, null, { hideSave: true });
    },
    'coach-targets': async (el) => {
      if (window.MealPlans && !MealPlans.list().length) await MealPlans.load().catch(() => {});
      const { data } = await sb.from('profiles').select('targets').eq('id', el.dataset.id).maybeSingle();
      const t = (data && data.targets) || {};
      const cl = coachData && coachData.clients.find((c) => c.client_id === el.dataset.id);
      const np = cl && cl.nutrition && cl.nutrition.profile;
      const N = window.Nutrition || {}, METHODS = N.METHODS || {}, STYLES = N.STYLES || {};
      const myDef = (profile && profile.targets && profile.targets.defaultNut) || {};
      const method = t.nMethod || myDef.method || 'auto';
      const mt = (t.nMacros && t.nMacros.train) || {}, mr = (t.nMacros && t.nMacros.rest) || {};
      const opt = (obj, val, blank) => (blank ? `<option value="">${blank}</option>` : '') + Object.entries(obj).filter(([k]) => k !== 'meal' && k !== 'zone' || (window.MealPlans && MealPlans.ready)).map(([k, v]) => `<option value="${k}" ${val === k ? 'selected' : ''}>${esc(v.n)}</option>`).join('');
      const num = (name, v, ph) => C.inNum(name, v, `min="0" placeholder="${ph || ''}"`);
      let zAuto = '?';
      try { if (np && N.zoneBlocks) { const w = cl && cl.last_weight != null ? Number(cl.last_weight) : np.weightLb; zAuto = N.zoneBlocks(np, w, np.bodyFat, null).blocks; } } catch (_) { /* ignore */ }
      C.openModal(`<h2>Nutrition for ${esc(el.dataset.name)}</h2>
        ${np ? `<p class="hint" style="margin-top:0">Their setup: ${esc(({ cut: 'Cut', maintain: 'Maintain', build: 'Build' })[np.goal] || '')}${np.goal !== 'maintain' ? ' · ' + esc(np.pace || '') : ''} · ${np.meals} meals · ${np.sex === 'm' ? 'M' : 'F'} ${np.age}${np.flagged ? ' · <strong class="bad">flagged health answer: review before cutting</strong>' : ''}</p>` : '<p class="hint" style="margin-top:0">They haven\'t filled in their nutrition setup yet. Coach macros and the Plate method work without it.</p>'}
        <div class="fields-2">${field('Method', `<select name="nMethod">${opt(METHODS, method)}</select>`)}${field('Diet style', `<select name="nStyle">${opt(STYLES, t.nStyle || '', 'Their choice')}</select>`)}</div>
        <p class="hint" id="nm-desc" style="margin-top:0"></p>
        <div data-m="auto"><div class="fields-2">${field('Calories ± per day', C.inNum('kcalAdjust', t.kcalAdjust, 'step="10" placeholder="e.g. -150"'))}${field('Protein (g/day)', num('nProtein', t.nProtein, 'auto'))}</div>
          <p class="hint">Adjusts every day of their plan; carbs and fat follow. Leave empty for the automatic numbers.</p></div>
        <div data-m="coach"><div class="sub" style="font-weight:700;margin:4px 0 6px">Training days</div>
          <div class="fields-4">${field('kcal', num('mt_kcal', mt.kcal))}${field('Protein', num('mt_p', mt.p))}${field('Carbs', num('mt_c', mt.c))}${field('Fat', num('mt_f', mt.f))}</div>
          <div class="sub" style="font-weight:700;margin:4px 0 6px">Rest days</div>
          <div class="fields-4">${field('kcal', num('mr_kcal', mr.kcal))}${field('Protein', num('mr_p', mr.p))}${field('Carbs', num('mr_c', mr.c))}${field('Fat', num('mr_f', mr.f))}</div>
          <p class="hint" id="nm-sum"></p>
          <p class="hint">Grams per day. With protein, carbs and fat filled in, calories come from those. Leave carbs empty and give calories to fill carbs from what's left. Rest days empty = same as training days.</p></div>
        <div data-m="calpro"><div class="fields-2">${field('Calories / day', num('nCal', t.nCal, 'auto'))}${field('Protein (g/day)', num('nProtein2', t.nProtein, 'auto'))}</div>
          <p class="hint">Leave empty to use GRIT's calculated numbers.</p></div>
        <div data-m="meal">${t.nMealPlan ? `<p class="hint" style="margin-top:0">Current: <strong>${esc(t.nMealPlan.name)}</strong> <button type="button" class="link-btn" data-modal-action="mp-client-edit">✎ Customize for ${esc(el.dataset.name)}</button></p>` : ''}
          ${window.MealPlans ? field(t.nMealPlan ? 'Switch to' : 'Meal plan', MealPlans.pickerHTML(t.nMealPlan)) : ''}
          ${window.MealPlans && !MealPlans.list().length ? '<p class="hint">No meal plans yet: build one under <strong>Meal plans</strong> on your dashboard first.</p>' : '<p class="hint">They get their own copy, so you can customize it without changing your template.</p>'}</div>
        <div data-m="zone">${field('Blocks per day', `<input type="number" name="nBlocks" value="${t.nBlocks || ''}" min="6" max="30" placeholder="auto: ${zAuto}">`)}
          <p class="hint">Empty = automatic from their size and training (CrossFit's chart), or lean mass if they log body fat.</p></div>
        <div data-m="plate"><p class="hint">Portions by hand size: palms of protein, cupped hands of carbs, thumbs of fat, fists of veggies. Check-ins suggest adding or dropping a carb portion.</p></div>
        <div class="fields-2">${field('Eating window from', `<input type="time" name="wstart" value="${esc(t.nWinStart || '')}">`)}${field('to (optional)', `<input type="time" name="wend" value="${esc(t.nWinEnd || '')}">`)}</div>
        <label class="ed-check"><input type="checkbox" name="mkdef"><span>Make this method and diet style my default for new clients</span></label>
        <details style="margin-top:10px"><summary class="sub" style="font-weight:700">Fixed targets (clients without a plan) · workouts per week</summary>
        <div class="fields-2">${field('Daily calories', C.inNum('calorieTarget', t.calorieTarget, 'min="0"'))}${field('Protein (g)', C.inNum('proteinTarget', t.proteinTarget, 'min="0"'))}</div>
        <div class="fields-2">${field('Carbs (g)', C.inNum('carbTarget', t.carbTarget, 'min="0"'))}${field('Fat (g)', C.inNum('fatTarget', t.fatTarget, 'min="0"'))}</div>
        ${field('Workouts per week', C.inNum('workoutsPerWeek', t.workoutsPerWeek, 'min="0" max="14" step="1"'))}</details>
        <p class="hint">Changes reach them the next time their app syncs, with a notification.</p>`, async (fd) => {
        const nt = Object.assign({}, t, { v: Date.now() });
        const n = (k) => { const v = fd.get(k); return v === '' || v == null ? null : Number(v); };
        ['calorieTarget', 'proteinTarget', 'carbTarget', 'fatTarget', 'workoutsPerWeek', 'kcalAdjust', 'nProtein', 'nCal'].forEach((k) => { delete nt[k]; });
        ['calorieTarget', 'proteinTarget', 'carbTarget', 'fatTarget', 'workoutsPerWeek'].forEach((k) => { if (n(k) != null) nt[k] = n(k); });
        const m = fd.get('nMethod') || 'auto';
        nt.nMethod = m; nt.nStyle = fd.get('nStyle') || null;
        if (m === 'auto') { if (n('kcalAdjust') != null) nt.kcalAdjust = n('kcalAdjust'); if (n('nProtein') != null) nt.nProtein = n('nProtein'); }
        else if (t.kcalAdjust != null) nt.kcalAdjust = t.kcalAdjust; // keep check-in adjustments when switching methods
        if (m === 'calpro') { if (n('nCal') != null) nt.nCal = n('nCal'); if (n('nProtein2') != null) nt.nProtein = n('nProtein2'); }
        if (m === 'meal') {
          const pick = fd.get('nMealPlan'), tpl = pick && window.MealPlans ? MealPlans.byId(pick) : null;
          if (tpl) { const c = JSON.parse(JSON.stringify(tpl)); c.templateId = tpl.id; delete c.id; nt.nMealPlan = c; }
          if (!nt.nMealPlan) { C.toast('Choose a meal plan'); return false; }
        }
        if (m === 'zone') { if (n('nBlocks') != null) nt.nBlocks = n('nBlocks'); else delete nt.nBlocks; }
        if (m === 'coach') {
          const grab = (pre) => { const o = {}; ['kcal', 'p', 'c', 'f'].forEach((k) => { if (n(pre + k) != null) o[k] = n(pre + k); }); return o; };
          const tr = grab('mt_'), rs = grab('mr_');
          if (!tr.p && !tr.kcal) { C.toast('Give at least calories and protein for training days'); return false; }
          nt.nMacros = { train: tr, rest: Object.keys(rs).length ? rs : tr };
        }
        const ws = fd.get('wstart'), we = fd.get('wend');
        if (ws && we) { nt.nWinStart = ws; nt.nWinEnd = we; } else { delete nt.nWinStart; delete nt.nWinEnd; }
        const { error } = await sb.from('profiles').update({ targets: nt }).eq('id', el.dataset.id);
        if (error) { C.toast(error.message); return false; }
        if (fd.get('mkdef') === 'on') {
          const mine = Object.assign({}, profile.targets || {}, { defaultNut: { method: m, style: nt.nStyle } });
          const r = await sb.from('profiles').update({ targets: mine }).eq('id', user.id);
          if (!r.error) profile.targets = mine;
        }
        C.toast('Nutrition saved');
      }, { saveLabel: 'Save' });
      const f = document.getElementById('modal-form');
      const sync = () => {
        const m = f.querySelector('[name=nMethod]').value;
        f.querySelectorAll('[data-m]').forEach((x) => { x.hidden = x.dataset.m !== m; });
        const d = f.querySelector('#nm-desc'); if (d) d.textContent = (METHODS[m] && METHODS[m].d) || '';
      };
      f.querySelector('[name=nMethod]').addEventListener('change', sync); sync();
      C.modalActions['mp-client-edit'] = () => {
        if (!t.nMealPlan || !window.MealPlans) return;
        C.closeModal();
        setTimeout(() => MealPlans.editor(t.nMealPlan, { title: `${t.nMealPlan.name} · ${el.dataset.name}`, forClient: el.dataset.name, onSave: async (plan) => {
          const nt2 = Object.assign({}, t, { nMealPlan: plan, nMethod: 'meal', v: Date.now() });
          const { error } = await sb.from('profiles').update({ targets: nt2 }).eq('id', el.dataset.id);
          if (error) { C.toast(error.message); return false; }
          C.toast(`Saved for ${el.dataset.name}`);
        } }), 0);
      };
      const sum = () => {
        const v = (k) => Number((f.querySelector(`[name=${k}]`) || {}).value) || 0;
        const line = (pre, lbl) => (v(pre + 'p') && v(pre + 'c') && v(pre + 'f') ? `${lbl}: ${v(pre + 'p') * 4 + v(pre + 'c') * 4 + v(pre + 'f') * 9} kcal from the macros` : '');
        const el2 = f.querySelector('#nm-sum'); if (el2) el2.textContent = [line('mt_', 'Training'), line('mr_', 'Rest')].filter(Boolean).join(' · ');
      };
      f.addEventListener('input', sum); sum();
    },
    // Plans button: add a plan to this client (their current plans are managed in the Program box)
    'coach-access': async (el) => {
      const cid = el.dataset.id, name = el.dataset.name;
      const [plans, cur] = await Promise.all([fetchPlans().catch(() => []), clientPrograms(cid).catch(() => ({ list: [], history: [] }))]);
      const pick = plans.filter((p) => p.data && (p.data.days || p.data.schedule) && (!p.data.forClient || p.data.forClient === cid) && !cur.list.some((x) => x.planId === p.id));
      if (!pick.length) { C.toast('No plans in your library yet'); return; }
      if (cur.list.length >= 3) { C.toast(`${name} already has 3 plans. Remove one in their Program box first.`); return; }
      const sorted = pick.slice().sort((x, y) => (y.data.forClient ? 1 : 0) - (x.data.forClient ? 1 : 0) || String(x.data.name).localeCompare(String(y.data.name)));
      const t = C.todayISO();
      C.openModal(`<h2>Add a plan for ${esc(name)}</h2>
        ${C.field('Plan', `<select name="assign" required>${sorted.map((p) => `<option value="${esc(p.id)}">${esc(p.data.name + (p.data.forClient ? ' ✨ (their custom copy)' : ''))}</option>`).join('')}</select>`)}
        ${C.field('Week 1 starts', `<input type="date" name="start" value="${t}" required>`)}
        ${cur.list.length ? `<p class="hint">Their other plan${cur.list.length > 1 ? 's stay' : ' stays'} as ${cur.list.length > 1 ? 'they are' : 'it is'}.</p>` : ''}`, async (fd) => {
        const p = plans.find((x) => x.id === fd.get('assign')); if (!p) return false;
        if (p.visibility === 'assigned' || p.data.forClient) await sb.from('plan_access').upsert({ plan_id: p.id, client_id: cid }, { onConflict: 'plan_id,client_id' });
        if (p.published === false) await sb.from('plans').update({ published: true }).eq('id', p.id);
        try { await setClientPrograms(cid, [...cur.list, { planId: p.id, startDate: fd.get('start') || t }], cur.history); } catch (e) { C.toast('Couldn\'t save: ' + e.message); return false; }
        C.toast(`✓ ${p.data.name} added for ${name}`);
        refreshCoach();
      }, { saveLabel: 'Add plan' });
    },
    'coach-prog-start': async (el) => {
      const cid = el.dataset.id, cur = await clientPrograms(cid), x = cur.list.find((y) => y.planId === el.dataset.plan); if (!x) return;
      C.openModal(`<h2>Change start day</h2><p class="sub" style="margin-top:0">${esc(el.dataset.pname)} for ${esc(el.dataset.name)}. Week numbers and the deload week count from this date.</p>
        ${C.field('Week 1 starts', `<input type="date" name="start" value="${esc(x.startDate)}" required>`)}`, async (fd) => {
        x.startDate = fd.get('start') || x.startDate;
        try { await setClientPrograms(cid, cur.list, cur.history); } catch (e) { C.toast('Couldn\'t save: ' + e.message); return false; }
        C.toast('✓ Start day saved'); refreshCoach();
      });
    },
    'coach-prog-remove': async (el) => {
      const cid = el.dataset.id;
      if (!confirm(`Remove ${el.dataset.pname} from ${el.dataset.name}'s plans? Their logged workouts are kept.`)) return;
      try {
        const cur = await clientPrograms(cid), x = cur.list.find((y) => y.planId === el.dataset.plan); if (!x) return;
        await setClientPrograms(cid, cur.list.filter((y) => y !== x), cur.history.concat({ ...x, endDate: C.todayISO() }));
      } catch (e) { C.toast('Couldn\'t remove: ' + e.message); return; }
      C.toast(`✓ Removed ${el.dataset.pname}`); refreshCoach();
    },
    'coach-prog-day': async (el) => {
      if (!window.CoachCal || !CoachCal.adjustFor) return;
      const d = C.todayISO();
      C.openModal(`<h2>Edit one day</h2><p class="sub" style="margin-top:0">${esc(el.dataset.pname)} for ${esc(el.dataset.name)}. Pick the date: you'll change that day's workout for them only, and their plan stays the same otherwise.</p>
        ${C.field('Date', `<input type="date" name="d" value="${d}" min="${d}" required>`)}`, (fd) => {
        const day = fd.get('d') || d;
        setTimeout(() => CoachCal.adjustFor(el.dataset.id, el.dataset.plan, day), 0);
      }, { saveLabel: 'Next' });
    },
    'coach-remove': async (el) => {
      if (!confirm(`Remove ${el.dataset.name} from your clients? They keep their own data but you lose access.`)) return;
      const { error } = await sb.rpc('remove_client', { p_client: el.dataset.id });
      if (error) { C.toast(error.message); return; }
      refreshCoach();
    },
    'coach-plan-upload': async (el) => {
      try {
        const res = await fetch('plans/' + el.dataset.file); const data = await res.json();
        const { error } = await sb.from('plans').upsert({ id: data.id, data, visibility: 'all', published: true });
        if (error) throw error;
        C.toast(`${data.name} is in your library`); refreshCoach(); if (window.Training) Training.resetPlans();
      } catch (e) { C.toast('Upload failed: ' + e.message); }
    },
    'coach-plan-file': () => {
      const input = document.createElement('input'); input.type = 'file'; input.multiple = true;
      input.accept = 'application/json,.json,application/pdf,.pdf,.docx,.xlsx,.xlsm,.csv,.tsv,.txt,.md,image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp,.heic,.doc,.xls';
      input.onchange = () => uploadFiles([...input.files]);
      input.click();
    },
    'coach-plan-new': () => Editor.open({ data: Editor.blankPlan(), isNew: true, row: { visibility: 'all', published: false } }),
    'coach-plan-edit': async (el) => {
      const plans = (coachData && coachData.plans) || await fetchPlans();
      const p = plans.find((x) => x.id === el.dataset.id);
      if (!p) { C.toast('Plan not found'); return; }
      const cn = p.data.forClient && coachData && (coachData.clients.find((c) => c.client_id === p.data.forClient) || {});
      Editor.open({ data: p.data, row: { visibility: p.visibility, published: p.published }, forClientName: cn ? (cn.full_name || cn.email || 'client') : null, grantTo: p.data.forClient || null });
    },
    'coach-customize': async (el) => {
      const plans = await fetchPlans();
      const clientId = el.dataset.id, name = el.dataset.name;
      const existing = plans.find((p) => p.data.forClient === clientId && (!el.dataset.plan || p.id === el.dataset.plan || p.data.basedOn === el.dataset.plan));
      if (existing) { Editor.open({ data: existing.data, row: { visibility: existing.visibility, published: existing.published }, forClientName: name, grantTo: clientId }); return; }
      const templates = plans.filter((p) => !p.data.forClient);
      if (!templates.length) { C.toast('Add a plan to your library first'); return; }
      const startFrom = (base) => {
        const data = JSON.parse(JSON.stringify(base.data));
        data.id = `${base.id}--${clientId.slice(0, 8)}`;
        data.basedOn = base.id; data.forClient = clientId; data.clientName = name;
        data.tags = [...(data.tags || []).filter((t) => !/^For /.test(t)), 'For ' + name];
        Editor.open({ data, isNew: true, row: { visibility: 'assigned', published: true }, forClientName: name, grantTo: clientId, onSaved: async (saved) => {
          try { const cur = await clientPrograms(clientId); if (cur.list.some((x) => x.planId === base.id)) await setClientPrograms(clientId, cur.list.map((x) => (x.planId === base.id ? { ...x, planId: saved.id } : x)), cur.history); refreshCoach(); } catch (e) { C.toast('Couldn\'t switch them to it: ' + e.message); }
        } });
        C.toast(`Editing ${name}'s copy. Only they will see it`);
      };
      const current = templates.find((p) => p.id === el.dataset.plan);
      if (current) { startFrom(current); return; }
      C.openModal(`<h2>Customize for ${esc(name)}</h2><p class="hint" style="margin-top:0">${esc(name)} isn't following a plan yet. Start their version from:</p>
        ${C.field('Template', `<select name="base">${templates.map((p) => `<option value="${esc(p.id)}">${esc(p.data.name)}</option>`).join('')}</select>`)}
        <p class="hint">They'll see it as "Made for you" in their plan list.</p>`, (fd) => { const b = templates.find((p) => p.id === fd.get('base')); setTimeout(() => startFrom(b), 0); }, { saveLabel: 'Start editing' });
    },
    'coach-plan-set': async (el) => {
      const patch = {}; patch[el.dataset.field] = el.dataset.field === 'published' ? el.dataset.value === 'true' : el.dataset.value;
      const { error } = await sb.from('plans').update(patch).eq('id', el.dataset.id);
      if (error) { C.toast(error.message); return; }
      refreshCoach(); if (window.Training) Training.resetPlans();
    },
  };
  function showInvite(code, label, to = '') {
    const link = `${location.origin}${location.pathname}#invite=${code}`;
    const msg = `${label ? label + ', h' : 'H'}ere's your invite to GRIT, my coaching app.\n\n1. Open this link on your phone: ${link}\n2. Add it to your home screen (iPhone: Safari → Share → Add to Home Screen; Android: Chrome → ⋮ → Install app).\n3. Open GRIT and sign in with your email. You'll get a code by email to type in.\n\nYour invite code: ${code}`;
    const isEmail = /@/.test(to), phone = !isEmail ? to.replace(/[^\d+]/g, '') : '';
    const mailto = `mailto:${isEmail ? encodeURIComponent(to) : ''}?subject=${encodeURIComponent('Your GRIT coaching app invite')}&body=${encodeURIComponent(msg)}`;
    const sms = `sms:${phone}${/iPhone|iPad/.test(navigator.userAgent) ? '&' : '?'}body=${encodeURIComponent(msg)}`;
    C.openModal(`<h2>Invite ready${label ? ' for ' + esc(label) : ''}</h2>
      <div class="invite-code">${esc(code)}</div>
      <p class="sub" style="text-align:center;margin-top:0;word-break:break-all">${esc(link)}</p>
      <p class="hint" style="margin-top:0"><strong>Now send it.</strong> GRIT doesn't email invites itself, so pick how to send it:</p>
      <div class="row" style="margin-bottom:8px"><a class="btn primary" href="${esc(mailto)}">✉️ Email</a><a class="btn primary" href="${esc(sms)}">💬 Text</a></div>
      <div class="row"><button class="btn" data-modal-action="coach-share">Share…</button><button class="btn" data-modal-action="coach-copy">Copy message</button></div>
      <p class="hint" style="margin-top:10px">Single use. They can also type the code in Settings → Account → Enter invite code.</p>`, null, { hideSave: true });
    C.modalActions['coach-share'] = modalActions['coach-share'] = async () => { try { if (navigator.share) await navigator.share({ title: 'GRIT invite', text: msg }); else throw new Error('no share'); } catch (_) { modalActions['coach-copy'](); } };
    C.modalActions['coach-copy'] = modalActions['coach-copy'] = async () => { try { await navigator.clipboard.writeText(msg); C.toast('Copied. Paste it into a text or email'); } catch (_) { prompt('Copy this message:', msg); } };
  }

  // Upload chosen or dropped files: GRIT JSON straight in, everything else through AI import
  async function uploadFiles(all) {
    const jsonFiles = all.filter((f) => /\.json$/i.test(f.name) || f.type === 'application/json');
    const aiFiles = all.filter((f) => !jsonFiles.includes(f));
    if (aiFiles.length && window.Import) setTimeout(() => Import.start(aiFiles), jsonFiles.length ? 2500 : 0);
    if (!jsonFiles.length) return;
    const done = [], failed = [], notes = [];
    for (const f of jsonFiles) {
      try {
        let raw;
        try { raw = JSON.parse(await f.text()); } catch (_) { throw new Error('isn\'t a readable JSON file (it may have been changed when it was downloaded)'); }
        const found = planFileContents(raw);
        if (found.recipes) { const n = await Recipes.importData(found.recipes); notes.push(`${f.name}: ${n} recipes added to your Recipe library`); continue; }
        for (const data of found.plans) {
          const { error } = await sb.from('plans').upsert({ id: data.id, data, visibility: 'all', published: true });
          if (error) throw error;
          done.push(data.name);
        }
      } catch (e) { failed.push(`${f.name} ${e.message}`); }
    }
    const msg = [done.length ? (done.length === 1 ? `${done[0]} uploaded` : `${done.length} plans uploaded`) : '', ...notes, failed.length ? `Not uploaded: ${failed.join('; ')}` : ''].filter(Boolean).join(' · ');
    if (failed.length) C.openModal(`<h2>Upload results</h2>${done.length ? `<p>✓ ${esc(done.length === 1 ? done[0] + ' uploaded' : done.length + ' plans uploaded')}</p>` : ''}${notes.map((n) => `<p>✓ ${esc(n)}</p>`).join('')}<ul>${failed.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`, null, { hideSave: true });
    else C.toast(msg || 'Nothing to upload');
    refreshCoach(); if (window.Training) Training.resetPlans();
  }

  // ---------- coach dashboard view ----------
  let coachData = null, coachLoading = false;
  // ---------- a client's active plans (coach side) ----------
  async function clientPrograms(cid) {
    const { data, error } = await sb.from('entries').select('data').eq('user_id', cid).eq('kind', 'program').eq('id', 'main').eq('deleted', false).maybeSingle();
    if (error) throw error;
    const pd = (data && data.data) || {};
    const list = Array.isArray(pd.programs) ? pd.programs.filter((x) => x && x.planId) : (pd.program && pd.program.planId ? [pd.program] : []);
    return { list, history: Array.isArray(pd.programHistory) ? pd.programHistory : [] };
  }
  async function setClientPrograms(cid, list, history) {
    const { error } = await sb.rpc('coach_set_program', { p_client: cid, p_data: { program: list[0] || null, programs: list, programHistory: history } });
    if (error) throw error;
    clientProgs.set(cid, list);
    if (window.CoachCal) CoachCal.reset();
  }
  const clientProgs = new Map(); // client id -> [{planId, startDate}] (cache for the dashboard's Program box)
  function programsFor(cid) {
    if (clientProgs.has(cid)) return clientProgs.get(cid);
    clientProgs.set(cid, null);
    clientPrograms(cid).then((r) => { clientProgs.set(cid, r.list); C.render(); }).catch(() => clientProgs.delete(cid));
    return null;
  }

  async function refreshCoach() {
    if (!user || !profile || profile.role !== 'coach') return;
    coachLoading = true;
    clientProgs.clear();
    try {
      const [ov, inv, pl, rc] = await Promise.all([
        sb.rpc('coach_overview'),
        sb.from('invites').select('code,label,created_at,used_by').order('created_at', { ascending: false }),
        fetchPlans(),
        loadRecipes(true).catch(() => []),
      ]);
      if (ov.error) throw ov.error;
      let builtin = [];
      try { builtin = (await (await fetch('plans/index.json')).json()).plans || []; } catch (_) { /* offline */ }
      if (window.CoachCal) CoachCal.reset();
      coachData = { clients: ov.data || [], invites: (inv.data || []).filter((i) => !i.used_by), plans: pl, builtin, recipes: rc };
    } catch (e) { coachData = { error: e.message }; }
    coachLoading = false;
    if (C.ui.tab === 'coach') C.render();
  }
  function viewCoach() {
    if (!user || !profile) return '<div class="card"><p>Sign in first.</p><button class="btn primary block" data-action="cloud-signin-open">Sign in</button></div>';
    if (profile.role !== 'coach') return '<div class="card"><p>This account isn\'t the coach account.</p></div>';
    if (!coachData) { if (!coachLoading) refreshCoach(); return '<div class="empty">Loading your clients…</div>'; }
    if (coachData.error) return `<div class="card"><p class="bad">${esc(coachData.error)}</p><button class="btn block" data-action="coach-refresh">Try again</button></div>`;
    if (window.Desk && Desk.on() && !C.ui.viewAs) return Desk.view(coachData);
    const { clients, invites, plans, builtin } = coachData;
    const planName = (id) => { const p = plans.find((x) => x.id === id); return p ? p.data.name + (p.data.forClient ? ' ✨' : '') : null; };
    const today = C.todayISO();
    let h = `<div class="row" style="margin-bottom:14px"><button class="btn primary" data-action="coach-invite">+ Invite client</button><button class="btn" data-action="coach-refresh">↻ Refresh</button></div>`;
    if (window.CoachCal) h += CoachCal.card();
    h += `<div class="card"><div class="card-head"><h2>Clients · ${clients.length}</h2></div>`;
    h += clients.length ? clients.map((c) => {
      const name = c.full_name || c.email;
      const active = c.last_activity ? C.relDay(String(c.last_activity).slice(0, 10)) : 'never';
      const quiet = !c.last_activity || C.daysBetween(String(c.last_activity).slice(0, 10), today) >= 3;
      const wChange = c.last_weight != null && c.prev_weight != null ? Math.round((c.last_weight - c.prev_weight) * 10) / 10 : null;
      const pname = c.program && c.program.planId ? planName(c.program.planId) : null;
      return `<div class="client"><div class="row" style="justify-content:space-between;flex-wrap:nowrap;align-items:flex-start">
          <div style="min-width:0"><div class="title" style="font-weight:800">${esc(name)}</div><div class="sub" style="font-size:13px">${c.full_name ? esc(c.email) + ' · ' : ''}active <span class="${quiet ? 'bad' : ''}">${esc(active)}</span></div></div>
          ${c.last_weight != null ? `<div style="text-align:right;flex:none"><strong>${Number(c.last_weight)}</strong>${wChange != null ? `<div class="sub" style="font-size:12px">${wChange > 0 ? '+' : ''}${wChange} / wk</div>` : ''}</div>` : ''}</div>
        <div style="margin:6px 0">${[`🏋️ ${c.workouts_7d}/7d`, `🍽 ${c.food_days_7d}/7`, `📓 ${c.journal_days_7d}/7`, pname ? esc(pname) : 'No plan',
          c.nutrition && c.nutrition.profile ? `🥗 ${esc(({ cut: 'Cut', maintain: 'Maintain', build: 'Build' })[c.nutrition.profile.goal] || '')}${c.nutrition.profile.flagged ? ' ⚠️' : ''}` : '',
          c.shared_photos ? `📷 ${c.shared_photos}` : '', c.unread_notes ? `💬 ${c.unread_notes} unread` : ''].filter(Boolean).map((t) => `<span class="chip">${t}</span>`).join('')}</div>
        <div class="row client-actions"><button class="btn small primary" data-action="coach-view" data-id="${c.client_id}" data-name="${esc(name)}">Open</button>
          <button class="btn small" data-action="chat-with" data-id="${c.client_id}" data-name="${esc(name)}">💬 Chat${window.Chat && Chat.unread(c.client_id) ? ` (${Chat.unread(c.client_id)})` : ''}</button>
          <button class="btn small" data-action="coach-send-workout" data-id="${c.client_id}" data-name="${esc(name)}">🏋️ Send workout</button>
          <button class="btn small" data-action="coach-note" data-id="${c.client_id}" data-name="${esc(name)}">Note</button>
          <button class="btn small" data-action="coach-targets" data-id="${c.client_id}" data-name="${esc(name)}">🍽 Nutrition</button>
          <button class="btn small" data-action="coach-access" data-id="${c.client_id}" data-name="${esc(name)}">Plans</button>
          <button class="btn small" data-action="coach-customize" data-id="${c.client_id}" data-name="${esc(name)}" data-plan="${esc((c.program && c.program.planId) || '')}">Customize</button>
          <button class="del" data-action="coach-remove" data-id="${c.client_id}" data-name="${esc(name)}" aria-label="Remove client">×</button></div></div>`;
    }).join('') : '<div class="empty">No clients yet. Tap <strong>Invite client</strong> to send your first invite.</div>';
    h += '</div>';
    if (invites.length) {
      h += `<div class="card"><div class="card-head"><h2>Open invites</h2></div><ul class="list">${invites.map((i) => `<li><div class="grow"><div class="title">${esc(i.label || 'Unnamed')}</div><div class="meta">${esc(i.code)} · created ${C.relDay(i.created_at.slice(0, 10))}</div></div>
        <button class="btn small" data-action="coach-show-invite" data-code="${esc(i.code)}" data-label="${esc(i.label || '')}">Share</button><button class="del" data-action="coach-del-invite" data-code="${esc(i.code)}" aria-label="Delete invite">×</button></li>`).join('')}</ul></div>`;
    }
    const notUploaded = builtin.filter((b) => !plans.some((p) => p.id === b.id));
    const B = window.Bulk;
    const templates = plans.filter((p) => !p.data.forClient), custom = plans.filter((p) => p.data.forClient);
    const clientName = (id) => { const c = clients.find((x) => x.client_id === id); return c ? (c.full_name || c.email) : 'former client'; };
    if (window.Import) h += Import.card();
    h += `<div class="card"><div class="card-head"><h2>Plan library · ${templates.length}</h2><span class="row" style="gap:6px">${B ? B.headButton('plans') : ''}${B && B.active('plans') ? '' : '<button class="btn small primary" data-action="coach-plan-new">+ New</button><button class="btn small" data-action="coach-plan-file">Upload</button>'}</span></div>`;
    if (B && templates.length) h += B.tools('plans');
    h += templates.length ? templates.map((p) => `<div class="client${B && B.active('plans') ? ' bulk-item' : ''}"${B ? B.rowAttrs('plans', p) : ''}>${B ? B.check('plans', p.id) : ''}<div class="bulk-body"><div class="title" style="font-weight:800">${esc(p.data.name)}</div><div class="sub" style="font-size:13px">${esc(p.data.phase || '')} · ${p.data.weeks || '?'} weeks · ${(p.data.days || []).length} days${p.data.schedule ? ' · week by week' : ''}</div>
        <div class="row" style="margin-top:8px">
          <button class="btn small ${p.visibility === 'all' ? 'primary' : ''}" data-action="coach-plan-set" data-id="${esc(p.id)}" data-field="visibility" data-value="all">All clients</button>
          <button class="btn small ${p.visibility === 'assigned' ? 'primary' : ''}" data-action="coach-plan-set" data-id="${esc(p.id)}" data-field="visibility" data-value="assigned">Selected clients</button>
          <button class="btn small" data-action="coach-plan-set" data-id="${esc(p.id)}" data-field="published" data-value="${!p.published}">${p.published ? 'Hide' : 'Publish'}</button>
          <button class="btn small" data-action="plan-guide" data-id="${esc(p.id)}">View</button>
          <button class="btn small" data-action="coach-plan-edit" data-id="${esc(p.id)}">✏️ Edit</button></div>
        ${p.published ? '' : '<div class="sub bad" style="font-size:12px;margin-top:4px">Hidden from clients</div>'}</div></div>`).join('') : '<p class="sub">Your library is empty. Add the built-in plan below to publish it to clients.</p>';
    if (custom.length) h += `<div class="res-head">Client versions</div>` + custom.map((p) => `<div class="client"><div class="title" style="font-weight:800">${esc(p.data.name)}</div>
        <div class="sub" style="font-size:13px">For ${esc(clientName(p.data.forClient))}${p.data.basedOn ? ' · based on ' + esc((plans.find((x) => x.id === p.data.basedOn) || { data: { name: p.data.basedOn } }).data.name) : ''}</div>
        <div class="row" style="margin-top:8px"><button class="btn small" data-action="coach-plan-edit" data-id="${esc(p.id)}">✏️ Edit</button><button class="btn small" data-action="plan-guide" data-id="${esc(p.id)}">View</button></div></div>`).join('');
    const recipesHTML = (window.MealPlans ? MealPlans.section() : '') + (window.Recipes ? Recipes.section(coachData.recipes) : '');
    if (notUploaded.length) h += `<div class="res-head">Ready to add</div><ul class="list">${notUploaded.map((b) => `<li><div class="grow"><div class="title">${esc(b.name)}</div><div class="meta">${esc(b.phase || '')}</div></div><button class="btn small primary" data-action="coach-plan-upload" data-file="${esc(b.file)}">Add</button></li>`).join('')}</ul>`;
    h += '</div>';
    h += recipesHTML;
    return h;
  }

  // ---------- startup ----------
  function captureInviteFromUrl() {
    const m = location.hash.match(/^#invite=([A-Za-z0-9]{4,12})/);
    if (!m) return;
    try { localStorage.setItem(INVITE_KEY, m[1].toUpperCase()); } catch (_) { /* ignore */ }
    history.replaceState(null, '', location.pathname + location.search);
  }

  window.Cloud = {
    init(ctx) {
      C = ctx;
      Object.assign(ctx.actions, actions);
      Object.assign(ctx.modalActions, modalActions);
      ctx.views.coach = viewCoach;
      ctx.TITLES.coach = 'Coach';
      ctx.PARENT.coach = 'today';
      captureInviteFromUrl();
      const cfg = window.GRIT_CONFIG;
      if (!cfg || !window.supabase || !window.supabase.createClient) return;
      sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit', storageKey: 'grit-auth' },
      });
    },
    async start() {
      if (!sb) return;
      try { const m = await DB.getKV('sync'); if (m) meta = Object.assign(meta, m); } catch (_) { /* ignore */ }
      sb.auth.onAuthStateChange((event, session) => {
        if (session && session.user) setTimeout(() => onSignedIn(session.user), 0);
        else if (event === 'SIGNED_OUT') onSignedOut();
      });
      const { data } = await sb.auth.getSession();
      if (data && data.session) await onSignedIn(data.session.user);
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && user) { pull(); loadNotes().then(() => C.softRender()); } else if (user) push(); });
      window.addEventListener('online', () => { if (user) syncNow(); });
    },
    changed, settingsSection, saveName, todayCards, usesCloudPlans, fetchPlans, savePlan, deletePlan,
    canSharePhotos, sharePhoto, unsharePhoto, photoUrl,
    loadRecipes, saveRecipe, saveRecipes, deleteRecipe, recipes: () => recipeCache || [], refreshCoach: () => refreshCoach(), uploadFiles,
    get user() { return user; }, get profile() { return profile; }, get coach() { return coach; }, _sb: () => sb, coachData: () => coachData, programsFor,
    get configured() { return !!sb; },
    // exposed for tests
    _toRecords: toRecords, _applyRecord: applyRecord,
  };
})();
