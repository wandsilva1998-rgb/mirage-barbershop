/* =========================================================
   1) CONEXÃO COM O SUPABASE — cole aqui os dados do seu projeto
      (Supabase > Project Settings > API). A "anon public key"
      é pública por natureza; a segurança fica nas regras do banco.
   ========================================================= */
const SUPABASE_URL = 'https://uqjypjgtjasznfppjwyv.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_fWfEMy4aI1NnV85_fWqQUg_Tal3ZJvS';

/* =========================================================
   2) HORÁRIOS DE FUNCIONAMENTO
   Preços e serviços: edite na tabela "services" do Supabase.
   ========================================================= */
const CONFIG = {
  services: [ // usado só até carregar do banco (valores de 02/12)
    { id: 'corte',       name: 'Cabelo',         desc: 'Máquina e tesoura, acabamento na navalha', price: 40, minutes: 60, uses: { corte: 1 } },
    { id: 'corte-rapido', name: 'Retoque', desc: 'Ajuste no degradê e pequenas correções', price: 40, minutes: 30, uses: { corte: 1 } },
    { id: 'barba',       name: 'Barba',          desc: 'Toalha quente, navalha e hidratação',      price: 25, minutes: 30, uses: { barba: 1 } },
    { id: 'corte-barba', name: 'Cabelo e barba', desc: 'O combo completo',                         price: 60, minutes: 60, uses: { corte: 1, barba: 1 } },
    { id: 'pezinho',     name: 'Pezinho',        desc: 'Acabamento do contorno do cabelo',         price: 15, minutes: 30, addon: true, uses: { pezinho: 1 } },
    { id: 'sobrancelha', name: 'Sobrancelha',    desc: 'Limpeza e alinhamento na navalha',         price: 10, minutes: 30, addon: true, uses: { sobrancelha: 1 } }
  ],
  // 0=Dom ... 6=Sáb. null = fechado
  hours: { 0: null, 1: null, 2: ['10:00','19:00'], 3: ['10:00','19:00'], 4: ['10:00','19:00'], 5: ['10:00','19:00'], 6: ['10:00','19:00'] },
  slotMinutes: 30, // horários de 30 em 30 min (cada serviço continua durando o tempo cadastrado)
  daysAhead: 92,
  // dias com horário diferente do normal (null = fechado)
  special: {
    '2026-12-08': ['10:00','20:00'], '2026-12-09': ['10:00','20:00'], '2026-12-10': ['10:00','20:00'],
    '2026-12-11': ['10:00','20:00'], '2026-12-12': ['10:00','20:00'],
    '2026-12-23': ['10:00','23:00'], '2026-12-24': ['10:00','17:00'], '2026-12-25': null,
    '2026-12-31': ['10:00','16:00'], '2027-01-01': null
  }
};
// horário de funcionamento de um dia ('AAAA-MM-DD'), já com feriados
function hoursOn(iso) {
  if (CONFIG.special && iso in CONFIG.special) return CONFIG.special[iso];
  return CONFIG.hours[U.parse(iso).getDay()];
}

/* ---------- Utilidades ---------- */
const U = {
  pad: n => String(n).padStart(2, '0'),
  iso: d => `${d.getFullYear()}-${U.pad(d.getMonth()+1)}-${U.pad(d.getDate())}`,
  parse: s => { const [y,m,d] = s.split('-').map(Number); return new Date(y, m-1, d); },
  money: v => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }),
  toMin: t => { const [h,m] = t.split(':').map(Number); return h*60+m; },
  toTime: m => `${U.pad(Math.floor(m/60))}:${U.pad(m%60)}`,
  wd: ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'],
  wdLong: ['domingo','segunda-feira','terça-feira','quarta-feira','quinta-feira','sexta-feira','sábado'],
  months: ['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'],
  svc: id => CONFIG.services.find(s => s.id === id),
  esc: s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  longDate: s => { const d = U.parse(s); return `${U.wdLong[d.getDay()]}, ${d.getDate()} de ${U.months[d.getMonth()]}`; }
};

/* ---------- Banco de dados (Supabase) ---------- */
const CONFIGURED = !SUPABASE_URL.includes("COLE_") && !!window.supabase;
const sb = CONFIGURED ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
const cache = { bookings: [], blocks: [], finance: [], waitlist: [], plans: [], subs: [], pays: [] };

function need() { if (!sb) throw new Error('NAO_CONFIGURADO'); }
function ok(r) { if (r.error) throw r.error; return r.data; }

const DB = {
  bookings: () => cache.bookings,
  blocks:   () => cache.blocks,
  waitlist: () => cache.waitlist,
  plans:    () => cache.plans,
  subs:     () => cache.subs,
  pays:     () => cache.pays,
  costs:    () => cache.finance.filter(f => f.kind === 'custo'),
  extras:   () => cache.finance.filter(f => f.kind === 'ganho'),

  async loadServices() {
    if (!sb) return;
    const r = await sb.from('services').select('*').order('sort');
    if (!r.error && r.data?.length)
      CONFIG.services = r.data.map(s => ({ id: s.id, name: s.name, desc: s.descr || '', price: +s.price, minutes: s.minutes, addon: !!s.addon,
        uses: s.uses && Object.keys(s.uses).length ? s.uses : { [s.id]: 1 } }));
  },

  /* Público: só horários ocupados, sem dados de clientes */
  async loadPublic(from, to) {
    need();
    const rows = ok(await sb.rpc('get_busy', { d_from: from, d_to: to }));
    cache.bookings = rows.filter(r => r.kind === 'booking').map(r => ({ date: r.b_date, time: r.b_time, minutes: r.minutes, waiting: r.waiting || 0, status: 'agendado' }));
    cache.blocks = rows.filter(r => r.kind === 'block').map(r => ({ date: r.b_date, time: r.b_time }));
  },
  async createBooking(b) {
    need();
    return ok(await sb.rpc('create_booking', { p_date: b.date, p_time: b.time, p_service: b.service, p_name: b.name, p_phone: b.phone, p_extras: b.extras || [] }));
  },

  async checkPlan(phone) {
    if (!sb) return null;
    const r = await sb.rpc('check_plan', { p_phone: phone });
    return r.error || !r.data?.length ? null : r.data[0];
  },
  /* Cliente gerencia o próprio horário pelo link (código secreto) */
  async getMy(token) { need(); const r = ok(await sb.rpc('get_my_booking', { p_token: token })); return r?.[0] || null; },
  async cancelMy(token) { need(); return ok(await sb.rpc('cancel_my_booking', { p_token: token })); },
  async moveMy(token, date, time) { need(); return ok(await sb.rpc('reschedule_my_booking', { p_token: token, p_date: date, p_time: time })); },
  async joinWaitlist(b) {
    need();
    return ok(await sb.rpc('join_waitlist', { p_date: b.date, p_time: b.time, p_service: b.service, p_name: b.name, p_phone: b.phone }));
  },

  /* Painel do barbeiro */
  async loadAdmin() {
    need();
    const [a, b, c, w] = await Promise.all([
      sb.from('bookings').select('*'), sb.from('blocks').select('*'), sb.from('finance').select('*'),
      sb.from('waitlist').select('*').eq('status', 'aguardando').order('created_at')
    ]);
    cache.waitlist = w.error ? [] : w.data;
    const [pl, su, pa] = await Promise.all([
      sb.from('plans').select('*'), sb.from('subscribers').select('*'), sb.from('sub_payments').select('*')
    ]);
    cache.plans = pl.error ? [] : pl.data.map(x => ({ ...x, price: +x.price }));
    cache.subs = su.error ? [] : su.data;
    cache.pays = pa.error ? [] : pa.data.map(x => ({ ...x, amount: +x.amount }));
    cache.bookings = ok(a).map(x => ({ ...x, price: +x.price }));
    cache.blocks = ok(b);
    cache.finance = ok(c).map(x => ({ ...x, value: +x.value, desc: x.descr }));
  },
  async addBooking(b) {
    need();
    const row = ok(await sb.from('bookings').insert(b).select().single());
    cache.bookings.push({ ...row, price: +row.price });
  },
  async setStatus(id, status, method) {
    const patch = { status, pay_method: status === 'concluido' ? (method || null) : null };
    need(); ok(await sb.from('bookings').update(patch).eq('id', id));
    const it = cache.bookings.find(x => x.id === id); if (it) Object.assign(it, patch);
    if (status === 'cancelado' || it?.courtesy) await this.loadAdmin(); // fila / custo da cortesia
  },
  async addSub(sub) {
    need();
    const row = ok(await sb.from('subscribers').insert(sub).select().single());
    cache.subs.push(row); return row;
  },
  async updateSub(id, patch) {
    need(); ok(await sb.from('subscribers').update(patch).eq('id', id));
    const it = cache.subs.find(x => x.id === id); if (it) Object.assign(it, patch);
  },
  async registerPayment(id, method, amount, date) {
    need();
    ok(await sb.rpc('register_payment', { p_sub: id, p_method: method, p_amount: amount, p_date: date }));
    await this.loadAdmin();
  },
  async markReminded(id) {
    need(); const when = new Date().toISOString();
    ok(await sb.from('bookings').update({ reminder_sent: when }).eq('id', id));
    const it = cache.bookings.find(x => x.id === id); if (it) it.reminder_sent = when;
  },
  async markConfirmed(id) {
    need(); const when = new Date().toISOString();
    ok(await sb.from('bookings').update({ confirm_sent: when }).eq('id', id));
    const it = cache.bookings.find(x => x.id === id); if (it) it.confirm_sent = when;
  },
  async reschedule(id, date, time) {
    need();
    ok(await sb.rpc('reschedule_booking', { p_id: id, p_date: date, p_time: time }));
    await this.loadAdmin();
  },
  async changeService(id, service, extras) {
    need();
    ok(await sb.rpc('change_service', { p_id: id, p_service: service, p_extras: extras || [] }));
    await this.loadAdmin();
  },
  async adminBooking(o) {
    need();
    ok(await sb.rpc('admin_booking', { p_date: o.date, p_time: o.time, p_service: o.service, p_name: o.name,
      p_phone: o.phone || '', p_origin: o.origin, p_done: !!o.done, p_method: o.method || '', p_extras: o.extras || [] }));
    await this.loadAdmin();
  },
  async removeWait(id) {
    need(); ok(await sb.from('waitlist').update({ status: 'removido' }).eq('id', id));
    cache.waitlist = cache.waitlist.filter(x => x.id !== id);
  },
  async addBlocks(list) {
    need(); if (!list.length) return;
    const rows = ok(await sb.from('blocks').upsert(list, { onConflict: 'date,time', ignoreDuplicates: true }).select());
    rows.forEach(r => { if (!cache.blocks.some(x => x.id === r.id)) cache.blocks.push(r); });
  },
  async removeBlocks(ids) {
    need(); if (!ids.length) return;
    ok(await sb.from('blocks').delete().in('id', ids));
    cache.blocks = cache.blocks.filter(x => !ids.includes(x.id));
  },
  async addEntry(kind, item) {
    need();
    const row = ok(await sb.from('finance').insert({ kind, date: item.date, descr: item.desc, cat: item.cat, value: item.value }).select().single());
    cache.finance.push({ ...row, value: +row.value, desc: row.descr });
  },
  async deleteEntry(id) {
    need(); ok(await sb.from('finance').delete().eq('id', id));
    cache.finance = cache.finance.filter(x => x.id !== id);
  }
};

/* Adicionais (pezinho, sobrancelha): feitos junto com o cabelo */
const ADDON_HOSTS = ['corte', 'corte-rapido', 'corte-barba'];
const mainServices = () => CONFIG.services; // todos podem ser agendados sozinhos
const addons = () => CONFIG.services.filter(s => s.addon);
const extrasSum = ids => (ids || []).reduce((a, id) => a + (U.svc(id)?.price || 0), 0);
const svcLabel = (id, extras) => [U.svc(id)?.name || id, ...(extras || []).map(e => U.svc(e)?.name || e)].join(' + ');

/* Plano: cobre este serviço? (inclui, situação ok e ainda tem cota) */
const QUOTA_LABEL = { corte: ['corte', 'cortes'], barba: ['barba', 'barbas'], pezinho: ['pezinho', 'pezinhos'], sobrancelha: ['sobrancelha', 'sobrancelhas'] };
function planCheck(plan, serviceId) {
  if (!plan) return { covered: false };
  const svc = U.svc(serviceId) || { uses: { [serviceId]: 1 } };
  const inc = (plan.includes || []).includes(serviceId);
  const ok = ['em_dia', 'tolerancia', 'cortesia'].includes(plan.situacao);
  let quotaOk = true, over = [];
  if (inc && ok && plan.quota) {
    for (const [k, n] of Object.entries(svc.uses || {})) {
      const max = plan.quota[k], used = (plan.usado || {})[k] || 0;
      if (max == null || used + n > max) { quotaOk = false; over.push(k); }
    }
  }
  return { inc, ok, quotaOk, over, covered: inc && ok && quotaOk };
}
function quotaText(plan) {
  if (!plan?.quota) return '';
  return Object.entries(plan.quota).map(([k, max]) => {
    const used = (plan.usado || {})[k] || 0, l = QUOTA_LABEL[k] || [k, k + 's'];
    return `${used} de ${max} ${max === 1 ? l[0] : l[1]}`;
  }).join(' · ');
}

/* Minutos ocupados num dia (agendamentos + bloqueios) */
function busyRanges(date) {
  const blocked = DB.blocks().filter(b => b.date === date)
    .map(b => { const s = U.toMin(b.time); return [s, s + CONFIG.slotMinutes]; });
  return blocked.concat(DB.bookings()
    .filter(b => b.date === date && b.status !== 'cancelado')
    .map(b => { const s = U.toMin(b.time); return [s, s + (b.minutes || U.svc(b.service)?.minutes || CONFIG.slotMinutes)]; }));
}

function errMsg(e) {
  const m = String(e?.message || e);
  if (m.includes('NAO_CONFIGURADO')) return 'Agenda ainda não conectada ao banco de dados (ver README).';
  if (m.includes('HORARIO_OCUPADO')) return 'Esse horário acabou de ser ocupado. Escolha outro.';
  if (m.includes('DATA_INVALIDA')) return 'Data inválida.';
  if (m.includes('ADICIONAL_SO_COM_CABELO')) return 'Pezinho e sobrancelha só podem ser adicionados a um serviço de cabelo.';
  if (m.includes('PRAZO_ENCERRADO')) return 'Faltam menos de 2 horas para o seu horário. Para desmarcar ou remarcar, fale com a barbearia pelo WhatsApp.';
  if (m.includes('LINK_INVALIDO')) return 'Link inválido ou horário não encontrado.';
  if (m.includes('SO_AGENDADOS')) return 'Só é possível mudar horários de agendamentos ainda não atendidos.';
  if (m.includes('PLANO_LIMITE')) return 'Mensalistas podem ter 1 horário marcado por vez. Após o atendimento você já pode marcar o próximo.';
  if (/duplicate key.*phone|subscribers_phone_key/.test(m)) return 'Esse WhatsApp já está cadastrado como mensalista.';
  if (m.includes('JA_NA_FILA')) return 'Você já está na lista de espera deste horário.';
  if (m.includes('FILA_CHEIA')) return 'A lista de espera deste horário está cheia. Escolha outro.';
  if (m.includes('HORARIO_LIVRE')) return 'Boa notícia: esse horário acabou de ficar livre. Volte e agende direto.';
  if (m.includes('TELEFONE_INVALIDO')) return 'Informe um WhatsApp válido com DDD.';
  if (m.includes('Invalid login')) return 'E-mail ou senha incorretos.';
  if (/fetch|network/i.test(m)) return 'Sem conexão. Verifique a internet e tente de novo.';
  if (/function .*does not exist|Could not find the function|schema cache/i.test(m)) return 'O banco está desatualizado: falta rodar um arquivo .sql no Supabase. Detalhe: ' + m;
  return 'Não foi possível concluir. Detalhe: ' + m;
}
