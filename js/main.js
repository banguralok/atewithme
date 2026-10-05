// Landing-page behaviour only. Everything here is decoration: with JS off, or
// with reduced motion, the page shows the finished state of every demo.
(function () {
  const reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // A year of "meals" as a heat map, drawn once. Fixed seed so it never reshuffles on reload.
  const heat = document.getElementById('lp-heat');
  if (heat) {
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const cells = [];
    for (let i = 0; i < 18 * 6; i++) {
      const r = rnd();
      const weekday = i % 6;
      const bias = (weekday === 4 || weekday === 5) ? 0.2 : 0;   // weekends run hotter
      const level = r + bias < 0.28 ? 0 : r + bias < 0.55 ? 1 : r + bias < 0.74 ? 2 : r + bias < 0.88 ? 3 : r + bias < 0.96 ? 4 : 5;
      cells.push(`<i data-l="${level}"></i>`);
    }
    heat.innerHTML = cells.join('');
  }

  // Bento tiles follow the pointer with a soft spotlight.
  if (!reduceMotion && window.matchMedia && matchMedia('(hover: hover)').matches) {
    document.querySelectorAll('.bento-tile').forEach((tile) => {
      tile.addEventListener('pointermove', (e) => {
        const r = tile.getBoundingClientRect();
        tile.style.setProperty('--mx', `${e.clientX - r.left}px`);
        tile.style.setProperty('--my', `${e.clientY - r.top}px`);
      });
    });
  }

  // The hero demo: type a sentence, "think", fill the tiles, hold, rewind, repeat.
  const demo = document.querySelector('.demo');
  const typed = demo && demo.querySelector('.demo-typed');
  if (demo && typed && !reduceMotion) {
    const full = typed.textContent;
    demo.dataset.anim = '1';
    typed.textContent = '';

    let timers = [];
    const later = (fn, ms) => { const t = setTimeout(fn, ms); timers.push(t); };
    const stop = () => { timers.forEach(clearTimeout); timers = []; };

    function cycle() {
      demo.classList.remove('is-filled', 'is-thinking');
      typed.textContent = '';
      let i = 0;
      const tick = () => {
        i += 1;
        typed.textContent = full.slice(0, i);
        if (i < full.length) {
          later(tick, 26 + Math.random() * 38);
        } else {
          demo.classList.add('is-thinking');
          later(() => {
            demo.classList.remove('is-thinking');
            demo.classList.add('is-filled');
            later(cycle, 5200);
          }, 900);
        }
      };
      later(tick, 700);
    }

    // Don't burn cycles while the tab or the hero is off-screen.
    const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (en.isIntersecting) { stop(); cycle(); } else { stop(); }
      });
    }, { threshold: 0.25 }) : null;
    if (io) io.observe(demo); else cycle();
    document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  }
})();
