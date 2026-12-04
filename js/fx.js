// Animazioni: entrata della pagina, comparsa degli elementi scorrendo, fasce di scritte giganti.
// Tutto si spegne se nel sistema è attivo "riduci movimento" (in quel caso html non ha la classe .fx).

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const root = document.documentElement;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const escChar = (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', ' ': '&nbsp;' }[c] || c);

/** spezza un testo in lettere animabili (rifà il lavoro solo se il testo cambia) */
export function split(el, text) {
  if (el.dataset.text === text) return;
  el.dataset.text = text;
  el.setAttribute('aria-label', text);
  el.innerHTML = [...text].map((c, i) => `<span class="ch" aria-hidden="true" style="--i:${i}">${escChar(c)}</span>`).join('');
}

/* ───────────── ENTRATA ───────────── */
export async function runIntro({ hero, ready }) {
  const ov = $('#intro');
  if (!root.classList.contains('fx')) { ov?.remove(); hero?.intro(); root.classList.add('ready'); return; }

  if (ov && !root.classList.contains('seen')) {
    const num = $('#intro-n'), bar = $('#intro-bar'), status = $('#intro-status');
    let doneAt = 0;
    ready.then(() => { doneAt = performance.now(); status.textContent = 'SISTEMA_PRONTO'; });
    const t0 = performance.now();
    await new Promise((resolve) => {
      let from = 0;
      const step = (now) => {
        // a tempo, non a fotogrammi: mentre carica sale verso 90, poi corre a 100 in 350 ms
        const el = now - t0;
        let v = 90 * (1 - Math.exp(-el / 650));
        if (doneAt && el > 700) {
          if (!from) from = { v, at: now };
          const k = Math.min(1, (now - from.at) / 350);
          v = from.v + (100 - from.v) * (1 - Math.pow(1 - k, 3));
        }
        num.textContent = String(Math.floor(v)).padStart(3, '0');
        bar.style.transform = `scaleX(${v / 100})`;
        if (v >= 99.99) { num.textContent = '100'; return resolve(); }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    try { sessionStorage.setItem('intro', '1'); } catch { /* privato */ }
    await wait(120);
    ov.classList.add('out');           // la schermata si chiude in una linea
    await wait(420);
  } else {
    await ready;
  }
  root.classList.add('ready');         // lettere, testi e pulsanti entrano in scena
  hero?.intro();
  setTimeout(() => ov?.remove(), 1400);
}

/* ───────────── SCORRENDO ───────────── */
export function initFx() {
  if (!root.classList.contains('fx')) return;

  // compaiono quando entrano nello schermo (una volta sola)
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.classList.add('in');
      io.unobserve(e.target);
      // dopo l'entrata i figli aggiunti dopo (es. nuovi brani) appaiono subito
      if (e.target.hasAttribute('data-stagger')) setTimeout(() => e.target.classList.add('done'), 1600);
    }
  }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });
  $$('[data-reveal], [data-stagger]').forEach((el) => io.observe(el));

  // fasce di scritte giganti che scorrono di lato, e parallasse della home
  const bands = $$('.band-row');
  const home = $('.home');
  let ticking = false;
  const update = () => {
    ticking = false;
    const vh = innerHeight;
    for (const row of bands) {
      const r = row.getBoundingClientRect();
      if (r.bottom < -200 || r.top > vh + 200) continue;
      const p = (vh - r.top) / (vh + r.height);          // 0 entra dal basso → 1 esce in alto
      const dir = Number(row.dataset.dir) || 1;
      row.style.setProperty('--x', `${(dir > 0 ? -38 + p * 30 : -8 - p * 30).toFixed(2)}%`);
      row.style.setProperty('--shine', `${(p * 160).toFixed(1)}%`);
    }
    const hp = Math.min(1, Math.max(0, scrollY / (home.offsetHeight || vh)));
    home.style.setProperty('--hp', hp.toFixed(3));
  };
  const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } };
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll);
  update();
}
