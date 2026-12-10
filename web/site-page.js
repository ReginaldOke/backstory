// The marketing page's motion: the phone that drops in and moves beside each section as the page scrolls, text
// that arrives as it comes into view, and an example diary drawn as a big chart told in four chapters.
(() => {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const theme = () => document.documentElement.dataset.theme
    || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const ease = t => t * t * (3 - 2 * t);
  const lerp = (a, b, t) => a + (b - a) * t;
  const onTheme = fn => {
    new MutationObserver(fn).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', fn);
  };

  // ---- Text arrives as it scrolls in
  const seen = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); seen.unobserve(e.target); } }), { rootMargin: '0px 0px -12% 0px' });
  document.querySelectorAll('.reveal').forEach(el => seen.observe(el));

  // ---- The phone
  const phone = document.querySelector('.phone3d');
  const stage = document.querySelector('.stage');
  if (phone) {
    // The edge: thin slabs stacked behind the front, then the back, turned to face the other way
    const back = phone.querySelector('.back'), face = phone.querySelector('.face');
    face.style.backfaceVisibility = back.style.backfaceVisibility = 'hidden';
    const slabs = Array.from({ length: 12 }, () => { const s = document.createElement('div'); s.className = 'slab'; phone.insertBefore(s, back); return s; });
    const layEdge = () => {
      const d = Math.round(phone.offsetWidth * 0.055);
      slabs.forEach((s, i) => { s.style.transform = `translateZ(${-((i + 1) / (slabs.length + 1)) * d}px)`; });
      back.style.transform = `translateZ(${-d}px) rotateY(180deg)`;
    };
    layEdge();
    addEventListener('resize', layEdge);

    // Each clip in the look the page is in. Under each clip sits its still frame, which shows straight
    // away, so the screen is never blank: the clip fades in over it only once it's really playing. Only the
    // clip showing and the one after it load, so a slow connection isn't spent on clips that may never be
    // seen; with Data Saver on or a 2G connection there are only the stills. iPhone sometimes refuses to start
    // a video on its own (Low Power Mode, say); then the still stays, and it's tried again on a tap or as the
    // page scrolls.
    const videos = [...phone.querySelectorAll('video')];
    const byClip = new Map(videos.map(v => [v.dataset.clip, v]));
    const stillOf = new Map(videos.map(v => { const i = new Image(); i.className = 'still'; i.alt = ''; i.decoding = 'async'; v.before(i); return [v, i]; }));
    const net = navigator.connection;
    const stillsOnly = () => !!net?.saveData || /(^|-)2g$/.test(net?.effectiveType ?? '');
    let showing = null;
    const current = () => byClip.get(showing);
    const srcFor = v => `assets/site/${v.dataset.clip}-${theme()}.mp4`;
    // A still loads with its clip's turn coming up, like the clip itself
    const poster = v => { const i = v && stillOf.get(v), src = v && srcFor(v).replace('.mp4', '.jpg'); if (i && i.getAttribute('src') !== src) i.src = src; };
    const posters = () => { poster(videos[0]); poster(videos[1]); };
    const load = v => { if (v && !stillsOnly() && v.dataset.loaded !== srcFor(v)) { v.classList.remove('live'); v.preload = 'auto'; v.src = srcFor(v); v.dataset.loaded = srcFor(v); } };
    let tried = 0;
    const play = v => { if (!still && v && v === current() && v.paused) { tried = performance.now(); v.play().catch(() => {}); } };
    videos.forEach(v => {
      v.addEventListener('playing', () => v.classList.add('live'));
      // Ready sooner than expected, or refused before: try again whenever it can play
      v.addEventListener('canplay', () => play(v));
      v.addEventListener('loadeddata', () => play(v));
    });
    for (const e of ['touchend', 'click', 'keydown']) addEventListener(e, () => play(current()), { passive: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) play(current()); });
    posters();
    const show = (clip, next) => {
      poster(byClip.get(clip)); poster(byClip.get(next));
      load(byClip.get(next));
      // show runs every frame while scrolling: a refused clip is tried again every couple of seconds
      if (clip === showing) { if (current()?.paused && performance.now() - tried > 2000) play(current()); return; }
      showing = clip;
      videos.forEach(v => {
        const on = v.dataset.clip === clip;
        v.classList.toggle('on', on);
        stillOf.get(v).classList.toggle('on', on);
        if (on) { load(v); if (v.readyState) v.currentTime = 0; play(v); } else v.pause();
      });
    };
    onTheme(() => { const c = showing; showing = null; videos.forEach(v => { v.dataset.loaded = ''; }); show(c); });

    // Where the phone sits beside each section. On a phone screen it's large and central, its top three
    // quarters showing above the words, so the screen can be read
    const narrow = () => innerWidth <= 820;
    const POSES = {
      hero: () => ({ x: 0, y: 0, s: narrow() ? 0.6 : 0.8, rx: 14, ry: -26, rz: 8, fade: 0 }),
      right: () => (narrow() ? { x: 0, y: -0.08, s: 0.9, rx: 3, ry: -10, rz: 0, fade: 0 } : { x: 0.24, y: 0, s: 1.02, rx: 2, ry: -16, rz: 1.5, fade: 0 }),
      left: () => (narrow() ? { x: 0, y: -0.08, s: 0.9, rx: 3, ry: 10, rz: 0, fade: 0 } : { x: -0.24, y: 0, s: 1.02, rx: 2, ry: 16, rz: -1.5, fade: 0 }),
    };
    // Leaving: it tips back, sinks away and fades, rather than being cut off by the next section
    POSES.exit = () => ({ ...POSES[sections.at(-2).dataset.pose](), y: narrow() ? -0.34 : -0.16, s: 0.72, rx: 26, fade: 1 });
    const sections = [...document.querySelectorAll('[data-pose]')];
    let anchors = [];
    const measure = () => {
      let turns = 0;
      anchors = sections.map((el, i) => {
        // A section can ask for a slide instead of a turn: the phone glides across and the screen fades over
        const turn = i > 0 && el.dataset.clip && el.dataset.clip !== sections[i - 1].dataset.clip && el.dataset.move !== 'slide';
        if (turn) turns++;
        // The exit finishes just as the phone's layer starts to scroll away, so it's gone before it could be cut off
        const at = el.dataset.pose === 'exit' ? el.offsetTop + el.offsetHeight - innerHeight : el.offsetTop + el.offsetHeight / 2 - innerHeight / 2;
        return { at: i ? at : 0, clip: el.dataset.clip || sections[i - 1].dataset.clip, pose: POSES[el.dataset.pose](), spin: turns * 360, slide: el.dataset.move === 'slide' };
      });
    };
    measure();
    addEventListener('resize', measure);
    addEventListener('load', measure);

    // The phone follows the scroll with a little give, so a wheel's steps turn into one smooth movement
    let follow = scrollY, lastNow = 0, dip = 0;
    const sectionAt = y => { let i = 0; while (i < anchors.length - 1 && y >= anchors[i + 1].at) i++; return i; };
    // The name in the header goes back to the top under a quick fade, rather than racing up through every section
    const veil = document.createElement('div'); veil.className = 'page-veil'; document.body.append(veil);
    document.querySelector('.brand')?.addEventListener('click', e => {
      e.preventDefault();
      if (scrollY < 10) return;
      veil.classList.add('on');
      setTimeout(() => {
        document.documentElement.style.scrollSnapType = 'none';
        scrollTo({ top: 0, behavior: 'instant' }); follow = 0;
        document.documentElement.style.scrollSnapType = '';
        requestAnimationFrame(() => requestAnimationFrame(() => veil.classList.remove('on')));
      }, still ? 0 : 400);
    });
    const frame = now => {
      requestAnimationFrame(frame);
      const dt = Math.min(64, now - (lastNow || now)); lastNow = now;
      const target = scrollY;
      // A fast scroll that skips sections would send the phone spinning through each one in turn. Instead it
      // dips out, jumps to the section before the one being scrolled to, and makes just that last move
      const from = sectionAt(follow), to = sectionAt(target);
      if (!still && Math.abs(to - from) > 1) {
        const near = to > from ? anchors[to].at - 1 : anchors[to + 1].at;
        follow = clamp(near, Math.min(follow, target), Math.max(follow, target));
        dip = 1;
      }
      dip *= Math.exp(-dt / 260);
      follow = still ? target : follow + (target - follow) * (1 - Math.exp(-dt / 110));
      if (Math.abs(target - follow) < 0.5) follow = target;
      const y = follow;
      const journey = stage.parentElement;
      if (y > journey.offsetTop + journey.offsetHeight) return;
      let i = 0;
      while (i < anchors.length - 1 && y >= anchors[i + 1].at) i++;
      const a = anchors[i], b = anchors[Math.min(i + 1, anchors.length - 1)];
      // Rest at each section for a moment, then move on to the next
      const raw = b === a ? 0 : clamp((y - a.at) / (b.at - a.at));
      const t = ease(clamp((raw - 0.18) / 0.64));
      const mix = k => lerp(a.pose[k], b.pose[k], t);
      const spin = still ? 0 : lerp(a.spin, b.spin, t);
      let x = mix('x') * innerWidth, yy = mix('y') * innerHeight, s = mix('s'), rx = mix('rx'), ry = mix('ry') + spin, rz = mix('rz');
      // A slide drifts like a car through a bend: an S-shaped path, the phone turning to follow it a beat late,
      // banking into the move, dipping slightly in size, then running a touch long and settling
      const dx = (b.pose.x - a.pose.x) * innerWidth;
      if (b.slide && dx && !still) {
        const dir = Math.sign(dx), amp = 0.03 * innerHeight;
        const back = u => { const c = 0.35; return 1 + (c + 1) * (u - 1) ** 3 + c * (u - 1) ** 2; };
        const u = clamp((raw - 0.15) / 0.7), e = ease(u);
        x = lerp(a.pose.x, b.pose.x, back(u)) * innerWidth;
        yy += amp * Math.sin(2 * Math.PI * e);
        const heading = k => Math.atan2(amp * 2 * Math.PI * Math.cos(2 * Math.PI * k), Math.abs(dx)) * 180 / Math.PI;
        const lag = clamp(e - 0.08);
        const bend = Math.sin(Math.PI * e);
        rz += dir * heading(lag) * 0.4 * bend ** 0.6;
        ry += dir * 10 * Math.sin(Math.PI * clamp(e - 0.04));
        rx += -heading(e) * 0.06;
        s *= 1 - 0.025 * bend;
      }
      // The screen changes halfway: on a turn that's when the back is showing, on a slide it fades across
      const clip = t < 0.5 ? a.clip : b.clip;
      show(clip, t < 0.5 ? b.clip : (anchors[i + 2] ?? b).clip);
      const sway = still ? 0 : Math.sin(now / 1400) * 1.6;
      stage.style.opacity = ((1 - mix('fade')) * (1 - 0.85 * dip)).toFixed(3);
      phone.style.transform = `translate3d(${x.toFixed(1)}px, ${yy.toFixed(1)}px, 0) scale(${s.toFixed(4)})
        rotateX(${(rx + sway * 0.6).toFixed(2)}deg) rotateY(${(ry + sway).toFixed(2)}deg) rotateZ(${rz.toFixed(2)}deg)`;
    };
    show(anchors[0].clip, anchors[1]?.clip);
    requestAnimationFrame(frame);
  }

  // ---- The example diary, in four chapters
  const vis = document.querySelector('.vis');
  if (!vis) return;
  const track = vis.parentElement;
  const plot = vis.querySelector('.plot'), legend = vis.querySelector('.legend'), pills = vis.querySelector('.chapters');
  const msg = { text: vis.querySelector('.msg') };

  // Eight weeks, made up but built the way diaries behave: more pain on long sitting days, less on days with a
  // good walk, a sore day after each long drive, and pain easing overall as the deadlifts go up.
  const N = 56, START = new Date(2026, 8, 7); // a Monday
  const LIFTS_FROM = 21; // deadlifts join the routine at the start of week 4
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const days = Array.from({ length: N }, (_, i) => {
    const date = new Date(START); date.setDate(date.getDate() + i);
    const wd = date.getDay(), work = wd >= 1 && wd <= 5;
    return {
      date, work,
      sitting: work ? 4 + rnd() * 3 : 1 + rnd() * 1.5,
      walking: 20 + rnd() * 20 + (work ? 0 : 30),
      driving: 10 + rnd() * 25,
    };
  });
  [[3, 8.6], [8, 9.4], [11, 8.8], [15, 9.0]].forEach(([i, h]) => { days[i].sitting = h; });
  [[19, 92], [22, 18], [26, 105], [29, 15], [33, 88]].forEach(([i, m]) => { days[i].walking = m; });
  [[39, 165], [44, 150], [50, 175]].forEach(([i, m]) => { days[i].driving = m; });
  days.forEach((d, i) => {
    const drove = days[i - 1]?.driving ?? 20;
    const pain = 3.4 + 0.55 * (d.sitting - 4) - 0.035 * (d.walking - 35) + (drove > 120 ? 2.6 : 0) + 1.1 - (i < LIFTS_FROM ? 0 : 2.4 * clamp((i - LIFTS_FROM) / 21)) + (rnd() - 0.5) * 0.6;
    d.pain = Math.round(clamp(pain, 1, 9));
  });
  // The routine, week by week, for the last chapter: deadlifts going up while weekly pain comes down
  const weekPain = Array.from({ length: 8 }, (_, w) => days.slice(w * 7, w * 7 + 7).reduce((s, d) => s + d.pain, 0) / 7);
  const smoothWeeks = (vals, i) => { const f = i / 7 - 0.5, a = clamp(Math.floor(f), 0, 7), b = clamp(a + 1, 0, 7), u = clamp(f - a); return lerp(vals[a], vals[b], ease(u)); };
  const deadlift = [60, 60, 60, 60, 70, 77.5, 87.5, 95], birdDog = [6, 6, 8, 8, 10, 10, 12, 12], plank = [30, 35, 40, 45, 50, 60, 65, 75];
  const avgPain = (a, b) => days.slice(a, b).reduce((t, d) => t + d.pain, 0) / (b - a);
  const clock = v => `${Math.floor(v / 60)}:${String(Math.round(v % 60)).padStart(2, '0')}`;

  const SERIES = [
    { key: 'pain', label: 'Pain', c: '#f4908a', min: 0, max: 10, fmt: v => `${v}/10`, front: true,
      row: { name: 'Pain', unit: 'weekly average', at: i => smoothWeeks(weekPain, i), min: 2, max: 6, fmt: v => `${v.toFixed(1)}/10`, from: avgPain(0, LIFTS_FROM), c: '#f4908a' } },
    { key: 'sitting', label: 'Long sitting', c: '#f3b46e', min: 0, max: 11, fmt: v => `${v.toFixed(1)} h`,
      // Nothing, then deadlifts from week 4: the line jumps up from flat
      row: { name: 'Deadlift', unit: 'kg', at: i => (i < LIFTS_FROM ? 0 : smoothWeeks(deadlift, i)), min: 0, max: 100, fmt: v => `${Math.round(v / 2.5) * 2.5} kg`, from: deadlift[3], c: '#74d4c0' } },
    { key: 'walking', label: 'Walking', c: '#74d4c0', min: 0, max: 120, fmt: v => `${Math.round(v)} min`,
      row: { name: 'Bird dog', unit: 'reps', at: i => smoothWeeks(birdDog, i), min: 4, max: 13, fmt: v => `${Math.round(v)} reps`, from: birdDog[0], c: '#74d4c0' } },
    { key: 'driving', label: 'Driving', c: '#e3a6f5', min: 0, max: 200, fmt: v => `${Math.round(v)} min`,
      row: { name: 'Plank', unit: 'hold', at: i => smoothWeeks(plank, i), min: 20, max: 80, fmt: clock, from: plank[0], c: '#74d4c0' } },
  ];
  const CHAPTERS = [
    { from: 0, to: 37, key: 'walking', pill: 'Track helpers', text: 'Your back feels better on days you walk more' },
    { from: 37, to: N, key: 'driving', pill: 'Track stressors', text: 'A long drive leaves you sore the next day' },
    { key: 'routine', pill: 'Track progress', text: 'Your pain has eased since you started deadlifting' },
  ];
  const CALLOUTS = [
    { ch: 0, a: ['walking', 26], b: ['pain', 26], text: 'A long walk, and an easier day' },
    { ch: 1, a: ['driving', 44], b: ['pain', 45], text: 'Two and a half hours in the car' },
  ];

  const NS = 'http://www.w3.org/2000/svg';
  const el = (tag, attrs = {}, parent) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); parent?.append(e); return e; };
  const svg = el('svg', { 'aria-hidden': 'true' }); plot.prepend(svg);
  const notes = document.createElement('div'); notes.className = 'notes'; plot.append(notes);
  const rowsEl = document.createElement('div'); rowsEl.className = 'rows'; plot.append(rowsEl);

  // Legend: hover to bring a line forward, tap to hide it
  const hidden = new Set();
  let hoverSeries = null, hoverDay = null, hoverChapter = null;
  const keyEls = SERIES.map(s => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'key on'; b.style.setProperty('--c', s.c); b.setAttribute('aria-pressed', 'true');
    b.innerHTML = '<i aria-hidden="true"></i><span class="key-name"></span><strong></strong>';
    b.querySelector('.key-name').textContent = s.label;
    b.onclick = () => { hidden.has(s.key) ? hidden.delete(s.key) : hidden.add(s.key); b.classList.toggle('on', !hidden.has(s.key)); b.setAttribute('aria-pressed', String(!hidden.has(s.key))); paint(); };
    b.onpointerenter = () => { hoverSeries = s.key; paint(); };
    b.onpointerleave = () => { hoverSeries = null; paint(); };
    legend.append(b);
    return b;
  });
  // Chapter pills: hover to preview a chapter, tap to scroll to it
  const pillEls = CHAPTERS.map((c, k) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chapter'; b.innerHTML = '<span></span>'; b.firstChild.textContent = c.pill;
    b.onclick = () => scrollTo({ top: track.offsetTop + restAt(k) * (track.offsetHeight - innerHeight), behavior: still ? 'auto' : 'smooth' });
    b.onpointerenter = () => { hoverChapter = k; paint(); };
    b.onpointerleave = () => { hoverChapter = null; paint(); };
    pills.append(b);
    return b;
  });
  // The scroll is shared out: three chapters of days moving past, then the change to the routine view
  // The days start a little before the walking example, so the first note is on screen straight away
  const SPLIT = 0.7, LAST = CHAPTERS.length - 1, FIRST_DAY = 23;
  const dayAt = p => FIRST_DAY + clamp(p / SPLIT) * (N - 1 - FIRST_DAY);
  // Where each chapter rests: its example, or the finished progress view
  const chapterStart = k => (k < LAST ? ((CALLOUTS[k].b[1] - FIRST_DAY) / (N - 1 - FIRST_DAY)) * SPLIT : SPLIT + 0.17);
  // The scroll holds still for a stretch at each chapter, so its note can be read before the days move on.
  // Scroll (s) maps to the chart's place (p): travel between chapters, eased in and out, then a hold on each.
  const HOLD = 0.08;
  const knots = (() => {
    const rests = CHAPTERS.map((_, k) => chapterStart(k)), travel = 1 - HOLD * rests.length, out = [[0, 0]];
    let s = 0, prev = 0;
    for (const r of rests) { s += (r - prev) * travel; out.push([s, r]); s += HOLD; out.push([s, r]); prev = r; }
    out.push([1, 1]);
    return out;
  })();
  const toPlace = s => {
    for (let i = 1; i < knots.length; i++) {
      const [s0, p0] = knots[i - 1], [s1, p1] = knots[i];
      if (s <= s1) return s1 === s0 ? p1 : lerp(p0, p1, ease(clamp((s - s0) / (s1 - s0))));
    }
    return 1;
  };
  // Where in the scroll each chapter rests: the middle of its hold
  const restAt = k => knots[2 * k + 1][0] + HOLD / 2;

  // Hovering the chart picks the day under the pointer (mouse only: on a touch screen the scroll does it)
  // In the routine view the pointer (or a finger) runs along the weeks instead, as on the app's progress page
  plot.addEventListener('pointermove', e => {
    const r = plot.getBoundingClientRect(), x = e.clientX - r.left;
    if (morphT > 0.9) {
      scrub = x < sx[0] - 20 || x > sx[1] + 20 ? null : Math.round(clamp((x - sx[0]) / (sx[1] - sx[0])) * (N - 1));
    } else if (e.pointerType === 'mouse' && morphT < 0.3) {
      hoverDay = clamp(Math.round((x - offset) / dayW - 0.5), 0, N - 1);
    } else return;
    paint();
  });
  plot.addEventListener('pointerleave', () => { hoverDay = null; scrub = null; paint(); });

  const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
  const mixColour = (a, b, t) => { const A = hex(a), B = hex(b); return `rgb(${A.map((v, i) => Math.round(lerp(v, B[i], t))).join(',')})`; };
  const smooth = pts => {
    let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
      d += ` C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)},${(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)} ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)},${(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
    }
    return d;
  };
  const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short' }), DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' });

  let W = 0, H = 0, dayW = 0, offset = 0, pos = 0, morphT = 0, chapter = 0, built = false, scrub = null, sx = [0, 0], drawn = { t: -1 }, lastDay = -1;
  const glowOK = () => innerWidth > 820;
  const parts = {};

  /** Builds the chart's pieces once per size or look; paint() moves them. */
  function build() {
    W = plot.clientWidth; H = plot.clientHeight;
    dayW = W / (W > 900 ? 21 : W > 560 ? 13 : 8);
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.replaceChildren();
    const defs = el('defs', {}, svg);
    el('feGaussianBlur', { stdDeviation: 7 }, el('filter', { id: 'glow', x: '-10%', y: '-40%', width: '120%', height: '180%' }, defs));
    // Everything that belongs to the days sits in one strip, laid out once and slid sideways as a whole
    parts.strip = el('g', {}, svg);
    parts.grid = el('g', {}, parts.strip);
    parts.days = days.map((d, i) => {
      const g = el('g', { transform: `translate(${((i + 0.5) * dayW).toFixed(1)},0)` }, parts.grid);
      el('line', { x1: 0, x2: 0, y1: 44, y2: H - 4, stroke: 'currentColor', 'stroke-opacity': 0.07 }, g);
      const a = el('text', { y: 14, 'text-anchor': 'middle', 'font-size': 11, 'letter-spacing': '0.14em', fill: 'currentColor' }, g); a.textContent = DAY.format(d.date).toUpperCase();
      const b = el('text', { y: 32, 'text-anchor': 'middle', 'font-size': 12, fill: 'currentColor' }, g); b.textContent = d.date.getDate();
      return { g, a, b };
    });
    parts.series = SERIES.map(s => {
      const grad = el('linearGradient', { id: `f-${s.key}`, x1: 0, y1: 0, x2: 0, y2: 1 }, defs);
      const s0 = el('stop', { offset: 0, 'stop-color': s.c, 'stop-opacity': 0.5 }, grad);
      const s1 = el('stop', { offset: 1, 'stop-color': s.c, 'stop-opacity': 0 }, grad);
      const g = el('g', {}, parts.strip);
      // The soft glow under a line is costly to draw, so phones go without it
      const glow = el('path', { fill: 'none', 'stroke-width': 8, 'stroke-opacity': 0.5, ...(glowOK() ? { filter: 'url(#glow)' } : {}) }, g);
      return { s, s0, s1, g, area: el('path', { fill: `url(#f-${s.key})` }, g), glow, line: el('path', { fill: 'none', 'stroke-linecap': 'round' }, g) };
    });
    // Pain on top
    parts.strip.append(parts.series[0].g);
    parts.links = CALLOUTS.map(() => {
      const g = el('g', { opacity: 0 }, parts.strip);
      return { g, path: el('path', { fill: 'none', 'stroke-width': 1.5, 'stroke-dasharray': '4 4' }, g), dots: [0, 1].map(() => el('circle', { r: 5, 'stroke-width': 2 }, g)) };
    });
    // Where deadlifts start: a dashed line down through every row and a dot where the line jumps
    parts.mark = el('g', { opacity: 0 }, svg);
    parts.markLine = el('line', { stroke: '#74d4c0', 'stroke-opacity': 0.6, 'stroke-dasharray': '3 5' }, parts.mark);
    parts.markDot = el('circle', { r: 5.5, fill: '#74d4c0' }, parts.mark);
    parts.scrub = el('g', { opacity: 0 }, svg);
    parts.scrubLine = el('line', { stroke: 'currentColor', 'stroke-opacity': 0.5 }, parts.scrub);
    parts.scrubDots = SERIES.map(s => el('circle', { r: 4.5, fill: s.row.c }, parts.scrub));
    parts.cursor = el('line', { y1: 44, y2: H - 4, stroke: 'currentColor', 'stroke-width': 1.5 }, parts.strip);
    // The routine view's rows: a name on the left, the trend in the middle, the latest on the right
    rowsEl.replaceChildren(...SERIES.map(s => {
      const r = document.createElement('div'); r.className = 'row';
      r.innerHTML = '<span class="name"><b></b> <small></small></span><span class="end"></span>';
      r.querySelector('b').textContent = s.row.name; r.querySelector('small').textContent = s.row.unit;
      return r;
    }));
    parts.tag = document.createElement('div'); parts.tag.className = 'start-tag'; parts.tag.textContent = 'Started deadlifts';
    notes.replaceChildren(...CALLOUTS.map(c => {
      const n = document.createElement('div'); n.className = 'callout'; n.style.left = '0'; n.style.top = '0';
      n.innerHTML = '<span class="tag"></span>'; n.firstChild.textContent = c.text;
      return n;
    }));
    notes.append(parts.tag);
    drawn = { t: -1 }; lastDay = -1;
    // Resting points for the scroll on phones (where the page snaps): each chapter's example, then the progress view
    track.querySelectorAll('.snap').forEach(m => m.remove());
    const span = track.offsetHeight - innerHeight;
    CHAPTERS.map((_, k) => restAt(k)).forEach(p => {
      const m = document.createElement('div'); m.className = 'snap'; m.style.top = `${Math.round(p * span)}px`; track.append(m);
    });
    built = true;
    paint();
  }

  // How far through the chart the scroll is (0 to 1). The chart eases toward it rather than jumping, so a fast
  // scroll still shows the days sliding past and the chapters turning, instead of skipping straight to the end
  let shown = null;
  const progress = () => { const r = track.getBoundingClientRect(); return toPlace(clamp(-r.top / (r.height - innerHeight))); };
  function read(p = progress()) {
    pos = dayAt(p);
    morphT = ease(clamp((p - SPLIT - 0.02) / 0.14));
    chapter = p >= SPLIT ? LAST : CHAPTERS.findIndex(c => c.to > Math.round(pos));
  }

  function paint() {
    if (!built) return;
    const light = theme() === 'light';
    const t = still ? (morphT > 0.5 ? 1 : 0) : morphT;
    const day = hoverDay ?? Math.round(pos);
    const showCh = hoverChapter ?? chapter;
    offset = clamp(W / 2 - (pos + 0.5) * dayW, W - N * dayW, 0);
    // Strip positions: the whole strip is slid by the offset, so only the morph needs the lines redrawn
    const xs = i => (i + 0.5) * dayW;
    const top = 58, bottom = H - 8;
    // Routine layout: a header, then a row per line
    const rowTop = 44, rowH = (H - rowTop) / SERIES.length;
    // Wide: name, line, value side by side. Narrow: name and value above a full-width line
    const stacked = W < 700, labelRoom = stacked ? 30 : 8;
    const sx0 = W * (stacked ? 0.05 : 0.3), sx1 = W * (stacked ? 0.95 : 0.74);
    const focus = CHAPTERS[showCh].key;
    parts.strip.setAttribute('transform', `translate(${offset.toFixed(1)},0)`);

    // Days, grid and cursor fade out as the routine view comes in; the bold day only changes when the day does
    parts.grid.setAttribute('opacity', (1 - t).toFixed(3));
    if (day !== lastDay) {
      [lastDay, day].forEach(i => {
        if (i < 0) return;
        const { a, b } = parts.days[i], on = i === day;
        a.setAttribute('fill-opacity', on ? 1 : 0.45); b.setAttribute('fill-opacity', on ? 1 : 0.45);
        a.setAttribute('font-weight', on ? 600 : 400); b.setAttribute('font-weight', on ? 600 : 400);
      });
      parts.cursor.setAttribute('x1', xs(day)); parts.cursor.setAttribute('x2', xs(day));
      lastDay = day;
    }
    parts.cursor.setAttribute('stroke-opacity', ((1 - t) * 0.85).toFixed(3));
    const shape = `${t.toFixed(3)}|${[...hidden].join()}`;
    parts.series.forEach(({ s, s0, s1, area, glow, line, g }, k) => {
      if (hidden.has(s.key)) { g.setAttribute('opacity', 0); return; }
      // Each line leaves for its row a moment after the one above, so the change reads as a cascade
      const tk = ease(clamp(t * 1.4 - k * 0.12));
      if (drawn.shape !== shape) {
        const lo = rowTop + rowH * k + labelRoom, hi = rowTop + rowH * (k + 1) - 8;
        const pts = days.map((d, i) => {
          const yh = bottom - ((d[s.key] - s.min) / (s.max - s.min)) * (bottom - top);
          const yr = hi - ((s.row.at(i) - s.row.min) / (s.row.max - s.row.min)) * (hi - lo);
          const xr = sx0 + (i / (N - 1)) * (sx1 - sx0) - offset;
          return [lerp(xs(i), xr, tk), lerp(yh, yr, tk)];
        });
        const base = lerp(bottom, hi, tk);
        const d = smooth(pts);
        line.setAttribute('d', d); glow.setAttribute('d', d);
        area.setAttribute('d', `${d} L${pts[N - 1][0].toFixed(1)},${base.toFixed(1)} L${pts[0][0].toFixed(1)},${base.toFixed(1)} Z`);
        const colour = mixColour(s.c, s.row.c, tk);
        line.setAttribute('stroke', colour); glow.setAttribute('stroke', colour);
        s0.setAttribute('stop-color', colour); s1.setAttribute('stop-color', colour);
      }
      // The chapter's own line (and pain) stand out; the rest step back
      const lead = hoverSeries ? s.key === hoverSeries || s.front : s.front || s.key === focus || t > 0.5;
      g.setAttribute('opacity', lead ? 1 : 0.28);
      line.setAttribute('stroke-width', s.front || s.key === (hoverSeries ?? focus) ? 3 : 2);
      s0.setAttribute('stop-opacity', s.front ? 0.5 : lead ? (light ? 0.32 : 0.24) : 0.1);
      glow.setAttribute('opacity', glowOK() && (s.front || s.key === (hoverSeries ?? focus)) ? 1 : 0);
    });
    drawn.shape = shape;

    // Callouts for the chapter on show: a dashed link between the two points, and a note beside or above them
    [...notes.querySelectorAll('.callout')].forEach((n, k) => {
      const c = CALLOUTS[k], link = parts.links[k];
      const on = c.ch === showCh && t < 0.05 && !hidden.has(c.a[0]) && !hidden.has(c.b[0]);
      n.style.opacity = on ? 1 : 0;
      link.g.setAttribute('opacity', on ? 1 : 0);
      if (!on) return;
      const sa = SERIES.find(x => x.key === c.a[0]), sb = SERIES.find(x => x.key === c.b[0]);
      const p1 = [xs(c.a[1]), bottom - ((days[c.a[1]][c.a[0]] - sa.min) / (sa.max - sa.min)) * (bottom - top)];
      const p2 = [xs(c.b[1]), bottom - ((days[c.b[1]][c.b[0]] - sb.min) / (sb.max - sb.min)) * (bottom - top)];
      const lift = Math.min(p1[1], p2[1]) - 34;
      if (!link.done) {
        link.path.setAttribute('d', p1[0] === p2[0] ? `M${p1[0]},${p1[1]} L${p2[0]},${p2[1]}` : `M${p1[0]},${p1[1]} C${p1[0]},${lift} ${p2[0]},${lift} ${p2[0]},${p2[1]}`);
        link.path.setAttribute('stroke', sa.c);
        [[p1, sa.c], [p2, sb.c]].forEach(([[cx, cy], col], j) => { const dot = link.dots[j]; dot.setAttribute('cx', cx); dot.setAttribute('cy', cy); dot.setAttribute('fill', col); dot.setAttribute('stroke', light ? '#fff' : '#0d0d0f'); });
        link.done = true;
        n.size = [n.firstChild.offsetWidth, n.firstChild.offsetHeight];
      }
      // Above the points when there's room under the day names; otherwise beside them, so the dots stay clear
      const [tw, th] = n.size, gap = 22, floor = 48;
      const lo = Math.min(p1[1], p2[1]), hiY = Math.max(p1[1], p2[1]);
      const minX = Math.min(p1[0], p2[0]) + offset, maxX = Math.max(p1[0], p2[0]) + offset;
      const archTop = p1[0] === p2[0] ? lo : lo - 34;
      let cx = clamp((minX + maxX) / 2, tw / 2 + 8, W - tw / 2 - 8), ty = archTop - gap - th;
      if (ty < floor && W < 700) {
        // No room beside the dots on a phone: below them instead, still fully on screen
        ty = clamp(hiY + gap, floor, H - th - 8);
      } else if (ty < floor) {
        cx = maxX + gap + tw / 2 <= W - 8 ? maxX + gap + tw / 2 : minX - gap - tw / 2;
        ty = clamp((lo + hiY) / 2 - th / 2, floor, H - th - 8);
      }
      n.style.transform = `translate3d(${cx.toFixed(1)}px, ${ty.toFixed(1)}px, 0)`;
    });

    // Row labels for the routine view
    [...rowsEl.children].forEach((r, k) => {
      const s = SERIES[k], tk = ease(clamp(t * 1.4 - k * 0.12));
      r.style.top = `${rowTop + rowH * k}px`; r.style.height = `${rowH}px`;
      r.style.opacity = hidden.has(s.key) ? 0 : tk;
      // The change over the eight weeks, or the week under the pointer
      r.lastChild.textContent = scrub != null ? s.row.fmt(s.row.at(scrub)) : `${s.row.fmt(s.row.from)} → ${s.row.fmt(s.row.at(N - 1))}`;
    });
    sx = [sx0, sx1];
    const xr = i => sx0 + (i / (N - 1)) * (sx1 - sx0);
    const yr = (k, i) => { const r = SERIES[k].row, lo = rowTop + rowH * k + labelRoom, hi = rowTop + rowH * (k + 1) - 8; return hi - ((r.at(i) - r.min) / (r.max - r.min)) * (hi - lo); };
    const ready = clamp((t - 0.85) / 0.15);
    parts.mark.setAttribute('opacity', ready.toFixed(3));
    const mx = xr(LIFTS_FROM);
    parts.markLine.setAttribute('x1', mx); parts.markLine.setAttribute('x2', mx);
    parts.markLine.setAttribute('y1', rowTop + 4); parts.markLine.setAttribute('y2', H - 4);
    parts.markDot.setAttribute('cx', mx); parts.markDot.setAttribute('cy', yr(1, LIFTS_FROM));
    parts.markDot.setAttribute('stroke', light ? '#fff' : '#0d0d0f'); parts.markDot.setAttribute('stroke-width', 2.5);
    parts.tag.style.opacity = ready; parts.tag.style.left = `${mx}px`; parts.tag.style.top = `${yr(1, LIFTS_FROM) - 44}px`;
    parts.scrub.setAttribute('opacity', scrub != null && t > 0.9 ? 1 : 0);
    if (scrub != null) {
      const x = xr(scrub);
      parts.scrubLine.setAttribute('x1', x); parts.scrubLine.setAttribute('x2', x); parts.scrubLine.setAttribute('y1', rowTop + 4); parts.scrubLine.setAttribute('y2', H - 4);
      parts.scrubDots.forEach((c, k) => { c.setAttribute('cx', x); c.setAttribute('cy', yr(k, scrub)); c.setAttribute('stroke', light ? '#fff' : '#0d0d0f'); c.setAttribute('stroke-width', 2); });
    }

    // The message for the chapter, and the day under the line
    const c = CHAPTERS[showCh];
    if (msg.text.dataset.k !== String(showCh)) {
      msg.text.dataset.k = showCh;
      msg.text.animate?.([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: still ? 0 : 450, easing: 'ease-out' });
      msg.text.textContent = c.text;
    }
    if (showCh !== LAST) {
      const d = days[day];
      keyEls.forEach((b, k) => { b.lastChild.textContent = SERIES[k].fmt(d[SERIES[k].key]); });
    }
    pillEls.forEach((p, k) => { p.classList.toggle('on', k === chapter); p.classList.toggle('peek', k === hoverChapter && k !== chapter); });
    legend.style.opacity = (1 - clamp(t * 3)).toFixed(3);
    vis.classList.toggle('as-rows', t > 0.4);
    svg.style.setProperty('--edge', t.toFixed(3));
    legend.style.pointerEvents = t > 0.2 ? 'none' : '';
  }

  read();
  build();
  let size = `${plot.clientWidth}x${plot.clientHeight}`;
  addEventListener('resize', () => {
    const now = `${plot.clientWidth}x${plot.clientHeight}`;
    shown = null;
    if (now === size) { read(); paint(); return; }
    size = now; build();
  });
  let running = false, last = 0;
  const tick = now => {
    const r = track.getBoundingClientRect();
    const target = progress();
    // Off screen, or with reduced motion, it simply keeps up
    if (still || r.bottom < -50 || r.top > innerHeight + 50 || shown == null) shown = target;
    // A slow follow: a flick of the wheel becomes an unhurried glide the eye can keep up with
    else shown += (target - shown) * (1 - Math.exp(-Math.min(64, now - (last || now)) / 380));
    last = now;
    if (Math.abs(target - shown) < 0.0004) shown = target;
    if (r.bottom >= -50 && r.top <= innerHeight + 50) { read(shown); paint(); }
    if (shown !== target) requestAnimationFrame(tick); else { running = false; last = 0; }
  };
  addEventListener('scroll', () => {
    if (running) return;
    running = true;
    requestAnimationFrame(tick);
  }, { passive: true });
  onTheme(build);
  // Once the fonts are in, the notes are measured again; nothing is rebuilt
  document.fonts?.ready.then(() => { parts.links?.forEach(l => { l.done = false; }); paint(); });
})();
