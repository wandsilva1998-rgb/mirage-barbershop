(() => {
  const $ = s => document.querySelector(s);
  const CATS = {
    custo: ['Produtos e lâminas', 'Aluguel', 'Energia/água/internet', 'Comissão', 'Manutenção', 'Marketing', 'Outros'],
    ganho: ['Venda de produto', 'Gorjeta', 'Outros']
  };

  /* ---------- Login (Supabase Auth) ---------- */
  async function show(session) {
    const on = !!session;
    $('#login').hidden = on; $('#panel').hidden = !on;
    if (on) await init();
  }
  $('#loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = e.target.querySelector('button'); $('#loginErr').textContent = '';
    try {
      need(); btn.disabled = true; btn.textContent = 'Entrando…';
      const r = await sb.auth.signInWithPassword({ email: $('#email').value.trim(), password: $('#pass').value });
      if (r.error) throw r.error;
      await show(r.data.session);
    } catch (err) { $('#loginErr').textContent = errMsg(err); }
    finally { btn.disabled = false; btn.textContent = 'Entrar'; }
  });
  $('#logout').addEventListener('click', async () => { if (sb) await sb.auth.signOut(); location.reload(); });

  /* Ações com tratamento de erro */
  async function act(fn) {
    try { await fn(); } catch (e) { toast(errMsg(e)); }
    renderAgenda(); if (!$('#tab-fin').hidden) renderFin(); if (!$('#tab-cli').hidden) renderClients(); if (!$('#tab-pla').hidden) renderPlans();
  }
  function toast(msg) {
    let t = $('#toast'); if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; t.setAttribute('role', 'alert'); document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 3500);
  }

  /* ---------- Abas ---------- */
  document.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => {
    document.querySelectorAll('[data-tab]').forEach(x => x.setAttribute('aria-selected', x === b));
    $('#tab-agenda').hidden = b.dataset.tab !== 'agenda';
    $('#tab-fin').hidden = b.dataset.tab !== 'fin';
    $('#tab-cli').hidden = b.dataset.tab !== 'cli';
    $('#tab-pla').hidden = b.dataset.tab !== 'pla';
    const t = b.dataset.tab;
    if (t === 'fin') renderFin(); else if (t === 'cli') renderClients(); else if (t === 'pla') renderPlans(); else renderAgenda();
  }));

  /* =================== AGENDA =================== */
  let agDate = U.iso(new Date());
  const STATUS = { agendado: 'Agendado', concluido: 'Concluído', faltou: 'Faltou', cancelado: 'Cancelado' };

  /* Faixa com os próximos dias e quantidade de clientes */
  function renderStrip() {
    let el = $('#agStrip');
    if (!el) {
      el = document.createElement('div'); el.id = 'agStrip'; el.className = 'strip';
      $('#tab-agenda .kpis').before(el);
      el.addEventListener('click', e => { const b = e.target.closest('[data-d]'); if (b) { agDate = b.dataset.d; renderAgenda(); } });
    }
    const t = new Date(); t.setHours(0,0,0,0); let html = '';
    for (let i = 0; i < 21; i++) {
      const d = new Date(t); d.setDate(t.getDate() + i); const iso = U.iso(d);
      const n = DB.bookings().filter(b => b.date === iso && b.status !== 'cancelado').length;
      const f = DB.waitlist().filter(w => w.date === iso).length;
      html += `<button data-d="${iso}" class="${iso === agDate ? 'on' : ''} ${n ? 'has' : ''}" aria-label="${U.longDate(iso)}: ${n} agendamento(s)">
        <small>${i === 0 ? 'Hoje' : U.wd[d.getDay()]}</small><b>${d.getDate()}</b><i>${n ? n + (n > 1 ? ' clientes' : ' cliente') : '—'}</i>${f ? `<em>${f} na fila</em>` : ''}</button>`;
    }
    el.innerHTML = html;
    el.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }

  function renderAgenda() {
    renderStrip();
    $('#agDate').textContent = U.longDate(agDate);
    const list = DB.bookings().filter(b => b.date === agDate).sort((a, b) => a.time.localeCompare(b.time));
    const active = list.filter(b => b.status !== 'cancelado');
    const done = list.filter(b => b.status === 'concluido');
    $('#kCount').textContent = active.length;
    $('#kDone').textContent = U.money(done.reduce((s, b) => s + b.price, 0));
    $('#kExp').textContent = U.money(active.filter(b => b.status !== 'faltou').reduce((s, b) => s + b.price, 0));

    $('#agList').innerHTML = list.length ? list.map(b => {
      const s = U.svc(b.service), ph = b.phone || '';
      return `<li class="appt ${b.status}">
        <span class="t">${b.time}</span>
        <div class="who"><b>${U.esc(b.name)}${b.status !== 'agendado' ? `<span class="tag ${b.status}">${STATUS[b.status]}</span>` : ''}${b.from_waitlist ? '<span class="tag fila">Veio da fila</span>' : ''}</b>
          <small>${s ? s.name : b.service}${ph ? ` · <a href="${waLink(b)}" target="_blank" rel="noopener">${b.from_waitlist && b.status === 'agendado' ? 'Avisar que a vaga é dele' : 'WhatsApp'}</a>` : ''}</small></div>
        <span class="p">${b.courtesy ? `<span class="tag gold">${U.esc(planOfBooking(b))}</span><small class="cort">${U.money(b.price)} cortesia</small>` : b.plan ? '<span class="tag plano">Plano</span>' : U.money(b.price)}</span>
        <div class="ops">${b.status === 'agendado'
          ? `<button class="ok" data-act="concluido" data-id="${b.id}">Concluir</button>
             <button data-act="faltou" data-id="${b.id}">Faltou</button>
             <button data-act="cancelado" data-id="${b.id}">Cancelar</button>`
          : `<button data-act="agendado" data-id="${b.id}">Desfazer</button>`}</div>
      </li>`;
    }).join('') : '<li class="empty">Nenhum agendamento neste dia.</li>';
    renderWait(); fillManual(); renderBlocks();
  }

  function planOfBooking(b) {
    const sub = DB.subs().find(x => x.id === b.subscriber_id);
    return (sub && DB.plans().find(p => p.id === sub.plan_id)?.name) || 'Cortesia';
  }

  function waLink(b) {
    const msg = b.from_waitlist && b.status === 'agendado'
      ? `Olá, ${b.name}! Aqui é da Mirage Barbershop. O horário de ${U.longDate(b.date)} às ${b.time} foi liberado e agora é seu. Te esperamos!`
      : `Olá, ${b.name}! Aqui é da Mirage Barbershop, sobre seu horário de ${U.longDate(b.date)} às ${b.time}.`;
    return `https://wa.me/55${b.phone}?text=${encodeURIComponent(msg)}`;
  }

  /* Lista de espera do dia */
  function renderWait() {
    let box = $('#waitBox');
    if (!box) {
      box = document.createElement('div'); box.id = 'waitBox'; box.className = 'wait-box';
      $('#agList').after(box);
      box.addEventListener('click', e => {
        const b = e.target.closest('[data-rmwait]'); if (!b) return;
        act(() => DB.removeWait(b.dataset.rmwait));
      });
    }
    const list = DB.waitlist().filter(w => w.date === agDate);
    if (!list.length) { box.innerHTML = ''; return; }
    const byTime = {};
    list.forEach(w => (byTime[w.time] ||= []).push(w));
    box.innerHTML = `<h2 class="sub">Lista de espera</h2>
      <p class="muted">Se você cancelar um cliente, o 1º da fila assume o horário automaticamente.</p>` +
      Object.keys(byTime).sort().map(t => `<div class="wait-group"><span class="wt">${t}</span><ol>` +
        byTime[t].map((w, i) => `<li><span class="wp">${i + 1}º</span><div><b>${U.esc(w.name)}</b>
          <small>${U.esc(U.svc(w.service)?.name || w.service)} · <a href="https://wa.me/55${U.esc(w.phone)}" target="_blank" rel="noopener">WhatsApp</a></small></div>
          <button class="wrm" data-rmwait="${U.esc(w.id)}" aria-label="Remover ${U.esc(w.name)} da fila">Remover</button></li>`).join('') +
      `</ol></div>`).join('');
  }

  /* Bloqueio de horários */
  function daySlots() {
    const h = CONFIG.hours[U.parse(agDate).getDay()]; if (!h) return [];
    const out = []; for (let m = U.toMin(h[0]); m < U.toMin(h[1]); m += CONFIG.slotMinutes) out.push(m); return out;
  }
  function bookedAt(m) {
    return DB.bookings().some(b => b.date === agDate && b.status !== 'cancelado' &&
      m >= U.toMin(b.time) && m < U.toMin(b.time) + (U.svc(b.service)?.minutes || CONFIG.slotMinutes));
  }
  function renderBlocks() {
    const slots = daySlots(), blk = DB.blocks().filter(b => b.date === agDate).map(b => b.time);
    if (!slots.length) { $('#blockGrid').innerHTML = '<p class="muted">Barbearia fechada neste dia.</p>'; return; }
    $('#blockGrid').innerHTML = slots.map(m => {
      const t = U.toTime(m), bk = bookedAt(m), isB = blk.includes(t);
      return `<button class="bslot ${bk ? 'bkd' : isB ? 'blk' : ''}" data-t="${t}" ${bk ? 'disabled' : ''}
        aria-pressed="${isB}" aria-label="${t} ${bk ? 'com cliente' : isB ? 'bloqueado' : 'livre'}">${t}</button>`;
    }).join('');
  }
  $('#blockGrid').addEventListener('click', e => {
    const b = e.target.closest('.bslot:not([disabled])'); if (!b) return;
    const t = b.dataset.t, ex = DB.blocks().find(x => x.date === agDate && x.time === t);
    b.disabled = true;
    act(() => ex ? DB.removeBlocks([ex.id]) : DB.addBlocks([{ date: agDate, time: t }]));
  });
  $('#blockDay').addEventListener('click', () => {
    const has = DB.blocks().filter(x => x.date === agDate).map(x => x.time);
    const add = daySlots().filter(m => !bookedAt(m) && !has.includes(U.toTime(m))).map(m => ({ date: agDate, time: U.toTime(m) }));
    act(() => DB.addBlocks(add));
  });
  $('#unblockDay').addEventListener('click', () => {
    act(() => DB.removeBlocks(DB.blocks().filter(x => x.date === agDate).map(x => x.id)));
  });

  $('#agList').addEventListener('click', e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const fila = b.dataset.act === 'cancelado' && DB.waitlist().some(w => {
      const it = DB.bookings().find(x => x.id === b.dataset.id); return it && w.date === it.date && w.time === it.time; });
    act(async () => { await DB.setStatus(b.dataset.id, b.dataset.act); if (fila) toast('Horário cancelado. O 1º da lista de espera assumiu a vaga. Avise-o pelo WhatsApp.'); });
  });
  document.querySelectorAll('[data-shift]').forEach(b => b.addEventListener('click', () => {
    const d = U.parse(agDate); d.setDate(d.getDate() + +b.dataset.shift); agDate = U.iso(d); renderAgenda();
  }));
  $('#agToday').addEventListener('click', () => { agDate = U.iso(new Date()); renderAgenda(); });

  /* Encaixe manual */
  function fillManual() {
    const f = $('#manualForm'), h = CONFIG.hours[U.parse(agDate).getDay()] || ['08:00', '20:00'];
    const busy = busyRanges(agDate); let opts = '';
    for (let m = U.toMin(h[0]); m < U.toMin(h[1]); m += CONFIG.slotMinutes)
      if (!busy.some(([s, e]) => m >= s && m < e)) opts += `<option>${U.toTime(m)}</option>`;
    f.time.innerHTML = opts || '<option value="">Sem horários</option>';
    f.service.innerHTML = CONFIG.services.map(s => `<option value="${s.id}">${s.name} — ${U.money(s.price)}</option>`).join('');
  }
  $('#manualForm').addEventListener('submit', e => {
    e.preventDefault(); const f = e.target;
    if (!f.time.value || f.name.value.trim().length < 2) return $('#manualErr').textContent = 'Preencha horário e nome.';
    const s = U.svc(f.service.value);
    const row = { date: agDate, time: f.time.value, service: s.id, price: s.price, name: f.name.value.trim(),
                  phone: f.phone.value.replace(/\D/g, ''), manual: true };
    $('#manualErr').textContent = '';
    act(async () => { await DB.addBooking(row); f.reset(); });
  });

  /* =================== FINANCEIRO =================== */
  let period = 'day', ref = new Date(); ref.setHours(0, 0, 0, 0);
  let kind = 'custo';

  function range() {
    const s = new Date(ref), e = new Date(ref);
    if (period === 'week') { const dow = (s.getDay() + 6) % 7; s.setDate(s.getDate() - dow); e.setTime(s.getTime()); e.setDate(s.getDate() + 6); }
    if (period === 'month') { s.setDate(1); e.setMonth(e.getMonth() + 1, 0); }
    return [U.iso(s), U.iso(e), s, e];
  }
  function label([, , s, e]) {
    if (period === 'day') return U.longDate(U.iso(s));
    if (period === 'month') return `${U.months[s.getMonth()]} ${s.getFullYear()}`;
    return `${s.getDate()}/${U.pad(s.getMonth() + 1)} – ${e.getDate()}/${U.pad(e.getMonth() + 1)}`;
  }

  function renderFin() {
    const r = range(), [a, b] = r, inR = d => d >= a && d <= b;
    $('#finLabel').textContent = label(r);
    const services = DB.bookings().filter(x => x.status === 'concluido' && inR(x.date));
    const extras = DB.extras().filter(x => inR(x.date));
    const costs = DB.costs().filter(x => inR(x.date));
    const gIn = services.reduce((s, x) => s + x.price, 0) + extras.reduce((s, x) => s + x.value, 0);
    const gOut = costs.reduce((s, x) => s + x.value, 0);

    $('#fIn').textContent = U.money(gIn); $('#fOut').textContent = U.money(gOut);
    $('#fNet').textContent = U.money(gIn - gOut); $('#fQty').textContent = services.length;
    $('#fBar').style.width = (gIn + gOut ? (gIn / (gIn + gOut)) * 100 : 0) + '%';

    /* Gráfico de ganhos por dia (semana/mês) */
    if (period === 'day') $('#chart').innerHTML = '';
    else {
      const days = []; for (let d = new Date(r[2]); d <= r[3]; d.setDate(d.getDate() + 1)) days.push(U.iso(d));
      const val = days.map(d => services.filter(x => x.date === d).reduce((s, x) => s + x.price, 0) + extras.filter(x => x.date === d).reduce((s, x) => s + x.value, 0));
      const max = Math.max(...val, 1);
      $('#chart').innerHTML = days.map((d, i) => `<div title="${d}: ${U.money(val[i])}"><i style="height:${(val[i] / max) * 100}%"></i>
        <small>${period === 'week' ? U.wd[U.parse(d).getDay()] : (i % 5 === 0 ? U.parse(d).getDate() : '')}</small></div>`).join('');
    }

    /* Lista combinada */
    const rows = [
      ...services.map(x => ({ date: x.date, t: x.time, title: `${U.svc(x.service)?.name || x.service} · ${x.name}`, cat: 'Atendimento', v: x.price, pos: true })),
      ...extras.map(x => ({ date: x.date, t: '', title: x.desc, cat: x.cat, v: x.value, pos: true, id: x.id, kind: 'ganho' })),
      ...costs.map(x => ({ date: x.date, t: '', title: x.desc, cat: x.cat, v: x.value, pos: false, id: x.id, kind: 'custo' }))
    ].sort((p, q) => (q.date + q.t).localeCompare(p.date + p.t));

    $('#finList').innerHTML = rows.length ? rows.map(x => `<li class="entry">
      <div><b>${U.esc(x.title)}</b><small>${U.parse(x.date).getDate()}/${U.pad(U.parse(x.date).getMonth() + 1)} · ${U.esc(x.cat)}</small></div>
      <span><span class="v ${x.pos ? 'pos' : 'neg'}">${x.pos ? '+' : '−'} ${U.money(x.v)}</span>
      ${x.id ? `<button class="del" aria-label="Excluir lançamento" data-del="${x.id}" data-kind="${x.kind}">×</button>` : ''}</span>
    </li>`).join('') : '<li class="empty">Sem lançamentos neste período.</li>';
  }

  document.querySelectorAll('[data-period]').forEach(b => b.addEventListener('click', () => {
    period = b.dataset.period;
    document.querySelectorAll('[data-period]').forEach(x => x.setAttribute('aria-pressed', x === b)); renderFin();
  }));
  document.querySelectorAll('[data-fshift]').forEach(b => b.addEventListener('click', () => {
    const n = +b.dataset.fshift;
    if (period === 'day') ref.setDate(ref.getDate() + n);
    else if (period === 'week') ref.setDate(ref.getDate() + 7 * n);
    else ref.setMonth(ref.getMonth() + n, 1);
    renderFin();
  }));

  /* Lançamentos */
  function setKind(k) {
    kind = k;
    document.querySelectorAll('[data-kind]').forEach(x => x.tagName === 'BUTTON' && x.closest('#entryForm') && x.setAttribute('aria-pressed', x.dataset.kind === k));
    $('#entryForm').cat.innerHTML = CATS[k].map(c => `<option>${c}</option>`).join('');
  }
  $('#entryForm').addEventListener('click', e => { const b = e.target.closest('button[data-kind]'); if (b) setKind(b.dataset.kind); });
  $('#entryForm').addEventListener('submit', e => {
    e.preventDefault(); const f = e.target;
    const value = parseFloat(f.value.value.replace(/\./g, '').replace(',', '.'));
    if (!f.desc.value.trim()) return $('#entryErr').textContent = 'Informe a descrição.';
    if (!(value > 0)) return $('#entryErr').textContent = 'Informe um valor válido.';
    if (!f.date.value) return $('#entryErr').textContent = 'Informe a data.';
    const item = { date: f.date.value, desc: f.desc.value.trim(), cat: f.cat.value, value };
    $('#entryErr').textContent = '';
    act(async () => { await DB.addEntry(kind, item); f.desc.value = ''; f.value.value = ''; });
  });
  $('#finList').addEventListener('click', e => {
    const b = e.target.closest('[data-del]'); if (!b) return;
    act(() => DB.deleteEntry(b.dataset.del));
  });

  /* =================== CLIENTES =================== */
  let cPer = 0, cSort = 'total', cQuery = '';
  const keyOf = b => (b.phone && b.phone.length >= 10) ? b.phone : 'n:' + (b.name || '').trim().toLowerCase();
  const daysBetween = (a, b) => Math.round((U.parse(b) - U.parse(a)) / 864e5);
  const fmtDate = iso => { const d = U.parse(iso); return `${U.pad(d.getDate())}/${U.pad(d.getMonth() + 1)}/${String(d.getFullYear()).slice(2)}`; };
  const norm = t => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  function buildClients() {
    const todayIso = U.iso(new Date());
    let from = '0000-00-00';
    if (cPer) { const d = new Date(); d.setHours(0,0,0,0); if (cPer === 1) d.setDate(1); else d.setMonth(d.getMonth() - 3); from = U.iso(d); }
    const map = new Map();
    DB.bookings().forEach(b => {
      const k = keyOf(b);
      if (!map.has(k)) map.set(k, { key: k, name: b.name, phone: b.phone || '', all: [] });
      const c = map.get(k); c.all.push(b);
      if (b.date >= (c._ld || '')) { c._ld = b.date; c.name = b.name; } // nome mais recente
    });
    const list = [...map.values()].map(c => {
      const done = c.all.filter(b => b.status === 'concluido').sort((a, b) => a.date.localeCompare(b.date));
      const inPer = done.filter(b => b.date >= from && b.date <= todayIso);
      const svcCount = {}; done.forEach(b => svcCount[b.service] = (svcCount[b.service] || 0) + 1);
      const fav = Object.entries(svcCount).sort((a, b) => b[1] - a[1])[0];
      const last = done.length ? done[done.length - 1].date : null;
      const gaps = done.slice(1).map((b, i) => daysBetween(done[i].date, b.date));
      return {
        ...c, done, visits: inPer.length, total: inPer.reduce((s, b) => s + +b.price, 0),
        allVisits: done.length, allTotal: done.reduce((s, b) => s + +b.price, 0),
        avg: inPer.length ? inPer.reduce((s, b) => s + +b.price, 0) / inPer.length : 0,
        fav: fav ? (U.svc(fav[0])?.name || fav[0]) : '—', last,
        since: last ? daysBetween(last, todayIso) : null,
        every: gaps.length ? Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length) : null,
        recent90: done.filter(b => daysBetween(b.date, todayIso) <= 90).length,
        faltas: c.all.filter(b => b.status === 'faltou').length,
        cancel: c.all.filter(b => b.status === 'cancelado').length,
        upcoming: c.all.some(b => b.status === 'agendado' && b.date >= todayIso)
      };
    });
    // Selos
    const ranked = list.filter(c => c.allTotal > 0).sort((a, b) => b.allTotal - a.allTotal);
    const vipN = Math.max(1, Math.ceil(ranked.length * 0.1));
    const vip = new Set(ranked.slice(0, ranked.length >= 5 ? vipN : 0).map(c => c.key));
    list.forEach(c => {
      c.badges = [];
      if (vip.has(c.key)) c.badges.push(['vip', 'VIP']);
      if (c.recent90 >= 3) c.badges.push(['fiel', 'Fiel']);
      if (c.allVisits === 1) c.badges.push(['novo', 'Novo']);
      const cb = c.all.find(b => b.courtesy);
      if (cb) c.badges.unshift(['gold', planOfBooking(cb)]);
    });
    return list;
  }

  function waBack(c) {
    const first = (c.name || '').split(' ')[0];
    const msg = `Olá, ${first}! Aqui é da Mirage Barbershop. Faz um tempinho que você não passa por aqui. Bora renovar o visual? Agende seu horário pelo nosso site.`;
    return `https://wa.me/55${c.phone}?text=${encodeURIComponent(msg)}`;
  }

  function renderClients() {
    const all = buildClients();
    const active = all.filter(c => c.visits > 0);
    const total = active.reduce((s, c) => s + c.total, 0), visits = active.reduce((s, c) => s + c.visits, 0);
    $('#cliKpis').innerHTML = `
      <div><span>Clientes</span><b>${active.length}</b></div>
      <div><span>Ticket médio</span><b>${U.money(visits ? total / visits : 0)}</b></div>
      <div><span>Voltaram</span><b>${active.length ? Math.round(active.filter(c => c.allVisits > 1).length / active.length * 100) : 0}%</b></div>`;

    const q = norm(cQuery.trim()), qd = cQuery.replace(/\D/g, '');
    let rank = (q ? all.filter(c => c.allVisits > 0 && (norm(c.name).includes(q) || (qd.length >= 3 && c.phone.includes(qd)))) : active)
      .sort((a, b) => cSort === 'visits' ? (b.visits - a.visits || b.total - a.total) : (b.total - a.total || b.visits - a.visits));
    $('#cliList').innerHTML = rank.length ? rank.slice(0, 100).map((c, i) => `
      <li class="cli">
        <details>
          <summary>
            <span class="pos ${i < 3 && !q ? 'podium' : ''}">${i + 1}</span>
            <div class="who"><b>${U.esc(c.name)}${c.badges.map(([k, t]) => `<span class="badge ${k}">${k === 'gold' ? `<span class="gold-txt">${U.esc(t)}</span>` : t}</span>`).join('')}</b>
              <small>${c.visits} ${c.visits === 1 ? 'visita' : 'visitas'} · ${U.esc(c.fav)}${c.last ? ' · última ' + fmtDate(c.last) : ''}</small></div>
            <span class="amt">${U.money(c.total)}</span>
          </summary>
          <div class="cli-det">
            <div class="cli-stats">
              <div><span>Ticket médio</span><b>${U.money(c.avg)}</b></div>
              <div><span>Vem a cada</span><b>${c.every ? c.every + ' dias' : '—'}</b></div>
              <div><span>Total geral</span><b>${U.money(c.allTotal)}</b></div>
              <div><span>Faltas</span><b>${c.faltas}</b></div>
            </div>
            <ul class="hist">${c.all.slice().sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)).slice(0, 12).map(b =>
              `<li><span>${fmtDate(b.date)} · ${b.time}</span><span>${U.esc(U.svc(b.service)?.name || b.service)}</span><span class="st ${b.status}">${STATUS[b.status]}</span></li>`).join('')}</ul>
            ${c.phone ? `<a class="btn-ghost btn-sm" href="https://wa.me/55${U.esc(c.phone)}" target="_blank" rel="noopener">Abrir WhatsApp</a>` : ''}
          </div>
        </details>
      </li>`).join('') : `<li class="empty">${q ? 'Nenhum cliente encontrado.' : 'Ainda não há atendimentos concluídos neste período. Toque em "Concluir" na agenda após cada corte.'}</li>`;

    const gone = all.filter(c => c.allVisits >= 2 && c.since >= 35 && !c.upcoming && c.phone).sort((a, b) => b.allTotal - a.allTotal);
    $('#cliGone').innerHTML = gone.length ? gone.map(c => `
      <li class="entry"><div><b>${U.esc(c.name)}</b><small>${c.since} dias sem vir · ${c.allVisits} visitas · ${U.money(c.allTotal)}</small></div>
        <a class="btn-ghost btn-sm" href="${waBack(c)}" target="_blank" rel="noopener">Chamar</a></li>`).join('')
      : '<li class="empty">Nenhum cliente sumido. Ótimo sinal.</li>';

    const miss = all.filter(c => c.faltas || c.cancel).sort((a, b) => (b.faltas * 2 + b.cancel) - (a.faltas * 2 + a.cancel)).slice(0, 20);
    $('#cliMiss').innerHTML = miss.length ? miss.map(c => `
      <li class="entry"><div><b>${U.esc(c.name)}</b><small>${c.faltas} ${c.faltas === 1 ? 'falta' : 'faltas'} · ${c.cancel} ${c.cancel === 1 ? 'cancelamento' : 'cancelamentos'} · ${c.allVisits} concluídos</small></div>
        ${c.phone ? `<a class="btn-ghost btn-sm" href="https://wa.me/55${U.esc(c.phone)}" target="_blank" rel="noopener">WhatsApp</a>` : ''}</li>`).join('')
      : '<li class="empty">Nenhuma falta registrada.</li>';
  }

  document.querySelectorAll('[data-cper]').forEach(b => b.addEventListener('click', () => {
    cPer = +b.dataset.cper; document.querySelectorAll('[data-cper]').forEach(x => x.setAttribute('aria-pressed', x === b)); renderClients();
  }));
  document.querySelectorAll('[data-csort]').forEach(b => b.addEventListener('click', () => {
    cSort = b.dataset.csort; document.querySelectorAll('[data-csort]').forEach(x => x.setAttribute('aria-pressed', x === b)); renderClients();
  }));
  $('#cliSearch').addEventListener('input', e => { cQuery = e.target.value; renderClients(); });

  /* =================== PLANOS / MENSALISTAS =================== */
  const METHOD = { pix: 'Pix', dinheiro: 'Dinheiro', cartao: 'Cartão' };
  const addDays = (iso, n) => { const d = U.parse(iso); d.setDate(d.getDate() + n); return U.iso(d); };
  const dm = iso => { const d = U.parse(iso); return `${U.pad(d.getDate())}/${U.pad(d.getMonth() + 1)}`; };
  let openPay = null, confirmCancel = null;

  function subInfo(s) {
    const today = U.iso(new Date()), plan = DB.plans().find(p => p.id === s.plan_id) || { name: s.plan_id, price: 0, grace_days: 5 };
    const hasPay = DB.pays().some(p => p.subscriber_id === s.id);
    const st = plan.courtesy ? 'cortesia' : !hasPay ? 'pendente' : s.paid_until >= today ? 'em_dia' : addDays(s.paid_until, plan.grace_days) >= today ? 'tolerancia' : 'vencido';
    const from30 = addDays(today, -30);
    const cuts = DB.bookings().filter(b => b.subscriber_id === s.id && b.status === 'concluido' && b.date >= from30).length;
    const paid = DB.pays().filter(p => p.subscriber_id === s.id && p.date >= from30).reduce((a, p) => a + p.amount, 0);
    const next = DB.bookings().filter(b => b.subscriber_id === s.id && b.status === 'agendado' && b.date >= today)
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0];
    const courtesyVal = DB.bookings().filter(b => b.subscriber_id === s.id && b.status === 'concluido' && b.courtesy && b.date >= from30).reduce((a, b) => a + +b.price, 0);
    return { plan, st, cuts, paid, next, courtesyVal, days: Math.round((U.parse(s.paid_until) - U.parse(today)) / 864e5) };
  }

  function remindLink(s, i) {
    const first = s.name.split(' ')[0];
    const msg = i.st === 'pendente'
      ? `Olá, ${first}! Seu cadastro no plano ${i.plan.name} da Mirage Barbershop está pronto. Para ativar os cortes ilimitados, é só fazer o 1º pagamento na barbearia: Pix, dinheiro ou cartão.`
      : i.st === 'em_dia'
      ? `Olá, ${first}! Seu plano ${i.plan.name} na Mirage Barbershop vence em ${dm(s.paid_until)}. O pagamento é feito na barbearia: Pix, dinheiro ou cartão. Até logo!`
      : `Olá, ${first}! Seu plano ${i.plan.name} na Mirage Barbershop venceu em ${dm(s.paid_until)}. Para continuar com cortes ilimitados, é só renovar na barbearia: Pix, dinheiro ou cartão.`;
    return `https://wa.me/55${s.phone}?text=${encodeURIComponent(msg)}`;
  }

  function subCard(s) {
    if (subInfo(s).st === 'cortesia') return courtesyCard(s);
    const i = subInfo(s), label = { em_dia: 'Em dia', tolerancia: 'Tolerância', vencido: 'Vencido', pendente: 'Aguardando 1º pagamento' }[i.st];
    const when = i.st === 'pendente' ? 'plano inativo até o 1º pagamento' : i.st === 'em_dia' ? `vence ${dm(s.paid_until)}${i.days <= 7 ? ` (em ${i.days} ${i.days === 1 ? 'dia' : 'dias'})` : ''}` : `venceu ${dm(s.paid_until)}`;
    const perCut = i.cuts ? U.money(i.paid / i.cuts) + '/corte' : '—';
    return `<li class="sub-card ${i.st}">
      <div class="sc-top"><div><b>${U.esc(s.name)}</b><small>${U.esc(i.plan.name)} · ${when}</small></div><span class="st-pill ${i.st}">${label}</span></div>
      <div class="sc-stats"><span><b>${i.cuts}</b> cortes em 30 dias</span><span><b>${U.money(i.paid)}</b> pagos</span><span><b>${perCut}</b></span></div>
      ${i.next ? `<p class="sc-next">Próximo horário: ${dm(i.next.date)} às ${i.next.time}</p>` : ''}
      ${openPay === s.id ? `<form class="pay-form" data-pay="${s.id}">
          <div class="seg" role="radiogroup">${Object.entries(METHOD).map(([k, v], n) => `<button type="button" data-m="${k}" aria-pressed="${n === 0}">${v}</button>`).join('')}</div>
          <div class="grid2 nopad"><label class="field">Valor (R$)<input name="amount" inputmode="decimal" value="${String(i.plan.price).replace('.', ',')}"></label>
          <label class="field">Data<input name="date" type="date" value="${U.iso(new Date())}"></label></div>
          <div class="sc-actions"><button type="button" class="btn-ghost btn-sm" data-paycancel>Voltar</button><button class="btn btn-sm">Confirmar pagamento</button></div>
        </form>` : `<div class="sc-actions">
          <button class="btn btn-sm" data-openpay="${s.id}">Registrar pagamento</button>
          <a class="btn-ghost btn-sm" href="${remindLink(s, i)}" target="_blank" rel="noopener">${i.st === 'em_dia' ? 'Lembrar' : 'Cobrar'}</a>
          <button class="btn-ghost btn-sm danger" data-cancelsub="${s.id}">${confirmCancel === s.id ? 'Confirmar?' : 'Cancelar plano'}</button>
        </div>`}
    </li>`;
  }

  function courtesyCard(s) {
    const i = subInfo(s);
    return `<li class="sub-card cortesia">
      <div class="sc-top"><div><b>${U.esc(s.name)}</b><small>Cortesia · não gera cobrança</small></div><span class="st-pill gold"><span class="gold-txt">${U.esc(i.plan.name)}</span></span></div>
      <div class="sc-stats"><span><b>${i.cuts}</b> cortes em 30 dias</span><span><b>${U.money(i.courtesyVal)}</b> em cortesia (lançado como custo)</span></div>
      ${i.next ? `<p class="sc-next">Próximo horário: ${dm(i.next.date)} às ${i.next.time}</p>` : ''}
      <div class="sc-actions"><button class="btn-ghost btn-sm danger" data-cancelsub="${s.id}">${confirmCancel === s.id ? 'Confirmar?' : 'Encerrar cortesia'}</button></div>
    </li>`;
  }

  function renderPlans() {
    const subs = DB.subs().filter(s => s.status === 'ativo'), info = subs.map(s => [s, subInfo(s)]);
    const court = info.filter(([, i]) => i.st === 'cortesia');
    const late = info.filter(([, i]) => !['em_dia', 'cortesia'].includes(i.st)).sort((a, b) => a[0].paid_until.localeCompare(b[0].paid_until));
    const soon = info.filter(([, i]) => i.st === 'em_dia' && i.days <= 7).sort((a, b) => a[0].paid_until.localeCompare(b[0].paid_until));
    const okk = info.filter(([, i]) => i.st === 'em_dia' && i.days > 7).sort((a, b) => a[0].name.localeCompare(b[0].name));
    const mrr = info.filter(([, i]) => i.st === 'em_dia' || i.st === 'tolerancia').reduce((a, [, i]) => a + i.plan.price, 0);
    $('#plaKpis').innerHTML = `<div><span>Mensalistas</span><b>${subs.length}</b></div>
      <div><span>Receita/mês</span><b>${U.money(mrr)}</b></div>
      <div><span>Pendências</span><b class="${late.length ? 'neg-t' : ''}">${late.length}</b></div>`;
    const block = (t, arr, empty) => `<h2 class="sub">${t}</h2><ul class="list">${arr.length ? arr.map(([s]) => subCard(s)).join('') : `<li class="empty">${empty}</li>`}</ul>`;
    const paying = subs.length - court.length;
    $('#plaKpis').querySelector('b').textContent = paying;
    $('#plaLists').innerHTML = (subs.length ? '' : '<p class="empty" style="margin-top:16px">Nenhum mensalista ainda. Toque em "+ Novo mensalista".</p>')
      + (late.length ? block('Pendentes, vencidos e em tolerância', late) : '')
      + (soon.length ? block('Vencem nos próximos 7 dias', soon) : '')
      + (okk.length ? block('Em dia', okk) : '')
      + (court.length ? block('Cortesias', court) : '');
    $('#plaPlans').innerHTML = DB.plans().filter(p => p.active).map(p => `<li class="entry"><div><b class="${p.courtesy ? 'gold-txt' : ''}">${U.esc(p.name)}</b>
      <small>Inclui: ${(p.includes || []).map(id => U.esc(U.svc(id)?.name || id)).join(', ')} · ${p.max_open} horário por vez · ${p.grace_days} dias de tolerância</small></div>
      <span class="v">${p.courtesy ? 'Cortesia' : U.money(p.price) + '/mês'}</span></li>`).join('') || '<li class="empty">Nenhum plano. Rode o arquivo mensalistas.sql no Supabase.</li>';
    const f = $('#subForm'), cur = f.plan.value;
    f.plan.innerHTML = DB.plans().filter(p => p.active).map(p => `<option value="${U.esc(p.id)}">${U.esc(p.name)} — ${U.money(p.price)}</option>`).join('');
    if (cur) f.plan.value = cur;
    syncSubForm();
    if (!f.amount.value) { const p = DB.plans().find(x => x.id === f.plan.value); if (p) f.amount.value = String(p.price).replace('.', ','); }
  }

  const parseMoney = v => parseFloat(String(v).replace(/\./g, '').replace(',', '.'));
  function syncSubForm() {
    const f = $('#subForm'), p = DB.plans().find(x => x.id === f.plan.value), c = !!p?.courtesy;
    f.amount.closest('label').hidden = c; f.method.closest('label').hidden = c;
    if (p && !c) f.amount.value = String(p.price).replace('.', ',');
  }
  $('#subForm').plan.addEventListener('change', syncSubForm);
  $('#subForm').phone.addEventListener('input', e => {
    const v = e.target.value.replace(/\D/g, '').slice(0, 11);
    e.target.value = v.length > 6 ? `(${v.slice(0,2)}) ${v.slice(2, v.length - 4)}-${v.slice(-4)}` : v.length > 2 ? `(${v.slice(0,2)}) ${v.slice(2)}` : v;
  });
  $('#subForm').addEventListener('submit', e => {
    e.preventDefault(); const f = e.target, err = $('#subErr');
    const name = f.name.value.trim(), phone = f.phone.value.replace(/\D/g, ''), amount = parseMoney(f.amount.value), method = f.method.value;
    if (name.length < 2) return err.textContent = 'Informe o nome.';
    if (phone.length < 10) return err.textContent = 'Informe o WhatsApp com DDD.';
    const pl = DB.plans().find(x => x.id === f.plan.value), courtesy = !!pl?.courtesy;
    if (!courtesy && method && !(amount > 0)) return err.textContent = 'Informe o valor pago.';
    err.textContent = '';
    act(async () => {
      const today = U.iso(new Date());
      const row = await DB.addSub({ name, phone, plan_id: f.plan.value, start_date: today, paid_until: addDays(today, -1), status: 'ativo' });
      if (method && !courtesy) await DB.registerPayment(row.id, method, amount, today);
      f.reset(); f.closest('details').open = false; syncSubForm();
      toast(courtesy ? `${name} cadastrado no plano ${pl.name} (cortesia).` : method ? `${name} cadastrado. Plano válido por 1 mês.` : `${name} cadastrado. Registre o pagamento para ativar o plano.`);
    });
  });
  $('#plaLists').addEventListener('click', e => {
    const t = e.target;
    if (t.closest('[data-openpay]')) { openPay = t.closest('[data-openpay]').dataset.openpay; confirmCancel = null; return renderPlans(); }
    if (t.closest('[data-paycancel]')) { openPay = null; return renderPlans(); }
    const m = t.closest('.pay-form [data-m]');
    if (m) { m.parentElement.querySelectorAll('[data-m]').forEach(x => x.setAttribute('aria-pressed', x === m)); return; }
    const c = t.closest('[data-cancelsub]');
    if (c) {
      if (confirmCancel !== c.dataset.cancelsub) { confirmCancel = c.dataset.cancelsub; return renderPlans(); }
      confirmCancel = null; act(() => DB.updateSub(c.dataset.cancelsub, { status: 'cancelado' }));
    }
  });
  $('#plaLists').addEventListener('submit', e => {
    const f = e.target.closest('.pay-form'); if (!f) return; e.preventDefault();
    const method = f.querySelector('[data-m][aria-pressed="true"]').dataset.m, amount = parseMoney(f.amount.value), date = f.date.value;
    if (!(amount > 0) || !date) return toast('Informe valor e data.');
    const s = DB.subs().find(x => x.id === f.dataset.pay); openPay = null;
    act(async () => { await DB.registerPayment(f.dataset.pay, method, amount, date); toast(`Pagamento de ${s?.name || ''} registrado (${METHOD[method]}).`); });
  });

  let started = false;
  async function init() {
    if (started) return; started = true;
    $('#entryForm').date.value = U.iso(new Date());
    setKind('custo');
    $('#agList').innerHTML = '<li class="empty">Carregando…</li>';
    try { await DB.loadServices(); await DB.loadAdmin(); }
    catch (e) { toast(errMsg(e) + ' Verifique se seu usuário foi liberado como dono (README, passo 4).'); }
    renderAgenda();

    /* Tempo real: novos agendamentos aparecem sozinhos */
    let t;
    const reload = () => {
      clearTimeout(t); t = setTimeout(async () => {
        try { await DB.loadAdmin(); renderAgenda(); if (!$('#tab-fin').hidden) renderFin(); if (!$('#tab-cli').hidden) renderClients(); if (!$('#tab-pla').hidden) renderPlans(); } catch {}
      }, 400);
    };
    sb.channel('waitlist').on('postgres_changes', { event: '*', schema: 'public', table: 'waitlist' }, reload).subscribe();
    sb.channel('bookings').on('postgres_changes', { event: '*', schema: 'public', table: 'bookings' }, () => {
      clearTimeout(t); t = setTimeout(async () => {
        try { await DB.loadAdmin(); renderAgenda(); if (!$('#tab-fin').hidden) renderFin(); if (!$('#tab-cli').hidden) renderClients(); if (!$('#tab-pla').hidden) renderPlans(); } catch {}
      }, 400);
    }).subscribe(st => $('#live').classList.toggle('on', st === 'SUBSCRIBED'));
    document.addEventListener('visibilitychange', async () => {
      if (document.hidden) return;
      try { await DB.loadAdmin(); renderAgenda(); if (!$('#tab-fin').hidden) renderFin(); if (!$('#tab-cli').hidden) renderClients(); if (!$('#tab-pla').hidden) renderPlans(); } catch {}
    });
  }

  if (!sb) { $('#loginErr').textContent = errMsg(new Error('NAO_CONFIGURADO')); }
  else sb.auth.getSession().then(r => show(r.data.session));
})();
