(() => {
  /* Sempre abrir no topo, com a logo */
  try { history.scrollRestoration = 'manual'; } catch {}
  if (location.hash) { try { history.replaceState(null, '', location.pathname + location.search); } catch {} }
  const toTop = () => scrollTo({ top: 0, left: 0, behavior: 'instant' });
  toTop(); addEventListener('load', toTop);
  addEventListener('pageshow', e => { if (e.persisted) toTop(); });

  const $ = s => document.querySelector(s);
  const state = { date: null, time: null, service: null, wait: false, waiting: 0, plan: null, extras: [] };
  const MAX_FILA = 5;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- Conteúdo fixo ---------- */
  function renderServices() {
    const ad = addons();
    $('#addonList').innerHTML = ad.length ? `<p class="addon-title">Adicionais <span>feitos junto com o cabelo</span></p>
      <ul class="addon-list">${ad.map(s => `<li><span>${U.esc(s.name)}</span><b>+ ${U.money(s.price)}</b></li>`).join('')}</ul>` : '';
    $('#serviceList').innerHTML = mainServices().map(s => `
      <li class="svc"><div><b>${U.esc(s.name)}</b><span>${U.esc(s.desc)} · ${s.minutes} min</span></div><strong>${U.money(s.price)}</strong></li>`).join('');
  }
  const today = new Date().getDay();
  $('#hoursList').innerHTML = [1,2,3,4,5,6,0].map(d => { const h = CONFIG.hours[d];
    const cls = [h ? '' : 'off', d === today ? 'today' : ''].join(' ').trim();
    return `<li${cls ? ` class="${cls}"` : ''}><span>${U.wdLong[d]}${d === today ? ' · hoje' : ''}</span><b>${h ? h[0] + ' – ' + h[1] : 'Fechado'}</b></li>`; }).join('');
  $('#yr').textContent = new Date().getFullYear();

  /* ---------- Passos ---------- */
  let cur = 1;
  function go(n) {
    cur = n;
    document.querySelectorAll('.step').forEach(el => { el.hidden = +el.dataset.step !== n; });
    document.querySelectorAll('.steps li').forEach((li, i) => li.classList.toggle('on', i < n));
    centerPanel();
  }
  /* Leva ao agendamento: título "Agendamento / Reserve sua cadeira." logo abaixo do cabeçalho */
  function centerPanel() {
    const title = $('#agendar .eyebrow'), head = $('.top')?.offsetHeight || 64;
    const top = scrollY + title.getBoundingClientRect().top - head - 14;
    scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth' });
  }
  document.querySelectorAll('a[href="#agendar"]').forEach(a => a.addEventListener('click', e => {
    e.preventDefault();
    const sec = $('#agendar');
    if (sec.classList.contains('in')) centerPanel();
    else { sec.classList.add('in'); setTimeout(centerPanel, reduce ? 0 : 360); } // espera o efeito de entrada
  }));
  document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', () => go(+b.dataset.back)));

  /* ---------- Dados ---------- */
  function rangeDates() {
    const t = new Date(); t.setHours(0,0,0,0);
    const e = new Date(t); e.setDate(t.getDate() + CONFIG.daysAhead - 1);
    return [U.iso(t), U.iso(e)];
  }
  async function refresh() {
    try { await DB.loadPublic(...rangeDates()); renderDays(); }
    catch (e) { $('#days').innerHTML = ''; $('#times').innerHTML = `<p class="muted">${errMsg(e)}</p>`; }
  }

  /* ---------- Horários: livre, fila ou indisponível ---------- */
  function slotsFor(iso) {
    const h = CONFIG.hours[U.parse(iso).getDay()];
    if (!h) return [];
    const busy = busyRanges(iso), now = new Date();
    const isToday = iso === U.iso(now), nowMin = now.getHours()*60 + now.getMinutes();
    const starts = DB.bookings().filter(b => b.date === iso && b.status !== 'cancelado');
    const out = [];
    for (let m = U.toMin(h[0]); m < U.toMin(h[1]); m += CONFIG.slotMinutes) {
      const time = U.toTime(m), past = isToday && m <= nowMin + 15;
      const taken = busy.some(([s,e]) => m >= s && m < e);
      const bk = starts.find(b => b.time === time);
      let st = 'free';
      if (past) st = 'off';
      else if (taken) st = bk && (bk.waiting || 0) < MAX_FILA ? 'wait' : 'off';
      out.push({ time, st, waiting: bk?.waiting || 0 });
    }
    return out;
  }

  function renderDays() {
    const t = new Date(); t.setHours(0,0,0,0);
    let html = '', first = null;
    for (let i = 0; i < CONFIG.daysAhead; i++) {
      const d = new Date(t); d.setDate(t.getDate() + i);
      const iso = U.iso(d), closed = !CONFIG.hours[d.getDay()];
      const sl = closed ? [] : slotsFor(iso);
      const free = sl.filter(s => s.st === 'free').length, wait = sl.filter(s => s.st === 'wait').length;
      if (!first && free) first = iso;
      const info = closed ? 'fechado' : free ? `${free} livres` : wait ? 'só fila' : 'lotado';
      html += `<button class="day" style="--i:${i}" role="option" data-date="${iso}" ${closed || (!free && !wait) ? 'disabled' : ''}>
        <small>${i === 0 ? 'Hoje' : U.wd[d.getDay()]}</small><b>${d.getDate()}</b><i>${info}</i></button>`;
    }
    $('#days').innerHTML = html;
    if (!state.date || !document.querySelector(`.day[data-date="${state.date}"]:not([disabled])`)) state.date = first;
    selectDay(state.date);
    const sel = document.querySelector('.day[aria-selected="true"]'), strip = $('#days');
    if (sel) strip.scrollLeft = sel.offsetLeft - (strip.clientWidth - sel.offsetWidth) / 2;
  }

  function selectDay(iso) {
    document.querySelectorAll('.day').forEach(b => b.setAttribute('aria-selected', b.dataset.date === iso));
    if (!iso) { $('#times').innerHTML = '<p class="muted">Sem horários nos próximos dias.</p>'; return; }
    const d = U.parse(iso);
    $('#monthLabel').textContent = `${U.months[d.getMonth()]} ${d.getFullYear()}`;
    $('#times').innerHTML = slotsFor(iso).map((s, i) => {
      if (s.st === 'free') return `<button class="time" style="--i:${i}" role="option" data-time="${s.time}">${s.time}</button>`;
      if (s.st === 'wait') return `<button class="time wait" style="--i:${i}" role="option" data-time="${s.time}" data-wait="${s.waiting}"
        aria-label="${s.time} ocupado. Entrar na lista de espera">${s.time}<small>lista de espera</small></button>`;
      return `<button class="time" style="--i:${i}" disabled aria-label="${s.time} indisponível">${s.time}</button>`;
    }).join('');
  }

  $('#days').addEventListener('click', e => {
    const b = e.target.closest('.day:not([disabled])'); if (!b) return;
    state.date = b.dataset.date; selectDay(state.date);
  });
  $('#times').addEventListener('click', e => {
    const b = e.target.closest('.time:not([disabled])'); if (!b) return;
    state.time = b.dataset.time;
    state.wait = b.classList.contains('wait');
    state.waiting = +(b.dataset.wait || 0);
    b.classList.add('pick');
    setTimeout(() => { renderServicePick(); go(2); }, 160);
  });

  /* ---------- Aviso da lista de espera ---------- */
  function waitAlert(pos, done) {
    return `<div class="wl-alert" role="note">
      <span class="tag"><svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h10M4 18h6"/></svg>Lista de espera</span>
      <strong>${done ? 'Você está na fila deste horário.' : 'Este horário já está reservado.'}<br><em>Se o cliente desmarcar, a vez é sua.</em></strong>
      <p>Se o horário for liberado, ele passa automaticamente para o 1º da fila, e a barbearia confirma com você pelo WhatsApp.</p>
      <div class="pos">${done ? 'Sua posição na fila:' : 'Você será o'} <b>${pos}º</b>${done ? '' : ' da fila'}</div>
    </div>`;
  }

  /* ---------- Serviço ---------- */
  function fits(svc) {
    const start = U.toMin(state.time), end = start + svc.minutes;
    const close = U.toMin(CONFIG.hours[U.parse(state.date).getDay()][1]);
    let ranges = busyRanges(state.date);
    if (state.wait) { // ignora o agendamento que pode ser desmarcado
      const bk = DB.bookings().find(b => b.date === state.date && b.time === state.time && b.status !== 'cancelado');
      const s = start, e = s + (bk?.minutes || U.svc(bk?.service)?.minutes || CONFIG.slotMinutes);
      ranges = ranges.filter(([a, b]) => !(a === s && b === e));
    }
    return end <= close && !ranges.some(([s,e]) => start < e && end > s);
  }
  function renderServicePick() {
    $('#pickedWhen').innerHTML = `<span>${U.longDate(state.date)}</span><b>${state.time}</b>`;
    $('#waitNote2').innerHTML = state.wait ? waitAlert(state.waiting + 1) : '';
    $('#addonBox').hidden = true; state.extras = [];
    $('#svcPick').innerHTML = mainServices().map((s, i) => {
      const can = fits(s);
      return `<button class="svc-opt" style="--i:${i}" role="radio" aria-checked="false" data-id="${U.esc(s.id)}" ${can ? '' : 'disabled'}>
        <i class="radio" aria-hidden="true"></i><span><b>${U.esc(s.name)}</b><small>${can ? U.esc(s.desc) + ' · ' + s.minutes + ' min' : 'Não cabe neste horário'}</small></span>
        <strong>${U.money(s.price)}</strong></button>`;
    }).join('');
  }
  $('#svcPick').addEventListener('click', e => {
    const b = e.target.closest('.svc-opt:not([disabled])'); if (!b) return;
    state.service = b.dataset.id;
    if (!state.wait && ADDON_HOSTS.includes(state.service) && addons().length) {
      document.querySelectorAll('.svc-opt').forEach(x => x.setAttribute('aria-checked', x === b));
      state.extras = [];
      $('#addonBox').innerHTML = `<p class="addon-q">Quer adicionar? <span>Feito junto, sem tempo extra</span></p>` +
        addons().map(a => `<button type="button" class="addon" data-addon="${U.esc(a.id)}" aria-pressed="false">
          <span class="box" aria-hidden="true"></span><span class="nm">${U.esc(a.name)}</span><b>+ ${U.money(a.price)}</b></button>`).join('') +
        `<button type="button" class="btn btn-lg" id="addonGo">Continuar</button>`;
      $('#addonBox').hidden = false;
      $('#addonBox').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'nearest' });
      return;
    }
    toStep3();
  });
  $('#addonBox').addEventListener('click', e => {
    const a = e.target.closest('[data-addon]');
    if (a) { const on = a.getAttribute('aria-pressed') !== 'true'; a.setAttribute('aria-pressed', on);
      state.extras = [...document.querySelectorAll('.addon[aria-pressed="true"]')].map(x => x.dataset.addon); return; }
    if (e.target.closest('#addonGo')) toStep3();
  });
  function toStep3() {
    $('#waitNote3').innerHTML = state.wait ? waitAlert(state.waiting + 1) : '';
    state.plan = null; $('#planNote').innerHTML = '';
    $('#summary').innerHTML = summaryHTML(); lookupPlan();
    $('#submitBtn').textContent = state.wait ? 'Entrar na lista de espera' : 'Confirmar agendamento';
    $('#formErr').textContent = ''; go(3);
  }

  const covered = () => !state.wait && planCheck(state.plan, state.service).covered;
  function summaryHTML() {
    const s = U.svc(state.service);
    const ex = extrasSum(state.extras);
    const val = !covered() ? `<b>${U.money(s.price + ex)}</b>`
      : state.plan.situacao === 'cortesia' ? `<b class="incl gold-txt">Cortesia · ${U.esc(state.plan.plan_name)}</b>`
      : ex ? `<b class="incl">Plano + ${U.money(ex)} <small>(adicionais)</small></b>` : '<b class="incl">Incluso no plano</b>';
    return `<div><span>Quando</span><b>${U.longDate(state.date)} · ${state.time}</b></div>
            <div><span>Serviço</span><b>${U.esc(svcLabel(state.service, state.extras))}</b></div>
            <div><span>Valor</span>${val}</div>`;
  }

  /* ---------- Mensalista? (reconhecido pelo WhatsApp) ---------- */
  let planT, planSeq = 0;
  function renderPlan() {
    const p = state.plan, box = $('#planNote');
    $('#summary').innerHTML = summaryHTML();
    if (!p || state.wait) { box.innerHTML = ''; return; }
    const name = U.esc(p.plan_name), pc = planCheck(p, state.service), inc = pc.inc, qt = quotaText(p);
    let cls = 'ok', title = `Mensalista · ${name}`, text = 'Este atendimento está incluso no seu plano.';
    if (p.situacao === 'cortesia') {
      if (inc) { cls = 'gold'; title = `<span class="gold-txt">${name}</span>`; text = 'Atendimento por cortesia. Você não paga nada por este horário.'; }
      else { cls = 'info'; title = `<span class="gold-txt">${name}</span>`; text = 'Este serviço não faz parte da sua cortesia e será cobrado no valor avulso.'; }
    }
    else if (!inc) { cls = 'info'; text = 'Este serviço não faz parte do seu plano e será cobrado no valor avulso.'; }
    else if (inc && pc.ok && !pc.quotaOk) { cls = 'info'; text = `Você já usou a cota do plano neste mês (${qt}). Este será cobrado no valor avulso.`; }
    else if (p.situacao === 'tolerancia') { cls = 'warn'; text = 'Incluso no plano, mas a mensalidade venceu. Regularize na barbearia (Pix, dinheiro ou cartão).'; }
    else if (p.situacao === 'pendente') { cls = 'bad'; title = `Plano ${name} aguardando ativação`; text = 'Seu plano será ativado após o 1º pagamento na barbearia. Por enquanto este horário será cobrado no valor avulso.'; }
    else if (p.situacao === 'vencido') { cls = 'bad'; title = `Plano ${name} vencido`; text = 'Este horário será cobrado no valor avulso. Renove sua mensalidade na barbearia (Pix, dinheiro ou cartão).'; }
    if (inc && covered() && p.abertos >= p.max_open) { cls = 'bad'; text = `Você já tem ${p.abertos} horário marcado pelo plano. Mensalistas podem ter ${p.max_open} por vez.`; }
    const usage = qt && pc.ok && pc.quotaOk && p.situacao !== 'cortesia' ? `<small class="quota">Usado neste ciclo: ${qt}</small>` : '';
    box.innerHTML = `<div class="plan-note ${cls}"><b>${title}</b><span>${text}</span>${usage}</div>`;
  }
  async function lookupPlan() {
    const d = phone.value.replace(/\D/g, ''), seq = ++planSeq;
    if (d.length < 10) { if (state.plan) { state.plan = null; renderPlan(); } return; }
    const p = await DB.checkPlan(d).catch(() => null);
    if (seq !== planSeq) return;
    state.plan = p; renderPlan();
  }

  /* ---------- Telefone ---------- */
  const phone = $('#form [name=phone]');
  phone.addEventListener('input', () => {
    const v = phone.value.replace(/\D/g, '').slice(0, 11);
    phone.value = v.length > 6 ? `(${v.slice(0,2)}) ${v.slice(2, v.length - 4)}-${v.slice(-4)}`
               : v.length > 2 ? `(${v.slice(0,2)}) ${v.slice(2)}` : v;
    clearTimeout(planT); planT = setTimeout(lookupPlan, 350);
  });

  /* ---------- Confirmar ---------- */
  $('#form').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, btn = $('#submitBtn'), label = btn.textContent;
    const name = f.name.value.trim(), digits = phone.value.replace(/\D/g, '');
    if (name.length < 2) return $('#formErr').textContent = 'Informe seu nome.';
    if (digits.length < 10) return $('#formErr').textContent = 'Informe um WhatsApp válido com DDD.';
    if (!f.dataset.confirmed) { openConfirm(name, phone.value); return; }
    delete f.dataset.confirmed;

    btn.disabled = true; btn.textContent = 'Enviando…'; $('#formErr').textContent = '';
    const payload = { date: state.date, time: state.time, service: state.service, name, phone: digits, extras: state.extras };
    try {
      const who = `<div><span>Cliente</span><b>${U.esc(name)}</b></div>`;
      if (state.wait) {
        const pos = await DB.joinWaitlist(payload);
        $('#doneIcon').className = 'check wait';
        $('#doneTitle').textContent = 'Você entrou na lista de espera';
        $('#doneWait').innerHTML = waitAlert(pos, true);
        $('#doneText').textContent = 'Fique de olho no seu WhatsApp. Se a vaga for sua, a barbearia te avisa.';
        $('#waCancel').hidden = true;
      } else {
        await DB.createBooking(payload);
        $('#doneIcon').className = 'check';
        $('#doneTitle').textContent = 'Horário reservado';
        $('#doneWait').innerHTML = '';
        $('#doneText').textContent = 'Chegue com 5 minutos de antecedência.';
        $('#waCancel').hidden = false;
      }
      $('#doneSummary').innerHTML = who + summaryHTML();
      setDoneActions(name);
      f.reset(); state.plan = null; $('#planNote').innerHTML = ''; go(4); refresh();
    } catch (err) {
      $('#formErr').textContent = errMsg(err);
      if (/HORARIO_OCUPADO|HORARIO_LIVRE|FILA_CHEIA/.test(String(err?.message))) refresh();
    } finally { btn.disabled = false; btn.textContent = label; }
  });

  /* ---------- Depois de agendar: agenda do celular + WhatsApp ---------- */
  const SHOP_WA = '5541995155410', SHOP_ADDR = 'Rua José Alcides de Lima, 3336 - Capão Raso, Curitiba - PR';
  let lastBooking = null;
  function setDoneActions(name) {
    const show = !state.wait;
    $('#doneActions').hidden = !show; if (!show) return;
    const s = U.svc(state.service), label = svcLabel(state.service, state.extras);
    const start = U.parse(state.date); const [h, m] = state.time.split(':').map(Number); start.setHours(h, m, 0, 0);
    const end = new Date(start.getTime() + (s.minutes || 60) * 60000);
    const value = $('#summary div:nth-child(3) b')?.textContent || '';
    lastBooking = { name, label, start, end, value };
    const d = start, dd = `${U.wdLong[d.getDay()]}, ${U.pad(d.getDate())}/${U.pad(d.getMonth() + 1)}`;
    const msg = `Olá! Acabei de agendar pelo site da Mirage Barbershop.\n\n` +
      `Nome: ${name}\nData: ${dd}\nHorário: ${state.time}\nServiço: ${label}\nValor: ${value}\n\nPode confirmar, por favor?`;
    $('#waConfirm').href = `https://wa.me/${SHOP_WA}?text=${encodeURIComponent(msg)}`;
    const g = x => x.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    $('#gCal').href = 'https://calendar.google.com/calendar/render?action=TEMPLATE'
      + `&text=${encodeURIComponent('Mirage Barbershop · ' + label)}&dates=${g(start)}/${g(end)}`
      + `&details=${encodeURIComponent('Agendado pelo site. Chegue 5 min antes. WhatsApp: (41) 99515-5410')}&location=${encodeURIComponent(SHOP_ADDR)}`;
  }
  $('#addCal').addEventListener('click', () => {
    if (!lastBooking) return;
    const b = lastBooking, z = x => x.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Mirage Barbershop//Agenda//PT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      'BEGIN:VEVENT', `UID:${z(b.start)}-${Math.random().toString(36).slice(2)}@mirage`, `DTSTAMP:${z(new Date())}`,
      `DTSTART:${z(b.start)}`, `DTEND:${z(b.end)}`, `SUMMARY:Mirage Barbershop · ${b.label}`,
      `LOCATION:${SHOP_ADDR.replace(/,/g, '\\,')}`, `DESCRIPTION:Valor: ${b.value.replace(/,/g, '\\,')}. Chegue 5 min antes. WhatsApp: (41) 99515-5410`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Amanhã você tem horário na Mirage Barbershop', 'TRIGGER:-P1D', 'END:VALARM',
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Seu horário na Mirage é daqui a 2 horas', 'TRIGGER:-PT2H', 'END:VALARM',
      'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'horario-mirage.ics';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000);
  });

  /* ---------- Pop-up: confirmar nome e WhatsApp ---------- */
  const cf = $('#confirm');
  function openConfirm(name, ph) {
    $('#cfName').textContent = name; $('#cfPhone').textContent = ph;
    cf.hidden = false; document.body.classList.add('cf-open');
    requestAnimationFrame(() => cf.classList.add('on'));
    setTimeout(() => $('#cfOk').focus(), 50);
  }
  function closeConfirm() { cf.classList.remove('on'); document.body.classList.remove('cf-open'); setTimeout(() => cf.hidden = true, 200); }
  $('#cfEdit').addEventListener('click', () => { closeConfirm(); setTimeout(() => $('#form [name=phone]').focus(), 220); });
  $('#cfOk').addEventListener('click', () => { closeConfirm(); const f = $('#form'); f.dataset.confirmed = '1'; f.requestSubmit(); });
  cf.addEventListener('click', e => { if (e.target === cf) closeConfirm(); });
  addEventListener('keydown', e => { if (e.key === 'Escape' && !cf.hidden) closeConfirm(); });

  $('#again').addEventListener('click', () => { Object.assign(state, { time: null, service: null, wait: false }); go(1); refresh(); });

  /* ---------- Início ---------- */
  renderServices();
  $('#times').innerHTML = '<p class="muted">Carregando horários…</p>';
  DB.loadServices().then(renderServices).finally(refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && cur === 1) refresh(); });

  /* ---------- Cabeçalho, revelar e CTA fixo ---------- */
  const top = $('.top'), dock = $('#dock'), hero = $('.hero');
  const visible = new Set();
  const dockIo = new IntersectionObserver(es => {
    es.forEach(en => en.isIntersecting ? visible.add(en.target) : visible.delete(en.target));
    const on = visible.size === 0;
    dock.classList.toggle('on', on); dock.setAttribute('aria-hidden', !on);
    dock.querySelector('a').tabIndex = on ? 0 : -1;
  }, { threshold: 0 });
  [$('.hero .cta'), $('#agendar'), $('.final'), $('.foot')].forEach(el => dockIo.observe(el));
  addEventListener('scroll', () => top.classList.toggle('scrolled', scrollY > 8), { passive: true });
  const io = new IntersectionObserver(es => es.forEach(en => { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } }), { threshold: .08 });
  document.querySelectorAll('[data-reveal]').forEach(el => io.observe(el));
})();
