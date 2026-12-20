// Daily survey: a few quick steps, with a streak at the end.
import { h, toast, iconButton, sheet, segmented } from '../lib/ui.js';
import * as R from '../lib/repos.js';
import { localDate, addDays, dayLabel, weekdayLetter, parseDate } from '../lib/dates.js';
import { VSlider, FactorTile, defaultAmount, PENCIL } from './controls.js';
import { HEALTH_IMPORT } from '../lib/health.js';
import { workoutTicks } from '../lib/health-days.js';
import { sleepWord } from '../lib/labels.js';
import { Body3D, RegionList, webglAvailable } from './body3d.js';
import { quickAddFactor } from './factor.js';
import { listFor } from './setup.js';
import { voiceSupported, startDictation } from '../lib/voice.js';
import { askPermissions, askForReview, isNative, notificationPermission, connectHealth } from '../lib/native.js';
import { BUILT_IN, checkinSteps, autoAdvances, isSliderStep } from '../lib/checkin-steps.js';
import { streakMilestone } from '../lib/milestones.js';
import { Cheer, CHEER_TEXT, cheerPreview } from './cheer.js';
import { painColour } from '../lib/pain-colour.js';
import { allPatterns, newPatterns } from '../lib/pattern-list.js';
import { findingRow } from './home.js';
import { defaultPainType } from '../lib/pain-types.js';
import { painTypeButton } from './pain-type.js';

// Drafts survive leaving the survey (e.g. to add a factor or log a routine) within this session
const drafts = new Map();

/** The check-in in progress for a date, if any (the routine log updates it rather than saving twice). */
export const checkinDraft = date => drafts.get(date);

// 3D body map; a plain list of regions only where the phone can't draw 3D
const has3D = webglAvailable();

function freshDraft(date) {
  const existing = R.checkins.entryFor(date);
  const selections = R.checkins.factorValues(date);
  // A new check-in starts with that day's workouts from Apple Health ticked, where one fits an item
  if (!existing) {
    const items = R.factors.forCheckin([], { exercise: true }).concat(R.factors.forCheckin(['helper', 'trigger', 'unsure']));
    for (const [id, v] of workoutTicks(R.health.day(date)?.workouts, items)) if (!selections.has(id)) selections.set(id, v);
  }
  return {
    startedAt: Date.now(), step: 0,
    pain: existing?.painScore ?? null, painType: existing ? existing.painType ?? null : defaultPainType(R.settings()), stress: existing?.stressScore ?? null,
    sleep: existing?.sleepQuality ?? null,
    food: existing?.dietScore ?? null, meals: existing?.meals ?? '',
    // The user's own sliders, by slider id
    custom: { ...(existing?.custom ?? {}) },
    intensity: R.checkins.intensities(date),
    // Routines counted in times today: how many times, by their check-in item
    times: R.routines.timesOn(date),
    notes: existing?.notes ?? '',
    selections,
    markers: existing ? R.checkins.markersFor(existing.id).map(({ regionId, side, intensity, quality, modelPoint }) => ({ regionId, side, intensity, quality, modelPoint })) : [],
  };
}

export function CheckinView(ctx) {
  const today = localDate();
  let date = ctx.params.get('date') || today;
  // Any past day can be checked in (a missed day, filled in afterwards); never a future one
  if (date > today) date = today;
  // Opened from a check-in's page: it returns there, and can start at the step being edited
  const fromDetail = ctx.params.get('from') === 'detail';
  if (!drafts.has(date)) drafts.set(date, freshDraft(date));
  const draft = drafts.get(date);
  // Anything deleted while editing a list comes off the draft too
  for (const id of [...draft.selections.keys()]) if (!R.factors.get(id)) draft.selections.delete(id);
  let STEPS = checkinSteps(R.settings());
  const startAt = STEPS.findIndex(st => st.id === ctx.params.get('step'));
  if (startAt >= 0) draft.step = startAt;
  const leave = () => { location.hash = fromDetail ? `#/checkins/${date}` : '#/'; };
  const existing = R.checkins.entryFor(date);
  const yesterday = addDays(date, -1);

  const root = h('div', { class: 'flow' });
  const progress = h('div', { class: 'progress', role: 'progressbar', 'aria-valuemin': 1, 'aria-valuemax': STEPS.length });
  const body = h('div', { class: 'flow-body' });
  const footer = h('div', { class: 'flow-footer' });

  const dateSelect = h('select', {
    class: 'flow-day', 'aria-label': 'Day you’re logging',
    onchange: e => { location.hash = `#/checkin?date=${e.target.value}`; },
    value: date,
  }, [...new Set([...[0, -1, -2, -3].map(n => addDays(today, n)), date])].map(d => h('option', { value: d }, dayLabel(d, today) + (R.checkins.entryFor(d) ? ' ✓' : ''))));

  root.append(
    h('header', { class: 'flow-head' },
      iconButton('✕', 'Close check-in', leave),
      // A plain title, with the day underneath (tap it to log an earlier day)
      h('div', { class: 'flow-title' }, h('strong', {}, existing ? 'Edit check-in' : 'Check in'), h('span', { class: 'flow-day-wrap' }, dateSelect)),
      // Editing from a check-in's page: save from any step, no need to walk to the end
      h('div', { class: 'head-end' },
        fromDetail ? h('button', { type: 'button', class: 'btn small glass head-save', onclick: () => finish() }, 'Save') : null,
        iconButton('•••', 'Check-in options', () => editSteps()))),
    progress, body, footer);

  function go(step) {
    if (step > draft.step && STEPS[draft.step].id === 'pain' && draft.pain == null) {
      toast('Set your pain level first');
      return;
    }
    draft.step = step;
    render();
  }

  function render() {
    draft.step = Math.min(draft.step, STEPS.length - 1);
    const st = STEPS[draft.step];
    progress.replaceChildren(...STEPS.map((_, i) => h('i', { class: i < draft.step ? 'done' : i === draft.step ? 'now' : '' })));
    progress.setAttribute('aria-valuenow', draft.step + 1);
    progress.setAttribute('aria-valuemax', STEPS.length);
    progress.setAttribute('aria-valuetext', `Step ${draft.step + 1} of ${STEPS.length}: ${st.title}`);
    body.replaceChildren(
      h('div', { class: 'step-head' }, h('h1', { tabindex: -1 }, st.title), st.sub ? h('p', { class: 'muted' }, st.sub) : null),
      stepContent(st.id));
    renderFooter();
    // Meals already written on a return visit open at their full height
    const meals = body.querySelector('.meals');
    if (meals?.value) requestAnimationFrame(() => grow(meals));
    body.scrollTop = 0;
    body.querySelector('h1').focus({ preventScroll: true });
  }

  function renderFooter() {
    const st = STEPS[draft.step];
    const last = draft.step === STEPS.length - 1;
    const back = draft.step > 0 ? iconButton('‹', 'Back', () => go(draft.step - 1)) : h('span');
    // Slider steps advance on release; Next only appears when revisiting a step that already has a value
    if (autoAdvances(st.id)) {
      footer.replaceChildren(back, valueOf(st.id) == null
        // The user's own sliders are optional
        ? st.slider ? h('button', { type: 'button', class: 'btn ghost wide', onclick: () => go(draft.step + 1) }, 'Skip ›')
          : h('span', { class: 'hint grow center' }, 'Drag the bar, then let go')
        : h('button', { type: 'button', class: 'btn primary wide', onclick: () => go(draft.step + 1) }, 'Next'));
      return;
    }
    // Eating is optional: skip it until there's an answer
    if (st.id === 'food' && draft.food == null && !draft.meals.trim()) {
      footer.replaceChildren(back, h('button', { type: 'button', class: 'btn ghost wide', onclick: () => go(draft.step + 1) }, 'Skip ›'));
      return;
    }
    // Body map advances on the first tap; with nothing marked, a quiet link skips it
    if (st.id === 'where' && !draft.markers.length) {
      footer.replaceChildren(back, h('button', { type: 'button', class: 'btn ghost wide', onclick: () => go(draft.step + 1) }, 'Nowhere specific ›'));
      return;
    }
    footer.replaceChildren(back,
      h('button', { type: 'button', class: 'btn primary wide', onclick: () => (last ? finish() : go(draft.step + 1)) },
        last ? (existing ? 'Update' : 'Finish') : 'Next'));
  }

  const grow = ta => { ta.style.height = 'auto'; ta.style.height = `${Math.min(ta.scrollHeight, 120)}px`; };

  // Sliders keep their answer on the draft; the user's own sliders by id under draft.custom
  const valueOf = id => (id.startsWith('c:') ? draft.custom[id.slice(2)] ?? null : draft[id]);
  const setValue = (id, v) => { if (id.startsWith('c:')) draft.custom[id.slice(2)] = v; else draft[id] = v; };

  /** Move to the next step after a beat, so the user sees their answer land. */
  function advanceSoon(delay) {
    const stepAtStart = draft.step;
    setTimeout(() => { if (draft.step === stepAtStart) go(stepAtStart + 1); }, delay);
  }

  function sliderStep(key, label, glyph, scale = {}) {
    return h('div', { class: 'levels single' }, VSlider({
      label, value: valueOf(key), glyph, tint: key, colours: key === 'sleep' ? 'highIsGood' : 'highIsBad', ...scale,
      onChange: v => { setValue(key, v); },
      onCommit: () => (autoAdvances(key) ? advanceSoon(320) : renderFooter()),
    }));
  }

  /** The pain slider, with what it feels like underneath in place of its label: tap it to change. */
  function painStep() {
    const step = sliderStep('pain', 'Pain', 'bolt');
    step.querySelector('.vs-label')?.replaceWith(painTypeButton({
      value: () => draft.painType ?? defaultPainType(R.settings()),
      onPick: word => { draft.painType = word; },
    }));
    return step;
  }

  function stepContent(id) {
    switch (id) {
      case 'pain': return painStep();
      case 'stress': return sliderStep('stress', 'Stress', 'wave');
      case 'sleep': return h('div', { class: 'sleep-step' }, sliderStep('sleep', 'Sleep', 'moon', { describe: sleepWord }), healthStrip('sleep'));
      case 'food': return h('div', { class: 'food-step' },
        sliderStep('food', 'Eating', 'leaf', { colours: 'highIsGood', describe: sleepWord }),
        h('textarea', {
          class: 'notes glass meals', rows: 1, maxlength: 500, placeholder: 'What did you eat? (optional)',
          'aria-label': 'What you ate today (optional)',
          // One line to start, growing as you write
          oninput: e => { draft.meals = e.target.value; grow(e.target); renderFooter(); },
        }, draft.meals));
      case 'where': {
        const yEntry = R.checkins.entryFor(yesterday);
        const yMarkers = yEntry ? R.checkins.markersFor(yEntry.id) : [];
        // Revisiting with spots already marked: let them add or edit without being whisked away
        const revisit = draft.markers.length > 0;
        // Spots in the same colours as the map of where it's hurt: green for your least pain, red for your most
        const colour = painColour();
        const opts = {
          markers: draft.markers, defaultIntensity: () => draft.pain ?? 5, onChange: renderFooter, colourOf: p => colour(p).deep,
          onAdd: () => { if (!revisit) advanceSoon(650); },
        };
        const map = has3D ? Body3D(opts) : RegionList(opts);
        return h('div', {},
          yMarkers.length ? h('div', { class: 'map-tools' },
            h('button', { type: 'button', class: 'chip glass', onclick: () => { map.setMarkers(yMarkers); toast('Same spots as yesterday'); advanceSoon(650); } }, '↺ Same as yesterday')) : null,
          map);
      }
      case 'move': {
        const ids = [...R.routines.all().map(r => r.linkedFactorId), ...R.factors.forCheckin([], { exercise: true }).map(f => f.id)];
        return h('div', { class: 'stack' }, sameAsYesterday(ids, exerciseDay(ids)), routinesSection(), factorGrid([], { exercise: true, label: 'Other exercise', same: false, lead: healthStrip('steps') }));
      }
      case 'stressors': return factorGrid(['trigger', 'unsure'], { role: 'trigger' });
      case 'helpers': return factorGrid(['helper'], { role: 'helper' });
      case 'notes': return notesStep();
      default: {
        const s = STEPS[draft.step].slider;
        return sliderStep(id, s.name, 'dot', { colours: s.good === 'low' ? 'highIsBad' : 'highIsGood' });
      }
    }
  }

  /** The day's steps or last night's hours asleep from Apple Health, or a way to bring them in. */
  function healthStrip(kind) {
    if (!HEALTH_IMPORT) return null;
    const [key, icon, fmt, ask] = kind === 'sleep'
      ? ['sleepHours', '🛌', v => [h('strong', {}, `${v} h`), R.health.day(date)?.inBed ? ' in bed' : ' asleep'], 'Show your sleep here']
      : ['steps', '👟', v => [h('strong', {}, v.toLocaleString()), ' steps'], 'Show your steps here'];
    const v = R.health.day(date)?.[key];
    if (v != null) {
      // Compared with your usual (the week before): ↑ 12% or ↓ 8%, or "about usual" within 5%
      const pct = R.health.vsUsual(date, key);
      const vs = pct == null ? null : Math.abs(pct) < 5 ? 'about usual' : `${pct > 0 ? '↑' : '↓'} ${Math.abs(pct)}% on usual`;
      return h('div', { class: 'steps-strip glass' },
        h('span', { class: 'well', 'aria-hidden': 'true' }, icon),
        h('span', { class: 'grow' }, fmt(v), vs ? h('span', { class: 'hint block' }, vs) : null),
        h('span', { class: 'hint' }, 'Apple Health'));
    }
    // Connected, but nothing for this day: say so, with the Apple Health screen a tap away (it says why)
    if (R.settings().healthSync) {
      if (kind !== 'sleep' || date !== localDate() || R.health.day(date)?.sleepHours != null) return null;
      return h('a', { class: 'steps-strip link strip-link', href: '#/health' },
        h('span', { class: 'well', 'aria-hidden': 'true' }, icon),
        h('span', { class: 'grow hint' }, 'No sleep from last night yet'),
        h('span', { class: 'hint' }, 'Apple Health ›'));
    }
    // Not connected yet: one tap asks iOS, reads Apple Health and fills this in, until dismissed with ✕
    const dismissed = R.settings().healthNudgeDismissed ?? [];
    if (R.health.has(key) || dismissed.includes(kind)) return null;
    const strip = h('div', { class: 'steps-strip link' },
      h('button', {
        type: 'button', class: 'strip-link', onclick: async e => {
          e.currentTarget.disabled = true;
          let n = false;
          try { n = await connectHealth(); } catch { /* shown below */ }
          if (n === false && !R.settings().healthSync) { toast('Couldn’t reach Apple Health'); e.currentTarget.disabled = false; return; }
          strip.replaceWith(healthStrip(kind) ?? '');
        },
      },
        h('span', { class: 'well', 'aria-hidden': 'true' }, icon),
        h('span', { class: 'grow' }, ask),
        h('span', { class: 'hint' }, 'Apple Health')),
      h('button', {
        type: 'button', class: 'strip-x', 'aria-label': 'Dismiss', onclick: () => {
          R.setSettings({ healthNudgeDismissed: [...dismissed, kind] });
          strip.remove();
        },
      }, '✕'));
    return strip;
  }

  /** Your routines first: tick the one you did, swipe for how hard, Edit to log that day's session. */
  function routinesSection() {
    const list = R.routines.all();
    const back = encodeURIComponent(date);
    const tiles = list.map(r => FactorTile({
      factor: R.routines.factorFor(r), title: R.routineLabel(r), selections: draft.selections,
      intensities: R.measureOf(r) === 'count' ? draft.times : draft.intensity, counting: R.measureOf(r) === 'count',
      action: h('a', { class: 'well action tile-action', href: `#/routine/${r.id}?date=${back}&from=checkin`, 'aria-label': `Edit ${R.routineLabel(r)} for this day`, title: 'Edit' }, PENCIL()),
    }));
    return h('div', { class: 'stack tight' },
      h('h3', { class: 'section-label' }, 'Routines'),
      h('div', { class: 'tile-grid' }, tiles,
        h('a', { class: 'tile add routine-add', href: `#/routine/new?from=checkin&date=${back}` },
          h('span', { class: 'well' }, '+'),
          h('span', { class: 'tile-title' }, list.length ? 'New routine' : 'Add your routine'),
          list.length ? null : h('span', { class: 'tile-hint' }, 'Gym, stretching, anything you repeat'))));
  }

  /**
   * Which day exercise is copied from: the same day last week when that's a weekly habit (something done
   * on it was done on that weekday the week before, or the one before that, like a Wednesday pull day),
   * or when yesterday was a rest day; otherwise yesterday.
   */
  function exerciseDay(ids) {
    const want = new Set(ids);
    const done = d => new Set([...R.checkins.factorValues(d).keys()].filter(fid => want.has(fid)));
    const week = addDays(date, -7), then = done(week);
    if (!then.size) return yesterday;
    const habit = [-14, -21].some(n => [...done(addDays(date, n))].some(fid => then.has(fid)));
    return habit || !done(yesterday).size ? week : yesterday;
  }

  /** Copies a day's amounts (and how hard) for these items, if it had any of them: yesterday, or last week's. */
  function sameAsYesterday(ids, from = yesterday) {
    const want = new Set(ids);
    const yValues = [...R.checkins.factorValues(from)].filter(([fid]) => want.has(fid));
    if (!yValues.length) return null;
    const yIntensity = R.checkins.intensities(from);
    const when = from === yesterday ? 'yesterday' : `last ${parseDate(from).toLocaleDateString(undefined, { weekday: 'long' })}`;
    return h('button', {
      type: 'button', class: 'chip glass same', onclick: () => {
        for (const [fid, v] of yValues) {
          draft.selections.set(fid, v);
          if (yIntensity.has(fid)) draft.intensity.set(fid, yIntensity.get(fid));
        }
        render();
        toast(`Copied ${when}`);
      },
    }, `↺ Same as ${when}`);
  }

  /** lead: anything that sits just under the label, above the tiles (the day's steps, for exercise). */
  function factorGrid(roles, { role = 'helper', exercise = false, label = null, same = true, lead = null }) {
    const grid = h('div', { class: 'tile-grid' });
    const intensities = exercise ? draft.intensity : null;
    const fill = () => grid.replaceChildren(
      ...R.factors.forCheckin(roles, { exercise }).map(f => FactorTile({ factor: f, selections: draft.selections, intensities })),
      h('button', {
        type: 'button', class: 'tile add', onclick: async () => {
          const added = await quickAddFactor({ role, exercise });
          for (const f of added) draft.selections.set(f.id, defaultAmount(f));
          if (added.length) fill();
        },
      }, h('span', { class: 'well' }, '+'), h('span', { class: 'tile-title' }, exercise ? 'Add exercise' : role === 'helper' ? 'Add a helper' : 'Add a stressor')));
    fill();
    return h('div', { class: label ? 'stack tight' : '' },
      label ? h('h3', { class: 'section-label' }, label) : null,
      lead,
      same ? sameAsYesterday(R.factors.forCheckin(roles, { exercise }).map(f => f.id)) : null,
      grid);
  }

  /** The page's own list, to move, rename, delete or change how each is tracked; then back to this step. */
  function editList(list) {
    const here = `/checkin?date=${date}&step=${STEPS[draft.step].id}${fromDetail ? '&from=detail' : ''}`;
    location.hash = `#/setup?step=${list}&edit=1&back=${encodeURIComponent(here)}`;
  }

  function notesStep() {
    const ta = h('textarea', {
      class: 'notes glass', rows: 5, placeholder: 'Carried boxes all afternoon. Thankful my back is feeling stronger.',
      'aria-label': 'Notes about today', oninput: e => { draft.notes = e.target.value; },
    }, draft.notes);
    let stop = null;
    const live = h('p', { class: 'hint', 'aria-live': 'polite' });
    const mic = h('button', {
      type: 'button', class: 'mic', 'aria-pressed': 'false', 'aria-label': 'Record a voice note',
      onclick: () => {
        if (stop) { stop(); return; }
        const before = draft.notes ? `${draft.notes.trimEnd()} ` : '';
        mic.classList.add('rec');
        mic.setAttribute('aria-pressed', 'true');
        live.textContent = 'Listening…';
        stop = startDictation({
          onText: (final, interim) => { draft.notes = before + final; ta.value = draft.notes + interim; },
          onEnd: err => {
            stop = null;
            mic.classList.remove('rec');
            mic.setAttribute('aria-pressed', 'false');
            ta.value = draft.notes;
            live.textContent = err === 'not-allowed' ? 'Microphone access was blocked.' : err ? 'Voice note stopped.' : '';
          },
        });
      },
    }, h('span', { 'aria-hidden': 'true' }, '●'));
    ctx.onCleanup(() => stop?.());
    return h('div', { class: 'stack' }, ta,
      voiceSupported ? h('div', { class: 'mic-row' }, mic, h('span', { class: 'muted' }, 'Tap to talk, tap again to stop'))
        : h('p', { class: 'hint' }, 'Voice notes need Chrome or Safari.'),
      live);
  }

  /**
   * The ••• menu: switch steps on or off (pain stays), and add or remove sliders of your own.
   * Changes apply straight away; the check-in carries on at the same step.
   */
  function editSteps() {
    const here = STEPS[draft.step]?.id;
    const own = listFor(here);
    sheet(close => {
      const list = h('div', { class: 'step-list' });
      const fill = () => {
        const s = R.settings();
        const hidden = new Set(s.checkinHidden ?? []);
        const toggle = (id, on) => R.setSettings({ checkinHidden: on ? [...hidden].filter(x => x !== id) : [...hidden, id] }, { quiet: true });
        const row = (id, name, extra = null) => {
          const sw = h('input', { type: 'checkbox', class: 'switch', 'aria-label': name, checked: !hidden.has(id), onchange: e => { toggle(id, e.target.checked); fill(); } });
          return h('label', { class: 'row between step-row' }, h('span', { class: 'grow' }, name), extra, sw);
        };
        const custom = (s.customSliders ?? []).map(c => row(`c:${c.id}`, c.name, iconButton('✕', `Remove ${c.name}`, e => {
          e.preventDefault();
          R.setSettings({ customSliders: (R.settings().customSliders ?? []).filter(x => x.id !== c.id), checkinHidden: [...hidden].filter(x => x !== `c:${c.id}`) }, { quiet: true });
          fill();
        }, { class: 'icon-btn small' })));
        list.replaceChildren(...BUILT_IN.filter(st => !st.locked).flatMap(st => [...(st.id === 'move' ? custom : []), row(st.id, st.name)]));
      };
      fill();
      let good = 'high';
      const name = h('input', { type: 'text', class: 'glass-input', maxlength: 40, placeholder: 'Energy, mood, posture…', 'aria-label': 'New slider name', enterkeyhint: 'done' });
      const add = h('form', {
        class: 'stack tight', onsubmit: e => {
          e.preventDefault();
          if (!name.value.trim()) return name.focus();
          const id = Math.random().toString(36).slice(2, 10);
          R.setSettings({ customSliders: [...(R.settings().customSliders ?? []), { id, name: name.value.trim(), good }] }, { quiet: true });
          name.value = '';
          fill();
        },
      },
      h('h3', { class: 'section-label' }, 'Add a slider'),
      name,
      segmented([['high', 'Higher is better'], ['low', 'Higher is worse']], good, v => { good = v; }, 'Which end is good'),
      h('button', { type: 'submit', class: 'btn glass' }, 'Add'));
      // This page's list comes first, named by what's in it: it's what you most likely came to change
      let editHere = null;
      if (own) {
        const items = own === 'exercise' ? R.factors.forCheckin([], { exercise: true }) : R.factors.forCheckin(own === 'helpers' ? ['helper'] : ['trigger', 'unsure']);
        const names = items.slice(0, 2).map(f => f.name).join(', ') + (items.length > 2 ? ` and ${items.length - 2} more` : '');
        editHere = h('section', { class: 'stack tight' },
          h('h3', { class: 'section-label' }, 'This step'),
          h('div', { class: 'card glass' }, h('button', { type: 'button', class: 'list-row', onclick: () => { close(); editList(own); } },
            h('span', { class: 'grow' }, `Edit ${own}`, names ? h('span', { class: 'hint block' }, names) : null),
            h('span', { class: 'chev', 'aria-hidden': 'true' }, '›'))));
      }
      return h('div', { class: 'stack step-sheet' }, editHere,
        h('section', { class: 'stack tight' }, h('h3', { class: 'section-label' }, 'Steps'), h('div', { class: 'card glass' }, list)),
        add);
    }, {
      onClose: () => {
        STEPS = checkinSteps(R.settings());
        const i = STEPS.findIndex(st => st.id === here);
        draft.step = i >= 0 ? i : Math.min(draft.step, STEPS.length - 1);
        render();
      },
    });
  }

  function finish() {
    const seconds = Math.round((Date.now() - draft.startedAt) / 1000);
    const before = new Set(allPatterns().map(p => p.id));
    R.checkins.save(date, { ...draft, durationSeconds: seconds });
    drafts.delete(date);
    // The very first check-in asks about reminders on its done screen, in words, before iPhone's own
    // prompt; after that (or if that was skipped) the prompt comes on its own as before
    const first = R.checkins.all().length === 1;
    if (!(first && isNative && !R.settings().permissionsAsked)) askPermissions();
    if (fromDetail) { toast('Check-in updated'); leave(); return; }
    const cheer = milestone(), found = worthSaying(before);
    root.replaceChildren(doneScreen(cheer, found));
    // A week in, once it's had some use, and only on a good day: a streak to celebrate, something that
    // helps, or pain no higher than the week's
    const all = R.checkins.all();
    const weekAvg = all.filter(e => e.date < date && e.date >= addDays(date, -7) && e.painScore != null).map(e => e.painScore);
    const good = cheer || (found && !found.bad) || (draft.pain != null && weekAvg.length >= 3 && draft.pain <= weekAvg.reduce((a, b) => a + b, 0) / weekAvg.length);
    if (date === today && all.length >= 7 && all[0].date <= addDays(today, -6) && good) setTimeout(askForReview, 1800);
  }

  /**
   * Something this check-in turned up, if there's anything big enough to mention: a pattern that wasn't
   * there before it, else the lowest pain in a good while. Most days there's nothing, and nothing shows.
   */
  function worthSaying(before) {
    const fresh = newPatterns().find(p => !before.has(p.id));
    if (fresh) return { title: fresh.title, href: fresh.href ?? `#/insight/${fresh.id}`, bad: fresh.bad, kind: fresh.kind, lag: fresh.lag, role: fresh.role, label: 'New pattern' };
    const pain = draft.pain;
    if (pain == null || date !== today) return null;
    // Back through the diary until a day hurt as little as today
    const past = R.checkins.all().filter(e => e.date < date && e.painScore != null).reverse();
    const lower = past.findIndex(e => e.painScore <= pain);
    const days = daysBetweenDates(lower < 0 ? past.at(-1)?.date : past[lower].date, date);
    if (past.length < 10 || days < 14) return null;
    return { title: lower < 0 ? 'Your lowest pain since you started' : `Your lowest pain in ${days} days`, bad: false, kind: 'trend', label: 'Today' };
  }
  const daysBetweenDates = (a, b) => (a ? Math.round((parseDate(b) - parseDate(a)) / 86_400_000) : 0);

  /** The milestone today's check-in reached (the first ever, or a streak), the first time it's shown (or again later that day). */
  function milestone() {
    const all = R.checkins.all();
    // The very first check-in gets its own little moment, whichever day it's for
    const m = all.length === 1 ? { id: 'first', key: 'first' } : date === today ? streakMilestone(all.map(e => e.date), today) : null;
    const seen = R.settings().milestonesSeen ?? {};
    if (!m || (seen[m.key] && seen[m.key] !== today)) return null;
    R.setSettings({ milestonesSeen: { ...seen, [m.key]: today } });
    return m.id;
  }

  function doneScreen(cheer = milestone(), found = null) {
    const streak = R.checkins.streak();
    const week = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6));
    const [title, line] = CHEER_TEXT[cheer] ?? [];
    return h('div', { class: `done-screen${cheer ? ' cheering' : ''}` },
      h('div', { class: 'burst', 'aria-hidden': 'true' }, Array.from({ length: 14 }, (_, i) => h('i', { style: `--a:${i * (360 / 14)}deg` }))),
      cheer
        ? h('div', { class: 'done-cheer' }, Cheer(cheer))
        : h('div', { class: 'done-ring' }, h('span', { class: 'big-num' }, String(streak)), h('span', { class: 'unit' }, streak === 1 ? 'day' : 'days')),
      h('div', { class: 'done-words' },
        h('h1', {}, title ?? (streak > 1 ? `${streak}-day streak` : 'Day one')),
        line ? h('p', { class: 'cheer-line' }, line) : null),
      found && !cheer ? h('div', { class: 'done-finding glass' }, h('span', { class: 'section-label' }, found.label), findingRow(found)) : null,
      cheer === 'first' && isNative && !R.settings().permissionsAsked ? remindOffer() : null,
      h('div', { class: 'week-dots', 'aria-label': 'This week' }, week.map(d => h('span', { class: R.checkins.entryFor(d) ? 'on' : '' }, h('i'), h('small', {}, weekdayLetter(d))))),
      h('div', { class: 'stats-row' },
        stat(draft.pain ?? '–', '/10', 'Pain'),
        ...STEPS.filter(st => st.id !== 'pain' && isSliderStep(st.id)).slice(0, 2)
          .map(st => stat(valueOf(st.id) ?? '–', '/10', st.name))),
      h('a', { class: 'btn primary wide', href: '#/' }, 'See your dashboard'));
  }

  /**
   * After the first check-in: a reminder each evening, at a time you can change, set with one tap. Asking
   * here, with the reason in front of you, is when people say yes; iPhone's prompt follows the tap.
   */
  function remindOffer() {
    const time = h('input', { type: 'time', class: 'remind-time', value: R.settings().checkinTime, 'aria-label': 'Reminder time' });
    const card = h('div', { class: 'done-remind glass' },
      h('strong', { class: 'grow' }, 'Remind me each evening'), time,
      h('button', {
        type: 'button', class: 'btn primary small', onclick: async () => {
          R.setSettings({ checkinTime: time.value || '21:00' });
          await askPermissions();
          const ok = (await notificationPermission()) === 'granted';
          card.replaceChildren(h('span', { class: 'grow' }, ok ? `Reminder set for ${fmtClock(time.value || '21:00')}` : 'Notifications are off. Turn them on in iPhone Settings › Back Story.'));
        },
      }, 'Set'));
    return card;
  }
  const fmtClock = hm => { const [hh, mm] = hm.split(':').map(Number); return new Date(2000, 0, 1, hh, mm).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); };

  const stat = (v, unit, label) => h('div', { class: 'stat glass' }, h('div', {}, h('span', { class: 'num' }, String(v)), h('span', { class: 'unit' }, unit)), h('span', { class: 'hint' }, label));

  // A milestone's screen, to look at without checking in (only while developing)
  const preview = cheerPreview(ctx.params.get('cheer'));
  if (preview) root.replaceChildren(doneScreen(preview)); else render();
  return root;
}
