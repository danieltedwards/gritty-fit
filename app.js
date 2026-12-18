/* GRIT — coaching & fitness tracker. Local-first; optional sync via cloud.js. */
(function () {
  'use strict';

  // ---------- helpers ----------
  const $ = (sel, root = document) => root.querySelector(sel);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const pad = (n) => String(n).padStart(2, '0');
  const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayISO = () => isoOf(new Date());
  const parseISO = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (iso, n) => { const d = parseISO(iso); d.setDate(d.getDate() + n); return isoOf(d); };
  const daysBetween = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 86400000);
  const weekStart = (iso) => { const d = parseISO(iso); const dow = (d.getDay() + 6) % 7; d.setDate(d.getDate() - dow); return isoOf(d); };
  const nowTime = () => { const d = new Date(); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
  const num = (v) => { if (v === '' || v == null) return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
  const round1 = (n) => Math.round(n * 10) / 10;
  const fmt = (n, d = 1) => (n == null ? '—' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d }));
  const prettyDate = (iso, opts = { weekday: 'short', month: 'short', day: 'numeric' }) => parseISO(iso).toLocaleDateString(undefined, opts);
  const relDay = (iso) => { const diff = daysBetween(iso, todayISO()); return diff === 0 ? 'Today' : diff === 1 ? 'Yesterday' : prettyDate(iso); };
  const byDateDesc = (a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || ''));

  const APP_VERSION = '2026.12.18-a';
  // ---------- state ----------
  const DEFAULT_STATE = () => ({
    version: 1,
    settings: { name: '', units: 'lb', calorieTarget: 2200, proteinTarget: 150, workoutsPerWeek: 4, goalWeight: null, startWeight: null, sex: null, age: null, heightCm: null, lastBackup: null },
    food: [], workouts: [], body: [], journal: [], goals: [],
    habits: [
      // fixed ids so a fresh device doesn't create duplicates when it syncs
      { id: 'h-calories', name: 'Hit my calorie target', active: true },
      { id: 'h-water', name: 'Drink 100 oz water', active: true },
      { id: 'h-steps', name: '10,000 steps', active: true },
      { id: 'h-sleep', name: '7+ hours sleep', active: true },
    ],
    habitLog: {},
    health: {},
    program: null,
    programs: [],
    activeSession: null,
    nutrition: null,
    savedMeals: [],
  });
  let S = null;
  let saveTimer = null;
  function save() {
    if (ui.viewAs) return; // coach viewing a client: read-only, never persisted
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; DB.setState(S).catch((e) => toast('Save failed: ' + e.message)); }, 150);
    if (window.Cloud) Cloud.changed();
  }
  // don't lose the last 150 ms of changes when the app is closed or reloaded
  const flushSave = () => { if (saveTimer && S && !ui.viewAs) { clearTimeout(saveTimer); saveTimer = null; DB.setState(S).catch(() => {}); } };
  addEventListener('pagehide', flushSave);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushSave(); });
  // write immediately, without triggering a cloud push (used when applying synced changes)
  const saveLocal = () => (ui.viewAs ? Promise.resolve() : DB.setState(S));

  const ui = { tab: 'today', foodDate: todayISO(), trainDate: todayISO(), coachDate: todayISO(), calMode: { food: 'day', train: 'week', coach: 'week' }, bodySeg: 'weigh', goalSeg: 'journal', reviewWeek: null, compare: [], photoUrls: new Map() };

  const wUnit = () => S.settings.units;
  const lUnit = () => (S.settings.units === 'kg' ? 'cm' : 'in');

  // ---------- toast ----------
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    // an open pop-up sits on top of everything, so show the message inside it while it's open
    const dlg = document.getElementById('modal'), host = dlg && dlg.open ? dlg : document.body;
    if (t.parentNode !== host) host.appendChild(t);
    t.textContent = msg; t.onclick = null; t.style.pointerEvents = '';
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }

  // ---------- modal ----------
  const modal = $('#modal');
  const modalForm = $('#modal-form');
  let modalHandler = null;
  function openModal(html, onSave, { saveLabel = 'Save', hideSave = false } = {}) {
    modalForm.innerHTML = html + `<div class="modal-actions">
      <button class="btn" value="cancel" formnovalidate>${hideSave ? 'Close' : 'Cancel'}</button>
      ${hideSave ? '' : `<button class="btn primary" value="save">${saveLabel}</button>`}</div>`;
    modalHandler = onSave;
    if (!modal.open) { modal.showModal(); Nav.pushModal(); }
    const first = modalForm.querySelector('[autofocus]');
    if (first) setTimeout(() => first.focus(), 50);
  }
  modalForm.addEventListener('submit', async (e) => {
    const action = e.submitter && e.submitter.value;
    if (action !== 'save') return; // dialog closes itself
    e.preventDefault();
    const ok = modalHandler ? await modalHandler(new FormData(modalForm), modalForm) : true;
    if (ok !== false) { modal.close(); render(); }
  });
  modalForm.addEventListener('click', (e) => {
    const b = e.target.closest('[data-modal-action]');
    if (b && modalActions[b.dataset.modalAction]) { e.preventDefault(); modalActions[b.dataset.modalAction](b); }
  });
  modal.addEventListener('click', (e) => { if (e.target === modal) modal.close(); });
  modal.addEventListener('close', () => { if (window.FoodLookup) FoodLookup.stopScanner(); Nav.modalClosed(); });

  // ---------- browser history: the phone's back gesture/button steps back through the app ----------
  // Every screen change and every open pop-up gets a history entry, so Android's back swipe closes the
  // pop-up or returns to the previous screen instead of leaving the app.
  const Nav = (() => {
    let skipPop = 0, closingFromPop = false;
    const depth = () => (history.state && history.state.d) || 0;
    return {
      init() {
        // Today is the bottom of the stack; any other starting tab sits one step above it
        if (ui.tab === 'today') history.replaceState({ tab: 'today', d: 0 }, '');
        else { history.replaceState({ tab: 'today', d: 0 }, ''); history.pushState({ tab: ui.tab, d: 1 }, ''); }
        window.addEventListener('popstate', (e) => this.onPop(e.state || { tab: 'today', d: 0 }));
      },
      push(tab, extra) { history.pushState(Object.assign({ tab, d: depth() + 1 }, extra || {}), ''); },
      pushModal() { history.pushState(Object.assign({}, history.state, { modal: 1, d: depth() + 1 }), ''); },
      modalClosed() {
        if (closingFromPop) return;
        if (history.state && history.state.modal) { skipPop++; history.back(); }
      },
      canPop: () => depth() > 0,
      onPop(st) {
        if (skipPop > 0) { skipPop--; return; }
        if (modal.open) { closingFromPop = true; modal.close(); closingFromPop = false; return; }
        if (ui.tab === 'editor' && st.tab !== 'editor') {
          if (ui.ed && ui.ed.dirty && !confirm('Close without saving your changes?')) { history.pushState({ tab: 'editor', d: depth() + 1 }, ''); return; }
          ui.ed = null;
        }
        if (window.Chat && Chat.onNav && Chat.onNav(st)) return;
        let t = st.tab && views[st.tab] ? st.tab : 'today';
        if (t === 'session' && !S.activeSession) t = 'train';
        if (t === 'editor' && !ui.ed) t = 'coach';
        if (t === 'coach' && !(window.Cloud && Cloud.profile && Cloud.profile.role === 'coach')) t = 'today';
        setTab(t, { fromPop: true });
      },
    };
  })();
  const modalActions = {
    'ql-go': (b) => { modal.close(); const fn = actions[b.dataset.go]; if (fn) setTimeout(() => fn(b), 0); },};

  const field = (label, input, hint = '') => `<label class="field"><span>${label}</span>${input}</label>${hint ? `<p class="hint">${hint}</p>` : ''}`;
  const inNum = (name, val, attrs = '') => `<input type="number" inputmode="decimal" step="any" name="${name}" value="${val ?? ''}" ${attrs}>`;
  const inText = (name, val, attrs = '') => `<input type="text" name="${name}" value="${esc(val)}" ${attrs}>`;
  const inDate = (name, val) => `<input type="date" name="${name}" value="${val}" required>`;
  const scale = (name, val, labels = ['1', '2', '3', '4', '5']) => `<div class="scale">${labels.map((l, i) =>
    `<label><input type="radio" name="${name}" value="${i + 1}" ${val === i + 1 ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>`;

  // ---------- derived data ----------
  const foodOn = (iso) => S.food.filter((f) => f.date === iso);
  const sumKcal = (list) => list.reduce((a, f) => a + (f.kcal || 0), 0);
  const sumProtein = (list) => list.reduce((a, f) => a + (f.protein || 0), 0);
  const sumMacro = (list, k) => list.reduce((a, f) => a + (f[k] || 0), 0);
  // Day's calorie target: from the nutrition plan (varies with training) if there is one, else Settings
  const kcalTarget = (iso) => { const t = window.Nutrition && Nutrition.targetsFor(iso); return t ? t.kcal : S.settings.calorieTarget; };
  const bodySorted = () => [...S.body].sort((a, b) => a.date.localeCompare(b.date));
  const latestWith = (key) => { const b = bodySorted().filter((x) => x[key] != null); return b[b.length - 1] || null; };
  const activeHabits = () => S.habits.filter((h) => h.active);
  const habitDone = (iso, id) => (S.habitLog[iso] || []).includes(id);

  function dayHasActivity(iso) {
    return (S.habitLog[iso] || []).length > 0 || S.food.some((f) => f.date === iso) || S.workouts.some((w) => w.date === iso)
      || S.body.some((b) => b.date === iso) || S.journal.some((j) => j.date === iso);
  }
  function streak(test) {
    let d = todayISO();
    if (!test(d)) d = addDays(d, -1); // today isn't over yet
    let n = 0;
    while (test(d) && n < 3650) { n++; d = addDays(d, -1); }
    return n;
  }
  const workoutsInWeek = (ws) => S.workouts.filter((w) => w.date >= ws && w.date <= addDays(ws, 6));

  // Parse strength lines like "Squat 5x5 @ 225", "Bench 3x8 at 165", "Deadlift 315x3", "OHP: 95 x 8"
  const LIFT_A = /^(.+?)[\s:\u2013-]+(\d+)\s*[x\u00d7]\s*(\d+)\s*(?:@|at)\s*(\d+(?:\.\d+)?)/i;
  const LIFT_B = /^(.+?)[\s:\u2013-]+(\d+(?:\.\d+)?)\s*(?:lbs?|kg)?\s*[x\u00d7]\s*(\d+)\b/i;
  function parseLifts(text) {
    const out = [];
    (text || '').split('\n').forEach((raw) => {
      const line = raw.trim().replace(/^[-*\u2022]\s*/, '');
      let m = line.match(LIFT_A), name, reps, weight;
      if (m) { name = m[1]; reps = +m[3]; weight = +m[4]; }
      else if ((m = line.match(LIFT_B))) { name = m[1]; weight = +m[2]; reps = +m[3]; }
      else return;
      name = name.trim().replace(/[:\-\u2013]+$/, '').trim();
      if (!name || !weight || !reps || reps > 50) return;
      out.push({ name: liftName(name), key: liftKey(name), reps, weight, e1rm: round1(weight * (1 + reps / 30)) });
    });
    return out;
  }
  // one lift = one library exercise, whatever it was called ("DB Bench" = "Dumbbell Bench Press")
  const liftKey = (n) => (window.ExLib && ExLib.ready ? ExLib.liftKey(n) : String(n).toLowerCase().replace(/\s+/g, ' ').trim());
  const liftName = (n) => { const e = window.ExLib && ExLib.ready && ExLib.find(n); return e ? e.name : n; };
  // Sets from a workout: structured sets (plan sessions) or parsed from free text
  const liftSetsOf = (w) => (w.sets
    ? w.sets.filter((x) => x.weight && x.reps && x.reps <= 50).map((x) => ({ name: liftName(x.name), key: liftKey(x.name), reps: x.reps, weight: x.weight, e1rm: round1(x.weight * (1 + x.reps / 30)) }))
    : parseLifts(w.exercises));
  // Best set per lift across all workouts (optionally excluding one workout id)
  function liftBests(excludeId) {
    const best = new Map();
    S.workouts.forEach((w) => {
      if (w.id === excludeId) return;
      liftSetsOf(w).forEach((l) => {
        const b = best.get(l.key);
        if (!b) best.set(l.key, { name: l.name, key: l.key, weight: l.weight, reps: l.reps, e1rm: l.e1rm, date: w.date, last: w.date, sessions: 1 });
        else {
          b.sessions++; if (w.date > b.last) { b.last = w.date; b.name = l.name; }
          if (l.weight > b.weight || (l.weight === b.weight && l.reps > b.reps)) Object.assign(b, { weight: l.weight, reps: l.reps, date: w.date });
          if (l.e1rm > b.e1rm) b.e1rm = l.e1rm;
        }
      });
    });
    return best;
  }

  function weekStats(ws) {
    const st = S.settings, t = todayISO();
    const we = addDays(ws, 6);
    const elapsed = t < ws ? 0 : t > we ? 7 : daysBetween(ws, t) + 1;
    const days = [...Array(elapsed)].map((_, i) => addDays(ws, i));
    const kcalDays = days.map((d) => sumKcal(foodOn(d))).filter((k) => k > 0);
    const avgKcal = kcalDays.length ? Math.round(kcalDays.reduce((a, b) => a + b, 0) / kcalDays.length) : null;
    const onTarget = days.filter((d) => { const k = sumKcal(foodOn(d)), tg = kcalTarget(d); return k > 0 && tg && k >= tg * 0.85 && k <= tg * 1.05; }).length;
    const protDays = days.map((d) => sumProtein(foodOn(d))).filter((_, i) => sumKcal(foodOn(days[i])) > 0);
    const avgProtein = protDays.length ? Math.round(protDays.reduce((a, b) => a + b, 0) / protDays.length) : null;
    const ws_ = workoutsInWeek(ws);
    const wDays = new Set(ws_.map((w) => w.date)).size;
    const minutes = ws_.reduce((a, w) => a + (w.minutes || 0), 0);
    const allBests = liftBests(); // PRs this week: all-time best set this week and beats everything before it
    const before = new Map();
    S.workouts.filter((w) => w.date < ws).forEach((w) => liftSetsOf(w).forEach((l) => { const b = before.get(l.key); if (!b || l.weight > b) before.set(l.key, l.weight); }));
    const prs = [];
    allBests.forEach((b) => { if (b.date >= ws && b.date <= we && before.has(b.key) && b.weight > before.get(b.key)) prs.push(b); });
    const bodyRows = bodySorted().filter((b) => b.weight != null);
    const endW = bodyRows.filter((b) => b.date <= we).pop();
    const startW = bodyRows.filter((b) => b.date < ws).pop();
    const weightChange = endW && startW && endW.date >= ws ? round1(endW.weight - startW.weight) : null;
    const habits = activeHabits();
    const habitRows = habits.map((h) => ({ name: h.name, done: days.filter((d) => habitDone(d, h.id)).length }));
    const habitPct = habits.length && elapsed ? habitRows.reduce((a, r) => a + r.done, 0) / (habits.length * elapsed) : null;
    const journal = S.journal.filter((j) => j.date >= ws && j.date <= we).sort((a, b) => a.date.localeCompare(b.date));
    const moods = journal.filter((j) => j.mood);
    const avgMood = moods.length ? round1(moods.reduce((a, j) => a + j.mood, 0) / moods.length) : null;
    const workoutTargetSoFar = Math.max(1, Math.round((st.workoutsPerWeek || 0) * (elapsed / 7))) || 1;
    const parts = [];
    if (elapsed) {
      parts.push(Math.min(1, kcalDays.length ? onTarget / elapsed : 0));
      if (st.workoutsPerWeek) parts.push(Math.min(1, wDays / (elapsed === 7 ? st.workoutsPerWeek : workoutTargetSoFar)));
      if (habitPct != null) parts.push(habitPct);
      parts.push(Math.min(1, journal.length / elapsed));
    }
    const score = parts.length ? Math.round((parts.reduce((a, b) => a + b, 0) / parts.length) * 100) : null;
    return { ws, we, elapsed, kcalDays: kcalDays.length, avgKcal, onTarget, avgProtein, wDays, minutes, workouts: ws_.length, prs, weightChange, endW, habitRows, habitPct, journal, avgMood, score };
  }

  // ---------- views ----------
  const views = {};

  views.today = () => {
    const t = todayISO();
    const st = S.settings;
    const eaten = sumKcal(foodOn(t)), protein = sumProtein(foodOn(t));
    const calT = kcalTarget(t);
    const nT = window.Nutrition && Nutrition.targetsFor ? Nutrition.targetsFor(t) : null;
    const protT = nT ? nT.protein : st.proteinTarget;
    const latest = latestWith('weight');
    const weights = bodySorted().filter((b) => b.weight != null).map((b) => ({ x: b.date, y: b.weight }));
    const weekAgo = weights.filter((p) => p.x <= addDays(t, -7)).pop();
    const wChange = latest && weekAgo ? round1(latest.weight - weekAgo.y) : null;
    const habits = activeHabits();
    const strk = streak(dayHasActivity);
    const todaysW = S.workouts.filter((w) => w.date === t);
    const planned = window.Training && Training.plannedOn ? Training.plannedOn(t) : [];
    const sent = window.Assign ? Assign.pendingOn(t) : [];
    const nut = window.Nutrition && Nutrition.active && Nutrition.active() ? Nutrition.dayInfo(t) : null;
    const goalW = st.goalWeight;

    // ---- stat line: the day's numbers, shown once ----
    let toGoal = null, pace = '';
    if (latest && goalW != null) {
      toGoal = round1(Math.abs(latest.weight - goalW));
      const recent = weights.filter((p) => p.x >= addDays(t, -21));
      if (recent.length >= 3) {
        const days = Math.max(1, daysBetween(recent[0].x, recent[recent.length - 1].x)), perDay = (recent[recent.length - 1].y - recent[0].y) / days;
        if (perDay && Math.sign(perDay) === Math.sign(goalW - latest.weight)) { const d = Math.round(toGoal / Math.abs(perDay)); if (d < 400) pace = prettyDate(addDays(t, d), { month: 'short', day: 'numeric' }); }
      }
    }
    const kLeft = calT ? Math.round(calT - eaten) : null;
    const cell = (label, big, small, cls = '') => `<div class="sl-cell"><div class="sl-l">${label}</div><div class="sl-n ${cls}">${big}</div><div class="sl-s">${small}</div></div>`;
    const statLine = `<div class="statline">
      ${cell(kLeft == null || kLeft >= 0 ? 'Kcal left' : 'Kcal over', calT ? fmt(Math.abs(kLeft), 0) : '—', calT ? `of ${fmt(calT, 0)}` : 'no target')}
      ${cell('Protein', fmt(protein, 0), protT ? `of ${fmt(protT, 0)} g` : 'g')}
      ${cell('Weight', latest ? fmt(latest.weight) : '—', latest ? (wChange ? `<span class="${wChange < 0 ? 'down' : 'up'}">${wChange < 0 ? '▼' : '▲'} ${Math.abs(wChange)} wk</span>` : relDay(latest.date).toLowerCase()) : '<span>log one</span>')}
      ${cell('To goal', toGoal != null ? (toGoal < 0.5 ? '✓' : fmt(toGoal)) : '—', toGoal != null ? `${wUnit()}${pace ? ' · ' + pace : ''}` : '<button class="link-btn" data-action="open-settings">set goal</button>', 'gold')}</div>`;

    // ---- game plan: what's next today, in order ----
    const hm = (s) => { const [a, b] = String(s || '').split(':').map(Number); return Number.isFinite(a) ? a * 60 + (b || 0) : null; };
    const fmtT = (m) => { const h = Math.floor(m / 60) % 24, mm = m % 60, ap = h >= 12 ? 'pm' : 'am'; return `${h % 12 || 12}${mm ? ':' + String(mm).padStart(2, '0') : ''}${ap}`; };
    const firstMeal = hm(st.firstMeal), trainAt = hm(st.trainTime);
    const steps = []; // { kind, label, sub, done, time, act }
    if (!latest || latest.date !== t) {
      if (!latest || daysBetween(latest.date, t) >= 2) steps.push({ kind: 'weigh', label: 'Weigh in', sub: latest ? `Last one ${relDay(latest.date).toLowerCase()}` : 'Starts your trend', act: 'data-action="add-body"', btn: 'LOG', time: firstMeal != null ? firstMeal - 15 : null });
    } else steps.push({ kind: 'weigh', label: 'Weigh-in', done: true });
    // training
    let train = null;
    if (S.activeSession) train = { label: 'Workout in progress', sub: S.activeSession.dayName || '', act: 'data-action="session-open"', btn: 'RESUME' };
    else if (sent.length) train = { label: sent[0].title, sub: 'From your coach' + (sent[0].note ? ' · ' + sent[0].note : ''), act: `data-action="assign-start" data-id="${sent[0].id}"`, btn: 'START' };
    else if (todaysW.length) train = { label: 'Workout', sub: todaysW[todaysW.length - 1].type || '', done: true };
    else if (planned.length) { const x = planned[0]; train = { label: `Train · ${x.day.label}`, sub: `${x.day.name}`, act: `data-action="session-start" data-day="${x.day.id}" data-plan="${esc(x.plan.id)}"`, btn: 'START' }; }
    // meals
    const ticks = nut ? ({ plate: (S.nutrition.plates || {})[t] || [], zone: (S.nutrition.zoneTicks || {})[t] || [], meal: Object.keys(((S.nutrition.mpTicks || {})[t]) || {}).map(Number) })[nut.method] : null;
    let meals = [];
    if (nut && nut.method === 'meal' && S.nutrition.coach && S.nutrition.coach.mealPlan) {
      meals = (S.nutrition.coach.mealPlan.meals || []).map((m, i) => ({ label: m.name, sub: String(m.foods || '').split('\n')[0], done: ticks.includes(i), time: hm(m.time) }));
    } else if (nut) {
      const ms = nut.meals.filter((m) => m.role !== 'shake');
      const logged = new Set(foodOn(t).map((f) => f.meal));
      meals = ms.map((m, i) => ({ label: m.label, role: m.role, sub: ['plate', 'zone'].includes(nut.method) ? (nut.method === 'zone' ? 'Your blocks' : 'Build your plate') : `${m.p} g protein · ${m.kcal} kcal`, done: ticks ? ticks.includes(i) : logged.has(m.label) }));
    } else if (calT) {
      const logged = new Set(foodOn(t).map((f) => f.meal));
      meals = ['Breakfast', 'Lunch', 'Dinner'].map((m) => ({ label: m, sub: 'Log it', done: logged.has(m) }));
    }
    const M = meals.length;
    meals.forEach((m, i) => {
      if (m.time == null && firstMeal != null) m.time = firstMeal + Math.round(i * Math.min(240, (13 * 60) / Math.max(1, M - 1)));
      m.kind = 'meal'; m.act = 'data-action="goto" data-tab="food"'; m.btn = 'LOG';
      if (i === M - 1 && protT && protein < protT) m.sub = `Finish ${fmt(protT, 0)} g protein`;
    });
    // put training where it belongs: by time if we know it, else after the pre-workout meal
    const order = meals.slice();
    if (train) {
      train.kind = 'train'; train.time = S.activeSession ? null : trainAt;
      let idx = order.length;
      if (trainAt != null && order.every((m) => m.time != null)) idx = order.findIndex((m) => m.time > trainAt);
      else { const pre = order.findIndex((m) => m.role === 'pre'); idx = pre >= 0 ? pre + 1 : nut ? Math.min(order.length, (nut.p.trainAfter ?? 2)) : order.length; }
      order.splice(S.activeSession ? 0 : idx < 0 ? order.length : idx, 0, train);
    }
    steps.push(...order);
    const doneSteps = steps.filter((s) => s.done), todo = steps.filter((s) => !s.done);
    let show = todo.slice(0, 3);
    const tr = todo.find((s) => s.kind === 'train');
    if (tr && !show.includes(tr)) show = show.slice(0, 2).concat(tr);
    const later = todo.length - show.length;
    const pos = (i) => [i === 0 ? 'first' : '', i === show.length - 1 ? 'last' : ''].join(' ');
    const row = (s, i) => {
      const next = i === 0;
      const tm = s.time != null ? fmtT(s.time) : '';
      if (s.kind === 'train') return `<div class="gp-row ${pos(i)}"><span class="gp-t">${tm}</span><span class="gp-dot ${next ? 'next' : 'train'}"></span>
        <button class="gp-train" ${s.act}><span><b>${esc(s.label)}</b><small>${esc(s.sub)}</small></span><em>${s.btn}</em></button></div>`;
      if (next) return `<div class="gp-row ${pos(i)}"><span class="gp-t gold">${tm}</span><span class="gp-dot next"></span>
        <button class="gp-next" ${s.act}><span><strong>${esc(s.label)} · up next</strong><small>${esc(s.sub || '')}</small></span><em>${s.btn || 'GO'}</em></button></div>`;
      return `<div class="gp-row ${pos(i)}"><span class="gp-t">${tm}</span><span class="gp-dot"></span><button class="gp-plain" ${s.act || ''}><strong>${esc(s.label)}</strong>${s.sub ? ` <small>· ${esc(s.sub)}</small>` : ''}</button></div>`;
    };
    const gamePlan = `<div class="gameplan"><div class="gp-head"><span>Game plan</span><span class="gp-done">${doneSteps.map((s) => '✓ ' + esc(s.label)).join(' · ')}</span></div>
      ${show.length ? show.map(row).join('') : '<div class="gp-clear">All done today. That\'s the standard.</div>'}
      ${later > 0 ? `<div class="gp-later">+${later} more later today</div>` : ''}
      ${firstMeal == null && steps.length > 2 ? '<button class="link-btn gp-times" data-action="open-settings">Add your meal and training times</button>' : ''}</div>`;
    const chips = habits.length ? `<div class="brief-habits">${habits.map((hb) => `<button class="hchip ${habitDone(t, hb.id) ? 'on' : ''}" data-action="toggle-habit" data-id="${hb.id}" aria-pressed="${habitDone(t, hb.id)}">${habitDone(t, hb.id) ? '✓ ' : ''}${esc(hb.name)}</button>`).join('')}</div>` : '';

    let h = window.Cloud ? Cloud.todayCards() : '';
    h += `<section class="brief card">${statLine}${gamePlan}${chips}</section>`;
    if (window.Assign) h += Assign.card();

    // ---- go to: navigation only (numbers live in the stat line) ----
    const progs = window.Training && Training.progs ? Training.progs() : [];
    const pl = progs[0] && Training.planNow ? Training.planNow(progs[0].planId) : null;
    const ico = (path, fill) => `<svg viewBox="0 0 24 24" width="28" height="28" ${fill ? 'fill="currentColor"' : 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"'} aria-hidden="true">${path}</svg>`;
    const nav = (act, icon, label, sub, cls = '', badge = '') => `<button class="nav-tile ${cls}" ${act}>${badge}${icon}<b>${label}</b><small>${sub}</small></button>`;
    const isCoachUser = window.Cloud && Cloud.profile && Cloud.profile.role === 'coach';
    const unread = window.Chat && Chat.totalUnread ? Chat.totalUnread() : 0;
    const coachTile = isCoachUser ? nav('data-action="goto" data-tab="coach"', ico('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12z"/>'), 'Coach', 'Your clients', 'gold')
      : window.Cloud && Cloud.coach ? nav('data-action="chat-open"', ico('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 21l1.9-5.4A8 8 0 1 1 21 12z"/>'), 'Coach', `Chat with ${esc((Cloud.coach.full_name || 'coach').split(' ')[0])}`, 'gold', unread ? `<span class="nav-badge">${unread}</span>` : '')
      : '';
    h += `<div class="hub-head"><span>Go to</span></div><section class="navhub">
      <button class="nav-train" data-action="goto" data-tab="train"><span class="nt-ico">${ico('<path d="M6 7v10M18 7v10M3 10v4M21 10v4M6 12h12"/>')}</span>
        <span class="nt-txt"><b>Train</b><small>${pl ? esc(pl.name) + ' · ' : ''}Program, calendar, PRs, history</small></span>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg></button>
      ${nav('data-action="goto" data-tab="food"', ico('<path d="M7 3v8a3 3 0 0 0 6 0V3M10 3v18M17 3c-2 2-2 6 0 8v10"/>'), 'Food', 'Log, meals')}
      ${nav('data-action="goto" data-tab="body" data-seg="weigh"', ico('<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>'), 'Body', 'Weight, tape')}
      ${nav('data-action="goto" data-tab="body" data-seg="photos"', ico('<rect x="3" y="6" width="18" height="14" rx="2"/><circle cx="12" cy="13" r="4"/><path d="M8 6l2-3h4l2 3"/>'), 'Photos', 'Before / after')}
      ${nav('data-action="goto" data-tab="journal" data-seg="journal"', ico('<path d="M5 3h11l3 3v15H5zM9 8h6M9 12h6M9 16h4"/>'), 'Goals', 'Journal, goals')}
      ${nav('data-action="goto" data-tab="journal" data-seg="habits"', ico('<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/>'), 'Habits', 'Daily checklist')}
      ${coachTile}
      ${nav('data-action="goto" data-tab="exercises"', ico('<circle cx="12" cy="12" r="9"/><path d="M10 8.5l5 3.5-5 3.5z"/>'), 'Exercises', 'Demos, cues')}
      ${nav('data-action="nut-browse"', ico('<path d="M3 12h18M5 12a7 7 0 0 0 14 0M12 5v2M8 6l1 2M16 6l-1 2"/>'), 'Recipes', 'Meals to cook')}
      ${coachTile ? '' : nav('data-action="goto" data-tab="train"', ico('<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>'), 'Calendar', 'Plan your week')}
      ${nav('data-action="goto" data-tab="journal" data-seg="review"', ico('<path d="M7 4h10v3a5 5 0 0 1-10 0zM5 5h2v2a2 2 0 0 1-2-2zM17 5h2a2 2 0 0 1-2 2zM10 13h4v3h3v3H7v-3h3z"/>', true), 'Review', 'Your week')}
    </section>`;

    const hd = S.health && (S.health[t] || S.health[addDays(t, -1)]);
    if (hd) {
      const isToday = !!S.health[t];
      const stat = (v, label) => (v != null ? `<div><div class="big" style="font-size:22px">${v}</div><div class="sub" style="font-size:12px">${label}</div></div>` : '');
      h += `<div class="card"><div class="card-head"><h2>⌚ Apple Health</h2><span class="sub">${isToday ? 'Today' : 'Yesterday'} · ${hd.at ? new Date(hd.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''}</span></div>
        <div class="row" style="justify-content:space-between">${stat(hd.steps != null ? fmt(hd.steps, 0) : null, 'steps')}${stat(hd.active != null ? fmt(hd.active, 0) : null, 'active kcal')}${stat(hd.exerciseMin != null ? hd.exerciseMin : null, 'exercise min')}${stat(hd.sleepMin != null ? fmtSleep(hd.sleepMin) : null, 'sleep')}${stat(hd.rhr, 'resting HR')}</div>
        <button class="btn small block" data-action="health-import" style="margin-top:12px">Update from Apple Health</button></div>`;
    }
    const records = S.food.length + S.workouts.length + S.body.length + S.journal.length;
    const sinceBackup = st.lastBackup ? daysBetween(st.lastBackup.slice(0, 10), t) : null;
    if (records >= 15 && (sinceBackup == null || sinceBackup >= 14) && !(window.Cloud && Cloud.user)) {
      h += `<div class="card" style="border-color:var(--accent)"><div class="row" style="flex-wrap:nowrap"><div style="flex:1"><strong>Back up your data</strong>
        <div class="sub">${sinceBackup == null ? 'You haven\'t made a backup yet.' : `Last backup was ${sinceBackup} days ago.`} It only lives on this phone.</div></div>
        <button class="btn small primary" data-action="backup-now">Back up</button></div></div>`;
    }
    ui.homeStreak = strk;
    ui.homeWeek = pl && progs[0] ? Training.programWeek(progs[0], pl).week : null;
    return h;
  };
  const svgI = (path, cls = '') => `<svg class="ti ${cls}" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

  // ---------- calendar (Food + Train): day / week / month, tap a day to see it ----------
  const DOW = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  const monthStart = (iso) => iso.slice(0, 8) + '01';
  const addMonths = (iso, n) => { const d = parseISO(monthStart(iso)); d.setMonth(d.getMonth() + n); return isoOf(d); };
  const shortK = (n) => (n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(Math.round(n)));
  const cfWodUrl = (iso) => `https://www.crossfit.com/${iso.slice(2, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}`;
  function calendar(kind, sel, { mark, maxDate } = {}) {
    const mode = ui.calMode[kind], t = todayISO();
    const cell = (iso, faded) => {
      const m = mark ? mark(iso) : null, off = maxDate && iso > maxDate;
      return `<button class="cal-day${iso === sel ? ' sel' : ''}${iso === t ? ' today' : ''}${faded ? ' faded' : ''}" data-action="cal-pick" data-kind="${kind}" data-date="${iso}" ${off ? 'disabled' : ''}>
        <span class="cal-n">${+iso.slice(8)}</span>${m ? `<span class="cal-m ${m.cls || ''}">${m.html}</span>` : '<span class="cal-m"></span>'}</button>`;
    };
    let label, body = '';
    if (mode === 'month') {
      const ms = monthStart(sel), gs = weekStart(ms), nextM = addMonths(ms, 1);
      label = prettyDate(ms, { month: 'long', year: 'numeric' });
      body = `<div class="cal-grid">${DOW.map((d) => `<span class="cal-dow">${d}</span>`).join('')}`;
      for (let d = gs; d < nextM || weekStart(d) !== d; d = addDays(d, 1)) body += cell(d, d < ms || d >= nextM);
      body += '</div>';
    } else if (mode === 'week') {
      const ws = weekStart(sel);
      label = `${prettyDate(ws, { month: 'short', day: 'numeric' })} – ${prettyDate(addDays(ws, 6), { month: 'short', day: 'numeric' })}`;
      body = `<div class="cal-grid">${DOW.map((d) => `<span class="cal-dow">${d}</span>`).join('')}${Array.from({ length: 7 }, (_, i) => cell(addDays(ws, i))).join('')}</div>`;
    } else label = relDay(sel);
    const atMax = maxDate && (mode === 'month' ? addMonths(sel, 1) > maxDate : mode === 'week' ? addDays(weekStart(sel), 7) > maxDate : sel >= maxDate);
    return `<div class="cal card"><div class="segmented cal-seg">${[['day', 'Day'], ['week', 'Week'], ['month', 'Month']].map(([k, l]) =>
        `<button class="${mode === k ? 'active' : ''}" data-action="cal-mode" data-kind="${kind}" data-mode="${k}">${l}</button>`).join('')}</div>
      <div class="daynav"><button class="btn small" data-action="cal-nav" data-kind="${kind}" data-delta="-1" aria-label="Previous">‹</button>
      <strong>${label}</strong><button class="btn small" data-action="cal-nav" data-kind="${kind}" data-delta="1" aria-label="Next" ${atMax ? 'disabled' : ''}>›</button></div>
      ${body}${mode !== 'day' ? `<div class="cal-sel">${prettyDate(sel, { weekday: 'long', month: 'short', day: 'numeric' })}${sel !== t ? ' <a href="#" data-action="cal-pick" data-kind="' + kind + '" data-date="' + t + '">Today</a>' : ''}</div>` : ''}</div>`;
  }
  const calDateKey = { food: 'foodDate', train: 'trainDate', coach: 'coachDate' };
  function calMax(kind) { return kind === 'food' && !(window.Nutrition && Nutrition.active()) ? todayISO() : null; }
  function foodMark(iso) {
    const k = sumKcal(foodOn(iso));
    if (!k) return null;
    return { html: shortK(k), cls: k <= kcalTarget(iso) * 1.05 ? 'good' : 'bad' };
  }
  function trainMark(iso) {
    const done = S.workouts.filter((w) => w.date === iso).length;
    const plan = window.Training && Training.plannedOn ? Training.plannedOn(iso).filter((x) => !(iso === todayISO() && S.workouts.some((w) => w.date === iso && w.planId === x.plan.id))).length : 0;
    const sent = window.Assign ? Assign.pendingOn(iso).length : 0;
    if (!done && !plan && !sent) return null;
    if (sent) return { html: '<i class="dot done"></i>'.repeat(Math.min(done, 2)) + '<i class="dot plan"></i>'.repeat(Math.min(plan + sent, 3 - Math.min(done, 2))), cls: 'dots' };
    return { html: '<i class="dot done"></i>'.repeat(Math.min(done, 3)) + '<i class="dot plan"></i>'.repeat(Math.min(plan, 3 - Math.min(done, 3))), cls: 'dots' };
  }
  function workoutEntry(w) {
    return `<div class="entry"><div class="row" style="justify-content:space-between">
        <div data-action="${w.sets ? 'view-session' : 'edit-workout'}" data-id="${w.id}" style="cursor:pointer;flex:1"><div class="meta">${w.source === 'Apple Health' ? '⌚ ' : ''}${relDay(w.date)}${w.time ? ' ' + w.time : ''}${w.minutes ? ' · ' + w.minutes + ' min' : ''}${w.kcal ? ' · ' + w.kcal + ' kcal' : ''}${w.avgHr ? ' · ' + w.avgHr + ' bpm' : ''}${w.intensity ? ' · RPE ' + w.intensity : ''}</div>
        <strong>${esc(w.type)}</strong></div>${w.sets || w.cardio ? '' : `<button class="btn small" style="flex:none" data-action="repeat-workout" data-id="${w.id}">Repeat</button>`}${ui.viewAs ? '' : `<button class="btn small" style="flex:none" data-action="${w.sets ? 'edit-session' : 'edit-workout'}" data-id="${w.id}" aria-label="Edit or move">✎</button><button class="del" data-action="del-workout" data-id="${w.id}" aria-label="Delete">×</button>`}</div>
        ${w.sets ? `<p class="sub">${Training.summary(w)}</p>` : w.exercises ? `<p class="sub">${esc(w.exercises)}</p>` : ''}${w.notes ? `<p>${esc(w.notes)}</p>` : ''}</div>`;
  }
  function trainDayCard(d) {
    const t = todayISO();
    const done = S.workouts.filter((w) => w.date === d);
    const sentD = window.Assign ? Assign.pendingOn(d) : [];
    const planned = (window.Training && Training.plannedOn ? Training.plannedOn(d) : []).filter((x) => !(d === t && done.some((w) => w.planId === x.plan.id))
      && !sentD.some((a) => a.replaces && a.replaces.planId === x.plan.id && a.replaces.dayId === x.day.id)); // coach adjusted this day
    let h = `<div class="card"><div class="card-head"><h2>${d === t ? 'Today' : prettyDate(d, { weekday: 'short', month: 'short', day: 'numeric' })}</h2><button class="btn small" data-action="add-workout" data-date="${d}">+ Log</button></div>`;
    h += done.map(workoutEntry).join('');
    h += planned.map((x) => {
      const names = x.day.blocks.flatMap((b) => b.exercises.map((e) => e.name));
      return `<div class="entry planned"><div class="row" style="flex-wrap:nowrap"><div style="flex:1;min-width:0"><div class="meta">Planned · ${esc(x.plan.name)} · Week ${x.week}${x.guide && x.guide.deload ? ' · deload' : ''}</div>
        <strong>${esc(x.day.label)}: ${esc(x.day.name)}</strong></div>
        ${d === t && !S.activeSession ? `<button class="btn small primary" style="flex:none" data-action="session-start" data-day="${x.day.id}" data-plan="${esc(x.plan.id)}">Start</button>` : `<span class="row" style="flex:none;gap:6px;flex-wrap:nowrap"><button class="btn small" data-action="plan-guide" data-id="${esc(x.plan.id)}" data-week="${x.week}">Preview</button>${!S.activeSession && x.week === (Training.programWeek && x.prog ? Training.programWeek(x.prog, x.plan).week : x.week) ? `<button class="btn small primary" data-action="session-start" data-day="${x.day.id}" data-plan="${esc(x.plan.id)}">Do today</button>` : ''}</span>`}</div>
        ${names.length ? `<p class="sub">${esc(names.slice(0, 8).join(' · '))}${names.length > 8 ? ' …' : ''}</p>` : ''}${d === t && window.Training && Training.otherDays ? Training.otherDays(x.plan.id, x.day.id) : ''}</div>`;
    }).join('');
    const sent = window.Assign ? Assign.pendingOn(d) : [];
    h += sent.map((a) => Assign.itemHTML(a)).join('');
    if (!done.length && !planned.length && !sent.length) h += `<div class="empty">${d > t ? 'Nothing planned.' : d === t ? 'Nothing logged yet today.' : 'Rest day. Nothing logged.'}</div>`;
    if (d <= t) h += `<a class="wod-link" href="${cfWodUrl(d)}" target="_blank" rel="noopener"><span><strong>CrossFit.com WOD</strong><span class="sub"> · ${d === t ? 'today' : prettyDate(d, { month: 'short', day: 'numeric' })}</span></span><span aria-hidden="true">↗</span></a>`;
    if (d > t && planned.length) h += '<p class="hint" style="margin-bottom:0">Your plan sets the order of sessions, not the weekdays. Train on whichever days suit you.</p>';
    return h + '</div>';
  }

  const fmtSleep = (min) => `${Math.floor(min / 60)}h ${pad(Math.round(min % 60))}m`;
  const macroText = (f) => [f.protein ? 'P ' + fmt(f.protein, 0) : '', f.carbs ? 'C ' + fmt(f.carbs, 0) : '', f.fat ? 'F ' + fmt(f.fat, 0) : ''].filter(Boolean).join(' ');
  views.food = () => {
    const d = ui.foodDate, st = S.settings;
    const items = foodOn(d).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
    const eaten = sumKcal(items), protein = sumProtein(items);
    let h = calendar('food', d, { mark: foodMark, maxDate: calMax('food') });
    const planOn = window.Nutrition && Nutrition.active();
    if (window.Nutrition && (planOn || !st.hideNutritionPrompt)) h += Nutrition.foodCard(d, items);
    if (!planOn) {
    h += `<div class="card ring">${Charts.ring(eaten, st.calorieTarget)}<div><div class="big">${fmt(eaten, 0)}<small> kcal</small></div>
      <div class="sub">Target ${fmt(st.calorieTarget, 0)} · ${eaten <= st.calorieTarget ? fmt(st.calorieTarget - eaten, 0) + ' left' : `<span class="bad">${fmt(eaten - st.calorieTarget, 0)} over</span>`}</div>
      <div class="sub">Protein ${fmt(protein, 0)} / ${fmt(st.proteinTarget, 0)} g</div>
      ${sumMacro(items, 'carbs') || sumMacro(items, 'fat') ? `<div class="sub">Carbs ${fmt(sumMacro(items, 'carbs'), 0)} g · Fat ${fmt(sumMacro(items, 'fat'), 0)} g</div>` : ''}
      <a href="#" class="sub" data-action="calc" style="font-size:13px">Not sure about your target? Calculate it</a></div></div>`;

    const meals = ['Breakfast', 'Lunch', 'Dinner', 'Snack'];
    h += `<div class="card"><div class="card-head"><h2>Log</h2><button class="btn small primary" data-action="add-food">+ Add</button></div>`;
    if (!items.length) h += `<div class="empty">Nothing logged ${d === todayISO() ? 'yet today' : 'this day'}.</div>`;
    meals.forEach((m) => {
      const list = items.filter((f) => (f.meal || 'Snack') === m);
      if (!list.length) return;
      h += `<div class="sub" style="font-weight:700;margin-top:6px">${m} · ${fmt(sumKcal(list), 0)} kcal</div><ul class="list">${list.map((f) =>
        `<li><div class="grow" data-action="edit-food" data-id="${f.id}" style="cursor:pointer"><div class="title">${esc(f.name)}</div><div class="meta">${[f.time, f.serving ? esc(f.serving) : '', macroText(f)].filter(Boolean).join(' · ')}</div></div>
        <span class="num">${fmt(f.kcal, 0)}</span><button class="del" data-action="del-food" data-id="${f.id}" aria-label="Delete">×</button></li>`).join('')}</ul>`;
    });
    h += `</div>`;
    } else {
      h += `<button class="btn block" data-action="add-food" style="margin-bottom:14px">+ Log other food</button>`;
    }

    // quick re-add from recent
    const seen = new Set(), recent = [];
    [...S.food].sort(byDateDesc).forEach((f) => { const k = f.name.toLowerCase(); if (!seen.has(k) && recent.length < 10) { seen.add(k); recent.push(f); } });
    if (recent.length) {
      h += `<div class="card"><div class="card-head"><h2>Quick add</h2></div><ul class="list">${recent.map((f) =>
        `<li><div class="grow"><div class="title">${esc(f.name)}</div><div class="meta">${fmt(f.kcal, 0)} kcal${macroText(f) ? ' · ' + macroText(f) : ''}</div></div>
        <button class="btn small" data-action="quick-food" data-id="${f.id}">+ Add</button></li>`).join('')}</ul></div>`;
    }

    const days = [];
    for (let i = 13; i >= 0; i--) { const dd = addDays(todayISO(), -i); days.push({ label: Charts.shortDate(dd), value: sumKcal(foodOn(dd)) }); }
    const logged = days.filter((x) => x.value);
    const avg = logged.length ? Math.round(logged.reduce((a, x) => a + x.value, 0) / logged.length) : 0;
    h += `<div class="card"><div class="card-head"><h2>Last 14 days</h2><span class="sub">${avg ? 'avg ' + fmt(avg, 0) : ''}</span></div>${Charts.bars(days, { target: kcalTarget(todayISO()), overIsBad: true, label: 'Daily calories' })}</div>`;
    return h;
  };

  views.train = () => {
    const t = todayISO(), st = S.settings;
    const ws = weekStart(t);
    const thisWeek = workoutsInWeek(ws);
    const mins = thisWeek.reduce((a, w) => a + (w.minutes || 0), 0);
    let h = `<button class="btn block exlib-btn" data-action="goto" data-tab="exercises">📚 Exercise library <span class="sub">cues, demos, your history</span></button>` + (window.Assign ? Assign.card() : '') + Training.trainCard();
    h += calendar('train', ui.trainDate, { mark: trainMark }) + trainDayCard(ui.trainDate);
    h += `<div class="grid-2"><div class="card"><div class="card-head"><h2>This week</h2></div><div class="big">${new Set(thisWeek.map((w) => w.date)).size}<small> / ${st.workoutsPerWeek} days</small></div></div>
      <div class="card"><div class="card-head"><h2>Minutes</h2></div><div class="big">${fmt(mins, 0)}<small> min</small></div></div></div>`;

    const weeks = [];
    for (let i = 7; i >= 0; i--) { const s = addDays(ws, -7 * i); weeks.push({ label: Charts.shortDate(s), value: new Set(workoutsInWeek(s).map((w) => w.date)).size }); }
    h += `<div class="card"><div class="card-head"><h2>Workout days per week</h2></div>${Charts.bars(weeks, { target: st.workoutsPerWeek, label: 'Workouts per week' })}</div>`;

    const lifts = [...liftBests().values()].sort((a, b) => b.last.localeCompare(a.last));
    h += `<div class="card"><div class="card-head"><h2>Lifts & PRs</h2></div>`;
    h += lifts.length ? `<ul class="list">${lifts.slice(0, 12).map((l) => `<li data-action="lift-chart" data-key="${esc(l.key)}" style="cursor:pointer"><div class="grow"><div class="title">${esc(l.name)}</div>
        <div class="meta">PR ${relDay(l.date)} · ${l.sessions} session${l.sessions > 1 ? 's' : ''} · est. 1RM ${fmt(l.e1rm, 0)}</div></div>
        <span class="num">${fmt(l.weight)} × ${l.reps}</span></li>`).join('')}</ul>`
      : `<div class="empty">Log sets in a plan workout, or write sets like <strong>Squat 5x5 @ 225</strong> in a workout, and your PRs show up here automatically.</div>`;
    h += `</div>`;

    const list = [...S.workouts].sort(byDateDesc);
    h += `<div class="card"><div class="card-head"><h2>History</h2><button class="btn small primary" data-action="add-workout">+ Add</button></div>`;
    h += list.length ? list.slice(0, 60).map(workoutEntry).join('')
      : `<div class="empty">No workouts logged yet.</div>`;
    h += `</div>`;
    return h;
  };

  const MEASURES = [['waist', 'Waist'], ['chest', 'Chest'], ['hips', 'Hips'], ['arm', 'Arm'], ['thigh', 'Thigh'], ['neck', 'Neck']];

  views.body = () => {
    const seg = ui.bodySeg;
    let h = `<div class="segmented">${[['weigh', 'Weigh-ins'], ['measure', 'Measurements'], ['photos', 'Photos']].map(([k, l]) =>
      `<button class="${seg === k ? 'active' : ''}" data-action="body-seg" data-seg="${k}">${l}</button>`).join('')}</div>`;
    const rows = bodySorted();

    if (seg === 'weigh') {
      const weights = rows.filter((b) => b.weight != null).map((b) => ({ x: b.date, y: b.weight }));
      const first = weights[0], last = weights[weights.length - 1];
      h += `<div class="grid-2"><div class="card"><div class="card-head"><h2>Current</h2></div><div class="big">${last ? fmt(last.y) : '—'}<small> ${wUnit()}</small></div>
        <div class="sub">${first && last && first !== last ? `${last.y - first.y > 0 ? '+' : ''}${round1(last.y - first.y)} since ${prettyDate(first.x, { month: 'short', day: 'numeric' })}` : ''}</div></div>
        <div class="card"><div class="card-head"><h2>Goal</h2></div><div class="big">${S.settings.goalWeight != null ? fmt(S.settings.goalWeight) : '—'}<small> ${wUnit()}</small></div>
        <div class="sub">${S.settings.goalWeight == null ? '<a href="#" data-action="open-settings">Set a goal</a>' : last ? Math.abs(round1(last.y - S.settings.goalWeight)) + ' to go' : ''}</div></div></div>`;
      h += `<div class="card"><div class="card-head"><h2>Weight trend</h2></div>${Charts.line(weights, { goal: S.settings.goalWeight, label: 'Weight', empty: 'Log a weigh-in to see your trend' })}</div>`;
      const bf = rows.filter((b) => b.bodyFat != null).map((b) => ({ x: b.date, y: b.bodyFat }));
      const mm = rows.filter((b) => b.muscle != null).map((b) => ({ x: b.date, y: b.muscle }));
      if (bf.length) h += `<div class="card"><div class="card-head"><h2>Body fat %</h2><span class="sub">${fmt(bf[bf.length - 1].y)}%</span></div>${Charts.line(bf, { label: 'Body fat' })}</div>`;
      if (mm.length) h += `<div class="card"><div class="card-head"><h2>Muscle mass</h2><span class="sub">${fmt(mm[mm.length - 1].y)} ${wUnit()}</span></div>${Charts.line(mm, { label: 'Muscle mass' })}</div>`;
      h += `<div class="card"><div class="card-head"><h2>Log</h2><button class="btn small primary" data-action="add-body">+ Weigh-in</button></div>`;
      h += rows.length ? `<ul class="list">${[...rows].reverse().map((b) =>
        `<li><div class="grow" data-action="edit-body" data-id="${b.id}" style="cursor:pointer"><div class="title">${relDay(b.date)}</div>
          <div class="meta">${[b.bodyFat != null ? fmt(b.bodyFat) + '% fat' : '', b.muscle != null ? fmt(b.muscle) + ' ' + wUnit() + ' muscle' : '', b.waist != null ? 'waist ' + fmt(b.waist) + ' ' + lUnit() : ''].filter(Boolean).join(' · ')}${b.notes ? ' · ' + esc(b.notes) : ''}</div></div>
          <span class="num">${b.weight != null ? fmt(b.weight) + ' ' + wUnit() : ''}</span><button class="del" data-action="del-body" data-id="${b.id}" aria-label="Delete">×</button></li>`).join('')}</ul>` : `<div class="empty">No entries yet.</div>`;
      h += `</div>`;
    }

    if (seg === 'measure') {
      let any = false;
      MEASURES.forEach(([k, label]) => {
        const pts = rows.filter((b) => b[k] != null).map((b) => ({ x: b.date, y: b[k] }));
        if (!pts.length) return;
        any = true;
        const diff = round1(pts[pts.length - 1].y - pts[0].y);
        h += `<div class="card"><div class="card-head"><h2>${label}</h2><span class="sub">${fmt(pts[pts.length - 1].y)} ${lUnit()}${pts.length > 1 ? ` (<span class="${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}">${diff > 0 ? '+' : ''}${diff}</span>)` : ''}</span></div>${Charts.line(pts, { label })}</div>`;
      });
      if (!any) h += `<div class="card"><div class="empty">No tape measurements yet. Add them with a weigh-in — waist is the one to watch.</div></div>`;
      h += `<button class="btn primary block" data-action="add-body">+ Log measurements</button>`;
    }

    if (seg === 'photos') {
      h += `<div class="card"><div class="card-head"><h2>Progress photos</h2><button class="btn small primary" data-action="add-photo">+ Photo</button></div>
        <p class="sub" style="margin-top:0">Same spot, same light, same time of day. Tap two photos to compare.</p><div id="photo-grid" class="photos"><div class="empty">Loading…</div></div><div id="photo-share"></div></div>
        <div id="compare"></div>`;
    }
    return h;
  };

  views.journal = () => {
    const seg = ui.goalSeg;
    let h = `<div class="segmented">${[['review', 'Week'], ['journal', 'Journal'], ['goals', 'Goals'], ['habits', 'Habits']].map(([k, l]) =>
      `<button class="${seg === k ? 'active' : ''}" data-action="goal-seg" data-seg="${k}">${l}</button>`).join('')}</div>`;

    if (seg === 'journal') {
      const list = [...S.journal].sort(byDateDesc);
      h += `<button class="btn primary block" data-action="journal-today" style="margin-bottom:14px">${S.journal.some((j) => j.date === todayISO()) ? 'Edit today\'s check-in' : 'Write today\'s check-in'}</button>`;
      const moods = list.filter((j) => j.mood).slice(0, 30).reverse().map((j) => ({ x: j.date, y: j.mood }));
      if (moods.length > 1) h += `<div class="card"><div class="card-head"><h2>Mood</h2></div>${Charts.line(moods, { decimals: 0, label: 'Mood' })}</div>`;
      h += `<div class="card">${list.length ? list.map((j) => `<div class="entry" data-action="edit-journal" data-id="${j.id}" style="cursor:pointer">
        <div class="meta">${prettyDate(j.date, { weekday: 'long', month: 'short', day: 'numeric' })}</div>
        <div>${j.mood ? `<span class="chip">Mood ${j.mood}/5</span>` : ''}${j.energy ? `<span class="chip">Energy ${j.energy}/5</span>` : ''}${j.hunger ? `<span class="chip">Hunger ${j.hunger}/5</span>` : ''}</div>
        ${j.wins ? `<p><strong>Win:</strong> ${esc(j.wins)}</p>` : ''}${j.text ? `<p>${esc(j.text)}</p>` : ''}${j.tomorrow ? `<p><strong>Tomorrow:</strong> ${esc(j.tomorrow)}</p>` : ''}</div>`).join('')
        : `<div class="empty">Your journal is empty. A daily check-in is the cheapest accountability there is.</div>`}</div>`;
    }

    if (seg === 'goals') {
      const t = todayISO();
      const active = S.goals.filter((g) => !g.done), done = S.goals.filter((g) => g.done);
      const goalHtml = (g) => {
        const left = g.targetDate ? daysBetween(t, g.targetDate) : null;
        return `<div class="goal-item ${g.done ? 'done' : ''}"><div class="row" style="justify-content:space-between;flex-wrap:nowrap">
          <div style="flex:1;cursor:pointer" data-action="edit-goal" data-id="${g.id}"><div class="title">${esc(g.title)}</div>
          <div class="meta sub">${g.targetDate ? (g.done ? 'Target ' + prettyDate(g.targetDate) : left < 0 ? `<span class="bad">${-left} days past ${prettyDate(g.targetDate)}</span>` : `${left} days left · ${prettyDate(g.targetDate)}`) : 'No deadline'}</div>
          ${g.why ? `<p class="sub" style="margin:4px 0 0">Why: ${esc(g.why)}</p>` : ''}</div>
          <button class="btn small" data-action="toggle-goal" data-id="${g.id}">${g.done ? 'Undo' : 'Done ✓'}</button></div></div>`;
      };
      h += `<div class="card"><div class="card-head"><h2>Active goals</h2><button class="btn small primary" data-action="add-goal">+ Goal</button></div>${active.length ? active.map(goalHtml).join('') : '<div class="empty">What are you working toward? Add it with a date.</div>'}</div>`;
      if (done.length) h += `<div class="card"><div class="card-head"><h2>Achieved 🏆</h2></div>${done.map(goalHtml).join('')}</div>`;
    }

    if (seg === 'review') {
      const thisWs = weekStart(todayISO());
      const ws = ui.reviewWeek || thisWs;
      const w = weekStats(ws), st = S.settings, u = wUnit();
      const isCurrent = ws === thisWs;
      h += `<div class="daynav"><button class="btn small" data-action="review-week" data-delta="-7">‹</button>
        <strong>${prettyDate(ws, { month: 'short', day: 'numeric' })} – ${prettyDate(w.we, { month: 'short', day: 'numeric' })}</strong>
        <button class="btn small" data-action="review-week" data-delta="7" ${isCurrent ? 'disabled' : ''}>›</button></div>`;
      if (!w.elapsed) return h + `<div class="card"><div class="empty">This week hasn't started.</div></div>`;
      const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
      h += `<div class="card ring">${Charts.ring(w.score || 0, 100)}<div><div class="card-head" style="margin:0"><h2>Accountability</h2></div>
        <div class="sub">${isCurrent ? `${w.elapsed} of 7 days in. ` : ''}${w.score >= 85 ? 'Locked in. This is how it\'s done.' : w.score >= 65 ? 'Solid week. Tighten one thing.' : w.score >= 40 ? 'Mixed. Pick the weakest area below and fix that first.' : 'Rough one. Reset tomorrow, one habit at a time.'}</div></div></div>`;
      const stat = (label, val, sub, cls = '') => `<div class="card"><div class="card-head"><h2>${label}</h2></div><div class="big ${cls}" style="font-size:28px">${val}</div><div class="sub">${sub}</div></div>`;
      h += `<div class="grid-2">`;
      h += stat('Calories', w.avgKcal != null ? fmt(w.avgKcal, 0) + '<small> avg</small>' : '—', `${w.onTarget}/${w.elapsed} days on target · ${w.kcalDays} logged${w.avgProtein != null ? ` · ${w.avgProtein}g protein` : ''}`, w.kcalDays && w.onTarget / w.elapsed >= 0.7 ? 'good' : '');
      h += stat('Training', `${w.wDays}<small> / ${st.workoutsPerWeek} days</small>`, `${w.workouts} session${w.workouts === 1 ? '' : 's'} · ${fmt(w.minutes, 0)} min${w.prs.length ? ` · ${w.prs.length} PR${w.prs.length > 1 ? 's' : ''} 🏆` : ''}`, w.wDays >= st.workoutsPerWeek ? 'good' : '');
      h += stat('Weight', w.weightChange != null ? `${w.weightChange > 0 ? '+' : ''}${w.weightChange}<small> ${u}</small>` : w.endW && w.endW.date >= ws ? `${fmt(w.endW.weight)}<small> ${u}</small>` : '—', w.weightChange != null ? `now ${fmt(w.endW.weight)} ${u}` : 'Weigh in to track change', w.weightChange != null && st.goalWeight != null && w.weightChange !== 0 && (st.goalWeight < w.endW.weight - w.weightChange) === (w.weightChange < 0) ? 'good' : '');
      h += stat('Journal', `${w.journal.length}<small> / ${w.elapsed} days</small>`, w.avgMood != null ? `avg mood ${w.avgMood}/5` : 'No check-ins', w.journal.length >= w.elapsed ? 'good' : '');
      h += `</div>`;
      if (w.habitRows.length) h += `<div class="card"><div class="card-head"><h2>Habits</h2><span class="sub">${Math.round((w.habitPct || 0) * 100)}%</span></div>${w.habitRows.map((r) =>
        `<div style="margin-bottom:10px"><div class="row" style="justify-content:space-between"><span>${esc(r.name)}</span><span class="sub">${r.done}/${w.elapsed}</span></div>
        <div class="progress" style="margin:4px 0 0"><i style="width:${pct(r.done, w.elapsed)}%"></i></div></div>`).join('')}</div>`;
      if (w.prs.length) h += `<div class="card"><div class="card-head"><h2>PRs this week 🏆</h2></div><ul class="list">${w.prs.map((l) => `<li><div class="grow title">${esc(l.name)}</div><span class="num">${fmt(l.weight)} × ${l.reps}</span></li>`).join('')}</ul></div>`;
      const wins = w.journal.filter((j) => j.wins);
      if (wins.length) h += `<div class="card"><div class="card-head"><h2>Wins</h2></div><ul class="list">${wins.map((j) => `<li><div class="grow"><div class="meta">${prettyDate(j.date, { weekday: 'short' })}</div>${esc(j.wins)}</div></li>`).join('')}</ul></div>`;
      const commits = w.journal.filter((j) => j.tomorrow);
      if (commits.length) h += `<div class="card"><div class="card-head"><h2>What you said you'd do</h2></div><ul class="list">${commits.map((j) => `<li><div class="grow"><div class="meta">${prettyDate(addDays(j.date, 1), { weekday: 'short' })}</div>${esc(j.tomorrow)}</div></li>`).join('')}</ul>
        <p class="sub" style="margin-bottom:0">Did you? Be honest in tonight's check-in.</p></div>`;
    }

    if (seg === 'habits') {
      h += `<div class="card"><div class="card-head"><h2>Daily habits</h2><button class="btn small primary" data-action="add-habit">+ Habit</button></div>
        <p class="sub" style="margin-top:0">These show on your Today screen as the daily checklist.</p>`;
      h += S.habits.length ? `<ul class="list">${S.habits.map((hb) => {
        const s = streak((d) => habitDone(d, hb.id));
        let last30 = 0; for (let i = 0; i < 30; i++) if (habitDone(addDays(todayISO(), -i), hb.id)) last30++;
        return `<li><div class="grow"><div class="title" style="${hb.active ? '' : 'opacity:.5'}">${esc(hb.name)}</div><div class="meta">${s} day streak · ${last30}/30 days</div></div>
          <button class="btn small" data-action="toggle-habit-active" data-id="${hb.id}">${hb.active ? 'Pause' : 'Resume'}</button>
          <button class="del" data-action="del-habit" data-id="${hb.id}" aria-label="Delete">×</button></li>`;
      }).join('')}</ul>` : '<div class="empty">No habits yet.</div>';
      h += `</div>`;
      // 5-week consistency heatmap of all habits
      const habits = activeHabits();
      if (habits.length) {
        const start = addDays(weekStart(todayISO()), -28);
        let cells = '';
        for (let i = 0; i < 35; i++) {
          const d = addDays(start, i);
          const frac = d > todayISO() ? -1 : habits.filter((hb) => habitDone(d, hb.id)).length / habits.length;
          cells += `<div title="${d}"><i style="background:${frac < 0 ? 'transparent' : frac === 0 ? 'var(--surface-2)' : `color-mix(in srgb, var(--accent) ${Math.round(25 + frac * 75)}%, var(--surface-2))`}"></i></div>`;
        }
        h += `<div class="card"><div class="card-head"><h2>Last 5 weeks</h2></div><div class="week">${'MTWTFSS'.split('').map((c) => `<div>${c}</div>`).join('')}${cells}</div></div>`;
      }
    }
    return h;
  };

  // ---------- photos ----------
  async function renderPhotos() {
    const grid = $('#photo-grid');
    if (!grid) return;
    let photos;
    if (ui.viewAs) {
      // coach viewing a client: only the photos the client chose to share
      photos = Object.entries(S.sharedPhotos || {}).map(([id, v]) => ({ id, ...v }));
      grid.innerHTML = photos.length ? '<div class="empty" style="grid-column:1/-1">Loading photos…</div>' : '<div class="empty" style="grid-column:1/-1">This client hasn\'t shared any photos with you.</div>';
      await Promise.all(photos.map(async (p) => { if (!ui.photoUrls.has(p.id)) { const u = window.Cloud && await Cloud.photoUrl(p.path); if (u) ui.photoUrls.set(p.id, u); } }));
      if (!$('#photo-grid')) return;
    } else {
      photos = await DB.allPhotos();
      photos.forEach((p) => { if (!ui.photoUrls.has(p.id)) ui.photoUrls.set(p.id, URL.createObjectURL(p.blob)); });
    }
    photos.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    if (!photos.length) { if (!ui.viewAs) grid.innerHTML = '<div class="empty" style="grid-column:1/-1">No photos yet. Your first one is your "before".</div>'; renderShareBar([]); return; }
    const shared = S.sharedPhotos || {};
    grid.innerHTML = photos.map((p) => `<button data-action="pick-photo" data-id="${p.id}" class="${ui.compare.includes(p.id) ? 'picked' : ''}"><img src="${ui.photoUrls.get(p.id) || ''}" alt="Progress photo ${p.date}" loading="lazy"><span>${prettyDate(p.date, { month: 'short', day: 'numeric', year: '2-digit' })}${p.pose ? ' · ' + esc(p.pose) : ''}${!ui.viewAs && shared[p.id] ? ' · 👁 coach' : ''}</span></button>`).join('');
    renderShareBar(photos);
    const cmp = $('#compare');
    const picked = ui.compare.map((id) => photos.find((p) => p.id === id)).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date));
    if (picked.length === 2) {
      const days = daysBetween(picked[0].date, picked[1].date);
      const wAt = (d) => { const r = bodySorted().filter((b) => b.weight != null && b.date <= d).pop(); return r ? ` · ${fmt(r.weight)} ${wUnit()}` : ''; };
      cmp.innerHTML = `<div class="card"><div class="card-head"><h2>Compare · ${days} days</h2><button class="btn small" data-action="clear-compare">Clear</button></div>
        <div class="compare">${picked.map((p) => `<figure><img src="${ui.photoUrls.get(p.id)}" alt=""><figcaption>${prettyDate(p.date, { month: 'short', day: 'numeric', year: 'numeric' })}${wAt(p.date)}</figcaption></figure>`).join('')}</div></div>`;
    } else if (picked.length === 1) {
      cmp.innerHTML = `<div class="card"><div class="row" style="justify-content:space-between"><span class="sub">1 selected — pick another to compare, or</span>
        <button class="btn small" data-action="view-photo" data-id="${picked[0].id}">Open</button></div></div>`;
    } else cmp.innerHTML = '';
  }

  // Sharing progress photos with the coach (optional, per photo)
  function renderShareBar(photos) {
    const bar = $('#photo-share');
    if (!bar) return;
    if (ui.viewAs || !window.Cloud || !Cloud.canSharePhotos()) { bar.innerHTML = ''; return; }
    const shared = S.sharedPhotos || {};
    const n = photos.filter((p) => shared[p.id]).length;
    bar.innerHTML = `<p class="sub" style="margin:10px 0 6px">🔒 Photos stay on this phone unless you share them. ${n ? `<strong>${n} shared</strong> with your coach.` : 'None shared with your coach.'} Open a photo to share or unshare it.</p>
      ${photos.length > n ? `<button class="btn small" data-action="photo-share-all">Share all with my coach</button>` : ''}`;
  }
  async function setShared(id, on) {
    if (on) {
      const p = await DB.getPhoto(id);
      const meta = await Cloud.sharePhoto(p);
      S.sharedPhotos = S.sharedPhotos || {}; S.sharedPhotos[id] = meta;
    } else {
      await Cloud.unsharePhoto(id, (S.sharedPhotos || {})[id]);
      if (S.sharedPhotos) delete S.sharedPhotos[id];
    }
    save();
  }

  function compressImage(file, maxDim = 1400, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        const scaleBy = Math.min(1, maxDim / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scaleBy); c.height = Math.round(img.height * scaleBy);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not process image'))), 'image/jpeg', quality);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image')); };
      img.src = url;
    });
  }

  // ---------- forms ----------
  // Meal choices: the nutrition plan's meals for that day (Meal 1…, Workout shake) or the classic four
  function mealOptions(iso, current) {
    const slots = window.Nutrition && Nutrition.slotsFor(iso);
    const list = slots ? [...slots, 'Other'] : ['Breakfast', 'Lunch', 'Dinner', 'Snack'];
    if (current && !list.includes(current)) list.push(current);
    return list;
  }
  function defMealFor(iso, classic) {
    const slots = window.Nutrition && Nutrition.slotsFor(iso);
    if (!slots) return classic;
    const logged = new Set(foodOn(iso).map((x) => x.meal));
    return slots.find((m) => !logged.has(m)) || slots[slots.length - 1];
  }

  // Log-food form with search (your foods, built-in USDA database, Open Food Facts) and barcode scanning.
  const fracTxt = (n) => { const w = Math.floor(n), r = Math.round((n - w) * 4) / 4, f = { 0.25: '¼', 0.5: '½', 0.75: '¾' }[r]; return r === 1 ? String(w + 1) : f ? (w ? w : '') + f : fmt(n); };
  const amountLabel = (qty, unit) => unit === 'g' ? `${fmt(qty)} g` : unit === 'serving' ? `${fracTxt(qty)} ${qty === 1 ? 'serving' : 'servings'}` : `${fmt(qty)} × ${unit}`;
  // How much of what was logged: stored on new entries, worked out from the label on older ones.
  function amountOf(f) {
    if (f.qty > 0 && f.unit) return { qty: f.qty, unit: f.unit };
    const s = (f.serving || '').trim(), F = { '¼': 0.25, '½': 0.5, '¾': 0.75 };
    let m = s.match(/^(\d*)([¼½¾])?\s*servings?$/);
    if (m && (m[1] || m[2])) return { qty: (Number(m[1]) || 0) + (F[m[2]] || 0), unit: 'serving' };
    m = s.match(/^([\d.]+) g$/); if (m) return { qty: Number(m[1]), unit: 'g' };
    m = s.match(/^([\d.]+) × (.+)$/); if (m) return { qty: Number(m[1]), unit: m[2] };
    return { qty: 1, unit: s || 'serving' };
  }
  function foodForm(f = {}) {
    const isEdit = !!f.id;
    const hr = new Date().getHours();
    const defMeal = hr < 11 ? 'Breakfast' : hr < 15 ? 'Lunch' : hr < 21 ? 'Dinner' : 'Snack';
    openModal(`<h2>${isEdit ? 'Edit food' : 'Log food'}</h2>
      ${isEdit ? '' : `<div class="lookup">
        <div class="search-row"><input type="search" id="fsearch" placeholder="Search foods & recipes: eggs, salmon, oats…" autocomplete="off" enterkeyhint="search" autofocus>
        <button class="btn" data-modal-action="scan" aria-label="Scan barcode">${ICON_SCAN}<span>Scan</span></button></div>
        <button class="btn small block" data-modal-action="describe" style="margin-top:8px">✨ Describe a meal: AI estimates the macros</button>
        <div id="fresults"></div></div>`}
      <div id="fpick"></div>
      ${field('What', inText('name', f.name, `required ${isEdit ? 'autofocus' : ''} placeholder="Or type it in yourself" autocomplete="off"`))}
      ${isEdit ? `<label class="field"><span>Amount</span><div class="portion"><input type="number" id="eqty" inputmode="decimal" step="any" min="0" value="${amountOf(f).qty}">
        <span class="sub" style="align-self:center;flex:1">${esc(amountOf(f).unit === 'serving' ? 'serving(s)' : amountOf(f).unit)}</span></div></label>
        <p class="hint" style="margin:-4px 0 10px">Change the amount and calories and macros update to match.</p>` : ''}
      <div class="fields-2">${field('Calories', inNum('kcal', f.kcal, 'required min="0"'))}${field('Protein (g)', inNum('protein', f.protein, 'min="0"'))}</div>
      <div class="fields-2">${field('Carbs (g)', inNum('carbs', f.carbs, 'min="0"'))}${field('Fat (g)', inNum('fat', f.fat, 'min="0"'))}</div>
      <input type="hidden" name="serving" value="${esc(f.serving || '')}"><input type="hidden" name="qty" value="${f.qty || ''}"><input type="hidden" name="unit" value="${esc(f.unit || '')}">
      <div class="fields-2">${field('Meal', `<select name="meal">${mealOptions(f.date || ui.foodDate, f.meal).map((m) => `<option ${(f.meal || defMealFor(f.date || ui.foodDate, defMeal)) === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>`)}
      ${field('Time', `<input type="time" name="time" value="${f.time || nowTime()}">`)}</div>
      ${field('Date', inDate('date', f.date || ui.foodDate))}`, (fd) => {
      const rec = { id: f.id || uid(), name: fd.get('name').trim(), kcal: num(fd.get('kcal')) || 0, protein: num(fd.get('protein')), carbs: num(fd.get('carbs')), fat: num(fd.get('fat')),
        serving: fd.get('serving') || '', meal: fd.get('meal'), time: fd.get('time'), date: fd.get('date') };
      if (num(fd.get('qty')) > 0 && fd.get('unit')) { rec.qty = num(fd.get('qty')); rec.unit = fd.get('unit'); }
      ['barcode'].forEach((k) => { if (f[k] != null) rec[k] = f[k]; });
      if (isEdit) S.food = S.food.map((x) => (x.id === f.id ? rec : x)); else S.food.push(rec);
      save(); toast(`Logged ${rec.kcal} kcal`);
    });
    if (isEdit) {
      const els = modalForm.elements, a0 = amountOf(f), base = {};
      ['kcal', 'protein', 'carbs', 'fat'].forEach((k) => { base[k] = (f[k] || 0) / (a0.qty || 1); });
      // editing a number by hand re-bases the per-unit values on the current amount
      ['kcal', 'protein', 'carbs', 'fat'].forEach((k) => els[k].addEventListener('input', () => { base[k] = (num(els[k].value) || 0) / (Number($('#eqty').value) || 1); }));
      $('#eqty').addEventListener('input', () => {
        const q = Number($('#eqty').value);
        if (!(q > 0)) return;
        els.kcal.value = Math.round(base.kcal * q);
        ['protein', 'carbs', 'fat'].forEach((k) => { els[k].value = Math.round(base[k] * q * 10) / 10; });
        els.qty.value = q; els.unit.value = a0.unit; els.serving.value = amountLabel(q, a0.unit);
      });
      return;
    }
    const input = $('#fsearch');
    // manual edits to the name clear the "serving" label from a previous pick
    modalForm.elements.name.addEventListener('input', () => { ['serving', 'qty', 'unit'].forEach((k) => { modalForm.elements[k].value = ''; }); });
    let seq = 0, debounce;
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(debounce); runSearch(true); } });
    input.addEventListener('input', () => { clearTimeout(debounce); debounce = setTimeout(() => runSearch(false), 160); });
    showRecent();
    if (window.Cloud && Cloud.loadRecipes) Cloud.loadRecipes().catch(() => {});

    function showRecent() {
      const mine = FoodLookup.searchHistory('', S.food, 6);
      foodCache.list = mine;
      $('#fresults').innerHTML = mine.length ? `<div class="res-head">Recent</div>${resultList(mine, 0)}` : '<p class="hint" style="margin:6px 0 0">Search ~7,000 common foods, look up packaged foods, or scan a barcode.</p>';
    }
    async function runSearch(online) {
      const q = input.value.trim();
      const my = ++seq;
      if (q.length < 2) { showRecent(); return; }
      const lib = searchLibrary(q, 6);
      const mine = FoodLookup.searchHistory(q, S.food, 4);
      let common = [];
      const box = $('#fresults');
      if (!box) return;
      try { common = await FoodLookup.searchCommon(q, 10); } catch (e) { box.innerHTML = `<p class="hint">Food database didn't load (${esc(e.message)}). Packaged search may still work.</p>`; }
      if (my !== seq) return;
      foodCache.list = [...lib, ...mine, ...common];
      let h = '';
      if (lib.length) h += `<div class="res-head">Recipes & my meals</div>${resultList(lib, 0)}`;
      if (mine.length) h += `<div class="res-head">Your foods</div>${resultList(mine, lib.length)}`;
      if (common.length) h += `<div class="res-head">Common foods · USDA</div>${resultList(common, lib.length + mine.length)}`;
      if (!lib.length && !mine.length && !common.length) h += `<p class="hint" style="margin:6px 0">No matches in recipes or common foods.</p>`;
      h += `<div id="fonline">${online ? '' : `<button class="btn small block" data-modal-action="search-online">Search packaged & brand foods for “${esc(q)}”</button>`}</div>`;
      box.innerHTML = h;
      if (online) searchOnline(q, my);
    }
    async function searchOnline(q, my) {
      const box = $('#fonline');
      if (!box) return;
      box.innerHTML = '<p class="hint">Searching Open Food Facts…</p>';
      try {
        const res = await FoodLookup.searchPackaged(q, 12);
        if (my !== seq || !$('#fonline')) return;
        const base = foodCache.list.length;
        foodCache.list = foodCache.list.concat(res);
        $('#fonline').innerHTML = res.length ? `<div class="res-head">Packaged foods · Open Food Facts</div>${resultList(res, base)}` : '<p class="hint">No packaged foods found. Try the brand name, or scan the barcode.</p>';
      } catch (e) {
        if ($('#fonline')) $('#fonline').innerHTML = `<p class="hint">${esc(navigator.onLine ? e.message : 'You\'re offline. Packaged-food search needs a connection.')}</p>
          ${navigator.onLine ? '<button class="btn small block" data-modal-action="search-online">Try again</button>' : ''}`;
      }
    }
    modalActions['search-online'] = () => { clearTimeout(debounce); seq++; searchOnline(input.value.trim(), seq); };
  }
  // Recipes (coach library) and saved meals, searched alongside foods in the log form
  function searchLibrary(q, limit) {
    const toks = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!toks.length) return [];
    const hit = (txt) => toks.every((t) => txt.includes(t));
    const out = [];
    const recipes = (window.Cloud && Cloud.recipes && Cloud.recipes()) || [];
    recipes.forEach((r) => {
      const d = r.data || {}; const per = d.per;
      if (!per || !hit(((d.name || '') + ' ' + (d.tags || []).join(' ')).toLowerCase())) return;
      out.push({ name: d.name, brand: '', source: 'Recipe', recipeId: r.id, per100: null, perServing: { k: per.kcal, p: per.p, c: per.c, f: per.f }, portions: [['serving', null]] });
    });
    (S.savedMeals || []).forEach((m) => {
      if (!m.per || !hit(((m.name || '') + ' ' + (m.tags || []).join(' ')).toLowerCase())) return;
      out.push({ name: m.name, brand: '', source: 'My meal', per100: null, perServing: { k: m.per.kcal, p: m.per.p, c: m.per.c, f: m.per.f }, portions: [['serving', null]] });
    });
    const first = toks[0];
    out.sort((a, b) => (b.name.toLowerCase().startsWith(first) ? 1 : 0) - (a.name.toLowerCase().startsWith(first) ? 1 : 0) || a.name.localeCompare(b.name));
    return out.slice(0, limit);
  }
  const ICON_SCAN = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 8v8M10 8v8M13 8v8M17 8v8"/></svg>';
  const foodCache = { list: [] };

  function resultList(items, offset) {
    return `<ul class="list results">${items.map((it, i) => {
      const per = it.perServing && !it.per100 ? it.perServing : null;
      const meta = it.source === 'Mine' ? `${fmt(it.perServing.k, 0)} kcal${it.entry.serving ? ' · ' + esc(it.entry.serving) : ''}`
        : per ? `${fmt(per.k, 0)} kcal / serving` : `${fmt(it.per100.k, 0)} kcal / 100 g · P ${fmt(it.per100.p, 0)} C ${fmt(it.per100.c, 0)} F ${fmt(it.per100.f, 0)}`;
      return `<li><button data-modal-action="pick-food" data-i="${offset + i}"><div class="title">${esc(FoodLookup.displayName(it))}${it.source === 'Recipe' ? ' <span class="chip">Recipe</span>' : it.source === 'My meal' ? ' <span class="chip">My meal</span>' : ''}</div><div class="meta">${it.brand && it.source !== 'USDA' ? esc(it.brand) + ' · ' : ''}${meta}</div></button></li>`;
    }).join('')}</ul>`;
  }

  // Selecting a result shows a portion picker that fills in the fields below it.
  function showPicker(food) {
    const pick = $('#fpick');
    if (!pick) return;
    const opts = food.portions.map(([label], i) => `<option value="${i}">${esc(label)}</option>`).join('') + (food.per100 ? '<option value="-1">grams</option>' : '');
    const dp = FoodLookup.defaultPortion(food);
    pick.innerHTML = `<div class="picked"><div class="row" style="justify-content:space-between;flex-wrap:nowrap;align-items:flex-start">
        <div><strong>${esc(FoodLookup.displayName(food))}</strong><div class="sub" style="font-size:12px">${food.source === 'Mine' ? 'From your log' : food.source}${food.brand && food.source !== 'USDA' ? ' · ' + esc(food.brand) : ''}</div></div>
        <button class="del" data-modal-action="unpick" aria-label="Clear">×</button></div>
      <div class="portion"><input type="number" id="pqty" inputmode="decimal" step="any" min="0" value="${dp === -1 ? 100 : 1}" aria-label="Amount">
        <select id="pportion" aria-label="Portion">${opts}</select></div>
      <div id="pout" class="sub"></div></div>`;
    $('#pportion').value = String(dp);
    const apply = () => {
      const pi = Number($('#pportion').value), qty = Number($('#pqty').value) || 0;
      const n = FoodLookup.nutrition(food, pi, qty);
      const els = modalForm.elements;
      if (!n) { $('#pout').textContent = 'No nutrition data for this portion. Enter it below.'; return; }
      els.name.value = FoodLookup.displayName(food);
      els.kcal.value = n.k; els.protein.value = n.p; els.carbs.value = n.c; els.fat.value = n.f;
      const unit = pi === -1 ? 'g' : food.source === 'Mine' ? food.entry.serving || 'serving' : food.portions[pi][0];
      els.serving.value = food.source === 'Mine' && qty === 1 ? food.entry.serving || '' : amountLabel(qty, unit);
      els.qty.value = qty || ''; els.unit.value = unit;
      const grams = pi === -1 ? qty : food.portions[pi][1] ? food.portions[pi][1] * qty : null;
      $('#pout').innerHTML = `<strong>${n.k} kcal</strong> · P ${n.p} · C ${n.c} · F ${n.f}${grams ? ` <span style="opacity:.7">(${fmt(grams, 0)} g)</span>` : ''}`;
    };
    $('#pqty').addEventListener('input', apply);
    $('#pportion').addEventListener('change', () => { if ($('#pportion').value === '-1' && Number($('#pqty').value) < 5) $('#pqty').value = 100; apply(); });
    apply();
    pick.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  modalActions['pick-food'] = (b) => {
    const food = foodCache.list[Number(b.dataset.i)];
    if (!food) return;
    if (food.source === 'Mine') {
      food.perServing = { k: food.entry.kcal || 0, p: food.entry.protein || 0, c: food.entry.carbs || 0, f: food.entry.fat || 0 };
      food.portions = [[food.entry.serving ? `serving (${food.entry.serving})` : 'serving', null]];
      const meal = modalForm.elements.meal;
      if (food.entry.meal && meal) meal.value = food.entry.meal;
    }
    $('#fresults').innerHTML = '';
    showPicker(food);
  };
  modalActions.unpick = () => {
    $('#fpick').innerHTML = '';
    ['name', 'kcal', 'protein', 'carbs', 'fat', 'serving', 'qty', 'unit'].forEach((k) => { modalForm.elements[k].value = ''; });
    const inp = $('#fsearch'); if (inp) { inp.dispatchEvent(new Event('input')); inp.focus(); }
  };
  modalActions.scan = () => {
    const box = $('#fresults');
    $('#fpick').innerHTML = '';
    box.innerHTML = `<div class="scanner"><video muted playsinline></video><div class="scan-frame"></div></div>
      <p class="hint" id="scan-msg" style="margin:8px 0">Point the camera at the barcode.</p>
      <div class="search-row"><input type="text" id="scan-code" inputmode="numeric" placeholder="…or type the barcode number" autocomplete="off">
      <button class="btn" data-modal-action="lookup-code">Look up</button></div>
      <button class="btn small block" data-modal-action="stop-scan" style="margin-top:8px">Cancel scan</button>`;
    $('#scan-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); modalActions['lookup-code'](); } });
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      $('.scanner').remove();
      $('#scan-msg').textContent = 'This browser can\'t use the camera here. Type the barcode number instead.';
      return;
    }
    FoodLookup.startScanner($('.scanner video'), (code) => lookupBarcode(code), (msg) => {
      const sc = $('.scanner'); if (sc) sc.remove();
      const m = $('#scan-msg'); if (m) m.textContent = msg;
    });
  };
  modalActions['stop-scan'] = () => { FoodLookup.stopScanner(); const inp = $('#fsearch'); if (inp) inp.dispatchEvent(new Event('input')); };
  modalActions['lookup-code'] = () => {
    const code = ($('#scan-code').value || '').replace(/\D/g, '');
    if (code.length < 8) { toast('Barcodes are 8–14 digits'); return; }
    FoodLookup.stopScanner();
    lookupBarcode(code);
  };
  async function lookupBarcode(code) {
    const box = $('#fresults');
    if (!box) return;
    box.innerHTML = `<p class="hint">Looking up ${esc(code)}…</p>`;
    // Previously logged with this barcode? Use your own numbers first.
    const prev = [...S.food].reverse().find((x) => x.barcode === code);
    try {
      const food = await FoodLookup.byBarcode(code);
      if (!$('#fresults')) return;
      if (!food && !prev) {
        box.innerHTML = `<p class="hint">Barcode ${esc(code)} isn't in Open Food Facts yet. Enter the label's numbers below — next time you can find it under Recent.</p>`;
        modalForm.elements.name.focus();
        return;
      }
      box.innerHTML = '';
      if (food) { food.barcode = code; showPicker(food); } else modalActions['pick-food']({ dataset: { i: (foodCache.list = FoodLookup.searchHistory(prev.name, S.food, 1), 0) } });
      ensureBarcodeField(code);
    } catch (e) {
      if ($('#fresults')) box.innerHTML = `<p class="hint">${esc(navigator.onLine ? e.message : 'You\'re offline. Barcode lookup needs a connection.')}</p>`;
      ensureBarcodeField(code);
    }
  }
  function ensureBarcodeField(code) {
    let el = modalForm.elements.barcode;
    if (!el) { el = document.createElement('input'); el.type = 'hidden'; el.name = 'barcode'; modalForm.appendChild(el); }
    el.value = code;
    // store barcode on save
    const prevHandler = modalHandler;
    modalHandler = (fd, form) => {
      const out = prevHandler(fd, form);
      if (out !== false) { const last = S.food[S.food.length - 1]; if (last) last.barcode = code; save(); }
      return out;
    };
  }

  // ---------- Describe a meal: AI estimate for restaurant food with no label (estimate-meal Edge Function) ----------
  const ai = { items: [], name: '', notes: '', photo: null, eaten: 1 };
  modalActions.describe = () => {
    FoodLookup.stopScanner();
    $('#fpick').innerHTML = '';
    ai.items = []; ai.photo = null; ai.eaten = 1;
    const speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    $('#fresults').innerHTML = `<div class="picked" id="ai-box">
      <textarea id="ai-text" rows="3" placeholder="e.g. 6-inch wrap with turkey, avocado, bacon, lettuce, tomato, jalapeños and honey mustard" style="width:100%"></textarea>
      <div class="row" style="margin-top:6px;gap:6px">
        ${speech ? '<button class="btn small" data-modal-action="ai-mic" id="ai-mic">🎤 Say it</button>' : ''}
        <label class="btn small" style="cursor:pointer">📷 <span id="ai-photo-l">Add photo</span><input type="file" accept="image/*" id="ai-photo" hidden></label>
        <button class="btn small primary" data-modal-action="ai-go" style="margin-left:auto">Estimate</button></div>
      <p class="hint" style="margin:6px 0 0">${speech ? '' : 'Tip: tap the mic on your keyboard to say it. '}Name the size and any sauces. You can check and edit everything before it's logged.</p>
      <div id="ai-out"></div></div>`;
    const t = $('#ai-text'); t.focus();
    t.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); modalActions['ai-go'](); } });
    $('#ai-photo').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try { ai.photo = await shrinkPhoto(file); $('#ai-photo-l').textContent = 'Photo added ✓'; } catch (_) { toast('Couldn\'t read that photo'); }
    });
  };
  // Phone photos are several MB: send a 1280px JPEG instead
  function shrinkPhoto(file) {
    return new Promise((resolve, reject) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => {
        const k = Math.min(1, 1280 / Math.max(img.width, img.height));
        const cv = document.createElement('canvas'); cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
        URL.revokeObjectURL(url);
        resolve({ mediaType: 'image/jpeg', data: cv.toDataURL('image/jpeg', 0.85).split(',')[1] });
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
      img.src = url;
    });
  }
  let rec = null;
  modalActions['ai-mic'] = (b) => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (rec) { rec.stop(); return; }
    rec = new SR(); rec.lang = navigator.language || 'en-US'; rec.interimResults = true; rec.continuous = true;
    const t = $('#ai-text'), before = t.value ? t.value.trim() + ' ' : '';
    rec.onresult = (e) => { t.value = before + Array.from(e.results).map((r) => r[0].transcript).join(' '); };
    rec.onend = () => { rec = null; const m = $('#ai-mic'); if (m) m.textContent = '🎤 Say it'; };
    rec.onerror = (e) => { if (e.error === 'not-allowed') toast('Allow the microphone to use voice'); };
    rec.start(); b.textContent = '⏹ Stop';
  };
  modalActions['ai-go'] = async () => {
    if (rec) rec.stop();
    const text = ($('#ai-text').value || '').trim();
    if (!text && !ai.photo) { toast('Describe what you ate first'); return; }
    const sb = window.Cloud && Cloud._sb && Cloud._sb();
    const out = $('#ai-out');
    if (!sb) { out.innerHTML = '<p class="hint">Sign in (Account tab) to use AI meal estimates.</p>'; return; }
    if (!navigator.onLine) { out.innerHTML = '<p class="hint">You\'re offline. AI estimates need a connection.</p>'; return; }
    out.innerHTML = '<p class="hint">Estimating…</p>';
    const { data, error } = await sb.functions.invoke('estimate-meal', { body: { text, image: ai.photo } });
    if (!$('#ai-out')) return;
    if (error || !data || data.error) {
      let msg = (data && data.error) || (error && error.message) || 'Something went wrong';
      try { const j = error && error.context && error.context.json ? await error.context.json() : null; if (j && j.error) msg = j.error; } catch (_) { /* keep message */ }
      if (error && error.context && error.context.status === 404) msg = 'The estimate-meal function isn\'t deployed in Supabase yet';
      out.innerHTML = `<p class="hint">${esc(msg)}</p>`;
      return;
    }
    if (!data.items || !data.items.length) { out.innerHTML = `<p class="hint">${esc(data.notes || 'No food found in that description.')}</p>`; return; }
    ai.items = data.items.map((x) => ({ ...x, on: true })); ai.name = data.name || text.slice(0, 60); ai.notes = data.notes || ''; ai.eaten = 1;
    drawAI();
  };
  function aiTotal() {
    const t = { kcal: 0, p: 0, c: 0, f: 0 };
    ai.items.filter((x) => x.on).forEach((x) => { t.kcal += x.kcal; t.p += x.p; t.c += x.c; t.f += x.f; });
    const m = ai.eaten;
    return { kcal: Math.round(t.kcal * m), p: Math.round(t.p * m * 10) / 10, c: Math.round(t.c * m * 10) / 10, f: Math.round(t.f * m * 10) / 10 };
  }
  function drawAI() {
    const out = $('#ai-out'); if (!out) return;
    const t = aiTotal();
    out.innerHTML = `<div class="res-head" style="margin-top:10px">${esc(ai.name)}</div>
      <ul class="list">${ai.items.map((x, i) => `<li style="${x.on ? '' : 'opacity:.45;text-decoration:line-through'}"><div class="grow"><div class="title">${esc(x.name)}${x.assumed ? ' <span class="chip">assumed</span>' : ''}</div>
        <div class="meta">${esc(x.amount)}${x.grams ? ` (${x.grams} g)` : ''} · P ${Math.round(x.p)} C ${Math.round(x.c)} F ${Math.round(x.f)}</div></div><span class="num">${x.kcal}</span>
        <button class="del" data-modal-action="ai-toggle" data-i="${i}" aria-label="${x.on ? 'Leave out' : 'Put back'}">${x.on ? '×' : '↺'}</button></li>`).join('')}</ul>
      <div class="row" style="margin:8px 0;gap:6px;flex-wrap:wrap"><span class="sub">I ate</span>${[[0.5, '½'], [0.75, '¾'], [1, 'all of it'], [1.5, '1½'], [2, '2']].map(([v, l]) => `<button class="chip-btn ${ai.eaten === v ? 'on' : ''}" data-modal-action="ai-eaten" data-v="${v}">${l}</button>`).join('')}</div>
      <p style="margin:4px 0"><strong>${t.kcal} kcal</strong> · P ${t.p} · C ${t.c} · F ${t.f}</p>
      ${ai.notes ? `<p class="hint" style="margin:2px 0 8px">${esc(ai.notes)}</p>` : ''}
      <p class="hint" style="margin:0 0 8px">Estimate only. Wrong size or missing something? Change the description and tap Estimate again.</p>
      <div class="row" style="gap:6px"><button class="btn small primary" data-modal-action="ai-one">Use as one entry</button>
      <button class="btn small" data-modal-action="ai-each">Log each item</button></div>`;
    fillFromAI();
  }
  // The form fields below always mirror the estimate, so Save logs it as one entry
  function fillFromAI() {
    const els = modalForm.elements, t = aiTotal();
    els.name.value = ai.name; els.kcal.value = t.kcal; els.protein.value = t.p; els.carbs.value = t.c; els.fat.value = t.f;
    els.serving.value = ai.eaten === 1 ? '1 meal (AI estimate)' : `${fracTxt(ai.eaten)} meal (AI estimate)`;
    els.qty.value = ai.eaten; els.unit.value = 'meal (AI estimate)';
  }
  modalActions['ai-toggle'] = (b) => { const x = ai.items[+b.dataset.i]; if (x) { x.on = !x.on; drawAI(); } };
  modalActions['ai-eaten'] = (b) => { ai.eaten = Number(b.dataset.v); drawAI(); };
  modalActions['ai-one'] = () => { fillFromAI(); modalForm.querySelector('.modal-actions .primary').scrollIntoView({ block: 'nearest', behavior: 'smooth' }); toast('Check the numbers, then Save'); };
  modalActions['ai-each'] = () => {
    const els = modalForm.elements, m = ai.eaten, r1 = (n) => Math.round(n * m * 10) / 10;
    const items = ai.items.filter((x) => x.on);
    items.forEach((x) => S.food.push({ id: uid(), name: x.name, kcal: Math.round(x.kcal * m), protein: r1(x.p), carbs: r1(x.c), fat: r1(x.f),
      serving: m === 1 ? x.amount : `${fracTxt(m)} × ${x.amount}`, meal: els.meal.value, time: els.time.value, date: els.date.value }));
    save(); modal.close(); render(); toast(`Logged ${items.length} items · ${aiTotal().kcal} kcal`);
  };

  function workoutForm(w = {}) {
    const isEdit = !!w.id;
    const types = ['Strength', 'Run', 'Walk', 'Cycle', 'HIIT', 'Swim', 'Sport', 'Yoga / Mobility', 'Other'];
    openModal(`<h2>${isEdit ? 'Edit workout' : 'Log workout'}</h2>
      <div class="fields-2">${field('Type', `<input type="text" name="type" list="wtypes" value="${esc(w.type || '')}" required placeholder="Strength" autocomplete="off"><datalist id="wtypes">${types.map((t) => `<option value="${t}">`).join('')}</datalist>`)}
      ${field('Minutes', inNum('minutes', w.minutes, 'min="0"'))}</div>
      ${field('Effort (RPE 1–10)', inNum('intensity', w.intensity, 'min="1" max="10" step="1"'))}
      ${field('Exercises / sets', `<textarea name="exercises" placeholder="Squat 5x5 @ 225&#10;Bench 3x8 @ 165&#10;Pull-ups 3x10">${esc(w.exercises || '')}</textarea>`)}
      ${field('Notes', inText('notes', w.notes, 'placeholder="How it felt, PRs, pain…"'))}
      ${field('Date', inDate('date', w.date || todayISO()))}`, (fd) => {
      const rec = { id: w.id || uid(), type: fd.get('type').trim(), minutes: num(fd.get('minutes')), intensity: num(fd.get('intensity')), exercises: fd.get('exercises').trim(), notes: fd.get('notes').trim(), date: fd.get('date') };
      const before = liftBests(rec.id);
      const prs = parseLifts(rec.exercises).filter((l) => before.has(l.key) && l.weight > before.get(l.key).weight);
      if (isEdit) S.workouts = S.workouts.map((x) => (x.id === w.id ? rec : x)); else S.workouts.push(rec);
      save(); toast(prs.length ? `New PR: ${prs.map((l) => `${l.name} ${l.weight}`).join(', ')} 🏆` : 'Workout logged 💪');
    });
  }

  function bodyForm(b = {}) {
    const isEdit = !!b.id;
    const u = wUnit(), l = lUnit();
    openModal(`<h2>${isEdit ? 'Edit entry' : 'Weigh-in'}</h2>
      ${field('Date', inDate('date', b.date || todayISO()))}
      <div class="fields-3">${field(`Weight (${u})`, inNum('weight', b.weight, 'autofocus min="0"'))}${field('Body fat %', inNum('bodyFat', b.bodyFat, 'min="0" max="80"'))}${field(`Muscle (${u})`, inNum('muscle', b.muscle, 'min="0"'))}</div>
      <p class="hint">Fill in what you have — all fields are optional. Smart-scale numbers work fine.</p>
      <div class="sub" style="font-weight:700;margin:6px 0 8px">Tape measurements (${l})</div>
      <div class="fields-3">${MEASURES.map(([k, label]) => field(label, inNum(k, b[k], 'min="0"'))).join('')}</div>
      ${field('Notes', inText('notes', b.notes, 'placeholder="Morning, after bathroom, before food…"'))}`, (fd) => {
      const rec = { id: b.id || uid(), date: fd.get('date'), weight: num(fd.get('weight')), bodyFat: num(fd.get('bodyFat')), muscle: num(fd.get('muscle')), notes: fd.get('notes').trim() };
      MEASURES.forEach(([k]) => { rec[k] = num(fd.get(k)); });
      const hasData = ['weight', 'bodyFat', 'muscle', ...MEASURES.map((m) => m[0])].some((k) => rec[k] != null);
      if (!hasData) { toast('Enter at least one number'); return false; }
      if (isEdit) S.body = S.body.map((x) => (x.id === b.id ? rec : x)); else S.body.push(rec);
      save(); toast('Saved');
    });
  }

  function journalForm(j) {
    const date = j?.date || todayISO();
    j = j || S.journal.find((x) => x.date === date) || { date };
    const isEdit = !!j.id;
    const open = S.goals.filter((g) => !g.done).slice(0, 3).map((g) => esc(g.title)).join(' · ');
    openModal(`<h2>Check-in · ${relDay(date)}</h2>
      ${open ? `<p class="hint">Working toward: ${open}</p>` : ''}
      ${field('Mood', scale('mood', j.mood, ['😞', '😕', '😐', '🙂', '😄']))}
      <div class="fields-2">${field('Energy', scale('energy', j.energy))}${field('Hunger', scale('hunger', j.hunger))}</div>
      ${field('One win today', inText('wins', j.wins, 'placeholder="Even a small one"'))}
      ${field('How did it go? Be honest.', `<textarea name="text" placeholder="What went well, what got in the way, what you're feeling…">${esc(j.text || '')}</textarea>`)}
      ${field('Tomorrow I will…', inText('tomorrow', j.tomorrow, 'placeholder="One concrete commitment"'))}
      ${isEdit ? `<button class="btn danger small" data-modal-action="del-journal" data-id="${j.id}">Delete entry</button>` : ''}`, (fd) => {
      const rec = { id: j.id || uid(), date, mood: num(fd.get('mood')), energy: num(fd.get('energy')), hunger: num(fd.get('hunger')), wins: fd.get('wins').trim(), text: fd.get('text').trim(), tomorrow: fd.get('tomorrow').trim() };
      if (isEdit) S.journal = S.journal.map((x) => (x.id === j.id ? rec : x)); else S.journal.push(rec);
      save(); toast('Check-in saved');
    });
  }
  modalActions['del-journal'] = (b) => {
    if (!confirm('Delete this journal entry?')) return;
    S.journal = S.journal.filter((x) => x.id !== b.dataset.id); save(); modal.close(); render();
  };

  function goalForm(g = {}) {
    const isEdit = !!g.id;
    openModal(`<h2>${isEdit ? 'Edit goal' : 'New goal'}</h2>
      ${field('Goal', inText('title', g.title, 'required autofocus placeholder="e.g. Hit 185 lb · Squat 315 · Run a 5K"'))}
      ${field('Target date', `<input type="date" name="targetDate" value="${g.targetDate || ''}">`)}
      ${field('Why it matters', `<textarea name="why" placeholder="The reason you\'ll read on the hard days">${esc(g.why || '')}</textarea>`)}
      ${isEdit ? `<button class="btn danger small" data-modal-action="del-goal" data-id="${g.id}">Delete goal</button>` : ''}`, (fd) => {
      const rec = { ...g, id: g.id || uid(), title: fd.get('title').trim(), targetDate: fd.get('targetDate') || null, why: fd.get('why').trim(), done: !!g.done, createdAt: g.createdAt || todayISO() };
      if (isEdit) S.goals = S.goals.map((x) => (x.id === g.id ? rec : x)); else S.goals.push(rec);
      save();
    });
  }
  modalActions['del-goal'] = (b) => {
    if (!confirm('Delete this goal?')) return;
    S.goals = S.goals.filter((x) => x.id !== b.dataset.id); save(); modal.close(); render();
  };

  function photoForm() {
    openModal(`<h2>Add progress photo</h2>
      ${field('Photo', '<input type="file" name="file" accept="image/*" required>')}
      <div class="fields-2">${field('Pose', `<select name="pose"><option>Front</option><option>Side</option><option>Back</option><option value="">Other</option></select>`)}${field('Date', inDate('date', todayISO()))}</div>
      <p class="hint">Photos stay on this device only and are shrunk to save space.</p>`, async (fd) => {
      const file = fd.get('file');
      if (!file || !file.size) { toast('Pick a photo first'); return false; }
      try {
        const blob = await compressImage(file);
        await DB.putPhoto({ id: uid(), date: fd.get('date'), pose: fd.get('pose'), blob });
        toast('Photo saved');
      } catch (e) { toast(e.message); return false; }
    }, { saveLabel: 'Save photo' });
  }

  function settingsForm() {
    const st = S.settings;
    openModal(`<h2>Settings</h2>
      ${field('Your name', inText('name', st.name, 'placeholder="Optional"'))}
      <div class="fields-2">${field('First meal around', `<input type="time" name="firstMeal" value="${esc(st.firstMeal || '')}">`)}${field('Usually train at', `<input type="time" name="trainTime" value="${esc(st.trainTime || '')}">`)}</div>
      <p class="hint" style="margin-top:-4px">Puts times on your home screen's game plan. Leave empty to just show the order.</p>
      ${field('Appearance', `<select name="theme"><option value="dark" ${(st.theme || 'dark') === 'dark' ? 'selected' : ''}>Dark</option><option value="light" ${st.theme === 'light' ? 'selected' : ''}>Light</option><option value="auto" ${st.theme === 'auto' ? 'selected' : ''}>Match my phone</option></select>`)}
      ${field('Units', `<select name="units"><option value="lb" ${st.units === 'lb' ? 'selected' : ''}>Pounds / inches</option><option value="kg" ${st.units === 'kg' ? 'selected' : ''}>Kilograms / cm</option></select>`, 'Switching converts everything you\'ve already logged.')}
      <div class="fields-2">${field('Daily calories', inNum('calorieTarget', st.calorieTarget, 'min="0" required'))}${field('Daily protein (g)', inNum('proteinTarget', st.proteinTarget, 'min="0"'))}</div>
      <p class="hint"><a href="#" data-modal-action="calc" style="color:var(--accent);font-weight:650">Calculate my targets</a> from height, age, weight and activity.</p>
      <div class="fields-2">${field('Workouts / week', inNum('workoutsPerWeek', st.workoutsPerWeek, 'min="0" max="14" step="1"'))}${field(`Goal weight (${st.units})`, inNum('goalWeight', st.goalWeight, 'min="0"'))}</div>
      ${window.Cloud ? Cloud.settingsSection() : ''}
      <div class="sub" style="font-weight:700;margin:10px 0 8px">Apple Watch / Apple Health</div>
      <p class="hint">Bring in steps, active calories, sleep, resting heart rate, weight and watch workouts with a one-tap Shortcut. <a href="https://github.com/danieltedwards/gritty-fit#apple-watch--apple-health" target="_blank" rel="noopener" style="color:var(--accent);font-weight:650">Setup guide</a></p>
      <button class="btn block" data-modal-action="health-import" style="margin-bottom:12px">⌚ Import from Apple Health</button>
      <div class="sub" style="font-weight:700;margin:10px 0 8px">Your data</div>
      <p class="hint">${window.Cloud && Cloud.user ? 'Your data is saved on this device and synced to your account.' : 'Everything is stored only in this browser on this device. Sign in to sync it, or export a backup now and then — clearing browser data deletes it.'}</p>
      <div class="row" style="margin-bottom:10px"><button class="btn" data-modal-action="export">Export backup</button><button class="btn" data-modal-action="import">Import backup</button></div>
      <button class="btn danger block" data-modal-action="wipe">Erase all data</button>
      <p class="hint" style="text-align:center;margin:12px 0 0">GRIT ${APP_VERSION}</p>`, (fd) => {
      if (window.Cloud) Cloud.saveName(fd);
      const newUnits = fd.get('units');
      if (newUnits !== st.units) convertUnits(st.units, newUnits);
      Object.assign(st, {
        name: fd.get('name').trim(), units: newUnits, calorieTarget: num(fd.get('calorieTarget')) || 0, proteinTarget: num(fd.get('proteinTarget')) || 0,
        workoutsPerWeek: num(fd.get('workoutsPerWeek')) ?? 0, goalWeight: num(fd.get('goalWeight')), theme: fd.get('theme') || 'dark', firstMeal: fd.get('firstMeal') || '', trainTime: fd.get('trainTime') || '',
      });
      applyTheme();
      // goal weight was entered in the new unit already, nothing else to do
      save(); toast('Settings saved');
    });
  }
  function convertUnits(from, to) {
    const wf = from === 'lb' && to === 'kg' ? 0.45359237 : 1 / 0.45359237;
    const lf = from === 'lb' && to === 'kg' ? 2.54 : 1 / 2.54;
    S.body.forEach((b) => {
      if (b.weight != null) b.weight = round1(b.weight * wf);
      if (b.muscle != null) b.muscle = round1(b.muscle * wf);
      MEASURES.forEach(([k]) => { if (b[k] != null) b[k] = round1(b[k] * lf); });
    });
  }

  const blobToDataURL = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
  modalActions.export = async () => {
    const withPhotos = confirm('Include progress photos in the backup? (Bigger file)');
    const photos = withPhotos ? await Promise.all((await DB.allPhotos()).map(async (p) => ({ id: p.id, date: p.date, pose: p.pose, dataUrl: await blobToDataURL(p.blob) }))) : [];
    const blob = new Blob([JSON.stringify({ app: 'gritty-fit', exportedAt: new Date().toISOString(), state: S, photos })], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `gritty-fit-backup-${todayISO()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    S.settings.lastBackup = new Date().toISOString(); save(); if (!modal.open) render();
    toast('Backup downloaded');
  };
  modalActions.import = () => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'application/json,.json';
    input.onchange = async () => {
      try {
        const data = JSON.parse(await input.files[0].text());
        if (data.app !== 'gritty-fit' || !data.state) throw new Error('That is not a GRIT backup');
        if (!confirm('Replace everything on this device with this backup?')) return;
        S = Object.assign(DEFAULT_STATE(), data.state);
        await DB.setState(S);
        if (data.photos && data.photos.length) {
          await DB.clearPhotos();
          for (const p of data.photos) await DB.putPhoto({ id: p.id, date: p.date, pose: p.pose, blob: await (await fetch(p.dataUrl)).blob() });
        }
        ui.photoUrls.forEach((u) => URL.revokeObjectURL(u)); ui.photoUrls.clear();
        modal.close(); render(); toast('Backup restored');
      } catch (e) { toast('Import failed: ' + e.message); }
    };
    input.click();
  };
  modalActions.wipe = async () => {
    if (!confirm('Erase ALL data, including photos? This cannot be undone.')) return;
    if (prompt('Type ERASE to confirm') !== 'ERASE') return;
    S = DEFAULT_STATE(); await DB.setState(S); await DB.clearPhotos();
    modal.close(); render(); toast('All data erased');
  };

  // Mifflin-St Jeor BMR x activity, then a weekly-rate adjustment (3500 kcal per lb).
  function calcForm() {
    const st = S.settings, kg = st.units === 'kg';
    const latest = latestWith('weight');
    const hCm = st.heightCm;
    const ft = hCm ? Math.floor(hCm / 2.54 / 12) : '', inch = hCm ? Math.round(hCm / 2.54 - Math.floor(hCm / 2.54 / 12) * 12) : '';
    const rates = kg ? [['-0.75', 'Lose 0.75 kg/week'], ['-0.5', 'Lose 0.5 kg/week'], ['-0.25', 'Lose 0.25 kg/week'], ['0', 'Maintain'], ['0.25', 'Gain 0.25 kg/week']]
      : [['-1.5', 'Lose 1.5 lb/week'], ['-1', 'Lose 1 lb/week'], ['-0.5', 'Lose 0.5 lb/week'], ['0', 'Maintain'], ['0.5', 'Gain 0.5 lb/week (lean bulk)']];
    openModal(`<h2>Calorie calculator</h2>
      <div class="fields-2">${field('Sex', `<select name="sex"><option value="m" ${st.sex === 'm' ? 'selected' : ''}>Male</option><option value="f" ${st.sex === 'f' ? 'selected' : ''}>Female</option></select>`)}${field('Age', inNum('age', st.age, 'min="13" max="100" required'))}</div>
      ${kg ? field('Height (cm)', inNum('hcm', hCm ? Math.round(hCm) : '', 'min="100" max="250" required'))
        : `<div class="fields-2">${field('Height (ft)', inNum('hft', ft, 'min="3" max="8" required'))}${field('(in)', inNum('hin', inch, 'min="0" max="11.9"'))}</div>`}
      ${field(`Current weight (${st.units})`, inNum('weight', latest ? latest.weight : '', 'min="30" required'))}
      ${field('Activity (including workouts)', `<select name="act">
        <option value="1.2">Desk job, little exercise</option><option value="1.375">Light: 1–3 workouts/week</option>
        <option value="1.55" selected>Moderate: 3–5 workouts/week</option><option value="1.725">Very active: 6–7 hard sessions/week</option>
        <option value="1.9">Physical job + training</option></select>`)}
      ${field('Goal', `<select name="rate">${rates.map(([v, l]) => `<option value="${v}" ${v === (kg ? '-0.5' : '-1') ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
      <div id="calc-out" class="card" style="background:var(--surface-2)"><div class="sub">Fill in the fields to see your numbers.</div></div>
      <p class="hint">Estimates only. Use it as a starting point, then adjust every 2–3 weeks based on what the scale actually does.</p>`, (fd) => {
      const r = compute(fd);
      if (!r) { toast('Fill in all the fields'); return false; }
      Object.assign(st, { sex: fd.get('sex'), age: num(fd.get('age')), heightCm: r.hCm, calorieTarget: r.target, proteinTarget: r.protein });
      save(); toast(`Targets set: ${r.target} kcal, ${r.protein}g protein`);
    }, { saveLabel: 'Use these targets' });
    function compute(fd) {
      const age = num(fd.get('age')), w = num(fd.get('weight'));
      const hCm = kg ? num(fd.get('hcm')) : (num(fd.get('hft')) != null ? num(fd.get('hft')) * 30.48 + (num(fd.get('hin')) || 0) * 2.54 : null);
      if (!age || !w || !hCm) return null;
      const wKg = kg ? w : w * 0.45359237;
      const bmr = 10 * wKg + 6.25 * hCm - 5 * age + (fd.get('sex') === 'm' ? 5 : -161);
      const tdee = bmr * Number(fd.get('act'));
      const rate = Number(fd.get('rate'));
      const perDay = (kg ? rate / 0.45359237 : rate) * 3500 / 7;
      const floor = fd.get('sex') === 'm' ? 1500 : 1200;
      const target = Math.max(floor, Math.round((tdee + perDay) / 10) * 10);
      const goalKg = st.goalWeight != null ? (kg ? st.goalWeight : st.goalWeight * 0.45359237) : wKg;
      const protein = Math.round((Math.min(wKg, Math.max(goalKg, wKg * 0.85)) * 1.8) / 5) * 5; // ~1.8 g/kg (~0.8 g/lb) of (near-)goal bodyweight
      return { bmr: Math.round(bmr), tdee: Math.round(tdee / 10) * 10, target, protein, hCm: round1(hCm), floored: target === floor && tdee + perDay < floor };
    }
    const update = () => {
      const r = compute(new FormData(modalForm));
      $('#calc-out').innerHTML = r ? `<div class="row" style="justify-content:space-between"><div><div class="sub">Maintenance</div><strong>${fmt(r.tdee, 0)} kcal</strong></div>
        <div><div class="sub">Your target</div><div class="big" style="font-size:26px">${fmt(r.target, 0)}<small> kcal</small></div></div>
        <div><div class="sub">Protein</div><strong>${r.protein} g</strong></div></div>${r.floored ? '<p class="hint" style="margin:8px 0 0">Capped at a safe minimum. Pick a slower rate.</p>' : ''}`
        : '<div class="sub">Fill in the fields to see your numbers.</div>';
    };
    modalForm.addEventListener('input', update);
    modal.addEventListener('close', () => modalForm.removeEventListener('input', update), { once: true });
    update();
  }
  modalActions.calc = () => { modal.close(); setTimeout(calcForm, 0); };

  function liftChart(key) {
    const pts = [];
    S.workouts.forEach((w) => {
      const sets = liftSetsOf(w).filter((l) => l.key === key);
      if (sets.length) pts.push({ x: w.date, y: Math.max(...sets.map((l) => l.e1rm)), top: sets.reduce((a, b) => (b.weight > a.weight ? b : a)) });
    });
    pts.sort((a, b) => a.x.localeCompare(b.x));
    const b = liftBests().get(key);
    openModal(`<h2>${esc(b ? b.name : key)}</h2>
      <div class="sub" style="margin-bottom:8px">Estimated 1-rep max per session</div>${Charts.line(pts, { decimals: 0, label: 'Estimated 1RM' })}
      <ul class="list" style="margin-top:10px">${[...pts].reverse().slice(0, 10).map((p) => `<li><div class="grow">${relDay(p.x)}</div><span class="num">${fmt(p.top.weight)} × ${p.top.reps}</span></li>`).join('')}</ul>`, null, { hideSave: true });
  }

  // ---------- Apple Health import (via an Apple Shortcut that copies a text summary) ----------
  function healthImportForm(prefill = '') {
    openModal(`<h2>⌚ Import from Apple Health</h2>
      <p class="hint" style="margin-top:0">Run your Apple Health Shortcut first, then tap Paste.</p>
      <button class="btn primary block" data-modal-action="health-paste">Paste from Shortcut</button>
      <details style="margin:10px 0"><summary class="sub" style="cursor:pointer">Paste didn't work? Paste it here instead</summary>
        <textarea id="health-text" placeholder="GRITTYFIT&#10;Steps: 8432&#10;…" style="margin-top:8px;min-height:90px">${esc(prefill)}</textarea></details>
      <div id="health-preview"></div>`, (fd) => applyHealthImport(fd), { saveLabel: 'Import' });
    $('#health-text').addEventListener('input', (e) => previewHealth(e.target.value));
    if (prefill) previewHealth(prefill);
  }
  let healthParsed = null;
  modalActions['health-paste'] = async () => {
    try {
      const text = await navigator.clipboard.readText();
      $('#health-text').value = text;
      previewHealth(text);
    } catch (e) {
      const d = $('#modal-form details'); if (d) d.open = true;
      toast('Couldn\'t read the clipboard. Long-press the box and Paste.');
    }
  };
  function previewHealth(text) {
    const r = HealthImport.parse(text);
    healthParsed = r;
    const box = $('#health-preview');
    if (!r.ok) { box.innerHTML = text.trim() ? '<p class="hint">That doesn\'t look like the Shortcut\'s output. It should start with GRITTYFIT.</p>' : ''; return; }
    const t = todayISO();
    const u = wUnit();
    const wConv = r.weight == null ? null : r.weightUnit && r.weightUnit !== u ? round1(r.weightUnit === 'kg' ? r.weight / 0.45359237 : r.weight * 0.45359237) : round1(r.weight);
    r.weightConv = wConv;
    const check = (name, label, val, on = true, extra = '') => val == null ? '' : `<label class="check"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}><span><strong>${label}</strong> ${val}${extra}</span></label>`;
    const dupKey = (w) => `${w.date}T${w.time}|${w.rawName || w.name}`;
    const have = new Set(S.workouts.map((w) => w.healthKey).filter(Boolean));
    let h = `<div class="card" style="background:var(--surface-2);margin-top:12px">
      ${field('Daily totals are for', `<select name="hdate"><option value="${t}">Today, ${prettyDate(t)}</option><option value="${addDays(t, -1)}">Yesterday, ${prettyDate(addDays(t, -1))}</option></select>`)}
      ${check('h_steps', 'Steps', r.steps != null ? fmt(r.steps, 0) : null)}
      ${check('h_active', 'Active calories', r.active != null ? fmt(r.active, 0) + ' kcal' : null)}
      ${check('h_exercise', 'Exercise', r.exerciseMin != null ? r.exerciseMin + ' min' : null)}
      ${check('h_sleep', 'Sleep', r.sleepMin != null ? fmtSleep(r.sleepMin) : null)}
      ${check('h_rhr', 'Resting heart rate', r.rhr != null ? r.rhr + ' bpm' : null)}
      ${check('h_weight', 'Weigh-in', wConv != null ? `${fmt(wConv)} ${u}` : null, true, r.bodyFat != null ? ` · ${fmt(r.bodyFat)}% fat` : '')}
      ${r.workouts.map((w, i) => { const dup = have.has(dupKey(w)); return check('h_w' + i, '⌚ ' + esc(w.rawName || w.name), [w.date ? relDay(w.date) + (w.time ? ' ' + w.time : '') : '', w.minutes ? w.minutes + ' min' : '', w.kcal ? w.kcal + ' kcal' : ''].filter(Boolean).join(' · '), !dup, dup ? ' <span class="sub">(already imported)</span>' : ''); }).join('')}
      </div>`;
    // habits that will be ticked
    const ticks = habitsFromHealth(r, false);
    if (ticks.length) h += `<p class="hint">Will also check off: ${ticks.map((x) => '<strong>' + esc(x.name) + '</strong>').join(', ')}</p>`;
    box.innerHTML = h;
  }
  // Habits whose names mention steps/sleep with a number, e.g. "10,000 steps", "10k steps", "7+ hours sleep"
  function habitsFromHealth(r) {
    const out = [];
    activeHabits().forEach((hb) => {
      const n = hb.name.toLowerCase();
      if (/step/.test(n) && r.steps != null) {
        const m = n.replace(/(\d),(\d{3})/g, '$1$2').match(/(\d+(?:\.\d+)?)\s*(k\b)?/);
        const target = m ? Number(m[1]) * (m[2] ? 1000 : 1) : null;
        if (target && r.steps >= target) out.push(hb);
      } else if (/sleep/.test(n) && r.sleepMin != null) {
        const m = n.match(/(\d+(?:\.\d+)?)/);
        if (m && r.sleepMin / 60 >= Number(m[1])) out.push(hb);
      }
    });
    return out;
  }
  function applyHealthImport(fd) {
    const r = healthParsed;
    if (!r || !r.ok) { toast('Paste the Shortcut\'s output first'); return false; }
    const date = fd.get('hdate') || todayISO();
    const on = (k) => fd.get(k) === 'on';
    const day = S.health[date] || (S.health[date] = {});
    const done = [];
    if (on('h_steps')) { day.steps = r.steps; done.push('steps'); }
    if (on('h_active')) { day.active = r.active; done.push('active calories'); }
    if (on('h_exercise')) { day.exerciseMin = r.exerciseMin; done.push('exercise minutes'); }
    if (on('h_sleep')) { day.sleepMin = r.sleepMin; done.push('sleep'); }
    if (on('h_rhr')) { day.rhr = r.rhr; done.push('resting HR'); }
    day.at = new Date().toISOString();
    if (on('h_weight') && r.weightConv != null) {
      const existing = S.body.find((b) => b.date === date && (b.source === 'Apple Health' || b.weight === r.weightConv));
      const rec = { ...(existing || { id: uid(), date, notes: '' }), weight: r.weightConv, source: 'Apple Health' };
      if (r.bodyFat != null) rec.bodyFat = r.bodyFat;
      if (existing) Object.assign(existing, rec); else S.body.push(rec);
      done.push('weigh-in');
    }
    let added = 0;
    r.workouts.forEach((w, i) => {
      if (!on('h_w' + i)) return;
      const key = `${w.date}T${w.time}|${w.rawName || w.name}`;
      if (S.workouts.some((x) => x.healthKey === key)) return;
      S.workouts.push({ id: uid(), type: w.name, minutes: w.minutes, kcal: w.kcal, avgHr: w.avgHr, intensity: null, exercises: '',
        notes: w.rawName && w.rawName !== w.name ? w.rawName : '', date: w.date || date, time: w.time || '', source: 'Apple Health', healthKey: key });
      added++;
    });
    if (added) done.push(`${added} workout${added > 1 ? 's' : ''}`);
    const log = S.habitLog[date] || (S.habitLog[date] = []);
    const ticked = habitsFromHealth({ steps: on('h_steps') ? r.steps : null, sleepMin: on('h_sleep') ? r.sleepMin : null }).filter((hb) => !log.includes(hb.id));
    ticked.forEach((hb) => log.push(hb.id));
    save();
    toast(done.length ? `Imported ${done.join(', ')}${ticked.length ? ` · ✓ ${ticked.length} habit${ticked.length > 1 ? 's' : ''}` : ''}` : 'Nothing selected');
  }
  modalActions['health-import'] = () => { modal.close(); setTimeout(() => healthImportForm(), 0); };

  function habitForm() {
    openModal(`<h2>New daily habit</h2>${field('Habit', inText('name', '', 'required autofocus placeholder="e.g. No snacking after 8pm"'))}`, (fd) => {
      S.habits.push({ id: uid(), name: fd.get('name').trim(), active: true }); save();
    });
  }

  // ---------- actions ----------
  const find = (list, id) => S[list].find((x) => x.id === id);
  const actions = {
    'open-settings': settingsForm,
    'quick-log': () => {
      const t = todayISO(), planned = window.Training && Training.plannedOn ? Training.plannedOn(t) : [];
      const b = (act, ico, label, sub, extra = '') => `<button class="ql-btn" data-modal-action="ql-go" data-go="${act}" ${extra}><span class="ql-ico">${ico}</span><span><strong>${label}</strong><span>${sub}</span></span></button>`;
      openModal(`<h2>Log something</h2><div class="ql-grid">
        ${S.activeSession ? b('session-open', '🏋️', 'Resume workout', esc(S.activeSession.dayName || '')) : planned.length ? b('session-start', '🏋️', 'Start today\'s workout', esc(planned[0].day.label + ' · ' + planned[0].day.name), `data-day="${planned[0].day.id}" data-plan="${esc(planned[0].plan.id)}"`) : ''}
        ${b('add-food', '🍽', 'Food', 'Search, scan or quick add')}
        ${b('add-workout', '💪', 'Workout', 'Any session or cardio')}
        ${b('add-body', '⚖️', 'Weigh-in', 'Weight, body fat, tape')}
        ${b('add-photo', '📷', 'Progress photo', 'Private to you')}
        ${b('journal-today', '📓', 'Journal', 'Two honest minutes')}</div>`, null, { hideSave: true });
    },
    goto: (el) => { if (el.dataset.seg) { if (el.dataset.tab === 'body') ui.bodySeg = el.dataset.seg; else { ui.goalSeg = el.dataset.seg; ui.reviewWeek = null; } } setTab(el.dataset.tab); },
    'toggle-habit': (el) => {
      const t = todayISO(), list = S.habitLog[t] || (S.habitLog[t] = []);
      const i = list.indexOf(el.dataset.id);
      if (i >= 0) list.splice(i, 1); else list.push(el.dataset.id);
      save(); render();
      if (i < 0 && activeHabits().every((h) => habitDone(t, h.id))) toast('All habits done today 🔥');
    },
    'add-food': () => foodForm(),
    'add-food-slot': (el) => foodForm({ meal: el.dataset.slot, date: ui.foodDate }),
    'edit-food': (el) => foodForm(find('food', el.dataset.id)),
    'quick-food': (el) => { const f = find('food', el.dataset.id); S.food.push({ ...f, id: uid(), date: ui.foodDate, time: nowTime() }); save(); render(); toast(`Added ${f.name}`); },
    'del-food': (el) => { S.food = S.food.filter((x) => x.id !== el.dataset.id); save(); render(); },
    'food-day': (el) => { ui.foodDate = addDays(ui.foodDate, +el.dataset.delta); if (ui.foodDate > todayISO()) ui.foodDate = todayISO(); render(); },
    'add-workout': (el) => workoutForm(el && el.dataset.date ? { date: el.dataset.date } : {}),
    'cal-mode': (el) => { ui.calMode[el.dataset.kind] = el.dataset.mode; render(); },
    'cal-pick': (el) => { const k = el.dataset.kind, mx = calMax(k); let d = el.dataset.date; if (mx && d > mx) d = mx; ui[calDateKey[k]] = d; render(); },
    'cal-nav': (el) => {
      const k = el.dataset.kind, key = calDateKey[k], n = +el.dataset.delta, mode = ui.calMode[k], mx = calMax(k);
      let d = mode === 'month' ? addMonths(ui[key], n) : addDays(ui[key], mode === 'week' ? 7 * n : n);
      if (mx && d > mx) d = mx;
      ui[key] = d; render();
    },
    'health-import': () => healthImportForm(),
    'repeat-workout': (el) => { const w = find('workouts', el.dataset.id); workoutForm({ ...w, id: undefined, date: todayISO(), notes: '' }); },
    'lift-chart': (el) => liftChart(el.dataset.key),
    'review-week': (el) => { const cur = weekStart(todayISO()); let n = addDays(ui.reviewWeek || cur, +el.dataset.delta); if (n > cur) n = cur; ui.reviewWeek = n; render(); },
    calc: calcForm,
    'backup-now': () => modalActions.export(),
    'edit-workout': (el) => workoutForm(find('workouts', el.dataset.id)),
    'edit-session': (el) => Training.editSession(el.dataset.id),
    'del-workout': (el) => { if (confirm('Delete this workout?')) { S.workouts = S.workouts.filter((x) => x.id !== el.dataset.id); save(); render(); } },
    'add-body': () => bodyForm(),
    'edit-body': (el) => bodyForm(find('body', el.dataset.id)),
    'del-body': (el) => { if (confirm('Delete this entry?')) { S.body = S.body.filter((x) => x.id !== el.dataset.id); save(); render(); } },
    'body-seg': (el) => { ui.bodySeg = el.dataset.seg; render(); },
    'goal-seg': (el) => { ui.goalSeg = el.dataset.seg; render(); },
    'add-photo': photoForm,
    'pick-photo': (el) => {
      const id = el.dataset.id, i = ui.compare.indexOf(id);
      if (i >= 0) ui.compare.splice(i, 1); else { ui.compare.push(id); if (ui.compare.length > 2) ui.compare.shift(); }
      renderPhotos();
    },
    'clear-compare': () => { ui.compare = []; renderPhotos(); },
    'view-photo': async (el) => {
      const p = ui.viewAs ? { id: el.dataset.id, ...(S.sharedPhotos || {})[el.dataset.id] } : await DB.getPhoto(el.dataset.id);
      const isShared = !!(S.sharedPhotos || {})[p.id];
      const canShare = !ui.viewAs && window.Cloud && Cloud.canSharePhotos();
      openModal(`<h2>${prettyDate(p.date, { month: 'long', day: 'numeric', year: 'numeric' })}${p.pose ? ' · ' + esc(p.pose) : ''}</h2>
        <img src="${ui.photoUrls.get(p.id)}" alt="" style="width:100%;border-radius:12px;display:block;margin-bottom:12px">
        ${canShare ? `<label class="ed-check" style="margin-bottom:12px"><input type="checkbox" data-photo-share="${p.id}" ${isShared ? 'checked' : ''}><span>Share this photo with my coach</span></label>` : ''}
        ${ui.viewAs ? '' : `<button class="btn danger small" data-modal-action="del-photo" data-id="${p.id}">Delete photo</button>`}`, null, { hideSave: true });
      const cb = document.querySelector('[data-photo-share]');
      if (cb) cb.addEventListener('change', async () => {
        cb.disabled = true;
        try { await setShared(p.id, cb.checked); toast(cb.checked ? 'Shared with your coach' : 'No longer shared (removed from your coach\'s view)'); }
        catch (e) { cb.checked = !cb.checked; toast('Couldn\'t update sharing: ' + e.message); }
        cb.disabled = false;
      });
    },
    'photo-share-all': async () => {
      if (!confirm('Share all your progress photos with your coach? You can unshare any photo later.')) return;
      const all = await DB.allPhotos();
      let n = 0;
      for (const p of all) { if (!(S.sharedPhotos || {})[p.id]) { try { await setShared(p.id, true); n++; } catch (e) { toast('Stopped: ' + e.message); break; } } }
      toast(`Shared ${n} photo${n === 1 ? '' : 's'} with your coach`); render();
    },
    'journal-today': () => journalForm(),
    'edit-journal': (el) => journalForm(find('journal', el.dataset.id)),
    'add-goal': () => goalForm(),
    'edit-goal': (el) => goalForm(find('goals', el.dataset.id)),
    'toggle-goal': (el) => { const g = find('goals', el.dataset.id); g.done = !g.done; g.doneAt = g.done ? todayISO() : null; save(); render(); if (g.done) toast('Goal achieved 🏆'); },
    'add-habit': habitForm,
    'toggle-habit-active': (el) => { const hb = find('habits', el.dataset.id); hb.active = !hb.active; save(); render(); },
    'del-habit': (el) => { if (confirm('Delete this habit and its history?')) { S.habits = S.habits.filter((x) => x.id !== el.dataset.id); Object.values(S.habitLog).forEach((l) => { const i = l.indexOf(el.dataset.id); if (i >= 0) l.splice(i, 1); }); save(); render(); } },
  };
  modalActions['del-photo'] = async (b) => {
    if (!confirm('Delete this photo?')) return;
    if ((S.sharedPhotos || {})[b.dataset.id]) { try { await setShared(b.dataset.id, false); } catch (_) { /* offline: removed on next sync */ } }
    await DB.deletePhoto(b.dataset.id);
    const u = ui.photoUrls.get(b.dataset.id); if (u) URL.revokeObjectURL(u); ui.photoUrls.delete(b.dataset.id);
    ui.compare = ui.compare.filter((x) => x !== b.dataset.id);
    modal.close(); render();
  };

  document.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('.tabbar [data-tab]');
    if (tabBtn) { setTab(tabBtn.dataset.tab); return; }
    // the in-app back arrow behaves exactly like the phone's back gesture
    if (e.target.closest('#back-btn') && Nav.canPop() && !(window.Chat && Chat.handlesBack && Chat.handlesBack())) { e.preventDefault(); history.back(); return; }
    const el = e.target.closest('[data-action]');
    if (!el || el.closest('#modal')) return;
    e.preventDefault();
    if (ui.viewAs && !VIEW_OK.has(el.dataset.action)) { toast(`Read-only: you're viewing ${ui.viewAs.name}`); return; }
    const fn = actions[el.dataset.action];
    if (fn) fn(el);
  });

  // Actions allowed while a coach views a client's app (navigation only)
  const VIEW_OK = new Set(['goto', 'food-day', 'cal-mode', 'cal-pick', 'cal-nav', 'body-seg', 'goal-seg', 'review-week', 'lift-chart', 'view-session', 'plan-guide', 'pick-photo', 'clear-compare', 'exit-view-as', 'timer-stop', 'ex-info', 'exlib-open', 'exlib-cat']);
  function enterViewAs(state, name) {
    ui.viewAs = { name, realS: S, realTab: ui.tab };
    S = state;
    ui.tab = 'today';
    toast(`Viewing ${name} (read-only)`);
    render(); window.scrollTo(0, 0);
  }
  actions['exit-view-as'] = () => {
    const v = ui.viewAs; if (!v) return;
    S = v.realS; ui.viewAs = null; ui.tab = 'coach';
    render(); window.scrollTo(0, 0);
  };

  // ---------- render ----------
  const TITLES = { today: 'Today', food: 'Food', train: 'Training', body: 'Body', journal: 'Goals & Journal' };
  const PARENT = { journal: 'today' };
  function setTab(tab, opts) {
    if (!(opts && opts.fromPop) && tab !== ui.tab) Nav.push(tab);
    ui.tab = tab;
    if (tab !== 'coach' && window.Bulk) Bulk.leave();
    if (tab === 'food') ui.foodDate = todayISO();
    try { localStorage.setItem('gf-tab', PARENT[tab] && tab !== 'session' ? PARENT[tab] : tab); } catch (_) { /* ignore */ }
    render();
    window.scrollTo(0, 0);
  }
  function applyTheme() {
    const th = (S && S.settings && S.settings.theme) || 'dark';
    if (document.documentElement.dataset.theme !== th) document.documentElement.dataset.theme = th;
    try { localStorage.setItem('grit-theme', th); } catch (_) { /* ignore */ }
    const light = th === 'light' || (th === 'auto' && window.matchMedia('(prefers-color-scheme: light)').matches);
    const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = light ? '#ebe7da' : '#070806';
  }
  function render() {
    applyTheme();
    const hr = new Date().getHours();
    const homeTitle = `${hr < 12 ? 'Morning' : hr < 18 ? 'Afternoon' : 'Evening'}${S.settings.name ? ', ' + S.settings.name.split(' ')[0] : ''}`;
    $('#view-title').textContent = ui.tab === 'today' ? homeTitle : TITLES[ui.tab];
    $('#today-label').textContent = prettyDate(todayISO(), { weekday: 'long', month: 'short', day: 'numeric' }) + (ui.tab === 'today' && ui.homeWeek ? ` · Week ${ui.homeWeek}` : '');
    document.body.dataset.tab = ui.tab;
    const navTab = PARENT[ui.tab] || ui.tab;
    document.querySelectorAll('.tabbar [data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === navTab));
    $('#back-btn').hidden = !PARENT[ui.tab];
    $('#back-btn').dataset.tab = PARENT[ui.tab] || '';
    $('#back-btn').dataset.action = ui.tab === 'editor' ? 'ed-cancel' : ui.tab === 'chat' ? 'chat-back' : 'goto';
    $('#view').innerHTML = (ui.viewAs ? `<div class="viewas"><span>👀 Viewing <strong>${esc(ui.viewAs.name)}</strong> · read-only</span><button class="btn small" data-action="exit-view-as">Exit</button></div>` : '') + views[ui.tab]();
    document.body.classList.toggle('viewing-as', !!ui.viewAs);
    const sc = $('#streak-chip'); if (sc) { const n = ui.tab === 'today' ? ui.homeStreak : 0; sc.hidden = !n; sc.querySelector('b').textContent = n ? `${n} DAY${n > 1 ? 'S' : ''}` : ''; }
    Training.afterRender(ui.tab);
    if (window.Bulk) Bulk.afterRender();
    if (window.Desk) Desk.afterRender(ui.tab);
    if (window.Chat) Chat.afterRender(ui.tab);
    if (window.Notify) Notify.afterRender(ui.tab);
    if (ui.tab === 'body' && ui.bodySeg === 'photos') renderPhotos();
  }

  // re-render when the app comes back after midnight
  let lastDay = todayISO();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && todayISO() !== lastDay) { lastDay = todayISO(); ui.foodDate = lastDay; render(); }
  });

  Training.init({
    getState: () => S, save, render, toast, esc, fmt, uid, todayISO, addDays, daysBetween, weekStart, prettyDate, relDay,
    openModal, closeModal: () => modal.close(), field, inNum, setTab, liftBests, ui, views, actions, modalActions, TITLES, PARENT,
  });

  // Re-render unless the person is mid-entry (open form or live workout), so syncs never steal focus
  function softRender() { if (!modal.open && ui.tab !== 'session' && !(ui.tab === 'chat' && window.Chat && Chat.composing())) render(); }
  if (window.Cloud) Cloud.init({
    getState: () => S, replaceState: async (st) => { S = st; await DB.setState(S); }, defaultState: DEFAULT_STATE,
    save, saveLocal, render, softRender, toast, esc, todayISO, relDay, daysBetween, addDays, weekStart, prettyDate, openModal, closeModal: () => modal.close(),
    field, inNum, setTab, ui, views, actions, modalActions, TITLES, PARENT, enterViewAs,
  });

  if (window.Nutrition) Nutrition.init({ getState: () => S, save, render, esc, toast, todayISO, uid, openModal, closeModal: () => modal.close(), field, inNum, ui, actions, modalActions, mealOptions: (iso) => mealOptions(iso) });
  if (window.Desk) Desk.init({ esc, render, todayISO, relDay, daysBetween, prettyDate, ui, actions });
  if (window.Bulk) Bulk.init({ esc, field, openModal, closeModal: () => modal.close(), toast, render, actions, modalActions, ui });
  if (window.Recipes) Recipes.init({ esc, field, openModal, closeModal: () => modal.close(), toast, actions, modalActions, ui });
  if (window.Chat) Chat.init({ esc, render, toast, setTab, relDay, ui, views, actions, TITLES, PARENT });
  if (window.ExLib) ExLib.init({ getState: () => S, liftSetsOf: (w) => liftSetsOf(w), render, softRender: () => softRender(), toast, setTab, field, openModal, closeModal: () => modal.close(), prettyDate, ui, actions, modalActions, views, TITLES, PARENT });
  if (window.MealPlans) MealPlans.init({ getState: () => S, save, render, toast, field, openModal, closeModal: () => modal.close(), todayISO, daysBetween, ui, actions, modalActions });
  if (window.CoachCal) CoachCal.init({ getState: () => S, save, render, toast, field, openModal, closeModal: () => modal.close(), todayISO, addDays, daysBetween, prettyDate, relDay, calendar, ui, actions, modalActions });
  if (window.Assign) Assign.init({ esc, render, softRender: () => softRender(), toast, setTab, field, openModal, closeModal: () => modal.close(), todayISO, addDays, daysBetween, prettyDate, relDay, ui, actions, modalActions });
  if (window.Import) Import.init({ esc, render, toast, field, openModal, closeModal: () => modal.close(), ui, actions });
  if (window.Notify) Notify.init({ esc, render, toast, setTab, field, openModal, closeModal: () => modal.close(), ui, views, actions, modalActions, TITLES, PARENT });
  if (window.Editor) Editor.init({ esc, render, toast, setTab, openModal, ui, views, actions, TITLES, PARENT });

  // ---------- app updates ----------
  // Check for a new version every time the app is opened or brought back to the front. When one is
  // installed, reload into it (unless the person is mid-workout or filling in a form; then offer a button).
  function setupUpdates() {
    let reg = null, reloading = false;
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => { reg = r; r.update().catch(() => {}); }).catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && reg) reg.update().catch(() => {}); });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloading || !hadController) return; // first install: nothing to refresh
      if (!modal.open && ui.tab !== 'session' && ui.tab !== 'editor') { reloading = true; location.reload(); return; }
      const t = $('#toast');
      t.innerHTML = 'GRIT updated · <u>tap to refresh</u>';
      t.classList.add('show'); t.style.pointerEvents = 'auto';
      t.onclick = () => { reloading = true; location.reload(); };
    });
  }

  async function boot() {
    try {
      S = (await DB.getState()) || DEFAULT_STATE();
      S = Object.assign(DEFAULT_STATE(), S, { settings: Object.assign(DEFAULT_STATE().settings, S.settings) });
      if (!S.health) S.health = {};
    } catch (e) {
      $('#view').innerHTML = `<div class="card"><p>Could not open on-device storage (${esc(e.message)}). Private browsing mode can block it.</p></div>`;
      return;
    }
    try { const t = localStorage.getItem('gf-tab'); if (t && views[t]) ui.tab = t; } catch (_) { /* ignore */ }
    if (ui.tab === 'session' && !S.activeSession) ui.tab = 'train';
    if ((ui.tab === 'guide' && !ui.guidePlan) || ui.tab === 'plans') ui.tab = 'train';
    if (ui.tab === 'coach' || ui.tab === 'editor' || ui.tab === 'chat' || ui.tab === 'inbox') ui.tab = 'today';
    Nav.init();
    render();
    Training.preload();
    if (window.Cloud) Cloud.start().catch((e) => console.warn('cloud', e));
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    if ('serviceWorker' in navigator && location.protocol !== 'file:') setupUpdates();
  }
  boot();
})();
