(() => {
  const $ = s => document.querySelector(s);
  const state = { date: null, time: null, service: null };
  let ready = false;

  /* ---------- Conteúdo fixo ---------- */
  function renderServices() {
    $('#serviceList').innerHTML = CONFIG.services.map(s => `
      <li class="svc"><div><b>${U.esc(s.name)}</b><span>${U.esc(s.desc)} · ${s.minutes} min</span></div><i aria-hidden="true"></i><strong>${U.money(s.price)}</strong></li>`).join('');
  }
  const order = [1,2,3,4,5,6,0];
  $('#hoursList').innerHTML = order.map(d => { const h = CONFIG.hours[d];
    return `<li${h ? '' : ' class="off"'}><span>${U.wdLong[d]}</span><b>${h ? h[0] + ' – ' + h[1] : 'Fechado'}</b></li>`; }).join('');
  $('#yr').textContent = new Date().getFullYear();

  /* Menu mobile */
  const burger = $('#burger'), nav = $('#nav');
  const setMenu = o => { document.body.classList.toggle('menu-open', o); burger.setAttribute('aria-expanded', o); burger.setAttribute('aria-label', o ? 'Fechar menu' : 'Abrir menu'); };
  burger.addEventListener('click', () => setMenu(!document.body.classList.contains('menu-open')));
  nav.addEventListener('click', e => { if (e.target.closest('a')) setMenu(false); });
  addEventListener('keydown', e => { if (e.key === 'Escape') setMenu(false); });

  /* ---------- Passos ---------- */
  let cur = 1;
  function go(n) {
    const back = n < cur; cur = n;
    document.querySelectorAll('.step').forEach(el => { el.hidden = +el.dataset.step !== n; el.classList.toggle('back-anim', back); });
    document.querySelectorAll('.steps li').forEach((li, i) => li.classList.toggle('on', i < n));
    $('#agendar').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  }
  document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', () => go(+b.dataset.back)));

  /* ---------- Dados ---------- */
  function rangeDates() {
    const t = new Date(); t.setHours(0,0,0,0);
    const e = new Date(t); e.setDate(t.getDate() + CONFIG.daysAhead - 1);
    return [U.iso(t), U.iso(e)];
  }
  async function refresh() {
    try { await DB.loadPublic(...rangeDates()); ready = true; renderDays(); }
    catch (e) {
      ready = false;
      $('#days').innerHTML = '';
      $('#times').innerHTML = `<p class="muted">${errMsg(e)}</p>`;
    }
  }

  /* ---------- Dias ---------- */
  function renderDays() {
    const today = new Date(); today.setHours(0,0,0,0);
    let html = '', firstOpen = null;
    for (let i = 0; i < CONFIG.daysAhead; i++) {
      const d = new Date(today); d.setDate(today.getDate() + i);
      const iso = U.iso(d), closed = !CONFIG.hours[d.getDay()];
      const free = closed ? 0 : slotsFor(iso).filter(s => s.free).length;
      if (!firstOpen && free) firstOpen = iso;
      html += `<button class="day" style="--i:${i}" role="option" data-date="${iso}" ${closed || !free ? 'disabled' : ''}>
        <small>${i === 0 ? 'Hoje' : U.wd[d.getDay()]}</small><b>${d.getDate()}</b><i>${closed ? 'fechado' : free ? free + ' livres' : 'lotado'}</i></button>`;
    }
    $('#days').innerHTML = html;
    if (!state.date || !document.querySelector(`.day[data-date="${state.date}"]:not([disabled])`)) state.date = firstOpen;
    selectDay(state.date);
  }

  function slotsFor(iso) {
    const h = CONFIG.hours[U.parse(iso).getDay()];
    if (!h) return [];
    const busy = busyRanges(iso), now = new Date();
    const isToday = iso === U.iso(now), nowMin = now.getHours()*60 + now.getMinutes();
    const out = [];
    for (let m = U.toMin(h[0]); m < U.toMin(h[1]); m += CONFIG.slotMinutes) {
      const taken = busy.some(([s,e]) => m >= s && m < e);
      out.push({ time: U.toTime(m), free: !taken && !(isToday && m <= nowMin + 15) });
    }
    return out;
  }

  function selectDay(iso) {
    document.querySelectorAll('.day').forEach(b => b.setAttribute('aria-selected', b.dataset.date === iso));
    if (!iso) { $('#times').innerHTML = '<p class="muted">Sem horários livres nos próximos dias.</p>'; return; }
    const d = U.parse(iso);
    $('#monthLabel').textContent = `${U.months[d.getMonth()]} ${d.getFullYear()}`;
    $('#times').innerHTML = slotsFor(iso).map((s, i) =>
      `<button class="time" style="--i:${i}" role="option" data-time="${s.time}" ${s.free ? '' : 'disabled aria-label="' + s.time + ' ocupado"'}>${s.time}</button>`).join('');
  }

  $('#days').addEventListener('click', e => {
    const b = e.target.closest('.day:not([disabled])'); if (!b) return;
    state.date = b.dataset.date; selectDay(state.date);
  });
  $('#times').addEventListener('click', e => {
    const b = e.target.closest('.time:not([disabled])'); if (!b) return;
    state.time = b.dataset.time; b.classList.add('pick');
    setTimeout(() => { renderServicePick(); go(2); }, 220);
  });

  /* ---------- Serviço ---------- */
  function fits(svc) {
    const start = U.toMin(state.time), end = start + svc.minutes;
    const close = U.toMin(CONFIG.hours[U.parse(state.date).getDay()][1]);
    return end <= close && !busyRanges(state.date).some(([s,e]) => start < e && end > s);
  }
  function renderServicePick() {
    $('#pickedWhen').innerHTML = `<span>${U.longDate(state.date)}</span><b>${state.time}</b>`;
    $('#svcPick').innerHTML = CONFIG.services.map((s, i) => {
      const can = fits(s);
      return `<button class="svc-opt" style="--i:${i * 2}" role="radio" aria-checked="false" data-id="${U.esc(s.id)}" ${can ? '' : 'disabled'}>
        <span><b>${U.esc(s.name)}</b><small>${can ? U.esc(s.desc) + ' · ' + s.minutes + ' min' : 'Não cabe neste horário'}</small></span>
        <strong>${U.money(s.price)}</strong></button>`;
    }).join('');
  }
  $('#svcPick').addEventListener('click', e => {
    const b = e.target.closest('.svc-opt:not([disabled])'); if (!b) return;
    state.service = b.dataset.id;
    $('#summary').innerHTML = summaryHTML(); $('#formErr').textContent = ''; go(3);
    setTimeout(() => $('#form [name=name]').focus({ preventScroll: true }), 350);
  });

  function summaryHTML() {
    const s = U.svc(state.service);
    return `<div><span>Quando</span><b>${U.longDate(state.date)} · ${state.time}</b></div>
            <div><span>Serviço</span><b>${U.esc(s.name)}</b></div>
            <div><span>Valor</span><b>${U.money(s.price)}</b></div>`;
  }

  /* ---------- Telefone ---------- */
  const phone = $('#form [name=phone]');
  phone.addEventListener('input', () => {
    const v = phone.value.replace(/\D/g, '').slice(0, 11);
    phone.value = v.length > 6 ? `(${v.slice(0,2)}) ${v.slice(2, v.length - 4)}-${v.slice(-4)}`
               : v.length > 2 ? `(${v.slice(0,2)}) ${v.slice(2)}` : v;
  });

  /* ---------- Confirmar (grava no banco; o servidor checa conflito) ---------- */
  $('#form').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, btn = f.querySelector('[type=submit]');
    const name = f.name.value.trim(), digits = phone.value.replace(/\D/g, '');
    if (name.length < 2) return $('#formErr').textContent = 'Informe seu nome.';
    if (digits.length < 10) return $('#formErr').textContent = 'Informe um WhatsApp válido com DDD.';

    btn.disabled = true; btn.textContent = 'Confirmando…'; $('#formErr').textContent = '';
    try {
      await DB.createBooking({ date: state.date, time: state.time, service: state.service, name, phone: digits });
      $('#doneSummary').innerHTML = `<div><span>Cliente</span><b>${U.esc(name)}</b></div>` + summaryHTML();
      f.reset(); go(4); refresh();
    } catch (err) {
      $('#formErr').textContent = errMsg(err);
      if (String(err?.message).includes('HORARIO_OCUPADO')) refresh();
    } finally { btn.disabled = false; btn.textContent = 'Confirmar'; }
  });

  $('#again').addEventListener('click', () => { state.time = state.service = null; go(1); refresh(); });

  /* ---------- Início ---------- */
  renderServices();
  $('#times').innerHTML = '<p class="muted">Carregando horários…</p>';
  DB.loadServices().then(renderServices).finally(refresh);
  // atualiza a agenda ao voltar para a aba
  document.addEventListener('visibilitychange', () => { if (!document.hidden && cur === 1) refresh(); });

  /* ---------- Efeitos de rolagem ---------- */
  const top = $('.top');
  addEventListener('scroll', () => top.classList.toggle('scrolled', scrollY > 10), { passive: true });
  const io = new IntersectionObserver(es => es.forEach(en => { if (en.isIntersecting) { en.target.classList.add('in'); io.unobserve(en.target); } }), { threshold: .12 });
  document.querySelectorAll('[data-reveal]').forEach(el => io.observe(el));
})();
