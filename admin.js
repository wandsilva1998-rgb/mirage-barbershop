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
  /* ---------- Esqueci a senha ---------- */
  const isRecovery = /type=recovery/.test(location.hash) || /type=recovery/.test(location.search);
  const authView = v => { $('#loginForm').hidden = v !== 'login'; $('#forgotForm').hidden = v !== 'forgot'; $('#resetForm').hidden = v !== 'reset';
    document.querySelector('#login > .muted').hidden = v !== 'login'; };
  $('#forgotLink').addEventListener('click', () => { $('#fEmail').value = $('#email').value; $('#fOk').hidden = true; authView('forgot'); $('#fEmail').focus(); });
  $('#backLogin').addEventListener('click', () => authView('login'));
  $('#forgotForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = e.target.querySelector('.btn'), email = $('#fEmail').value.trim();
    $('#fErr').textContent = ''; $('#fOk').hidden = true;
    if (!/^\S+@\S+\.\S+$/.test(email)) return $('#fErr').textContent = 'Informe um e-mail válido.';
    try {
      need(); btn.disabled = true; btn.textContent = 'Enviando…';
      const r = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
      if (r.error) throw r.error;
      $('#fOk').textContent = 'Pronto! Se esse e-mail tiver acesso, você vai receber o link em alguns minutos. Confira também a caixa de spam.';
      $('#fOk').hidden = false;
    } catch (err) {
      $('#fErr').textContent = /rate|security purposes|seconds/i.test(String(err?.message)) ? 'Muitas tentativas. Aguarde alguns minutos e tente de novo.' : errMsg(err);
    } finally { btn.disabled = false; btn.textContent = 'Enviar link'; }
  });
  $('#resetForm').addEventListener('submit', async e => {
    e.preventDefault();
    const btn = e.target.querySelector('.btn'), p1 = $('#np1').value, p2 = $('#np2').value;
    $('#rErr').textContent = '';
    if (p1.length < 8) return $('#rErr').textContent = 'A senha precisa ter pelo menos 8 caracteres.';
    if (p1 !== p2) return $('#rErr').textContent = 'As duas senhas não são iguais.';
    try {
      need(); btn.disabled = true; btn.textContent = 'Salvando…';
      const r = await sb.auth.updateUser({ password: p1 });
      if (r.error) throw r.error;
      try { history.replaceState(null, '', location.pathname); } catch {}
      toast('Senha alterada com sucesso.');
      authView('login'); const s = await sb.auth.getSession(); await show(s.data.session);
    } catch (err) {
      $('#rErr').textContent = /expired|invalid|session/i.test(String(err?.message)) ? 'O link expirou. Volte e peça um novo em "Esqueci minha senha".' : errMsg(err);
    } finally { btn.disabled = false; btn.textContent = 'Salvar nova senha'; }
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
    // histórico: mostra os últimos 60 dias (ou desde a data escolhida no calendário) + 92 à frente
    const t = new Date(); t.setHours(0,0,0,0); let html = '';
    const ini = new Date(t); ini.setDate(t.getDate() - 60);
    const sel = U.parse(agDate); if (sel < ini) { ini.setTime(sel.getTime()); ini.setDate(ini.getDate() - 7); }
    const total = Math.round((t - ini) / 864e5) + 92;
    for (let k = 0; k < total; k++) {
      const d = new Date(ini); d.setDate(ini.getDate() + k); const iso = U.iso(d), i = Math.round((d - t) / 864e5);
      const n = DB.bookings().filter(b => b.date === iso && b.status !== 'cancelado').length;
      const f = DB.waitlist().filter(w => w.date === iso).length;
      html += `<button data-d="${iso}" class="${iso === agDate ? 'on' : ''} ${n ? 'has' : ''} ${i < 0 ? 'past' : ''}" aria-label="${U.longDate(iso)}: ${n} agendamento(s)">
        <small>${i === 0 ? 'Hoje' : U.wd[d.getDay()]}</small><b>${d.getDate()}</b><i>${n ? n + (n > 1 ? ' clientes' : ' cliente') : '—'}</i>${f ? `<em>${f} na fila</em>` : ''}</button>`;
    }
    el.innerHTML = html;
    el.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }

  function renderAgenda() {
    renderStrip();
    if ($('#agPick')) $('#agPick').value = agDate;
    $('#agDate').textContent = U.longDate(agDate);
    const list = DB.bookings().filter(b => b.date === agDate).sort((a, b) => a.time.localeCompare(b.time));
    const active = list.filter(b => b.status !== 'cancelado');
    const done = list.filter(b => b.status === 'concluido');
    const todo = list.filter(b => b.status === 'agendado'), miss = list.filter(b => b.status === 'faltou');
    $('#kCount').textContent = active.length;
    $('#kCountInfo').textContent = [`${done.length} ${done.length === 1 ? 'atendido' : 'atendidos'}`, `${todo.length} a atender`, miss.length ? `${miss.length} ${miss.length === 1 ? 'faltou' : 'faltaram'}` : ''].filter(Boolean).join(' · ');
    $('#kDone').textContent = U.money(done.reduce((s, b) => s + +b.price, 0));
    $('#kExp').textContent = U.money(todo.reduce((s, b) => s + +b.price, 0));
    // próximo cliente (hoje: a partir de agora; outro dia: o primeiro marcado)
    const now = new Date(), isToday = agDate === U.iso(now), nowMin = now.getHours() * 60 + now.getMinutes();
    const nx = todo.filter(b => !isToday || U.toMin(b.time) + 15 >= nowMin)[0];
    const nu = $('#nextUp');
    nu.hidden = !(isToday || todo.length);
    nu.innerHTML = nx ? `<span>${isToday ? 'Próximo' : 'Primeiro do dia'}:</span> <b>${U.esc(nx.name)}</b> às <b>${nx.time}</b> · ${U.esc(svcLabel(nx.service, nx.extras))}`
      : isToday ? '<span>Sem mais clientes marcados para hoje.</span>' : '';

    $('#agList').innerHTML = list.length ? list.map(b => {
      const s = U.svc(b.service), ph = b.phone || '';
      return `<li class="appt ${b.status}">
        <span class="t">${b.time}</span>
        <div class="who"><b>${U.esc(b.name)}${b.status !== 'agendado' ? `<span class="tag ${b.status}">${STATUS[b.status]}</span>` : ''}${b.from_waitlist ? '<span class="tag fila">Veio da fila</span>' : ''}${b.origin === 'balcao' ? '<span class="tag orig">Na hora</span>' : b.origin === 'manual' ? '<span class="tag orig">Encaixe</span>' : ''}</b>
          <small>${U.esc(svcLabel(b.service, b.extras))}${b.pay_method ? ' · ' + ({ pix: 'Pix', dinheiro: 'Dinheiro', cartao: 'Cartão' }[b.pay_method] || '') : ''}${ph ? ` · <a href="${waLink(b)}" target="_blank" rel="noopener">${b.from_waitlist && b.status === 'agendado' ? 'Avisar que a vaga é dele' : 'WhatsApp'}</a>` : ''}</small></div>
        <span class="p">${b.courtesy ? `<span class="tag gold">${U.esc(planOfBooking(b))}</span><small class="cort">${U.money(b.price)} cortesia</small>` : b.plan ? '<span class="tag plano">Plano</span>' : U.money(b.price)}</span>
        <div class="ops">${payPick === b.id ? `<div class="pay-pick"><span>Como ${U.esc(b.name.split(' ')[0])} pagou${+b.price > 0 && b.plan ? ' (adicionais)' : ''}? <b>${U.money(b.price)}</b></span>
              <div class="pp-btns"><button class="ok" data-pay="pix" data-id="${b.id}">Pix</button><button class="ok" data-pay="dinheiro" data-id="${b.id}">Dinheiro</button><button class="ok" data-pay="cartao" data-id="${b.id}">Cartão</button></div>
              <button class="pp-cancel" data-paycancel2>Voltar</button></div>`
          : b.status === 'agendado'
          ? `<button class="ok" data-act="concluido" data-id="${b.id}">Concluir</button>
             <button data-act="faltou" data-id="${b.id}">Faltou</button>
             <button data-act="cancelado" data-id="${b.id}">Cancelar</button>
             ${b.phone ? `<a class="cf-send ${b.confirm_sent ? 'sent' : ''}" data-confirm="${b.id}" href="${confirmLink(b)}" target="_blank" rel="noopener">${b.confirm_sent ? '✓ Confirmação enviada' : 'Enviar confirmação'}</a>` : ''}
             <button class="mv" data-move="${b.id}" aria-expanded="${mv.id === b.id}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7v5l3 2"/><circle cx="12" cy="12" r="9"/></svg>Mudar horário</button>
             <button class="mv" data-svc="${b.id}" aria-expanded="${sv.id === b.id}"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12"/></svg>Mudar serviço</button>`
          : `<button data-act="agendado" data-id="${b.id}">Desfazer</button>`}</div>
        ${mv.id === b.id ? movePanel(b) : ''}${sv.id === b.id ? svcPanel(b) : ''}
      </li>`;
    }).join('') : '<li class="empty">Nenhum agendamento neste dia.</li>';
    renderWait(); renderBlocks(); renderReminders(); if (!rf.hidden) fillReg();
  }

  let payPick = null;

  /* ---------- Lembretes da véspera ---------- */
  function remindLinkBk(b) {
    const d = U.parse(b.date), dd = `${U.wdLong[d.getDay()]}, ${U.pad(d.getDate())}/${U.pad(d.getMonth() + 1)}`;
    const msg = `Olá, ${b.name.split(' ')[0]}! Passando para lembrar do seu horário amanhã na Mirage Barbershop.\n`
      + `${dd} às ${b.time}\n${svcLabel(b.service, b.extras)}\nRua José Alcides de Lima, 3336 - Capão Raso\n\n`
      + 'Se precisar desmarcar ou remarcar, é só responder aqui.';
    return `https://wa.me/55${b.phone}?text=${encodeURIComponent(msg)}`;
  }
  let remOpen = false;
  function renderReminders() {
    let box = $('#remBox');
    if (!box) {
      box = document.createElement('div'); box.id = 'remBox'; box.className = 'rem';
      $('#nextUp').after(box);
      box.addEventListener('click', e => {
        if (e.target.closest('[data-remtoggle]')) { remOpen = !remOpen; return renderReminders(); }
        const r = e.target.closest('[data-remind]');
        if (r && !r.classList.contains('sent')) DB.markReminded(r.dataset.remind).then(renderReminders).catch(() => {});
      });
    }
    const t = new Date(); t.setDate(t.getDate() + 1); const tom = U.iso(t);
    const list = DB.bookings().filter(b => b.date === tom && b.status === 'agendado' && b.phone).sort((a, b) => a.time.localeCompare(b.time));
    if (agDate !== U.iso(new Date()) || !list.length) { box.innerHTML = ''; box.hidden = true; return; }
    box.hidden = false;
    const pend = list.filter(b => !b.reminder_sent).length;
    box.innerHTML = `<button class="rem-head" data-remtoggle aria-expanded="${remOpen}">
        <span><b>Lembretes de amanhã</b><small>${pend ? `${pend} de ${list.length} ainda não ${pend === 1 ? 'enviado' : 'enviados'}` : (list.length === 1 ? 'Lembrete enviado' : `Todos os ${list.length} enviados`)}</small></span>
        <i class="${pend ? 'dot' : 'okdot'}">${pend || '✓'}</i></button>
      ${remOpen ? `<ul class="rem-list">${list.map(b => `<li><div><b>${b.time} · ${U.esc(b.name)}</b><small>${U.esc(svcLabel(b.service, b.extras))}</small></div>
        <a class="cf-send ${b.reminder_sent ? 'sent' : ''}" data-remind="${b.id}" href="${remindLinkBk(b)}" target="_blank" rel="noopener">${b.reminder_sent ? '✓ Enviado' : 'Enviar lembrete'}</a></li>`).join('')}</ul>` : ''}`;
  }

  /* ---------- Mudar serviço ---------- */
  const sv = { id: null, service: null, extras: [] };
  function svcFits(b, svcId) {
    const dur = U.svc(svcId)?.minutes || CONFIG.slotMinutes, s0 = U.toMin(b.time), s1 = s0 + dur;
    const h = hoursOn(b.date);
    if (h && s1 > U.toMin(h[1])) return false;
    return !DB.bookings().some(x => x.date === b.date && x.status !== 'cancelado' && x.id !== b.id
      && s0 < U.toMin(x.time) + (U.svc(x.service)?.minutes || CONFIG.slotMinutes) && s1 > U.toMin(x.time))
      && !DB.blocks().some(k => k.date === b.date && U.toMin(k.time) > s0 && U.toMin(k.time) < s1);
  }
  function svcPanel(b) {
    const main = CONFIG.services.filter(s => !s.addon);
    const host = ADDON_HOSTS.includes(sv.service);
    const total = (U.svc(sv.service)?.price || 0) + (host ? sv.extras.reduce((t, e) => t + (U.svc(e)?.price || 0), 0) : 0);
    const same = sv.service === b.service && [...(host ? sv.extras : [])].sort().join() === [...(b.extras || [])].sort().join();
    return `<div class="move" role="group" aria-label="Mudar serviço de ${U.esc(b.name)}">
      <p class="mv-cur">Atual: <b>${U.esc(svcLabel(b.service, b.extras))}</b></p>
      <div class="sv-list">${main.map(s => { const fit = s.id === b.service || svcFits(b, s.id);
        return `<button type="button" data-svpick="${s.id}" class="${s.id === sv.service ? 'on' : ''}" ${fit ? '' : 'disabled'}>
          <span>${U.esc(s.name)}<small>${fit ? s.minutes + ' min' : 'não cabe: bate no próximo horário'}</small></span><b>${U.money(s.price)}</b></button>`; }).join('')}</div>
      ${host && addons().length ? `<div class="reg-addons"><span class="lbl">Adicionais (junto com o cabelo)</span>${addons().map(a =>
        `<label class="addon-ck"><input type="checkbox" data-svextra="${a.id}" ${sv.extras.includes(a.id) ? 'checked' : ''}><span>${U.esc(a.name)}</span><b>+ ${U.money(a.price)}</b></label>`).join('')}</div>` : ''}
      <div class="mv-actions">
        <button type="button" class="btn-ghost btn-sm" data-svclose>Fechar</button>
        <button type="button" class="btn btn-sm" data-svok ${same ? 'disabled' : ''}>${same ? 'Escolha o novo serviço' : `Salvar · ${U.money(total)}`}</button>
      </div>
      ${b.plan || b.courtesy ? '<p class="mv-cur">O valor do plano/cortesia é recalculado ao salvar.</p>' : ''}
    </div>`;
  }
  $('#agList').addEventListener('change', e => {
    const x = e.target.closest('[data-svextra]'); if (!x) return;
    const id = x.dataset.svextra;
    sv.extras = x.checked ? [...new Set([...sv.extras, id])] : sv.extras.filter(v => v !== id);
    renderAgenda();
  });
  $('#agList').addEventListener('click', e => {
    const t = e.target;
    const op = t.closest('[data-svc]');
    if (op) {
      const b = DB.bookings().find(x => x.id === op.dataset.svc);
      if (sv.id === b.id) { sv.id = null; return renderAgenda(); }
      mv.id = null; Object.assign(sv, { id: b.id, service: b.service, extras: [...(b.extras || [])] }); return renderAgenda();
    }
    if (t.closest('[data-svclose]')) { sv.id = null; return renderAgenda(); }
    const pk = t.closest('[data-svpick]'); if (pk) { sv.service = pk.dataset.svpick; return renderAgenda(); }
    if (t.closest('[data-svok]')) {
      const b = DB.bookings().find(x => x.id === sv.id);
      const extras = ADDON_HOSTS.includes(sv.service) ? sv.extras : [];
      act(async () => {
        await DB.changeService(b.id, sv.service, extras);
        sv.id = null;
        toast(`Serviço de ${b.name.split(' ')[0]} mudado para ${svcLabel(sv.service || b.service, extras)}.`);
      });
    }
  });

  /* ---------- Mudar horário ---------- */
  const mv = { id: null, date: null, time: null, done: null };
  function freeSlotsFor(b, iso) {
    const h = hoursOn(iso); if (!h) return [];
    const dur = U.svc(b.service)?.minutes || CONFIG.slotMinutes, close = U.toMin(h[1]);
    const now = new Date(), isToday = iso === U.iso(now), nowMin = now.getHours() * 60 + now.getMinutes();
    const ranges = DB.bookings().filter(x => x.date === iso && x.status !== 'cancelado' && x.id !== b.id)
      .map(x => { const s = U.toMin(x.time); return [s, s + (U.svc(x.service)?.minutes || CONFIG.slotMinutes)]; })
      .concat(DB.blocks().filter(k => k.date === iso).map(k => { const s = U.toMin(k.time); return [s, s + CONFIG.slotMinutes]; }));
    const out = [];
    for (let m = U.toMin(h[0]); m + dur <= close; m += CONFIG.slotMinutes) {
      if (isToday && m <= nowMin) continue;
      if (!ranges.some(([s, e]) => m < e && m + dur > s)) out.push(U.toTime(m));
    }
    return out;
  }
  function movePanel(b) {
    const t = new Date(); t.setHours(0,0,0,0);
    let days = '';
    for (let i = 0; i < 92; i++) {
      const d = new Date(t); d.setDate(t.getDate() + i); const iso = U.iso(d);
      const n = freeSlotsFor(b, iso).length;
      days += `<button type="button" data-mvday="${iso}" class="${iso === mv.date ? 'on' : ''}" ${n ? '' : 'disabled'}>
        <small>${i === 0 ? 'Hoje' : U.wd[d.getDay()]}</small><b>${d.getDate()}</b><i>${n ? n + ' livres' : hoursOn(U.iso(d)) ? 'lotado' : 'fechado'}</i></button>`;
    }
    const slots = mv.date ? freeSlotsFor(b, mv.date) : [];
    const svc = U.svc(b.service);
    return `<div class="move" role="group" aria-label="Mudar horário de ${U.esc(b.name)}">
      <p class="mv-cur">Atual: <b>${U.longDate(b.date)} · ${b.time}</b> · ${U.esc(svc?.name || '')} (${svc?.minutes || 30} min)</p>
      <div class="mv-days">${days}</div>
      <div class="mv-times">${mv.date ? (slots.length ? slots.map(x => `<button type="button" data-mvtime="${x}" class="${x === mv.time ? 'on' : ''} ${mv.date === b.date && x === b.time ? 'cur' : ''}">${x}</button>`).join('')
        : '<p class="muted">Sem horários livres neste dia.</p>') : '<p class="muted">Escolha o dia.</p>'}</div>
      <div class="mv-actions">
        <button type="button" class="btn-ghost btn-sm" data-mvclose>Fechar</button>
        <button type="button" class="btn btn-sm" data-mvok ${mv.time && !(mv.date === b.date && mv.time === b.time) ? '' : 'disabled'}>${mv.time ? `Mudar para ${U.wd[U.parse(mv.date).getDay()]} ${dmy(mv.date)} às ${mv.time}` : 'Escolha o novo horário'}</button>
      </div>
    </div>`;
  }
  const dmy = iso => { const d = U.parse(iso); return `${U.pad(d.getDate())}/${U.pad(d.getMonth() + 1)}`; };
  function movedNotice(b, oldIso, oldTime) {
    if (!b?.phone) return '';
    const msg = `Olá, ${b.name.split(' ')[0]}! Aqui é da Mirage Barbershop. Seu horário foi alterado de ${U.longDate(oldIso)} às ${oldTime} para ${U.longDate(b.date)} às ${b.time}. Te esperamos!`;
    return `https://wa.me/55${b.phone}?text=${encodeURIComponent(msg)}`;
  }
  $('#agList').addEventListener('click', e => {
    const t = e.target;
    const cs = t.closest('[data-confirm]');
    if (cs && !cs.classList.contains('sent')) {
      const id = cs.dataset.confirm; // o link abre o WhatsApp; aqui só marcamos como enviado
      DB.markConfirmed(id).then(() => renderAgenda()).catch(() => {});
      return;
    }
    const open = t.closest('[data-move]');
    if (open) {
      const b = DB.bookings().find(x => x.id === open.dataset.move);
      if (mv.id === b.id) { mv.id = null; return renderAgenda(); }
      sv.id = null; Object.assign(mv, { id: b.id, date: b.date, time: null }); return renderAgenda();
    }
    if (t.closest('[data-mvclose]')) { mv.id = null; return renderAgenda(); }
    const d = t.closest('[data-mvday]'); if (d) { mv.date = d.dataset.mvday; mv.time = null; return renderAgenda(); }
    const tm = t.closest('[data-mvtime]'); if (tm) { mv.time = tm.dataset.mvtime; return renderAgenda(); }
    if (t.closest('[data-mvok]')) {
      const b = DB.bookings().find(x => x.id === mv.id), old = [b.date, b.time], to = [mv.date, mv.time];
      act(async () => {
        await DB.reschedule(b.id, to[0], to[1]);
        mv.id = null; agDate = to[0];
        const nb = DB.bookings().find(x => x.id === b.id) || { ...b, date: to[0], time: to[1] };
        const wa = movedNotice(nb, old[0], old[1]);
        toastHtml(`Horário de ${U.esc(b.name)} mudado para ${dmy(to[0])} às ${to[1]}.${wa ? ` <a href="${wa}" target="_blank" rel="noopener">Avisar no WhatsApp</a>` : ''}`);
      });
    }
  });
  function toastHtml(html) {
    toast(''); const t = $('#toast'); t.innerHTML = html; clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 8000);
  }

  function confirmLink(b) {
    const d = U.parse(b.date), dd = `${U.wdLong[d.getDay()]}, ${U.pad(d.getDate())}/${U.pad(d.getMonth() + 1)}`;
    const val = b.courtesy ? 'cortesia' : b.plan && !(+b.price) ? 'incluso no seu plano' : U.money(b.price);
    const msg = `Olá, ${b.name.split(' ')[0]}! Seu horário na Mirage Barbershop está confirmado!\n`
      + `${dd} às ${b.time}\n${svcLabel(b.service, b.extras)} - ${val}\nRua José Alcides de Lima, 3336 - Capão Raso\n\n`
      + 'Chegue 5min antes. Se precisar desmarcar ou remarcar, é só responder aqui.';
    return `https://wa.me/55${b.phone}?text=${encodeURIComponent(msg)}`;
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
    const h = hoursOn(agDate); if (!h) return [];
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
    if (e.target.closest('[data-paycancel2]')) { payPick = null; return renderAgenda(); }
    const pm = e.target.closest('[data-pay]');
    if (pm) { payPick = null; return act(() => DB.setStatus(pm.dataset.id, 'concluido', pm.dataset.pay)); }
    const b = e.target.closest('[data-act]'); if (!b) return;
    if (b.dataset.act === 'concluido') {
      const it = DB.bookings().find(x => x.id === b.dataset.id);
      if (it && +it.price > 0 && !it.courtesy) { payPick = it.id; return renderAgenda(); } // pergunta a forma de pagamento
    }
    const fila = b.dataset.act === 'cancelado' && DB.waitlist().some(w => {
      const it = DB.bookings().find(x => x.id === b.dataset.id); return it && w.date === it.date && w.time === it.time; });
    act(async () => { await DB.setStatus(b.dataset.id, b.dataset.act); if (fila) toast('Horário cancelado. O 1º da lista de espera assumiu a vaga. Avise-o pelo WhatsApp.'); });
  });
  document.querySelectorAll('[data-shift]').forEach(b => b.addEventListener('click', () => {
    const d = U.parse(agDate); d.setDate(d.getDate() + +b.dataset.shift); agDate = U.iso(d); renderAgenda();
  }));
  $('#agToday').addEventListener('click', () => { agDate = U.iso(new Date()); renderAgenda(); });
  // calendário: pular para qualquer dia (inclusive meses atrás)
  $('#agPick')?.addEventListener('change', e => { if (e.target.value) { agDate = e.target.value; renderAgenda(); } });

  /* =================== ATENDER AGORA / ENCAIXE =================== */
  const reg = { mode: 'now', plan: null, method: 'pix', seq: 0 };
  const rf = $('#regForm');
  function dayHours(iso) { return hoursOn(iso) || ['08:00', '20:00']; }
  function regDate() { return reg.mode === 'now' ? U.iso(new Date()) : (rf.rdate.value || agDate); }
  function nowSlot() { const d = new Date(); return U.toTime(Math.floor((d.getHours() * 60 + d.getMinutes()) / 30) * 30); }

  function openReg(mode) {
    reg.mode = mode; reg.plan = null;
    if (mode === 'now') { agDate = U.iso(new Date()); renderAgenda(); }
    rf.reset(); rf.hidden = false;
    rf.done.checked = mode === 'now';
    $('#regDateWrap').hidden = mode === 'now';
    rf.rdate.min = U.iso(new Date()); rf.rdate.value = mode === 'now' ? '' : (agDate < U.iso(new Date()) ? U.iso(new Date()) : agDate);
    $('#regTitle').textContent = mode === 'now' ? 'Atender agora · hoje' : 'Encaixar cliente';
    fillReg(mode === 'now' ? nowSlot() : null);
    rf.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setTimeout(() => rf.service.focus({ preventScroll: true }), 350);
  }
  function fillReg(pick) {
    const iso = regDate(), h = dayHours(iso), busy = busyRanges(iso);
    const set = new Set(); for (let m = U.toMin(h[0]); m < U.toMin(h[1]); m += CONFIG.slotMinutes) set.add(U.toTime(m));
    if (pick) set.add(pick);
    const cur = pick || rf.time.value;
    rf.time.innerHTML = [...set].sort().map(t => {
      const m = U.toMin(t), taken = busy.some(([s, e]) => m >= s && m < e);
      return `<option value="${t}">${t}${taken ? ' · ocupado' : ''}</option>`;
    }).join('');
    if (cur) rf.time.value = cur;
    else { const free = [...rf.time.options].find(o => !o.textContent.includes('ocupado')); if (free) rf.time.value = free.value; }
    const svc = rf.service.value;
    rf.service.innerHTML = mainServices().map(s => `<option value="${U.esc(s.id)}">${U.esc(s.name)} — ${U.money(s.price)}</option>`).join('');
    if (svc) rf.service.value = svc;
    updateReg();
  }
  function regExtras() {
    const host = ADDON_HOSTS.includes(rf.service.value), box = $('#regAddons');
    box.hidden = !host || !addons().length;
    if (!box.hidden && !box.childElementCount) box.innerHTML = `<span class="lbl">Adicionais (junto com o cabelo)</span>` + addons().map(a =>
      `<label class="addon-ck"><input type="checkbox" value="${U.esc(a.id)}"><span>${U.esc(a.name)}</span><b>+ ${U.money(a.price)}</b></label>`).join('');
    return host ? [...box.querySelectorAll('input:checked')].map(i => i.value) : [];
  }
  function regCharge() {
    const s = U.svc(rf.service.value), p = reg.plan, pc = planCheck(p, s.id), extras = regExtras(), ex = extrasSum(extras);
    const inc = pc.covered;
    return { s, inc, extras, ex, court: inc && p.situacao === 'cortesia', value: (inc ? (p.situacao === 'cortesia' ? s.price : 0) : s.price) + ex };
  }
  function updateReg() {
    if (rf.hidden) return;
    const iso = regDate(), c = regCharge(), start = U.toMin(rf.time.value || '00:00'), end = start + c.s.minutes;
    // conflitos
    const clash = DB.bookings().filter(b => b.date === iso && b.status !== 'cancelado' && start < U.toMin(b.time) + (U.svc(b.service)?.minutes || 30) && end > U.toMin(b.time));
    const blocked = DB.blocks().some(k => k.date === iso && U.toMin(k.time) < end && U.toMin(k.time) + CONFIG.slotMinutes > start);
    const close = U.toMin(dayHours(iso)[1]);
    const warns = clash.map(b => `${U.esc(b.name)} está marcado às ${b.time} (${U.esc(U.svc(b.service)?.name || '')}).`);
    if (blocked) warns.push('Este horário está bloqueado na agenda.');
    if (end > close) warns.push(`O atendimento termina às ${U.toTime(end)}, depois do fechamento (${U.toTime(close)}).`);
    $('#regWarn').innerHTML = warns.length ? `<div class="warn-box"><b>Atenção</b>${warns.map(w => `<span>${w}</span>`).join('')}<small>Você pode registrar assim mesmo.</small></div>` : '';
    // plano
    const p = reg.plan;
    $('#regPlan').innerHTML = !p ? '' : `<div class="plan-chip ${p.situacao}">${p.situacao === 'cortesia' ? `<b class="gold-txt">${U.esc(p.plan_name)}</b>` : `<b>${U.esc(p.plan_name)}</b>`}
      <span>${pc2(p)}${{ em_dia: 'Mensalista em dia', tolerancia: 'Mensalidade vencida (tolerância)', vencido: 'Plano vencido: cobra valor avulso', pendente: 'Aguardando 1º pagamento: cobra valor avulso', cortesia: 'Cortesia' }[p.situacao] || ''}${p.situacao !== 'vencido' && p.situacao !== 'pendente' && !c.inc ? (planCheck(p, rf.service.value).inc ? ' · cota do mês esgotada (cobra avulso)' : ' · serviço fora do plano') : ''}${quotaText(p) && p.situacao !== 'cortesia' ? `<br>Usado no ciclo: ${quotaText(p)}` : ''}</span></div>`;
    // total + pagamento
    $('#regTotal').innerHTML = c.court ? `<span>Valor</span><b class="gold-txt">Cortesia · ${U.money(c.value)} vai como custo</b>`
      : c.inc ? `<span>Valor</span><b class="ok-t">${c.ex ? 'Plano + ' + U.money(c.ex) + ' adicionais' : 'Incluso no plano'}</b>` : `<span>Valor</span><b>${U.money(c.value)}</b>`;
    $('#regPay').hidden = !rf.done.checked || c.court || c.value <= 0;
    rf.querySelector('.reg-submit').textContent = rf.done.checked ? 'Registrar atendimento' : 'Encaixar na agenda';
  }
  const pc2 = () => '';
  async function regLookup() {
    const d = rf.phone.value.replace(/\D/g, ''), seq = ++reg.seq;
    if (d.length < 10) { reg.plan = null; return updateReg(); }
    if (!rf.name.value.trim()) {
      const known = DB.subs().find(x => x.phone === d) || DB.bookings().filter(b => b.phone === d).sort((a, b) => b.date.localeCompare(a.date))[0];
      if (known) rf.name.value = known.name;
    }
    const p = await DB.checkPlan(d).catch(() => null);
    if (seq === reg.seq) { reg.plan = p; updateReg(); }
  }
  $('#btnNow').addEventListener('click', () => openReg('now'));
  $('#btnFit').addEventListener('click', () => openReg('fit'));
  $('#regClose').addEventListener('click', () => { rf.hidden = true; });
  rf.time.addEventListener('change', updateReg);
  rf.rdate.addEventListener('change', () => { rf.time.value = ''; fillReg(); });
  rf.service.addEventListener('change', updateReg);
  rf.done.addEventListener('change', updateReg);
  $('#regAddons').addEventListener('change', updateReg);
  let regT;
  rf.phone.addEventListener('input', () => {
    const v = rf.phone.value.replace(/\D/g, '').slice(0, 11);
    rf.phone.value = v.length > 6 ? `(${v.slice(0,2)}) ${v.slice(2, v.length - 4)}-${v.slice(-4)}` : v.length > 2 ? `(${v.slice(0,2)}) ${v.slice(2)}` : v;
    clearTimeout(regT); regT = setTimeout(regLookup, 300);
  });
  $('#regPay').addEventListener('click', e => {
    const b = e.target.closest('[data-pm]'); if (!b) return;
    reg.method = b.dataset.pm; $('#regPay').querySelectorAll('[data-pm]').forEach(x => x.setAttribute('aria-pressed', x === b));
  });
  rf.addEventListener('submit', e => {
    e.preventDefault();
    const name = rf.name.value.trim(), phone = rf.phone.value.replace(/\D/g, '');
    if (name.length < 2) return $('#regErr').textContent = 'Informe o nome do cliente.';
    if (phone && phone.length < 10) return $('#regErr').textContent = 'WhatsApp incompleto (ou deixe em branco).';
    $('#regErr').textContent = '';
    const o = { date: regDate(), time: rf.time.value, service: rf.service.value, name, phone,
                origin: reg.mode === 'now' ? 'balcao' : 'manual', done: rf.done.checked, method: reg.method, extras: regExtras() };
    const btn = rf.querySelector('.reg-submit'); btn.disabled = true;
    act(async () => {
      await DB.adminBooking(o);
      rf.hidden = true; agDate = o.date;
      toast(o.done ? `Atendimento de ${name} registrado.` : `${name} encaixado às ${o.time}.`);
    }).finally(() => { btn.disabled = false; });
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

    /* Origem dos atendimentos */
    let ob = $('#origemBox');
    if (!ob) { ob = document.createElement('div'); ob.id = 'origemBox'; ob.className = 'origem'; $('#prevBox').after(ob); }
    const ORIG = [['online', 'Agendados online'], ['balcao', 'Atendidos na hora'], ['manual', 'Encaixes']];
    const tot = services.length || 1;
    ob.innerHTML = `<h2 class="sub">De onde vieram os atendimentos</h2>` + ORIG.map(([k, t]) => {
      const l = services.filter(x => (x.origin || (x.manual ? 'manual' : 'online')) === k);
      const v = l.reduce((a, x) => a + x.price, 0), pct = Math.round(l.length / tot * 100);
      return `<div class="or-row"><div class="or-top"><span>${t}</span><b>${l.length} · ${U.money(v)}</b></div>
        <div class="or-bar"><i class="or-${k}" style="width:${services.length ? pct : 0}%"></i></div></div>`;
    }).join('') + (services.length ? '' : '<p class="muted" style="font-size:13px">Sem atendimentos concluídos no período.</p>');

    /* Por forma de pagamento (atendimentos pagos + mensalidades) */
    let pb = $('#payBox');
    if (!pb) { pb = document.createElement('div'); pb.id = 'payBox'; pb.className = 'origem'; ob.after(pb); }
    const M = { pix: 'Pix', dinheiro: 'Dinheiro', cartao: 'Cartão', '': 'Não informado' }, sum = { pix: 0, dinheiro: 0, cartao: 0, '': 0 };
    services.filter(x => !x.courtesy && +x.price > 0).forEach(x => sum[x.pay_method || ''] += +x.price);
    DB.pays().filter(x => inR(x.date)).forEach(x => sum[x.method] = (sum[x.method] || 0) + x.amount);
    const totPay = Object.values(sum).reduce((a, b) => a + b, 0) || 1;
    pb.innerHTML = '<h2 class="sub">Por forma de pagamento</h2>' + Object.keys(M).filter(k => k || sum['']).map(k =>
      `<div class="or-row"><div class="or-top"><span>${M[k]}</span><b>${U.money(sum[k])}</b></div>
        <div class="or-bar"><i class="pm-${k || 'na'}" style="width:${Math.round(sum[k] / totPay * 100)}%"></i></div></div>`).join('')
      + (sum[''] ? '<p class="muted" style="font-size:12.5px">"Não informado": concluídos antes de existir esta opção.</p>' : '');

    /* Gráfico de ganhos por dia (semana/mês) */
    if (period === 'day') $('#chart').innerHTML = '';
    else {
      const days = []; for (let d = new Date(r[2]); d <= r[3]; d.setDate(d.getDate() + 1)) days.push(U.iso(d));
      const val = days.map(d => services.filter(x => x.date === d).reduce((s, x) => s + x.price, 0) + extras.filter(x => x.date === d).reduce((s, x) => s + x.value, 0));
      const max = Math.max(...val, 1);
      $('#chart').innerHTML = days.map((d, i) => `<div title="${d}: ${U.money(val[i])}"><i style="height:${(val[i] / max) * 100}%"></i>
        <small>${period === 'week' ? U.wd[U.parse(d).getDay()] : (i % 5 === 0 ? U.parse(d).getDate() : '')}</small></div>`).join('');
    }

    /* Previsto: agendamentos ainda não atendidos + mensalidades que vencem no período */
    const today = U.iso(new Date());
    const pend = DB.bookings().filter(x => x.status === 'agendado' && inR(x.date))
      .map(x => ({ ...x, recv: x.courtesy ? 0 : +x.price, late: x.date < today }));
    const subsDue = DB.subs().filter(s => s.status === 'ativo').map(s => ({ s, p: DB.plans().find(p => p.id === s.plan_id) }))
      .filter(({ s, p }) => p && !p.courtesy && inR(s.paid_until) && DB.pays().some(x => x.subscriber_id === s.id));
    const prevBk = pend.reduce((a, x) => a + x.recv, 0), prevSub = subsDue.reduce((a, { p }) => a + +p.price, 0);
    $('#fPrev').textContent = U.money(prevBk + prevSub);
    $('#fPrevBk').textContent = U.money(prevBk); $('#fPrevSub').textContent = U.money(prevSub);
    $('#fTotal').textContent = U.money(gIn - gOut + prevBk + prevSub);
    $('#fPrevInfo').textContent = pend.length ? `${pend.length} ${pend.length === 1 ? 'agendamento' : 'agendamentos'} ainda não ${pend.length === 1 ? 'atendido' : 'atendidos'}` : 'Nenhum agendamento pendente';
    const late = pend.filter(x => x.late).length;
    $('#fPrevWarn').hidden = !late;
    $('#fPrevWarn').textContent = late ? `${late} ${late === 1 ? 'agendamento já passou' : 'agendamentos já passaram'} e não ${late === 1 ? 'foi concluído' : 'foram concluídos'}. Marque como Concluído ou Faltou na agenda.` : '';

    if (finView === 'prev') {
      const prows = [
        ...pend.map(x => ({ date: x.date, t: x.time, title: `${svcLabel(x.service, x.extras)} · ${x.name}`, cat: x.late ? 'Atrasado · conclua na agenda' : x.courtesy ? 'Cortesia' : x.plan && !+x.price ? 'Incluso no plano' : 'Agendamento', v: x.recv, late: x.late })),
        ...subsDue.map(({ s, p }) => ({ date: s.paid_until, t: '', title: `Mensalidade · ${s.name}`, cat: `${p.name} · vence`, v: +p.price }))
      ].sort((p, q) => (p.date + p.t).localeCompare(q.date + q.t));
      $('#finList').innerHTML = prows.length ? prows.map(x => `<li class="entry prev-entry ${x.late ? 'late' : ''}">
        <div><b>${U.esc(x.title)}</b><small>${U.parse(x.date).getDate()}/${U.pad(U.parse(x.date).getMonth() + 1)}${x.t ? ' · ' + x.t : ''} · ${U.esc(x.cat)}</small></div>
        <span class="v prev-v">${U.money(x.v)}</span></li>`).join('') : '<li class="empty">Nada previsto neste período.</li>';
      return;
    }

    /* Lista combinada (realizados) */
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

  let finView = 'real';
  document.querySelectorAll('[data-flist]').forEach(b => b.addEventListener('click', () => {
    finView = b.dataset.flist;
    document.querySelectorAll('[data-flist]').forEach(x => x.setAttribute('aria-pressed', x === b)); renderFin();
  }));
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
  let openPay = null, confirmCancel = null, editSub = null;
  const fmtD = iso => { if (!iso) return '—'; const d = U.parse(iso); return `${U.pad(d.getDate())}/${U.pad(d.getMonth() + 1)}/${d.getFullYear()}`; };
  function editForm(s) {
    const court = DB.plans().find(p => p.id === s.plan_id)?.courtesy;
    return `<form class="edit-sub" data-editform="${s.id}">
      <div class="grid2 nopad">
        <label class="field full">Nome<input name="name" value="${U.esc(s.name)}"></label>
        <label class="field full">WhatsApp<input name="phone" inputmode="numeric" value="${U.esc(s.phone)}"></label>
        <label class="field">Mensalista desde<input name="since" type="date" value="${s.start_date || ''}"></label>
        ${court ? '' : `<label class="field">Vencimento<input name="until" type="date" value="${s.paid_until}"></label>`}
      </div>
      ${court ? '' : '<p class="muted ed-note">Altere o vencimento só para corrigir. Pagamentos novos: use "Registrar pagamento".</p>'}
      <div class="sc-actions"><button type="button" class="btn-ghost btn-sm" data-editclose>Voltar</button><button class="btn btn-sm">Salvar alterações</button></div>
    </form>`;
  }

  function subInfo(s) {
    const today = U.iso(new Date()), plan = DB.plans().find(p => p.id === s.plan_id) || { name: s.plan_id, price: 0, grace_days: 5 };
    const hasPay = DB.pays().some(p => p.subscriber_id === s.id);
    const st = plan.courtesy ? 'cortesia' : !hasPay ? 'pendente' : s.paid_until >= today ? 'em_dia' : addDays(s.paid_until, plan.grace_days) >= today ? 'tolerancia' : 'vencido';
    const from30 = addDays(today, -30);
    const cuts = DB.bookings().filter(b => b.subscriber_id === s.id && b.status === 'concluido' && b.date >= from30).length;
    const paid = DB.pays().filter(p => p.subscriber_id === s.id && p.date >= from30).reduce((a, p) => a + p.amount, 0);
    const next = DB.bookings().filter(b => b.subscriber_id === s.id && b.status === 'agendado' && b.date >= today)
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))[0];
    const cycleFrom = (() => { const d = U.parse(s.paid_until); d.setMonth(d.getMonth() - 1); return U.iso(d); })();
    const cycleTo = addDays(s.paid_until, plan.grace_days || 0);
    const usado = {};
    DB.bookings().filter(b => b.subscriber_id === s.id && b.plan && ['agendado', 'concluido'].includes(b.status) && b.date >= cycleFrom && b.date <= cycleTo)
      .forEach(b => Object.entries(U.svc(b.service)?.uses || { [b.service]: 1 }).forEach(([k, n]) => usado[k] = (usado[k] || 0) + n));
    const courtesyVal = DB.bookings().filter(b => b.subscriber_id === s.id && b.status === 'concluido' && b.courtesy && b.date >= from30).reduce((a, b) => a + +b.price, 0);
    return { plan, st, cuts, paid, next, courtesyVal, usage: plan.quota && st !== 'pendente' ? quotaText({ quota: plan.quota, usado }) : '', days: Math.round((U.parse(s.paid_until) - U.parse(today)) / 864e5) };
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
      <div class="sc-top"><div><b>${U.esc(s.name)}</b><small>${U.esc(i.plan.name)} · ${when}</small><small>Mensalista desde ${fmtD(s.start_date)}</small></div><span class="st-pill ${i.st}">${label}</span></div>
      ${editSub === s.id ? editForm(s) : ''}
      ${i.usage ? `<p class="sc-quota">Cota do ciclo: <b>${i.usage}</b></p>` : ''}
      <div class="sc-stats"><span><b>${i.cuts}</b> atendimentos em 30 dias</span><span><b>${U.money(i.paid)}</b> pagos</span><span><b>${perCut}</b></span></div>
      ${i.next ? `<p class="sc-next">Próximo horário: ${dm(i.next.date)} às ${i.next.time}</p>` : ''}
      ${openPay === s.id ? `<form class="pay-form" data-pay="${s.id}">
          <div class="seg" role="radiogroup">${Object.entries(METHOD).map(([k, v], n) => `<button type="button" data-m="${k}" aria-pressed="${n === 0}">${v}</button>`).join('')}</div>
          <div class="grid2 nopad"><label class="field">Valor (R$)<input name="amount" inputmode="decimal" value="${String(i.plan.price).replace('.', ',')}"></label>
          <label class="field">Data<input name="date" type="date" value="${U.iso(new Date())}"></label></div>
          <div class="sc-actions"><button type="button" class="btn-ghost btn-sm" data-paycancel>Voltar</button><button class="btn btn-sm">Confirmar pagamento</button></div>
        </form>` : `<div class="sc-actions">
          <button class="btn btn-sm" data-openpay="${s.id}">Registrar pagamento</button>
          <a class="btn-ghost btn-sm" href="${remindLink(s, i)}" target="_blank" rel="noopener">${i.st === 'em_dia' ? 'Lembrar' : 'Cobrar'}</a>
          <button class="btn-ghost btn-sm" data-editsub="${s.id}">Editar</button>
          <button class="btn-ghost btn-sm danger" data-cancelsub="${s.id}">${confirmCancel === s.id ? 'Confirmar?' : 'Cancelar plano'}</button>
        </div>`}
    </li>`;
  }

  function courtesyCard(s) {
    const i = subInfo(s);
    return `<li class="sub-card cortesia">
      ${editSub === s.id ? editForm(s) : ''}
      <div class="sc-top"><div><b>${U.esc(s.name)}</b><small>Cortesia · não gera cobrança</small><small>Desde ${fmtD(s.start_date)}</small></div><span class="st-pill gold"><span class="gold-txt">${U.esc(i.plan.name)}</span></span></div>
      <div class="sc-stats"><span><b>${i.cuts}</b> cortes em 30 dias</span><span><b>${U.money(i.courtesyVal)}</b> em cortesia (lançado como custo)</span></div>
      ${i.next ? `<p class="sc-next">Próximo horário: ${dm(i.next.date)} às ${i.next.time}</p>` : ''}
      <div class="sc-actions"><button class="btn-ghost btn-sm" data-editsub="${s.id}">Editar</button><button class="btn-ghost btn-sm danger" data-cancelsub="${s.id}">${confirmCancel === s.id ? 'Confirmar?' : 'Encerrar cortesia'}</button></div>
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
      <small>${p.quota ? 'Por mês: ' + Object.entries(p.quota).map(([k, n]) => `${n} ${n === 1 ? (QUOTA_LABEL[k] || [k])[0] : (QUOTA_LABEL[k] || [k, k + 's'])[1]}`).join(' + ') : 'Inclui: ' + (p.includes || []).map(id => U.esc(U.svc(id)?.name || id)).join(', ')} · ${p.max_open} horário por vez${p.courtesy ? '' : ` · ${p.grace_days} dias de tolerância`}</small></div>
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
    f.amount.closest('label').hidden = c; f.method.closest('label').hidden = c; f.paydate.closest('label').hidden = c || !f.method.value;
    if (!f.since.value) f.since.value = U.iso(new Date());
    if (!f.paydate.value) f.paydate.value = U.iso(new Date());
    if (p && !c) f.amount.value = String(p.price).replace('.', ',');
  }
  $('#subForm').plan.addEventListener('change', syncSubForm);
  $('#subForm').method.addEventListener('change', syncSubForm);
  $('#subForm').since.addEventListener('change', e => { const f = e.target.form; if (f.paydate.value < e.target.value) f.paydate.value = e.target.value; });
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
    if (f.since.value && f.since.value > U.iso(new Date())) return err.textContent = 'A data de entrada não pode ser no futuro.';
    if (method && f.paydate.value && f.since.value && f.paydate.value < f.since.value) return err.textContent = 'O pagamento não pode ser antes da data de entrada.';
    err.textContent = '';
    act(async () => {
      const today = U.iso(new Date()), since = f.since.value || today, payDate = f.paydate.value || today;
      const row = await DB.addSub({ name, phone, plan_id: f.plan.value, start_date: since, paid_until: addDays(since, -1), status: 'ativo' });
      if (method && !courtesy) await DB.registerPayment(row.id, method, amount, payDate);
      f.reset(); f.closest('details').open = false; syncSubForm();
      toast(courtesy ? `${name} cadastrado no plano ${pl.name} (cortesia).` : method ? `${name} cadastrado. Plano válido por 1 mês.` : `${name} cadastrado. Registre o pagamento para ativar o plano.`);
    });
  });
  $('#plaLists').addEventListener('click', e => {
    const t = e.target;
    if (t.closest('[data-openpay]')) { openPay = t.closest('[data-openpay]').dataset.openpay; confirmCancel = null; return renderPlans(); }
    if (t.closest('[data-paycancel]')) { openPay = null; return renderPlans(); }
    if (t.closest('[data-editsub]')) { editSub = t.closest('[data-editsub]').dataset.editsub; openPay = null; return renderPlans(); }
    if (t.closest('[data-editclose]')) { editSub = null; return renderPlans(); }
    const m = t.closest('.pay-form [data-m]');
    if (m) { m.parentElement.querySelectorAll('[data-m]').forEach(x => x.setAttribute('aria-pressed', x === m)); return; }
    const c = t.closest('[data-cancelsub]');
    if (c) {
      if (confirmCancel !== c.dataset.cancelsub) { confirmCancel = c.dataset.cancelsub; return renderPlans(); }
      confirmCancel = null; act(() => DB.updateSub(c.dataset.cancelsub, { status: 'cancelado' }));
    }
  });
  $('#plaLists').addEventListener('submit', e => {
    const ef = e.target.closest('.edit-sub');
    if (ef) {
      e.preventDefault();
      const name = ef.name.value.trim(), phone = ef.phone.value.replace(/\D/g, ''), since = ef.since.value;
      if (name.length < 2 || phone.length < 10 || !since) return toast('Preencha nome, WhatsApp (com DDD) e a data de entrada.');
      if (since > U.iso(new Date())) return toast('A data de entrada não pode ser no futuro.');
      const patch = { name, phone, start_date: since }; if (ef.until) patch.paid_until = ef.until.value;
      editSub = null;
      return act(async () => { await DB.updateSub(ef.dataset.editform, patch); toast(`Dados de ${name} atualizados.`); });
    }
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
  else if (isRecovery) {
    // veio pelo link do e-mail: mostra "Criar nova senha" antes de abrir o painel
    $('#login').hidden = false; $('#panel').hidden = true; authView('reset');
    sb.auth.onAuthStateChange(ev => { if (ev === 'PASSWORD_RECOVERY') authView('reset'); });
  }
  else sb.auth.getSession().then(r => show(r.data.session));
})();
