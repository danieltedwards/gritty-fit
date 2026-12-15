/* GRIT coach dashboard, PC layout. On a wide window (1100 px and up) the coach dashboard becomes a
   desktop app: sidebar menu, client list beside the chosen client, an upload hub and tables for
   programs, and nutrition plans side by side. Phones and narrow windows keep the normal layout
   (cloud.js viewCoach). Every button reuses the dashboard's existing actions. */
(function () {
  'use strict';
  let C, drew = false;
  const esc = (s) => C.esc(s);
  const MQ = window.matchMedia ? window.matchMedia('(min-width: 1100px)') : { matches: false };
  const on = () => !!MQ.matches;

  const ico = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICONS = {
    clients: '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6M17 11a3 3 0 1 0 0-6M22 21c0-3-2-5-4-5.5"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
    programs: '<path d="M6 7v10M18 7v10M3 10v4M21 10v4M6 12h12"/>',
    nutrition: '<path d="M7 2v9a3 3 0 0 0 3 3v8M4 2v6a3 3 0 0 0 3 3M10 2v6M17 22V2c-2.5 1-4 4-4 8s1.5 5 4 5"/>',
    invites: '<path d="M4 4h16v16H4z"/><path d="M4 6l8 7 8-7"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1L7 17M17 7l2.1-2.1"/>',
    back: '<path d="M15 18l-6-6 6-6"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
    upload: '<path d="M12 16V4M6 10l6-6 6 6M4 20h16"/>',
  };

  const ui = () => C.ui;
  const sec = () => ui().deskSec || 'clients';
  const nameOf = (c) => c.full_name || c.email;
  const initials = (s) => String(s || '?').replace(/@.*/, '').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
  const relLow = (iso) => { const r = C.relDay(String(iso).slice(0, 10)); return /^(today|yesterday)$/i.test(r) ? r.toLowerCase() : r; };
  const chatUnread = (id) => (window.Chat && Chat.unread(id)) || 0;

  function quiet(c) {
    const t = C.todayISO();
    return !c.last_activity || C.daysBetween(String(c.last_activity).slice(0, 10), t) >= 3;
  }

  // ---------- layout ----------
  function view(cd) {
    drew = true;
    const { clients, invites, plans } = cd;
    const templates = plans.filter((p) => !p.data.forClient);
    const nutN = (window.MealPlans ? MealPlans.list().length : 0) + (cd.recipes || []).length;
    const item = (id, label, count, extra) => `<button class="dk-nav${sec() === id ? ' on' : ''}" data-action="desk-sec" data-sec="${id}"${sec() === id ? ' aria-current="page"' : ''}>${ico(ICONS[id])}<span>${label}</span>${extra || (count ? `<em>${count}</em>` : '')}</button>`;
    const bell = document.querySelector('.bell-badge');
    const bellN = bell && !bell.hidden ? bell.textContent : '';
    const body = { clients: clientsView, calendar: calendarView, programs: programsView, nutrition: nutritionView, invites: invitesView }[sec()] || clientsView;
    return `<div class="dk">
      <nav class="dk-side" aria-label="Coach sections">
        <div class="dk-brand"><span class="dk-logo">G</span><span><b>GRIT</b><small>COACH</small></span></div>
        ${item('clients', 'Clients', clients.length)}
        ${item('calendar', 'Calendar')}
        ${item('programs', 'Programs', templates.length)}
        ${item('nutrition', 'Nutrition', nutN)}
        ${item('invites', 'Invites', invites.length)}
        <div class="dk-grow"></div>
        <button class="dk-nav" data-action="inbox-open">${ico(ICONS.bell)}<span>Notifications</span>${bellN ? `<em class="hot">${esc(bellN)}</em>` : ''}</button>
        <button class="dk-nav" data-action="open-settings">${ico(ICONS.gear)}<span>Settings</span></button>
        <button class="dk-nav dk-out" data-action="goto" data-tab="today">${ico(ICONS.back)}<span>Back to my app</span></button>
      </nav>
      <div class="dk-main">${body(cd)}</div>
    </div>`;
  }
  const head = (title, right) => `<header class="dk-head"><div class="dk-title"><div class="eyebrow gold">Coach dashboard</div><h1>${title}</h1></div>${right || ''}</header>`;
  const card = (title, inner, right) => `<section class="dk-card">${title ? `<div class="dk-card-head"><h2>${title}</h2>${right || ''}</div>` : ''}${inner}</section>`;

  // ---------- clients ----------
  function clientsView(cd) {
    const { clients, plans } = cd;
    const planName = (id) => { const p = plans.find((x) => x.id === id); return p ? p.data.name + (p.data.forClient ? ' ✨' : '') : null; };
    const f = ui().deskFilter || 'all';
    const needs = clients.filter(quiet), unread = clients.filter((c) => c.unread_notes || chatUnread(c.client_id));
    const shown = f === 'quiet' ? needs : f === 'unread' ? unread : clients;
    let sel = clients.find((c) => c.client_id === ui().deskSel) || shown[0] || clients[0];
    const right = `<label class="dk-search">${ico(ICONS.search)}<input type="search" id="dk-q" placeholder="Search clients" autocomplete="off" aria-label="Search clients"></label>
      <button class="btn" data-action="coach-refresh">↻ Refresh</button><button class="btn gold" data-action="coach-invite">+ Invite client</button>`;
    if (!clients.length) return head('Clients', right) + card('', '<div class="empty">No clients yet. Click <strong>Invite client</strong> to send your first invite.</div>');
    const chip = (id, label, n) => `<button class="dk-chip${f === id ? ' on' : ''}" data-action="desk-filter" data-f="${id}">${label} ${n}</button>`;
    const list = shown.map((c) => {
      const n = nameOf(c), un = (c.unread_notes || 0) + chatUnread(c.client_id);
      const pname = c.program && c.program.planId ? planName(c.program.planId) : 'No plan';
      const active = c.last_activity ? relLow(c.last_activity) : 'never';
      return `<button class="dk-client${sel && c.client_id === sel.client_id ? ' on' : ''}" data-action="desk-pick" data-id="${c.client_id}" data-text="${esc((n + ' ' + (c.email || '')).toLowerCase())}">
        <span class="dk-av">${esc(initials(n))}</span>
        <span class="dk-cl-txt"><strong>${esc(n)}</strong><small class="${quiet(c) ? 'bad' : ''}">Active ${esc(active)} · ${esc(pname)}</small></span>
        <span class="dk-cl-num"><b>${c.workouts_7d}/7d</b>${un ? `<em>${un} new</em>` : ''}</span></button>`;
    }).join('') || '<div class="empty" style="padding:18px">Nobody here right now.</div>';
    return head('Clients', right) + `<div class="dk-split">
      <section class="dk-card dk-list"><div class="dk-chips">${chip('all', 'All', clients.length)}${chip('quiet', 'Needs attention', needs.length)}${chip('unread', 'Unread', unread.length)}</div>${list}</section>
      <div class="dk-detail">${sel ? detail(sel, planName) : ''}</div></div>`;
  }

  // Program box: every plan the client is running, each with its own actions
  function programBox(c, a) {
    const cd = Cloud.coachData() || {}, plans = cd.plans || [];
    const list = (Cloud.programsFor && Cloud.programsFor(c.client_id)) || (c.program && c.program.planId ? [c.program] : null);
    if (!list) return '<p class="sub">Loading…</p>';
    if (!list.length) return `<p class="sub">Not following a plan yet.</p><button class="btn small primary" data-action="coach-access" ${a}>Add a plan</button>`;
    return list.map((x) => {
      const p = plans.find((y) => y.id === x.planId);
      const nm = p ? p.data.name : x.planId;
      const b = `${a} data-plan="${esc(x.planId)}" data-pname="${esc(nm)}"`;
      return `<div class="dk-prog"><div class="dk-big-line">${esc(nm)}${p && p.data.forClient ? ' <span class="chip">✨ their version</span>' : ''}</div>
        <div class="sub">Started ${esc(C.prettyDate(x.startDate))}${p && p.data.weeks ? ` · ${p.data.weeks} weeks` : ''}</div>
        <div class="row" style="margin-top:8px;gap:6px;flex-wrap:wrap">
          <button class="btn small" data-action="plan-guide" data-id="${esc(x.planId)}">View</button>
          <button class="btn small" data-action="coach-customize" ${b}>✏️ Customize</button>
          <button class="btn small" data-action="coach-prog-start" ${b}>Start day</button>
          <button class="btn small" data-action="coach-prog-day" ${b}>Edit one day</button>
          <button class="btn small danger" data-action="coach-prog-remove" ${b}>Remove</button></div></div>`;
    }).join('');
  }

  function detail(c, planName) {
    const n = nameOf(c), id = c.client_id, a = `data-id="${id}" data-name="${esc(n)}"`;
    const active = c.last_activity ? relLow(c.last_activity) : 'never';
    const wChange = c.last_weight != null && c.prev_weight != null ? Math.round((c.last_weight - c.prev_weight) * 10) / 10 : null;
    const pid = (c.program && c.program.planId) || '';
    const pname = pid ? planName(pid) : null;
    const prof = c.nutrition && c.nutrition.profile;
    const goal = prof ? ({ cut: 'Cut', maintain: 'Maintain', build: 'Build' })[prof.goal] || '' : '';
    const un = chatUnread(id);
    const stat = (label, val, sub) => `<div class="dk-stat"><span>${label}</span><b>${val}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
    return `<section class="dk-card dk-who">
        <div class="dk-who-top"><span class="dk-av big">${esc(initials(n))}</span>
          <div class="dk-who-name"><h2>${esc(n)}</h2><div class="sub">${c.full_name ? esc(c.email) + ' · ' : ''}active <span class="${quiet(c) ? 'bad' : ''}">${esc(active)}</span>${goal ? ' · ' + esc(goal) : ''}${prof && prof.flagged ? ' · ⚠️ check nutrition' : ''}</div></div>
          <button class="btn primary" data-action="coach-view" ${a}>Open their app</button>
          <button class="btn" data-action="chat-with" ${a}>Chat${un ? ` (${un})` : ''}</button></div>
        <div class="dk-stats">${stat('Workouts · 7d', c.workouts_7d)}${stat('Food logged', `${c.food_days_7d}<i>/7</i>`)}${stat('Journal', `${c.journal_days_7d}<i>/7</i>`)}
          ${stat('Weight', c.last_weight != null ? Number(c.last_weight) : '—', wChange != null ? `${wChange > 0 ? '+' : ''}${wChange} / wk` : '')}</div>
        <div class="dk-acts">
          <button class="btn" data-action="coach-send-workout" ${a}>🏋️ Send workout</button>
          <button class="btn" data-action="coach-targets" ${a}>🍽 Nutrition</button>
          <button class="btn" data-action="coach-access" ${a}>Plans</button>
          <button class="btn" data-action="coach-customize" ${a} data-plan="${esc(pid)}">Customize plan</button>
          <button class="btn" data-action="coach-note" ${a}>Note</button>
          <span class="dk-grow"></span>
          <button class="btn danger" data-action="coach-remove" ${a}>Remove client</button></div>
      </section>
      <div class="dk-grid2">
        ${card('Program', programBox(c, a), `<button class="btn small gold" data-action="coach-access" ${a}>+ Add plan</button>`)}
        ${card('Nutrition', `${goal ? `<div class="dk-big-line">${esc(goal)}</div>` : '<p class="sub">No nutrition profile yet.</p>'}${prof && prof.flagged ? '<p class="bad" style="margin:6px 0 0">Flagged for a check.</p>' : ''}
          <button class="btn small" data-action="coach-targets" ${a} style="margin-top:12px">Set targets &amp; method</button>`)}
        ${card('Activity', `<div class="dk-chips flat">${[c.shared_photos ? `📷 ${c.shared_photos} shared photos` : '📷 No shared photos', c.unread_notes ? `💬 ${c.unread_notes} unread notes` : '💬 Notes read'].map((t) => `<span class="chip">${t}</span>`).join('')}</div>`)}
        ${card('Calendar', '<p class="sub">See and adjust everyone\'s planned and logged workouts day by day.</p><button class="btn small" data-action="desk-sec" data-sec="calendar">Open calendar</button>')}
      </div>`;
  }

  // ---------- calendar ----------
  function calendarView() {
    return head('Calendar', '<button class="btn" data-action="coach-refresh">↻ Refresh</button>') + `<div class="dk-cal">${window.CoachCal ? CoachCal.card() : ''}</div>`;
  }

  // ---------- programs ----------
  function programsView(cd) {
    const { plans, clients, builtin } = cd;
    const B = window.Bulk;
    const templates = plans.filter((p) => !p.data.forClient), custom = plans.filter((p) => p.data.forClient);
    const clientName = (id) => { const c = clients.find((x) => x.client_id === id); return c ? nameOf(c) : 'former client'; };
    const users = (id) => clients.filter((c) => c.program && c.program.planId === id).length;
    const tab = ui().deskPlanTab || 'library';
    const right = `<button class="btn" data-action="coach-plan-file">Upload files</button><button class="btn gold" data-action="coach-plan-new">+ New program</button>`;
    const drop = `<section class="dk-drop" id="dk-drop" data-action="coach-plan-file" tabindex="0" role="button" aria-label="Upload program files">
        <span class="dk-drop-ico">${ico(ICONS.upload)}</span>
        <div><h2>Drop program files here</h2><p>PDF, Word, Excel, CSV, photos or GRIT JSON. Drop several at once: AI turns each one into a draft program you review before clients see it. Recipe JSON files go to your recipe library.</p>
        <span class="btn primary small" aria-hidden="true">Choose files…</span></div></section>`;
    const imports = window.Import ? Import.card() : '';
    const tabBtn = (id, label) => `<button class="dk-tab${tab === id ? ' on' : ''}" data-action="desk-plan-tab" data-t="${id}">${label}</button>`;
    let table;
    if (tab === 'versions') {
      table = custom.length ? `<table class="dk-table"><thead><tr><th>Name</th><th>For</th><th>Based on</th><th class="r">Actions</th></tr></thead><tbody>${custom.map((p) => `<tr>
        <td><strong>${esc(p.data.name)}</strong></td><td>${esc(clientName(p.data.forClient))}</td>
        <td class="muted">${esc(p.data.basedOn ? (plans.find((x) => x.id === p.data.basedOn) || { data: { name: p.data.basedOn } }).data.name : '—')}</td>
        <td class="r nw"><button class="btn small" data-action="plan-guide" data-id="${esc(p.id)}">View</button> <button class="btn small" data-action="coach-plan-edit" data-id="${esc(p.id)}">✏️ Edit</button></td></tr>`).join('')}</tbody></table>`
        : '<p class="sub dk-pad">No client versions yet. Use <strong>Customize plan</strong> on a client to make one.</p>';
    } else if (tab === 'ready') {
      const notUp = builtin.filter((b) => !plans.some((p) => p.id === b.id));
      table = notUp.length ? `<table class="dk-table"><thead><tr><th>Name</th><th>Phase</th><th class="r"></th></tr></thead><tbody>${notUp.map((b) => `<tr><td><strong>${esc(b.name)}</strong></td><td class="muted">${esc(b.phase || '')}</td>
        <td class="r"><button class="btn small primary" data-action="coach-plan-upload" data-file="${esc(b.file)}">Add to library</button></td></tr>`).join('')}</tbody></table>`
        : '<p class="sub dk-pad">Every built-in program is already in your library.</p>';
    } else {
      const bulk = B && B.active('plans');
      table = (B && templates.length ? `<div class="dk-pad-x">${B.tools('plans')}</div>` : '') + (templates.length ? `<table class="dk-table"><thead><tr>${bulk ? '<th></th>' : ''}<th>Name</th><th>Phase</th><th>Length</th><th>Who sees it</th><th>Clients on it</th><th>Status</th><th class="r">Actions</th></tr></thead><tbody>${templates.map((p) => `<tr${B ? B.rowAttrs('plans', p) : ''}>
        ${bulk ? `<td>${B.check('plans', p.id)}</td>` : ''}
        <td><strong>${esc(p.data.name)}</strong>${(p.data.tags || []).includes('Imported') ? '<div class="sub">Imported</div>' : ''}</td>
        <td class="muted">${esc(p.data.phase || '—')}</td>
        <td class="muted nw">${p.data.weeks || '?'} wks · ${(p.data.days || []).length} days${p.data.schedule ? ' · week by week' : ''}</td>
        <td><span class="dk-seg"><button class="${p.visibility === 'all' ? 'on' : ''}" data-action="coach-plan-set" data-id="${esc(p.id)}" data-field="visibility" data-value="all">All clients</button><button class="${p.visibility === 'assigned' ? 'on' : ''}" data-action="coach-plan-set" data-id="${esc(p.id)}" data-field="visibility" data-value="assigned">Selected</button></span></td>
        <td>${users(p.id)}</td>
        <td><button class="dk-status ${p.published ? 'good' : 'bad'}" data-action="coach-plan-set" data-id="${esc(p.id)}" data-field="published" data-value="${!p.published}" title="${p.published ? 'Click to hide from clients' : 'Click to publish'}">${p.published ? 'Published' : 'Hidden'}</button></td>
        <td class="r nw"><button class="btn small" data-action="plan-guide" data-id="${esc(p.id)}">View</button> <button class="btn small" data-action="coach-plan-edit" data-id="${esc(p.id)}">✏️ Edit</button></td></tr>`).join('')}</tbody></table>`
        : '<p class="sub dk-pad">Your library is empty. Drop program files above, or add a built-in program under <strong>Ready to add</strong>.</p>');
    }
    const builtinN = builtin.filter((b) => !plans.some((p) => p.id === b.id)).length;
    return head('Programs', right) + `<div class="dk-split even">${drop}${imports || card('Import queue', '<p class="sub">Files you upload show here while AI converts them, then wait for your review.</p>')}</div>
      <section class="dk-card dk-flush"><div class="dk-tabs">${tabBtn('library', `Library · ${templates.length}`)}${tabBtn('versions', `Client versions · ${custom.length}`)}${builtinN ? tabBtn('ready', `Ready to add · ${builtinN}`) : ''}
        <span class="dk-grow"></span>${tab === 'library' && B && templates.length ? B.headButton('plans') : ''}</div><div class="dk-scroll">${table}</div></section>`;
  }

  // ---------- nutrition ----------
  function nutritionView(cd) {
    return head('Nutrition') + `<div class="dk-split even top">${window.MealPlans ? `<div>${MealPlans.section()}</div>` : ''}${window.Recipes ? `<div>${Recipes.section(cd.recipes)}</div>` : ''}</div>`;
  }

  // ---------- invites ----------
  function invitesView(cd) {
    const { invites } = cd;
    return head('Invites', '<button class="btn gold" data-action="coach-invite">+ Invite client</button>') + `<section class="dk-card dk-flush">${invites.length ? `<table class="dk-table"><thead><tr><th>Name</th><th>Code</th><th>Created</th><th class="r">Actions</th></tr></thead><tbody>${invites.map((i) => `<tr>
      <td><strong>${esc(i.label || 'Unnamed')}</strong></td><td class="mono">${esc(i.code)}</td><td class="muted">${esc(C.relDay(i.created_at.slice(0, 10)))}</td>
      <td class="r nw"><button class="btn small" data-action="coach-show-invite" data-code="${esc(i.code)}" data-label="${esc(i.label || '')}">Share</button> <button class="btn small danger" data-action="coach-del-invite" data-code="${esc(i.code)}">Delete</button></td></tr>`).join('')}</tbody></table>`
      : '<p class="sub dk-pad">No open invites. Click <strong>Invite client</strong> to make one.</p>'}</section>`;
  }

  // ---------- behaviour ----------
  const actions = {
    'desk-sec': (el) => { ui().deskSec = el.dataset.sec; if (window.Bulk) Bulk.leave(); C.render(); window.scrollTo(0, 0); },
    'desk-pick': (el) => { ui().deskSel = el.dataset.id; C.render(); },
    'desk-filter': (el) => { ui().deskFilter = el.dataset.f; C.render(); },
    'desk-plan-tab': (el) => { ui().deskPlanTab = el.dataset.t; if (window.Bulk) Bulk.leave(); C.render(); },
  };
  let q = '';
  function afterRender(tab) {
    const live = tab === 'coach' && drew;
    drew = false;
    document.body.classList.toggle('desk-coach', live);
    if (!live) return;
    const inp = document.getElementById('dk-q');
    if (inp) {
      inp.value = q;
      const filter = () => { q = inp.value; const s = q.trim().toLowerCase(); document.querySelectorAll('.dk-client').forEach((b) => { b.hidden = !!s && !b.dataset.text.includes(s); }); };
      inp.addEventListener('input', filter); filter();
    }
    const drop = document.getElementById('dk-drop');
    if (drop) {
      drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); drop.click(); } });
      ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
      ['dragleave', 'dragend'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
      drop.addEventListener('drop', (e) => {
        e.preventDefault(); drop.classList.remove('over');
        const files = [...((e.dataTransfer && e.dataTransfer.files) || [])];
        if (files.length && window.Cloud) Cloud.uploadFiles(files);
      });
    }
  }

  window.Desk = {
    init(ctx) {
      C = ctx; Object.assign(ctx.actions, actions);
      const flip = () => { if (C.ui.tab === 'coach') C.render(); else document.body.classList.remove('desk-coach'); };
      if (MQ.addEventListener) MQ.addEventListener('change', flip); else if (MQ.addListener) MQ.addListener(flip);
    },
    on, view, afterRender,
  };
})();
