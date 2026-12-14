/* GRIT bulk tools (coach): select many plans or recipes, then delete, show/hide, or edit what they
   share (warm-up, day instructions, a coaching note, tags, cardio…) in one go. The last bulk change
   can be undone from the banner it leaves on the library card. */
(function () {
  'use strict';
  let C;
  const esc = (s) => C.esc(s);
  const sb = () => Cloud._sb();
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  const LABEL = { plans: ['plan', 'plans'], recipes: ['recipe', 'recipes'] };
  const word = (kind, n) => `${n} ${LABEL[kind][n === 1 ? 0 : 1]}`;
  const splitList = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);

  // { kind, sel:Set, q } while selecting; undo = { kind, label, restore() } after a bulk change
  let state = null, undo = null;
  const active = (kind) => !!state && state.kind === kind;

  function rows(kind) {
    const cd = Cloud.coachData && Cloud.coachData();
    if (!cd) return [];
    return kind === 'plans' ? (cd.plans || []).filter((p) => !p.data.forClient) : (cd.recipes || []);
  }
  const selectedRows = (kind) => rows(kind).filter((r) => state && state.sel.has(r.id));

  // ---------- pieces the library cards render ----------
  function headButton(kind) {
    return active(kind) ? `<button class="btn small primary" data-action="bulk-done">Done</button>`
      : `<button class="btn small" data-action="bulk-start" data-kind="${kind}">Select</button>`;
  }
  function searchText(kind, r) {
    const d = r.data || {};
    return [d.name, d.phase, d.subtitle, (d.tags || []).join(' '), r.published ? 'published visible' : 'hidden'].filter(Boolean).join(' ').toLowerCase();
  }
  function rowAttrs(kind, r) { return active(kind) ? ` data-bulk-row="${esc(r.id)}" data-bulk-text="${esc(searchText(kind, r))}"` : ''; }
  function check(kind, id) {
    if (!active(kind)) return '';
    const on = state.sel.has(id);
    return `<button class="bulk-check ${on ? 'on' : ''}" data-action="bulk-toggle" data-id="${esc(id)}" aria-pressed="${on}" aria-label="Select">${on ? '✓' : ''}</button>`;
  }
  function undoBanner(kind) {
    if (!undo || undo.kind !== kind) return '';
    return `<div class="bulk-undo"><span>${esc(undo.label)}</span><button class="btn small" data-action="bulk-undo">Undo</button><button class="del" data-action="bulk-undo-dismiss" aria-label="Dismiss">×</button></div>`;
  }
  // filter + select-all row at the top of the list, and the action bar pinned above the tab bar
  function tools(kind) {
    let h = undoBanner(kind);
    if (!active(kind)) return h;
    const n = state.sel.size;
    h += `<div class="bulk-tools"><input type="search" id="bulk-q" placeholder="Filter ${LABEL[kind][1]}: name, tag, hidden…" value="${esc(state.q)}" autocomplete="off">
      <div class="row" style="gap:6px;margin-top:6px"><button class="btn small" data-action="bulk-all">Select all shown</button><button class="btn small" data-action="bulk-none">Clear</button></div></div>`;
    h += `<div class="bulk-bar"><span class="bulk-count">${n} selected</span>
      <button class="btn small" data-action="bulk-edit" ${n ? '' : 'disabled'}>✏️ Edit</button>
      <button class="btn small danger" data-action="bulk-delete" ${n ? '' : 'disabled'}>Delete</button></div>`;
    return h;
  }

  // ---------- selection without re-rendering (keeps scroll position and the filter box focused) ----------
  function syncDom() {
    if (!state) return;
    document.querySelectorAll('.bulk-check').forEach((b) => { const on = state.sel.has(b.dataset.id); b.classList.toggle('on', on); b.textContent = on ? '✓' : ''; b.setAttribute('aria-pressed', on); });
    const n = state.sel.size;
    const cnt = document.querySelector('.bulk-count'); if (cnt) cnt.textContent = `${n} selected`;
    document.querySelectorAll('.bulk-bar .btn').forEach((b) => { b.disabled = !n; });
  }
  function applyFilter() {
    if (!state) return;
    const words = state.q.toLowerCase().split(/\s+/).filter(Boolean);
    document.querySelectorAll('[data-bulk-row]').forEach((el) => {
      const t = el.dataset.bulkText || '';
      el.style.display = words.every((w) => t.includes(w)) ? '' : 'none';
    });
  }
  const shownIds = () => [...document.querySelectorAll('[data-bulk-row]')].filter((el) => el.style.display !== 'none').map((el) => el.dataset.bulkRow);

  // ---------- saving + undo ----------
  async function upsert(kind, list) {
    for (let i = 0; i < list.length; i += 50) {
      const { error } = await sb().from(kind).upsert(list.slice(i, i + 50));
      if (error) throw error;
    }
  }
  const planRow = (r) => ({ id: r.id, data: r.data, visibility: r.visibility, published: r.published, sort: r.sort || 0 });
  const recipeRow = (r) => ({ id: r.id, data: r.data, published: r.published });
  const toRow = (kind, r) => (kind === 'plans' ? planRow(r) : recipeRow(r));
  async function afterChange(kind) {
    if (kind === 'plans' && window.Training && Training.resetPlans) Training.resetPlans();
    if (kind === 'recipes') await Cloud.loadRecipes(true).catch(() => {});
    await Cloud.refreshCoach();
  }

  async function doDelete() {
    const kind = state.kind, list = selectedRows(kind);
    if (!list.length) return;
    let warn = '';
    if (kind === 'plans') {
      const cd = Cloud.coachData() || {}, ids = new Set(list.map((r) => r.id));
      const on = (cd.clients || []).filter((c) => c.program && ids.has(c.program.planId)).map((c) => c.full_name || c.email);
      if (on.length) warn = `\n\n${on.length} client${on.length === 1 ? ' is' : 's are'} following one of these (${on.slice(0, 5).join(', ')}${on.length > 5 ? '…' : ''}). They keep their logged workouts but lose the plan.`;
    }
    if (!confirm(`Delete ${word(kind, list.length)}?${warn}\n\nYou can undo this right after.`)) return;
    try {
      const saved = list.map((r) => toRow(kind, clone(r)));
      let access = [];
      if (kind === 'plans') {
        const r = await sb().from('plan_access').select('plan_id,client_id').in('plan_id', saved.map((x) => x.id));
        access = (r.data || []);
      }
      for (let i = 0; i < saved.length; i += 100) {
        const { error } = await sb().from(kind).delete().in('id', saved.slice(i, i + 100).map((x) => x.id));
        if (error) throw error;
      }
      undo = {
        kind, label: `Deleted ${word(kind, saved.length)}`,
        async restore() {
          await upsert(kind, saved);
          if (access.length) { const r = await sb().from('plan_access').upsert(access, { onConflict: 'plan_id,client_id' }); if (r.error) throw r.error; }
        },
      };
      state = null;
      C.toast(`Deleted ${word(kind, saved.length)}`);
      await afterChange(kind);
    } catch (e) { C.toast('Delete failed: ' + e.message); await afterChange(kind); }
  }

  // apply fn(copy) to each selected row, save them all, keep the old versions for Undo
  async function applyEdit(kind, list, fn, label) {
    const before = list.map((r) => toRow(kind, clone(r)));
    const after = list.map((r) => { const x = toRow(kind, clone(r)); fn(x); return x; });
    const changed = after.filter((x, i) => JSON.stringify(x) !== JSON.stringify(before[i]));
    if (!changed.length) { C.toast('Nothing to change'); return; }
    const ids = new Set(changed.map((x) => x.id));
    await upsert(kind, changed);
    undo = { kind, label: `${label} · ${word(kind, changed.length)}`, restore: () => upsert(kind, before.filter((x) => ids.has(x.id))) };
    C.toast(`Updated ${word(kind, changed.length)}`);
  }

  // ---------- plan edits ----------
  const allDays = (d) => [...(d.days || []), ...((d.schedule || []).flatMap((w) => w.days || []))];
  const hasWork = (day) => (day.blocks || []).some((b) => (b.exercises || []).length) || day.freeform;
  const regionOk = (day, which) => which === 'all' || (day.region || '') === which;
  function parseRange(s) {
    const m = String(s || '').match(/(\d+)\s*(?:[-–to]+\s*(\d+))?/);
    if (!m) return null;
    const a = Number(m[1]), b = m[2] ? Number(m[2]) : a;
    return [Math.min(a, b), Math.max(a, b)];
  }
  function noteBody(text) {
    const body = [];
    let ul = null;
    String(text).split('\n').forEach((line) => {
      const t = line.trim();
      if (!t) { ul = null; return; }
      const li = t.match(/^[-•*]\s+(.*)$/);
      if (li) { if (!ul) { ul = { ul: [] }; body.push(ul); } ul.ul.push(li[1]); return; }
      ul = null;
      body.push({ p: t });
    });
    return body;
  }

  function planEditForm(list) {
    const tagCount = {};
    list.forEach((r) => (r.data.tags || []).forEach((t) => { tagCount[t] = (tagCount[t] || 0) + 1; }));
    const tags = Object.entries(tagCount).sort((a, b) => b[1] - a[1]);
    const regions = [['all', 'Every training day'], ['lower', 'Lower-body days'], ['upper', 'Upper-body days'], ['full', 'Full-body days']];
    const sel = (name, opts) => `<select name="${name}">${opts.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>`;
    const sec = (title, body) => `<details class="bulk-sec"><summary>${title}</summary>${body}</details>`;
    return `<h2>Edit ${word('plans', list.length)}</h2>
      <p class="sub">Open a section and fill it in. Anything left blank stays as it is in each plan. You can undo the whole change afterwards.</p>
      ${sec('Visibility', `<div class="fields-2">${C.field('Clients see it', sel('published', [['', 'No change'], ['true', 'Publish'], ['false', 'Hide']]))}${C.field('Who', sel('visibility', [['', 'No change'], ['all', 'All clients'], ['assigned', 'Selected clients']]))}</div>`)}
      ${sec('Warm-up', `${C.field('What to do', sel('wu_mode', [['', 'No change'], ['set', 'Add this warm-up to days'], ['remove', 'Remove all warm-ups']]))}
        ${C.field('Warm-up name', '<input type="text" name="wu_name" placeholder="e.g. Lower Body Primer">')}
        ${C.field('Note', '<input type="text" name="wu_note" placeholder="Activation, not fatigue…">')}
        ${C.field('Movements (one per line: movement, dose)', '<textarea name="wu_items" rows="4" placeholder="Mini-band lateral walks, 2×15 each way&#10;Glute bridges, 2×20&#10;Warm-up sets of first lift, 2 sets"></textarea>')}
        ${C.field('Put it on', sel('wu_days', regions))}`)}
      ${sec('Day instructions', `${C.field('Add this to every training day', '<textarea name="di_text" rows="3" placeholder="e.g. 5 min easy bike before you start. Log every set."></textarea>')}
        <div class="fields-2">${C.field('Where', sel('di_pos', [['top', 'Before the day\'s own text'], ['bottom', 'After it']]))}${C.field('Which days', sel('di_days', regions))}</div>`)}
      ${sec('Coaching note', `${C.field('Title', '<input type="text" name="cn_title" placeholder="e.g. How to use this program">')}
        ${C.field('Text (start a line with - for a bullet)', '<textarea name="cn_text" rows="4"></textarea>')}
        <div class="fields-2">${C.field('Where', sel('cn_pos', [['bottom', 'Last note'], ['top', 'First note']]))}${C.field('Action', sel('cn_mode', [['set', 'Add, or replace a note with this title'], ['remove', 'Remove the note with this title']]))}</div>`)}
      ${sec('Weekly cardio', `${C.field('What to do', sel('cd_mode', [['', 'No change'], ['set', 'Set this cardio target'], ['remove', 'Remove the cardio target']]))}
        <div class="fields-2">${C.field('Times per week', '<input type="text" name="cd_per" placeholder="3-4">')}${C.field('Minutes', '<input type="text" name="cd_min" placeholder="20-40">')}</div>
        ${C.field('Options (comma separated)', '<input type="text" name="cd_opts" placeholder="StairMaster, Incline walking, Bike">')}
        ${C.field('Note', '<input type="text" name="cd_note">')}`)}
      ${sec('Tags', `${C.field('Add tags (comma separated)', '<input type="text" name="tg_add" placeholder="Strength, Beginner">')}
        ${tags.length ? `<div class="res-head">Remove tags</div><div class="pill-row">${tags.map(([t, n]) => `<label class="pill-check"><input type="checkbox" name="tg_rm" value="${esc(t)}"><span>${esc(t)} · ${n}</span></label>`).join('')}</div>` : ''}`)}
      ${sec('Details', `${C.field('Coach name', '<input type="text" name="coach" placeholder="Leave blank for no change">')}
        <div class="fields-2">${C.field('Load jump, lower body', '<input type="text" name="lj_lower" placeholder="+10 lb">')}${C.field('Load jump, upper body', '<input type="text" name="lj_upper" placeholder="+5 lb">')}</div>`)}`;
  }

  function planEditFn(f) {
    const v = (k) => String(f.get(k) || '').trim();
    const steps = [];
    if (v('published')) steps.push((r) => { r.published = v('published') === 'true'; });
    if (v('visibility')) steps.push((r) => { r.visibility = v('visibility'); });
    if (v('wu_mode') === 'remove') steps.push((r) => { delete r.data.warmups; allDays(r.data).forEach((d) => { delete d.warmup; }); });
    if (v('wu_mode') === 'set') {
      const name = v('wu_name');
      if (!name) throw new Error('Give the warm-up a name');
      const items = v('wu_items').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
        const m = l.match(/^(.*?)\s*[,–—:|]\s+(.*)$/) || l.match(/^(.*?)\s+-\s+(.*)$/);
        return m ? { name: m[1].trim(), dose: m[2].trim() } : { name: l, dose: '' };
      });
      if (!items.length) throw new Error('Add at least one warm-up movement');
      const which = v('wu_days') || 'all', note = v('wu_note');
      steps.push((r) => {
        const d = r.data; d.warmups = d.warmups || {};
        const key = Object.keys(d.warmups).find((k) => (d.warmups[k].name || '').toLowerCase() === name.toLowerCase()) || slug(name) || 'warmup';
        d.warmups[key] = { name, note, items: clone(items) };
        allDays(d).forEach((day) => { if (hasWork(day) && regionOk(day, which)) day.warmup = key; });
      });
    }
    if (v('di_text')) {
      const text = v('di_text'), top = v('di_pos') !== 'bottom', which = v('di_days') || 'all';
      steps.push((r) => allDays(r.data).forEach((day) => {
        if (!hasWork(day) || !regionOk(day, which)) return;
        const cur = (day.instructions || '').trim();
        if (cur.includes(text)) return;
        day.instructions = cur ? (top ? `${text}\n${cur}` : `${cur}\n${text}`) : text;
      }));
    }
    if (v('cn_title')) {
      const title = v('cn_title'), same = (s) => (s.title || '').trim().toLowerCase() === title.toLowerCase();
      if (v('cn_mode') === 'remove') steps.push((r) => { if (r.data.sections) r.data.sections = r.data.sections.filter((s) => !same(s)); });
      else {
        if (!v('cn_text')) throw new Error('Write the coaching note text');
        const body = noteBody(f.get('cn_text')), top = v('cn_pos') === 'top';
        steps.push((r) => {
          const list = r.data.sections = r.data.sections || [];
          const i = list.findIndex(same);
          if (i >= 0) list[i] = { title, body: clone(body) };
          else if (top) list.unshift({ title, body: clone(body) }); else list.push({ title, body: clone(body) });
        });
      }
    }
    if (v('cd_mode') === 'remove') steps.push((r) => { delete r.data.cardio; });
    if (v('cd_mode') === 'set') {
      const per = parseRange(v('cd_per')), min = parseRange(v('cd_min'));
      if (!per || !min) throw new Error('Cardio needs times per week and minutes, e.g. 3-4 and 20-40');
      const opts = splitList(v('cd_opts')), note = v('cd_note');
      steps.push((r) => { r.data.cardio = { perWeek: per, minutes: min, options: opts, note }; });
    }
    const add = splitList(v('tg_add')), rm = f.getAll('tg_rm').map(String);
    if (add.length || rm.length) steps.push((r) => {
      const t = (r.data.tags || []).filter((x) => !rm.includes(x));
      add.forEach((x) => { if (!t.some((y) => y.toLowerCase() === x.toLowerCase())) t.push(x); });
      r.data.tags = t;
    });
    if (v('coach')) steps.push((r) => { r.data.coach = v('coach'); });
    if (v('lj_lower') || v('lj_upper')) steps.push((r) => {
      const p = r.data.progression = r.data.progression || {}; p.loadJumps = p.loadJumps || {};
      if (v('lj_lower')) p.loadJumps.lower = v('lj_lower');
      if (v('lj_upper')) p.loadJumps.upper = v('lj_upper');
    });
    return steps;
  }

  // ---------- recipe edits ----------
  function recipeEditForm(list) {
    const tagCount = {};
    list.forEach((r) => (r.data.tags || []).forEach((t) => { tagCount[t] = (tagCount[t] || 0) + 1; }));
    const known = ['breakfast', 'lunch', 'dinner', 'snack', 'pre-workout', 'post-workout', 'shake', 'meal prep', 'quick'];
    const all = [...new Set([...known, ...Object.keys(tagCount)])];
    return `<h2>Edit ${word('recipes', list.length)}</h2>
      <p class="sub">Anything left blank stays as it is in each recipe. You can undo the whole change afterwards.</p>
      ${C.field('Visible to clients', '<select name="published"><option value="">No change</option><option value="true">Show</option><option value="false">Hide</option></select>')}
      <div class="res-head">Add tags</div><div class="pill-row">${all.map((t) => `<label class="pill-check"><input type="checkbox" name="tg_add" value="${esc(t)}"><span>${esc(t)}</span></label>`).join('')}</div>
      ${C.field('Other tags to add (comma separated)', '<input type="text" name="tg_more">')}
      ${Object.keys(tagCount).length ? `<div class="res-head">Remove tags</div><div class="pill-row">${Object.entries(tagCount).sort((a, b) => b[1] - a[1]).map(([t, n]) => `<label class="pill-check"><input type="checkbox" name="tg_rm" value="${esc(t)}"><span>${esc(t)} · ${n}</span></label>`).join('')}</div>` : ''}
      ${C.field('Prep time (min)', '<input type="number" inputmode="numeric" min="0" name="prep" placeholder="No change">')}
      ${C.field('Source', '<input type="text" name="source" placeholder="No change">')}
      ${C.field('Add to the end of every recipe\'s instructions', '<textarea name="instr" rows="3" placeholder="e.g. Keeps 4 days in the fridge."></textarea>')}`;
  }
  function recipeEditFn(f) {
    const v = (k) => String(f.get(k) || '').trim();
    const steps = [];
    if (v('published')) steps.push((r) => { r.published = v('published') === 'true'; });
    const add = [...f.getAll('tg_add').map(String), ...splitList(v('tg_more'))], rm = f.getAll('tg_rm').map(String);
    if (add.length || rm.length) steps.push((r) => {
      const t = (r.data.tags || []).filter((x) => !rm.includes(x));
      add.forEach((x) => { if (!t.some((y) => y.toLowerCase() === x.toLowerCase())) t.push(x); });
      r.data.tags = t;
    });
    if (v('prep') !== '') steps.push((r) => { r.data.prepMin = Number(v('prep')); });
    if (v('source')) steps.push((r) => { r.data.source = v('source'); });
    if (v('instr')) steps.push((r) => {
      const cur = (r.data.instructions || '').trim(), t = v('instr');
      if (!cur.includes(t)) r.data.instructions = cur ? `${cur}\n${t}` : t;
    });
    return steps;
  }

  function openEdit() {
    const kind = state.kind, list = selectedRows(kind);
    if (!list.length) return;
    C.openModal(kind === 'plans' ? planEditForm(list) : recipeEditForm(list), async (f) => {
      let steps;
      try { steps = kind === 'plans' ? planEditFn(f) : recipeEditFn(f); } catch (e) { C.toast(e.message); return false; }
      if (!steps.length) { C.toast('Nothing filled in'); return false; }
      try {
        await applyEdit(kind, selectedRows(kind), (r) => steps.forEach((s) => s(r)), 'Edited');
        await afterChange(kind);
      } catch (e) { C.toast('Save failed: ' + e.message); await afterChange(kind); }
    }, { saveLabel: `Apply to ${list.length}` });
  }

  window.Bulk = {
    init(ctx) {
      C = ctx;
      Object.assign(ctx.actions, {
        'bulk-start': (el) => { state = { kind: el.dataset.kind, sel: new Set(), q: '' }; C.render(); },
        'bulk-done': () => { state = null; C.render(); },
        'bulk-toggle': (el) => { if (!state) return; const id = el.dataset.id; if (state.sel.has(id)) state.sel.delete(id); else state.sel.add(id); syncDom(); },
        'bulk-all': () => { if (!state) return; shownIds().forEach((id) => state.sel.add(id)); syncDom(); },
        'bulk-none': () => { if (!state) return; state.sel.clear(); syncDom(); },
        'bulk-delete': () => { if (state) doDelete(); },
        'bulk-edit': () => { if (state) openEdit(); },
        'bulk-undo': async () => {
          if (!undo) return;
          const u = undo; undo = null;
          try { await u.restore(); C.toast('Undone'); } catch (e) { C.toast('Undo failed: ' + e.message); undo = u; }
          await afterChange(u.kind);
        },
        'bulk-undo-dismiss': () => { undo = null; C.render(); },
      });
      document.addEventListener('input', (e) => { if (e.target && e.target.id === 'bulk-q' && state) { state.q = e.target.value; applyFilter(); } });
    },
    // called after the coach screen renders, to re-apply the filter to the fresh list
    afterRender() { document.body.classList.toggle('bulk-on', !!state); if (state) applyFilter(); },
    leave() { state = null; document.body.classList.remove('bulk-on'); },
    headButton, tools, check, rowAttrs, active,
  };
})();
