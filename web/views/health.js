// Apple Health: bring in steps and sleep from the Health app's export, or daily from a Shortcut.
import { h, iconButton, toast, copyText } from '../lib/ui.js';
import * as R from '../lib/repos.js';
import { readHealthExport, parseShortcut } from '../lib/health.js';
import { dayLabel, localDate } from '../lib/dates.js';
import { daysWith, EXTRA_FIELDS } from '../lib/health-days.js';
import { isNative, connectHealth, setHealthExtra, healthExtraOn, HEALTH_EXTRAS } from '../lib/native.js';

export function HealthView(ctx) {
  // Opened by the Shortcut with today's numbers: save them and go back to Today
  const fromShortcut = parseShortcut(ctx.params);
  if (fromShortcut.length) {
    const n = R.health.merge(fromShortcut, 'shortcut');
    toast(`Apple Health: ${n} day${n === 1 ? '' : 's'} updated`);
    setTimeout(() => { location.hash = '#/'; }, 0);
    return h('div', { class: 'view' });
  }

  const root = h('div', { class: 'view' });
  const render = () => root.replaceChildren(...[
    h('header', { class: 'top-bar' }, iconButton('‹', 'Back', () => history.back()), h('h1', {}, 'Apple Health'), h('span')),
    status(),
    // The app reads Health directly; the browser has to make do with an export or a Shortcut
    ...(isNative ? [nativeCard(render), moreCard(render), syncReport()] : [importCard(render), shortcutCard()]),
  ].filter(Boolean)); // replaceChildren would print a null as text
  render();
  return root;
}

/** What the last sync found, so a missing number can be traced: nothing in Health, no permission, or an error. */
function syncReport() {
  const r = R.settings().healthReport;
  if (!r) return null;
  const lines = [
    `Steps: ${r.stepDays} days`,
    `Sleep: ${r.sleepSamples} records${r.sleepSamples ? ` (${r.sleepStates.join(', ')}), ${r.sleepNights} nights of an hour or more` : ''}`,
    ...r.errors,
  ];
  // Only worth showing when something went wrong
  if (r.errors.length) {
    return h('section', { class: 'card glass stack tight sync-report' },
      h('h2', {}, `Last sync · ${new Date(r.at).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`),
      lines.map(t => h('p', { class: 'hint' }, t)));
  }
  if (r.sleepSamples) return null;
  // No sleep at all: either nothing recorded yet, or Sleep switched off for the app in Health's permissions
  return h('section', { class: 'card glass stack sleep-fix' },
    h('h2', {}, 'No sleep data yet'),
    h('p', { class: 'muted' }, 'To see sleep here, check that:'),
    h('ol', { class: 'fix-steps' },
      h('li', {}, 'The Health app has sleep under Browse › Sleep. Without an Apple Watch, set a sleep schedule there with “Track Time in Bed with iPhone” on.'),
      h('li', {}, 'Sleep is on for this app: Health app › your picture › Apps › Back Story.'),
      h('li', {}, 'Then come back and tap Sync now.')),
    h('a', { class: 'btn glass', href: 'x-apple-health://' }, 'Open the Health app'));
}

function nativeCard(render) {
  const on = R.settings().healthSync;
  return h('section', { class: 'card glass stack' },
    h('h2', {}, on ? 'Connected' : 'Connect Apple Health'),
    h('p', { class: 'hint' }, on ? 'Steps and sleep' : 'Bring in steps and sleep'),
    h('button', {
      type: 'button', class: 'btn primary', onclick: async e => {
        e.currentTarget.disabled = true;
        try {
          const n = await connectHealth();
          toast(n === false ? 'Apple Health isn’t available on this device' : n ? `Apple Health: ${n} day${n === 1 ? '' : 's'} updated` : 'Nothing new from Apple Health.');
        } catch { toast('Couldn’t reach Apple Health'); }
        render();
      },
    // Apple asks for a neutral word before its own permission sheet, not "Connect" or "Allow"
    }, on ? 'Sync now' : 'Continue'));
}

/** Once steps and sleep are connected: a switch for each other thing the app can read. */
function moreCard(render) {
  if (!R.settings().healthSync) return null;
  return h('section', { class: 'card glass stack tight health-more' },
    h('h2', {}, 'More from Apple Health'),
    HEALTH_EXTRAS.map(t => {
      const input = h('input', {
        type: 'checkbox', class: 'switch', checked: healthExtraOn(t.key), 'aria-label': t.label, onchange: async e => {
          e.target.disabled = true;
          const done = setHealthExtra(t.key, e.target.checked);
          render();
          try { await done; } catch { toast('Couldn’t reach Apple Health'); }
          render();
        },
      });
      // Whether it's working: how many days have come in, once it's on
      const on = healthExtraOn(t.key), n = daysWith(R.health.all(), EXTRA_FIELDS[t.key]);
      return h('label', { class: 'row between' },
        h('span', {}, t.label, on ? h('span', { class: 'hint block' }, n ? `${n} day${n === 1 ? '' : 's'}` : 'No data yet') : null), input);
    }));
}

const vsText = (date, key) => {
  const pct = R.health.vsUsual(date, key);
  return pct == null ? null : Math.abs(pct) < 5 ? 'About usual' : `${pct > 0 ? '↑' : '↓'} ${Math.abs(pct)}% on usual`;
};

/** What's come in: last night's sleep and the latest day's steps, each with its weekly average. */
function status() {
  const days = R.health.all();
  if (!days.length) return isNative ? null : h('p', { class: 'muted' }, 'Bring in your steps and sleep from Apple Health. They stay on this phone.');
  const latest = key => days.filter(d => d[key] != null).at(-1);
  const weekAvg = key => {
    const last = days.filter(d => d[key] != null).slice(-7);
    return last.length ? last.reduce((a, d) => a + d[key], 0) / last.length : null;
  };
  const night = latest('sleepHours'), walk = latest('steps');
  const sleepAvg = weekAvg('sleepHours'), stepsAvg = weekAvg('steps');
  const stat = (label, big, unit, sub) => h('div', { class: 'health-stat' },
    h('span', { class: 'hint' }, label),
    h('div', {}, h('span', { class: 'num' }, big), unit ? h('span', { class: 'unit' }, unit) : null),
    sub ? h('span', { class: 'hint' }, sub) : null);
  return h('section', { class: 'card glass health-summary' },
    h('div', { class: 'health-stats' },
      night ? stat(`${R.health.sleepWord()} · ${night.date === localDate() ? 'last night' : dayLabel(night.date).toLowerCase()}`, String(night.sleepHours), 'h', [vsText(night.date, 'sleepHours'), sleepAvg != null ? `Week average ${sleepAvg.toFixed(1)} h` : null].filter(Boolean).join(' · '))
        : stat('Sleep', '–', '', 'None recorded yet'),
      walk ? stat(`Steps · ${dayLabel(walk.date).toLowerCase()}`, walk.steps.toLocaleString(), '', [vsText(walk.date, 'steps'), stepsAvg != null ? `Week average ${Math.round(stepsAvg).toLocaleString()}` : null].filter(Boolean).join(' · '))
        : stat('Steps', '–', '', 'None recorded yet')),
    h('p', { class: 'hint' }, [`${days.length} days`, sleepFrom()].filter(Boolean).join(' · ')));
}

/** Which apps and devices sent sleep in the last sync: "Sleep from Apple Watch and Oura". */
function sleepFrom() {
  const src = R.settings().healthReport?.sleepSources ?? [];
  if (!src.length) return null;
  return `Sleep from ${src.length > 1 ? `${src.slice(0, -1).join(', ')} and ${src.at(-1)}` : src[0]}`;
}

function importCard(rerender) {
  const bar = h('div', { class: 'import-bar', hidden: true }, h('i'));
  const msg = h('p', { class: 'hint', 'aria-live': 'polite' });
  const input = h('input', {
    type: 'file', accept: '.zip,.xml,application/zip,text/xml', hidden: true,
    onchange: async e => {
      const file = e.target.files[0];
      if (!file) return;
      pick.disabled = true;
      bar.hidden = false;
      msg.textContent = 'Reading… big exports take a minute.';
      try {
        const days = await readHealthExport(file, f => { bar.firstChild.style.transform = `scaleX(${f})`; });
        const n = R.health.merge(days, 'apple-health-export');
        toast(n ? `Added ${n} days from Apple Health` : 'No steps or sleep found in that file');
        rerender();
      } catch (err) {
        console.error(err);
        msg.textContent = err.message || 'Couldn’t read that file.';
        pick.disabled = false;
        bar.hidden = true;
      }
    },
  });
  const pick = h('button', { type: 'button', class: 'btn primary', onclick: () => input.click() }, 'Choose export.zip');
  return h('section', { class: 'card glass stack' },
    h('h2', {}, 'Bring in your history'),
    h('ol', { class: 'how' },
      h('li', {}, 'Open the Health app and tap your picture, top right.'),
      h('li', {}, 'Tap ', h('strong', {}, 'Export All Health Data'), ', then ', h('strong', {}, 'Save to Files'), '.'),
      h('li', {}, 'Come back here and choose that file.')),
    input, pick, bar, msg,
    h('p', { class: 'hint' }, 'Only daily steps and sleep are kept. The file is read on your phone and never uploaded.'));
}

function shortcutCard() {
  const base = `${location.origin}${location.pathname}#/health?steps=`;
  return h('section', { class: 'card glass' },
    h('details', { class: 'how-details' },
      h('summary', {}, h('h2', {}, 'Keep it up to date'), h('span', { class: 'hint' }, 'Optional: a Shortcut sends each day’s steps')),
      h('ol', { class: 'how' },
        h('li', {}, 'In Shortcuts, make a new shortcut and add ', h('strong', {}, 'Find Health Samples'), ': Type is Steps, Start Date is in the last 7 days, Group by Day.'),
        h('li', {}, 'Add ', h('strong', {}, 'Repeat with Each'), '. Inside it add ', h('strong', {}, 'Text'), ' with the Repeat Item’s Start Date (custom format yyyy-MM-dd), a colon, then its Value.'),
        h('li', {}, 'After the repeat, add ', h('strong', {}, 'Combine Text'), ' on Repeat Results, with a comma.'),
        h('li', {}, 'Add ', h('strong', {}, 'Open URLs'), ' with this link followed by the Combined Text:'),
      ),
      h('div', { class: 'row tight' },
        h('code', { class: 'url-box grow' }, base),
        h('button', { type: 'button', class: 'btn small glass', onclick: async () => toast((await copyText(base)) ? 'Link copied' : 'Couldn’t copy') }, 'Copy')),
      h('p', { class: 'hint' }, 'Then in Automation, run it each evening before your check-in.')));
}
