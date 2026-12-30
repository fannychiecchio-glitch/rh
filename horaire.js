/* =====================================================================
   Espace équipe Marius & Fanny — Horaire de la vente (Laval et Berri)
   Quarts de travail, publication de la semaine, non-disponibilités,
   quarts à remplacer et discussion d'équipe.
   Ce fichier s'ajoute à app.js (mêmes outils : st, sb, q, modal, toast…).
   ===================================================================== */
'use strict';
const TEAMS = ['Laval', 'Montréal'];
const TEAM_LABEL = { Laval: 'Laval', 'Montréal': 'Berri' };
const WD = ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'];
const schedTeamOf = e => e && TEAMS.includes(e.magasin) ? e.magasin : null;
const addDays = (d, n) => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + n); return iso(x); };
const weekOf = d => { const x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() - x.getDay()); return iso(x); };
const weekDays = w => [0, 1, 2, 3, 4, 5, 6].map(i => addDays(w, i));
const hm = t => { const [h, m] = String(t || '').split(':'); return `${Number(h)} h${m && m !== '00' ? ' ' + m : ''}`; };
const mins = t => { const [h, m] = String(t || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
const shiftH = s => Math.max(0, mins(s.end_t) - mins(s.start_t) - (s.pause_min || 0)) / 60;
const hfmt = n => (Math.round(n * 100) / 100).toLocaleString('fr-CA') + ' h';
const dayShort = d => { const x = new Date(d + 'T12:00:00'); return `${WD[x.getDay()]} ${x.getDate()}`; };
const dayLong = d => new Date(d + 'T12:00:00').toLocaleDateString('fr-CA', { weekday: 'long', day: 'numeric', month: 'long' });
const weekLabel = w => { const e = addDays(w, 6); return `${fs(w)} au ${fd(e)}`; };
const unLabel = u => u.all_day ? 'toute la journée' : `${hm(u.start_t)} à ${hm(u.end_t)}`;
const overlap = (a1, a2, b1, b2) => a1 < b2 && a2 > b1;
function sched() { if (!st.sched) st.sched = { team: 'Laval', week: weekOf(TODAY) }; return st.sched; }

/* ---------- Chargement ---------- */
async function schedLoad(p) {
  const S = sched();
  if (st.role === 'admin') {
    const { count } = await sb.from('unavails').select('id', { count: 'exact', head: true }).eq('status', 'en attente');
    st.badges = { ...(st.badges || {}), sched: count || 0 };
    if (p === 'sched') {
      const days = weekDays(S.week), end = days[6];
      const [emps, shifts, wk, dirty, uns, pend, offers] = await Promise.all([
        q(sb.from('employees').select('id,first_name,last_name,poste,magasin,active').order('first_name')),
        q(sb.from('shifts').select('*').eq('team', S.team).gte('day', S.week).lte('day', end).order('start_t')),
        q(sb.from('sched_weeks').select('*').eq('team', S.team).eq('week_start', S.week)),
        q(sb.from('sched_dirty').select('employee_id').eq('team', S.team).eq('week_start', S.week)),
        q(sb.from('unavails').select('*').in('status', ['en attente', 'acceptée']).gte('day', S.week).lte('day', end)),
        q(sb.from('unavails').select('*').eq('status', 'en attente').gte('day', TODAY).order('day')),
        q(sb.from('shift_offers').select('*').eq('team', S.team).eq('status', 'ouvert').gte('day', TODAY).order('day')),
      ]);
      Object.assign(st.data, { sEmps: emps, sShifts: shifts, sWeek: wk[0] || null, sDirty: dirty, sUns: uns, sPend: pend, sOffers: offers });
    }
    if (p === 'team') {
      const [emps, msgs] = await Promise.all([q(sb.from('employees').select('id,first_name,last_name,magasin,active')), q(sb.from('team_msgs').select('*').eq('team', S.team).order('created_at', { ascending: false }).limit(200))]);
      Object.assign(st.data, { sEmps: emps, tMsgs: msgs.reverse() });
      try { localStorage.setItem('mf_team_read_' + S.team, new Date().toISOString()); } catch (x) {}
    }
    return;
  }
  // Employé
  const team = schedTeamOf(st.me); if (!team) return;
  const me = st.me.id;
  const [mine, offers, myUns, rd, last] = await Promise.all([
    q(sb.from('shifts').select('*').eq('employee_id', me).gte('day', TODAY).order('day').order('start_t')),
    q(sb.from('shift_offers').select('*').eq('status', 'ouvert').gte('day', TODAY).order('day')),
    q(sb.from('unavails').select('*').eq('employee_id', me).order('day', { ascending: false }).limit(60)),
    q(sb.from('team_reads').select('last_read').eq('employee_id', me)),
    q(sb.from('team_msgs').select('created_at,from_emp').order('created_at', { ascending: false }).limit(50)),
  ]);
  const lr = rd[0]?.last_read || '1970-01-01';
  Object.assign(st.data, { myShifts: mine, sOffers: offers, myUns, tUnread: last.filter(m => m.created_at > lr && m.from_emp !== me).length });
  if (p === 'msched' || p === 'mteam') st.data.tMembers = await q(sb.rpc('team_members'));
  if (p === 'msched') {
    const end = addDays(S.week, 6);
    const [ws, wk] = await Promise.all([q(sb.from('shifts').select('*').gte('day', S.week).lte('day', end).order('start_t')), q(sb.from('sched_weeks').select('*').eq('week_start', S.week))]);
    Object.assign(st.data, { sShifts: ws, sWeek: wk[0] || null });
    if (myUns.some(u => !u.seen && ['acceptée', 'refusée'].includes(u.status))) sb.rpc('seen_unavails').then(() => {});
  }
  if (p === 'mteam') {
    st.data.tMsgs = (await q(sb.from('team_msgs').select('*').order('created_at', { ascending: false }).limit(200))).reverse();
    st.data.tUnread = 0; sb.rpc('team_read').then(() => {});
  }
  if (p === 'mteam') chatPoll();
}
// Pastilles du menu employé
function schedBadges() {
  const d = st.data, me = st.me?.id;
  const takeable = (d.sOffers || []).filter(o => o.from_emp !== me && canTake(o)).length;
  const answers = (d.myUns || []).filter(u => !u.seen && ['acceptée', 'refusée'].includes(u.status)).length;
  return { msched: takeable + answers, mteam: d.tUnread || 0 };
}
function canTake(o) { return !(st.data.myShifts || []).some(s => s.day === o.day && overlap(s.start_t, s.end_t, o.start_t, o.end_t)) && !(st.data.myUns || []).some(u => u.day === o.day && u.status === 'acceptée' && (u.all_day || overlap(u.start_t, u.end_t, o.start_t, o.end_t))); }

/* ---------- Administratrice : grille de la semaine ---------- */
function teamSwitch(fn) { const S = sched(); return `<div class="row seg">${TEAMS.map(t => `<button class="btn sm ${S.team === t ? 'primary' : ''}" onclick="App.${fn}('${t}')">${TEAM_LABEL[t]}</button>`).join('')}</div>`; }
function weekNav() { const S = sched(); return `<div class="row weeknav"><button class="btn sm" onclick="App.schedWeek(-7)" aria-label="Semaine précédente">‹</button><b class="wk">Semaine du ${weekLabel(S.week)}</b><button class="btn sm" onclick="App.schedWeek(7)" aria-label="Semaine suivante">›</button>${S.week !== weekOf(TODAY) ? `<button class="btn sm ghost" onclick="App.schedWeek(0)">Cette semaine</button>` : ''}</div>`; }

function schedAdminView() {
  const S = sched(), d = st.data, days = weekDays(S.week);
  const shifts = d.sShifts || [], uns = d.sUns || [], offers = d.sOffers || [];
  const empOf = id => (d.sEmps || []).find(e => e.id === id);
  const rows = (d.sEmps || []).filter(e => (e.active && e.magasin === S.team) || shifts.some(s => s.employee_id === e.id));
  const pend = (d.sPend || []).filter(u => empOf(u.employee_id)?.magasin === S.team);
  const nDirty = (d.sDirty || []).length;
  const status = !d.sWeek ? `<span class="pill p-warn">Brouillon : les employés ne la voient pas encore</span>` : nDirty ? `<span class="pill p-warn">${nDirty} employé${nDirty > 1 ? 's' : ''} pas encore avisé${nDirty > 1 ? 's' : ''} des changements</span>` : `<span class="pill p-ok">Publiée le ${fdt(d.sWeek.published_at)}</span>`;
  const pubBtn = !d.sWeek ? `<button class="btn primary" onclick="App.publishForm()" ${shifts.length ? '' : 'disabled'}>Publier et envoyer l’horaire</button>` : nDirty ? `<button class="btn primary" onclick="App.publishForm()">Envoyer les changements</button>` : '';
  const cell = (e, day) => {
    const u = uns.filter(x => x.employee_id === e.id && x.day === day);
    const s = shifts.filter(x => x.employee_id === e.id && x.day === day);
    return `<td class="sc${day === TODAY ? ' today' : ''}">${u.map(x => `<div class="un${x.status === 'en attente' ? ' pend' : ''}" title="${esc(x.reason)}">${x.status === 'en attente' ? 'Demande : ' : ''}Non dispo<small>${unLabel(x)}</small></div>`).join('')}
      ${s.map(x => { const o = offers.find(z => z.shift_id === x.id); return `<button class="sh${o ? ' off' : ''}" onclick="App.shiftForm('${x.id}')">${hm(x.start_t)} – ${hm(x.end_t)}${o ? '<small>À remplacer</small>' : x.note ? `<small>${esc(x.note)}</small>` : ''}</button>`; }).join('')}
      <button class="add" onclick="App.shiftForm('', '${e.id}', '${day}')" aria-label="Ajouter un quart à ${esc(e.first_name)} le ${dayLong(day)}">+</button></td>`;
  };
  const dayTot = day => shifts.filter(s => s.day === day).reduce((a, s) => a + shiftH(s), 0);
  return `<div class="spread"><div><p class="eyebrow">Horaire</p><h1>Horaire de la vente</h1></div>${teamSwitch('schedTeam')}</div>
  ${pend.length ? `<section class="section"><h2>Demandes de non-disponibilité <span class="count">${pend.length}</span></h2><div class="list">${pend.map(u => { const e = empOf(u.employee_id); return `<div class="item"><div class="grow"><b>${esc(fullname(e))}</b><span class="small">${dayLong(u.day)} · ${unLabel(u)}</span>${u.reason ? `<span class="small muted">« ${esc(u.reason)} »</span>` : ''}</div><div class="row"><button class="btn sm ok" onclick="App.unavailDecide('${u.id}', true)">Accepter</button><button class="btn sm ghost crit" onclick="App.unavailRefuseForm('${u.id}')">Refuser</button></div></div>`; }).join('')}</div></section>` : ''}
  ${offers.length ? `<section class="section"><h2>Quarts à remplacer</h2><div class="list">${offers.map(o => { const e = empOf(o.from_emp); return `<div class="item"><div class="grow"><b>${esc(fullname(e))}</b><span class="small">${dayLong(o.day)} · ${hm(o.start_t)} à ${hm(o.end_t)}</span>${o.reason ? `<span class="small muted">« ${esc(o.reason)} »</span>` : ''}</div><span class="small muted">Offert aux collègues le ${fdt(o.created_at)}</span><button class="btn sm ghost" onclick="App.offerCancel('${o.id}')">Retirer l’offre</button></div>`; }).join('')}</div><p class="small muted">Personne ne l’a encore pris. Tu peux aussi l’attribuer toi-même : clique sur le quart dans la grille et change l’employé.</p></section>` : ''}
  <div class="spread schedbar">${weekNav()}<div class="row">${status}</div></div>
  <div class="row schedact">${pubBtn}<button class="btn" onclick="App.copyWeekForm()">Copier la semaine précédente</button></div>
  ${rows.length ? `<div class="tablewrap"><table class="sched"><thead><tr><th class="name">Employé</th>${days.map(day => `<th class="${day === TODAY ? 'today' : ''}">${dayShort(day)}</th>`).join('')}<th class="r">Total</th></tr></thead>
  <tbody>${rows.map(e => { const tot = shifts.filter(s => s.employee_id === e.id).reduce((a, s) => a + shiftH(s), 0); return `<tr><th class="name">${esc(e.first_name)} ${esc(e.last_name.slice(0, 1))}.<small>${esc(e.poste || '')}</small></th>${days.map(day => cell(e, day)).join('')}<td class="r num tot">${tot ? hfmt(tot) : '—'}</td></tr>`; }).join('')}</tbody>
  <tfoot><tr><th class="name">Total</th>${days.map(day => `<td class="num">${dayTot(day) ? hfmt(dayTot(day)) : ''}</td>`).join('')}<td class="r num">${hfmt(shifts.reduce((a, s) => a + shiftH(s), 0))}</td></tr></tfoot></table></div>
  <p class="small muted">Clique sur « + » pour ajouter un quart, ou sur un quart pour le modifier. Les employés reçoivent leur horaire quand tu publies la semaine.</p>` : `<div class="list"><p class="empty">Aucun employé actif à ${TEAM_LABEL[S.team]}. Le magasin de l’employé (Laval ou Montréal) décide dans quel horaire il apparaît.</p></div>`}`;
}

/* ---------- Discussion d'équipe (administratrice et employés) ---------- */
function teamChatView() {
  const admin = st.role === 'admin', S = sched(), d = st.data, me = st.me?.id;
  const team = admin ? S.team : schedTeamOf(st.me);
  const names = admin ? (d.sEmps || []) : (d.tMembers || []);
  const who = m => m.from_admin ? 'Direction' : (() => { const e = names.find(x => x.id === m.from_emp); return e ? `${e.first_name} ${e.last_name.slice(0, 1)}.` : 'Ancien employé'; })();
  const mine = m => admin ? m.from_admin : m.from_emp === me;
  const msgs = d.tMsgs || [];
  return `<div class="spread"><div><p class="eyebrow">Horaire</p><h1>Discussion d’équipe</h1><p class="muted">${admin ? `Les messages sont vus par tous les employés de ${TEAM_LABEL[team]}.` : `Toute l’équipe de ${TEAM_LABEL[team]} et la direction voient ces messages. Pratique pour trouver un remplacement.`}</p></div>${admin ? teamSwitch('chatTeam') : ''}</div>
  <div class="panel stack"><div class="thread" id="chat">${msgs.length ? msgs.map(m => `<div class="bub${mine(m) ? ' me' : ''}${m.from_admin ? ' dir' : ''}"><span class="small muted">${esc(who(m))} · ${fdt(m.created_at)}${(admin || mine(m)) ? ` · <button class="linkbtn" onclick="App.chatDelete('${m.id}')">retirer</button>` : ''}</span><div class="bubtxt">${esc(m.body)}</div></div>`).join('') : '<p class="empty">Aucun message pour le moment.</p>'}</div>
  <form class="stack" onsubmit="App.chatSend(event)"><textarea aria-label="Message" id="chat-in" name="body" rows="2" maxlength="2000" required placeholder="Écris un message à l’équipe…" oninput="st.chatDraft=this.value">${esc(st.chatDraft || '')}</textarea>
  <div class="spread">${admin ? `<label class="check"><input type="checkbox" name="mail"> Aviser toute l’équipe par courriel</label>` : '<span></span>'}<button class="btn primary">Envoyer</button></div></form></div>`;
}
// Nouveaux messages : vérifie toutes les 20 secondes tant que la discussion est ouverte
function chatPoll() {
  clearInterval(chatPoll.t);
  chatPoll.t = setInterval(async () => {
    if (!['team', 'mteam'].includes(st.view.page) || document.hidden || $('#modal:not([hidden])')) { if (!['team', 'mteam'].includes(st.view.page)) clearInterval(chatPoll.t); return; }
    let qq = sb.from('team_msgs').select('*').order('created_at', { ascending: false }).limit(200);
    if (st.role === 'admin') qq = qq.eq('team', sched().team);
    const { data } = await qq; if (!data) return;
    const msgs = data.reverse(), old = st.data.tMsgs || [];
    if (msgs.length === old.length && msgs[msgs.length - 1]?.id === old[old.length - 1]?.id) return;
    st.data.tMsgs = msgs; const focused = document.activeElement?.id === 'chat-in'; render(); chatScroll(); if (focused) $('#chat-in')?.focus();
    if (st.role !== 'admin') sb.rpc('team_read').then(() => {});
  }, 20000);
}
function chatScroll() { const c = $('#chat'); if (c) c.scrollTop = c.scrollHeight; }

/* ---------- Employé : mon horaire ---------- */
function myScheduleView() {
  const d = st.data, me = st.me.id, S = sched();
  const offers = d.sOffers || [], names = d.tMembers || [];
  const nm = id => { const e = names.find(x => x.id === id); return e ? `${e.first_name} ${e.last_name.slice(0, 1)}.` : 'Une collègue'; };
  const others = offers.filter(o => o.from_emp !== me);
  const mine = d.myShifts || [];
  const uns = (d.myUns || []).filter(u => u.status !== 'annulée' && u.day >= addDays(TODAY, -30));
  const days = weekDays(S.week), ws = d.sShifts || [];
  const people = [...names]; ws.forEach(s => { if (!people.some(p => p.id === s.employee_id)) people.push({ id: s.employee_id, first_name: 'Ancien', last_name: 'employé' }); });
  return `<div class="spread"><div><p class="eyebrow">Horaire</p><h1>Mon horaire</h1></div><button class="btn primary" onclick="App.unavailForm()">Je ne suis pas disponible</button></div>
  ${others.length ? `<section class="section"><h2>Quarts à remplacer</h2><div class="list">${others.map(o => { const ok = canTake(o); return `<div class="item"><div class="grow"><b>${dayLong(o.day)} · ${hm(o.start_t)} à ${hm(o.end_t)}</b><span class="small muted">Quart de ${esc(nm(o.from_emp))}${o.reason ? ` · « ${esc(o.reason)} »` : ''}</span></div>${ok ? `<button class="btn sm primary" onclick="App.takeForm('${o.id}')">Je le prends</button>` : '<span class="small muted">Tu travailles ou tu n’es pas disponible à ce moment-là</span>'}</div>`; }).join('')}</div></section>` : ''}
  <section class="section"><h2>Mes prochains quarts</h2>${mine.length ? `<div class="list">${mine.map(s => { const o = offers.find(z => z.shift_id === s.id); return `<div class="item"><div class="grow"><b>${dayLong(s.day)}</b><span class="small">${hm(s.start_t)} à ${hm(s.end_t)} · ${hfmt(shiftH(s))}${s.pause_min ? ` (pause de ${s.pause_min} min)` : ''}${s.note ? ` · ${esc(s.note)}` : ''}</span></div>${o ? `<span class="pill p-warn">Offert aux collègues</span><button class="btn sm ghost" onclick="App.offerCancel('${o.id}')">Je peux finalement y aller</button>` : `<button class="btn sm" onclick="App.offerForm('${s.id}')">Je ne peux pas y aller</button>`}</div>`; }).join('')}</div>` : '<div class="list"><p class="empty">Aucun quart publié pour le moment.</p></div>'}</section>
  <section class="section"><div class="spread"><h2>Horaire de l’équipe</h2>${weekNav()}</div>
  ${d.sWeek ? `<div class="tablewrap"><table class="sched ro"><thead><tr><th class="name">Employé</th>${days.map(day => `<th class="${day === TODAY ? 'today' : ''}">${dayShort(day)}</th>`).join('')}</tr></thead><tbody>${people.filter(p => ws.some(s => s.employee_id === p.id)).map(p => `<tr class="${p.id === me ? 'meRow' : ''}"><th class="name">${esc(p.first_name)} ${esc(String(p.last_name).slice(0, 1))}.</th>${days.map(day => `<td class="sc${day === TODAY ? ' today' : ''}">${ws.filter(s => s.employee_id === p.id && s.day === day).map(s => `<div class="sh">${hm(s.start_t)} – ${hm(s.end_t)}</div>`).join('')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : `<div class="list"><p class="empty">L’horaire de cette semaine n’est pas encore publié.</p></div>`}</section>
  <section class="section"><h2>Mes non-disponibilités</h2>${uns.length ? `<div class="list">${uns.map(u => `<div class="item"><div class="grow"><b>${dayLong(u.day)}</b><span class="small">${unLabel(u)}${u.reason ? ` · ${esc(u.reason)}` : ''}</span>${u.admin_msg ? `<span class="small muted">Direction : ${esc(u.admin_msg)}</span>` : ''}</div>${pill(u.status)}${u.status === 'en attente' ? `<button class="btn sm ghost" onclick="App.unavailCancel('${u.id}')">Annuler</button>` : ''}</div>`).join('')}</div>` : '<div class="list"><p class="empty">Aucune demande.</p></div>'}
  <p class="small muted">Demande-les au moins 2 semaines d’avance, avant que l’horaire soit fait.</p></section>`;
}

/* ---------- Actions ---------- */
Object.assign(App, {
  async schedTeam(t) { sched().team = t; await loadPage(); },
  async chatTeam(t) { sched().team = t; st.chatDraft = ''; await loadPage(); chatScroll(); },
  async schedWeek(n) { const S = sched(); S.week = n ? addDays(S.week, n) : weekOf(TODAY); await loadPage(); },

  shiftForm(id, empId, day) {
    const S = sched(), d = st.data, s = id ? d.sShifts.find(x => x.id === id) : null;
    const emps = (d.sEmps || []).filter(e => (e.active && e.magasin === S.team) || e.id === s?.employee_id);
    const last = st.lastShift || { start_t: '09:00', end_t: '17:00', pause_min: 0 };
    const v = s || { employee_id: empId, day, ...last, note: '' };
    const offer = s && (d.sOffers || []).find(o => o.shift_id === s.id);
    modal(s ? 'Modifier le quart' : 'Ajouter un quart', `<form class="stack" onsubmit="App.shiftSave(event,'${id || ''}')" oninput="App.shiftCheck(this)">
    <div class="two"><label>Employé<select name="employee_id" required>${emps.map(e => `<option value="${e.id}" ${e.id === v.employee_id ? 'selected' : ''}>${esc(fullname(e))}</option>`).join('')}</select></label>
    <label>Date<input type="date" name="day" required value="${v.day}"></label>
    <label>Début<input type="time" name="start_t" required step="900" value="${String(v.start_t).slice(0, 5)}"></label>
    <label>Fin<input type="time" name="end_t" required step="900" value="${String(v.end_t).slice(0, 5)}"></label>
    <label>Pause non payée<select name="pause_min">${[0, 15, 30, 45, 60].map(m => `<option value="${m}" ${Number(v.pause_min) === m ? 'selected' : ''}>${m ? m + ' min' : 'Aucune'}</option>`).join('')}</select></label>
    <label>Note (facultatif)<input name="note" maxlength="300" value="${esc(v.note)}" placeholder="Ex. ouverture, caisse 2"></label></div>
    ${offer ? `<p class="small"><span class="pill p-warn">À remplacer</span> L’employé a offert ce quart à ses collègues. Si tu choisis un autre employé, l’offre sera retirée.</p>` : ''}
    <p id="sh-warn" class="small warnline" hidden></p><p id="sh-err" class="err" hidden></p>
    <div class="row"><button class="btn primary">Enregistrer</button>${s ? `<button type="button" class="btn ghost crit" onclick="App.shiftDelete('${s.id}')">Supprimer le quart</button>` : ''}<button type="button" class="btn ghost" onclick="App.close()">Annuler</button></div></form>`);
    App.shiftCheck($('#modal form'), id);
  },
  // Avertit si l'employé n'est pas disponible ou travaille déjà à ce moment
  shiftCheck(form, id) {
    const f = Object.fromEntries(new FormData(form).entries()); const w = $('#sh-warn'); if (!w) return;
    const a = f.start_t + ':00', b = f.end_t + ':00'; const msgs = [];
    if (f.start_t && f.end_t && b <= a) msgs.push('L’heure de fin doit être après l’heure de début.');
    (st.data.sUns || []).filter(u => u.employee_id === f.employee_id && u.day === f.day && (u.all_day || overlap(u.start_t, u.end_t, a, b))).forEach(u => msgs.push(`${u.status === 'en attente' ? 'A demandé à être' : 'Est'} non disponible (${unLabel(u)}).`));
    (st.data.sShifts || []).filter(s => s.id !== (id || form.dataset.id) && s.employee_id === f.employee_id && s.day === f.day && overlap(s.start_t, s.end_t, a, b)).forEach(s => msgs.push(`Travaille déjà de ${hm(s.start_t)} à ${hm(s.end_t)}.`));
    if (id) form.dataset.id = id;
    w.textContent = msgs.join(' '); w.hidden = !msgs.length;
  },
  async shiftSave(ev, id) {
    const f = formData(ev), err = $('#sh-err'), btn = ev.submitter;
    if (f.end_t <= f.start_t) { err.textContent = 'L’heure de fin doit être après l’heure de début.'; err.hidden = false; return; }
    const row = { team: sched().team, employee_id: f.employee_id, day: f.day, start_t: f.start_t, end_t: f.end_t, pause_min: Number(f.pause_min), note: f.note.trim() };
    if (btn) btn.disabled = true;
    try {
      if (id) {
        const old = st.data.sShifts.find(x => x.id === id); const o = (st.data.sOffers || []).find(z => z.shift_id === id);
        await q(sb.from('shifts').update(row).eq('id', id));
        if (o && old.employee_id !== row.employee_id) await q(sb.rpc('cancel_offer', { p_offer: o.id }));
      } else await q(sb.from('shifts').insert(row));
      st.lastShift = { start_t: f.start_t, end_t: f.end_t, pause_min: Number(f.pause_min) };
      closeModal(); toast(id ? 'Quart modifié.' : 'Quart ajouté.'); await loadPage();
    } catch (e) { err.textContent = errMsg(e); err.hidden = false; if (btn) btn.disabled = false; }
  },
  async shiftDelete(id) { try { await q(sb.from('shifts').delete().eq('id', id)); closeModal(); toast('Quart supprimé.'); await loadPage(); } catch (e) { fail(e); } },

  publishForm() {
    const S = sched(), d = st.data;
    const ids = new Set(d.sWeek ? (d.sDirty || []).map(x => x.employee_id) : (d.sShifts || []).map(s => s.employee_id).concat((d.sDirty || []).map(x => x.employee_id)));
    const names = [...ids].map(id => (d.sEmps || []).find(e => e.id === id)).filter(e => e && e.active).map(e => e.first_name);
    modal(d.sWeek ? 'Envoyer les changements' : 'Publier la semaine', `<div class="stack"><p>La semaine du <b>${weekLabel(S.week)}</b> à ${TEAM_LABEL[S.team]} ${d.sWeek ? 'est déjà publiée.' : 'sera visible par toute l’équipe.'}</p>
    <p>${names.length ? `Un courriel avec son horaire sera envoyé à ${names.length} employé${names.length > 1 ? 's' : ''} : ${esc(names.join(', '))}.` : 'Aucun employé à aviser.'}</p>
    <div class="row"><button class="btn primary" onclick="App.publish()">${d.sWeek ? 'Envoyer' : 'Publier'}</button><button class="btn ghost" onclick="App.close()">Annuler</button></div></div>`);
  },
  async publish() {
    const S = sched();
    try { const ids = await q(sb.rpc('publish_week', { p_team: S.team, p_week: S.week })); (ids || []).forEach(r => notify('sched_pub', typeof r === 'string' ? r : r.publish_week || r.id)); closeModal(); toast(`Horaire publié. ${ids?.length || 0} courriel${ids?.length > 1 ? 's' : ''} envoyé${ids?.length > 1 ? 's' : ''}.`); await loadPage(); } catch (e) { fail(e); }
  },
  copyWeekForm() {
    const S = sched();
    modal('Copier la semaine précédente', `<div class="stack"><p>Les quarts de la semaine du ${weekLabel(addDays(S.week, -7))} seront copiés dans la semaine du <b>${weekLabel(S.week)}</b>.</p><p class="small muted">Un quart n’est pas copié si l’employé travaille déjà ce jour-là, s’il est inactif ou s’il a une non-disponibilité acceptée à ce moment.</p>
    <div class="row"><button class="btn primary" onclick="App.copyWeek()">Copier</button><button class="btn ghost" onclick="App.close()">Annuler</button></div></div>`);
  },
  async copyWeek() {
    const S = sched(), d = st.data, prev = addDays(S.week, -7);
    try {
      const old = await q(sb.from('shifts').select('*').eq('team', S.team).gte('day', prev).lte('day', addDays(prev, 6)));
      const act = new Set((d.sEmps || []).filter(e => e.active && e.magasin === S.team).map(e => e.id));
      const rows = old.map(s => ({ team: S.team, employee_id: s.employee_id, day: addDays(s.day, 7), start_t: s.start_t, end_t: s.end_t, pause_min: s.pause_min, note: s.note }))
        .filter(r => act.has(r.employee_id) && !(d.sShifts || []).some(s => s.employee_id === r.employee_id && s.day === r.day)
          && !(d.sUns || []).some(u => u.status === 'acceptée' && u.employee_id === r.employee_id && u.day === r.day && (u.all_day || overlap(u.start_t, u.end_t, r.start_t, r.end_t))));
      if (rows.length) await q(sb.from('shifts').insert(rows));
      closeModal(); toast(rows.length ? `${rows.length} quart${rows.length > 1 ? 's' : ''} copié${rows.length > 1 ? 's' : ''}.` : 'Rien à copier.'); await loadPage();
    } catch (e) { fail(e); }
  },
  async unavailDecide(id, ok, msg) {
    try { await q(sb.from('unavails').update({ status: ok ? 'acceptée' : 'refusée', admin_msg: msg || '', decided_at: new Date().toISOString() }).eq('id', id)); notify('unavail_answer', id); closeModal(); toast(ok ? 'Non-disponibilité acceptée.' : 'Demande refusée.'); await loadPage(); } catch (e) { fail(e); }
  },
  unavailRefuseForm(id) {
    modal('Refuser la demande', `<form class="stack" onsubmit="event.preventDefault();App.unavailDecide('${id}', false, this.msg.value.trim())"><label>Message à l’employé (facultatif)<textarea name="msg" rows="3" maxlength="500" placeholder="Ex. On manque de monde ce jour-là, peux-tu trouver une remplaçante?"></textarea></label>
    <div class="row"><button class="btn primary">Refuser</button><button type="button" class="btn ghost" onclick="App.close()">Annuler</button></div></form>`);
  },

  // Employé
  unavailForm() {
    modal('Je ne suis pas disponible', `<form class="stack" onsubmit="App.unavailSave(event)"><label>Date<input type="date" name="day" required min="${TODAY}" value="${addDays(TODAY, 14)}"></label>
    <fieldset class="stack" style="gap:6px;border:0;padding:0;margin:0"><legend class="small muted">Quand?</legend><label class="check"><input type="radio" name="when" value="all" checked onchange="this.form.querySelector('.per').hidden=true"> Toute la journée</label><label class="check"><input type="radio" name="when" value="per" onchange="this.form.querySelector('.per').hidden=false"> Seulement une période</label></fieldset>
    <div class="two per" hidden><label>De<input type="time" name="start_t" step="900" value="09:00"></label><label>À<input type="time" name="end_t" step="900" value="13:00"></label></div>
    <label>Raison (facultatif, vue seulement par la direction)<input name="reason" maxlength="300" placeholder="Ex. rendez-vous, cours"></label>
    <p id="un-err" class="err" hidden></p><div class="row"><button class="btn primary">Envoyer la demande</button><button type="button" class="btn ghost" onclick="App.close()">Annuler</button></div></form>`);
  },
  async unavailSave(ev) {
    const f = formData(ev), err = $('#un-err'), btn = ev.submitter; const all = f.when === 'all';
    if (!all && (!f.start_t || !f.end_t || f.end_t <= f.start_t)) { err.textContent = 'L’heure de fin doit être après l’heure de début.'; err.hidden = false; return; }
    if (btn) btn.disabled = true;
    try { const r = await q(sb.from('unavails').insert({ employee_id: st.me.id, day: f.day, all_day: all, start_t: all ? null : f.start_t, end_t: all ? null : f.end_t, reason: f.reason.trim() }).select('id').single()); notify('unavail_request', r.id); closeModal(); toast('Demande envoyée à la direction.'); await loadPage(); }
    catch (e) { err.textContent = errMsg(e); err.hidden = false; if (btn) btn.disabled = false; }
  },
  async unavailCancel(id) { try { await q(sb.rpc('cancel_unavail', { p_id: id })); toast('Demande annulée.'); await loadPage(); } catch (e) { fail(e); } },
  offerForm(shiftId) {
    const s = st.data.myShifts.find(x => x.id === shiftId);
    modal('Je ne peux pas y aller', `<form class="stack" onsubmit="App.offerSave(event,'${shiftId}')"><p>Ton quart du <b>${dayLong(s.day)}, de ${hm(s.start_t)} à ${hm(s.end_t)}</b> sera offert à tes collègues qui ne travaillent pas à ce moment. Elles recevront un courriel et la première qui le prend l’obtient. La direction est avisée.</p>
    <p class="small muted">Tant que personne ne l’a pris, ce quart reste le tien. Tu peux aussi écrire dans la discussion d’équipe pour trouver quelqu’un.</p>
    <label>Raison (facultatif, visible par tes collègues)<input name="reason" maxlength="300" placeholder="Ex. malade"></label>
    <p id="of-err" class="err" hidden></p><div class="row"><button class="btn primary">Offrir mon quart</button><button type="button" class="btn ghost" onclick="App.close()">Annuler</button></div></form>`);
  },
  async offerSave(ev, shiftId) {
    const f = formData(ev), err = $('#of-err'), btn = ev.submitter; if (btn) btn.disabled = true;
    try { const oid = await q(sb.rpc('offer_shift', { p_shift: shiftId, p_reason: f.reason.trim() })); notify('shift_offer', oid); closeModal(); toast('Ton quart est offert à tes collègues.'); await loadPage(); }
    catch (e) { err.textContent = errMsg(e); err.hidden = false; if (btn) btn.disabled = false; }
  },
  async offerCancel(id) { try { await q(sb.rpc('cancel_offer', { p_offer: id })); toast('Offre retirée.'); await loadPage(); } catch (e) { fail(e); } },
  takeForm(id) {
    const o = st.data.sOffers.find(x => x.id === id); const e = (st.data.tMembers || []).find(x => x.id === o.from_emp);
    modal('Prendre ce quart', `<div class="stack"><p>Tu prends le quart ${e ? `de <b>${esc(e.first_name)}</b> ` : ''}du <b>${dayLong(o.day)}, de ${hm(o.start_t)} à ${hm(o.end_t)}</b>. Il sera ajouté à ton horaire et la direction sera avisée.</p>
    <div class="row"><button class="btn primary" onclick="App.take('${id}')">Je le prends</button><button class="btn ghost" onclick="App.close()">Annuler</button></div></div>`);
  },
  async take(id) { try { await q(sb.rpc('take_shift', { p_offer: id })); notify('shift_taken', id); closeModal(); toast('C’est noté : ce quart est maintenant à toi.'); await loadPage(); } catch (e) { closeModal(); fail(e); await loadPage(); } },

  // Discussion
  async chatSend(ev) {
    const f = formData(ev), body = (f.body || '').trim(); if (!body) return; const btn = ev.submitter; if (btn) btn.disabled = true;
    try {
      const admin = st.role === 'admin';
      const row = admin ? { team: sched().team, from_admin: true, body } : { team: schedTeamOf(st.me), from_emp: st.me.id, body };
      const r = await q(sb.from('team_msgs').insert(row).select('*').single());
      if (admin && f.mail) notify('team_msg', r.id);
      st.chatDraft = ''; st.data.tMsgs = [...(st.data.tMsgs || []), r]; render(); chatScroll(); $('#chat-in')?.focus();
    } catch (e) { fail(e); if (btn) btn.disabled = false; }
  },
  async chatDelete(id) { try { await q(sb.from('team_msgs').delete().eq('id', id)); st.data.tMsgs = (st.data.tMsgs || []).filter(m => m.id !== id); render(); chatScroll(); } catch (e) { fail(e); } },
});
