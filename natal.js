/* Mirage — Temporada de Natal
   Tudo aqui some sozinho depois de NATAL.fim. Para desligar antes, troque ativo para false. */
(() => {
  const NATAL = { ativo: true, fim: '2026-12-26', semana: ['2026-12-19', '2026-12-24'] };
  const hoje = new Date(), iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (!NATAL.ativo) return;

  /* Marcas nos dias da agenda: gorro de Noel (22-24/12) e taça de champanhe (29-31/12).
     Funcionam até 01/01, mesmo depois que a decoração de Natal sai. */
  if (iso(hoje) <= '2027-01-01') {
    document.documentElement.classList.add('xm-marks');
    const marcaDias = () => document.querySelectorAll('.day[data-date]').forEach(b => {
      const d = b.dataset.date;
      b.classList.toggle('xm-hat', d >= '2026-12-22' && d <= '2026-12-24');
      b.classList.toggle('xm-ny', d >= '2026-12-29' && d <= '2026-12-31');
    });
    const dias = document.querySelector('#days');
    if (dias) { new MutationObserver(marcaDias).observe(dias, { childList: true }); marcaDias(); }
  }
  if (iso(hoje) >= NATAL.fim) return;
  document.documentElement.classList.add('natal');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Ramo de azevinho ao lado do logo */
  const ramo = '<svg class="xm-holly" viewBox="0 0 32 32" aria-hidden="true"><path d="M16 17c-4-1-7-4-8-8 3 0 4 2 5 2 0-2-1-3-1-5 3 1 5 5 4 11zM16 17c4-1 7-4 8-8-3 0-4 2-5 2 0-2 1-3 1-5-3 1-5 5-4 11z"/><circle cx="14" cy="20" r="2.2"/><circle cx="18.2" cy="20.4" r="2.2"/><circle cx="16.1" cy="23.6" r="2.2"/></svg>';
  document.querySelector('.top .brand')?.insertAdjacentHTML('beforeend', ramo);

  /* Faixa no topo do hero */
  document.querySelector('.hero .pill')?.insertAdjacentHTML('beforebegin',
    `<a class="xm-tag" href="#agendar" data-xm-go>${ramo}<span>Agenda de Natal aberta · garanta antes do dia 24</span></a>`);

  /* Neve discreta no site todo */
  const hero = document.querySelector('.hero');
  if (hero && !reduce) {
    const box = document.createElement('div'); box.className = 'xm-snow'; box.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 26; i++) {
      const f = document.createElement('i');
      f.style.cssText = `left:${Math.random() * 100}%;--s:${(2 + Math.random() * 3).toFixed(1)}px;--d:${(12 + Math.random() * 10).toFixed(1)}s;--w:${(-Math.random() * 22).toFixed(1)}s;--x:${(Math.random() * 40 - 20).toFixed(0)}px;--o:${(.25 + Math.random() * .45).toFixed(2)}`;
      box.appendChild(f);
    }
    document.body.appendChild(box);
  }

  /* Leva para o agendamento já no 1º dia livre da semana do Natal */
  function irAgendar(e) {
    e?.preventDefault(); fechar();
    document.querySelector('#agendar')?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth' });
    const tenta = (n) => {
      const dias = [...document.querySelectorAll('.day:not([disabled])')]
        .filter(b => b.dataset.date >= NATAL.semana[0] && b.dataset.date <= NATAL.semana[1]);
      if (dias.length) dias[0].click(); else if (n > 0) setTimeout(() => tenta(n - 1), 400);
    };
    tenta(8);
  }
  document.addEventListener('click', e => { if (e.target.closest('[data-xm-go]')) irAgendar(e); });

  /* Pop-up: uma vez por pessoa */
  const KEY = 'mirage_natal_2026';
  let visto = false; try { visto = !!localStorage.getItem(KEY); } catch (_) {}
  let pop = null, antes = null;
  function fechar() {
    if (!pop) return;
    pop.classList.remove('on'); document.removeEventListener('keydown', esc);
    const p = pop; pop = null; setTimeout(() => p.remove(), 250); antes?.focus?.();
  }
  const esc = e => { if (e.key === 'Escape') fechar(); };
  function abrir() {
    if (document.querySelector('.cf-overlay.on, [role="dialog"][open]')) return; // não atrapalha outro pop-up aberto
    try { localStorage.setItem(KEY, '1'); } catch (_) {}
    antes = document.activeElement;
    pop = document.createElement('div'); pop.className = 'xm-pop';
    pop.innerHTML = `<div class="xm-card" role="dialog" aria-modal="true" aria-labelledby="xmT">
        <button class="xm-x" type="button" aria-label="Fechar">×</button>
        ${ramo}
        <p class="xm-eyebrow">Natal na Mirage</p>
        <h2 id="xmT">Seu corte de Natal já está marcado?</h2>
        <p>A semana antes do dia 24 é a mais disputada do ano. Escolha seu horário agora e chegue às festas no capricho.</p>
        <ul class="xm-days"><li><b>23/12</b> aberto até 23h</li><li><b>24/12</b> aberto até 17h</li><li><b>25/12</b> fechado</li><li><b>31/12</b> aberto até 16h</li><li><b>01/01</b> fechado</li></ul>
        <a class="btn btn-lg" href="#agendar" data-xm-go>Agendar meu horário de Natal</a>
        <button class="xm-no" type="button">Agora não</button>
      </div>`;
    document.body.appendChild(pop);
    pop.addEventListener('click', e => { if (e.target === pop || e.target.closest('.xm-x, .xm-no')) fechar(); });
    document.addEventListener('keydown', esc);
    requestAnimationFrame(() => { pop.classList.add('on'); pop.querySelector('[data-xm-go]').focus({ preventScroll: true }); });
  }
  if (!visto && !/meu-horario/.test(location.pathname)) setTimeout(abrir, 3500);
})();
