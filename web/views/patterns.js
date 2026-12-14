// Every pattern in the diary, each with a small sketch of its chart, opening its own page; then everything
// else with enough days to compare, with its gap and anything worth knowing about it; then, quietly, what
// hasn't enough days yet.
import { h, iconButton } from '../lib/ui.js';
import { allPatterns, engineNow } from '../lib/pattern-list.js';
import { days, gap, rowName, LAG_WORDS, noteClauses } from '../lib/engine-words.js';
import { findingRow } from './home.js';
import { COMPARE_SIDE } from '../lib/engine.js';

const cap = s => s[0].toUpperCase() + s.slice(1);

export function PatternsView() {
  const list = allPatterns();
  const result = engineNow();
  const thin = result.thin.slice(0, 8);
  return h('div', { class: 'view patterns-page' },
    h('header', { class: 'top-bar' }, iconButton('‹', 'Back', () => history.back()), h('span', { class: 'eyebrow' }, 'Patterns'), h('span')),
    h('section', { class: 'card glass findings' },
      // Notes such as weekends or lapses live on each finding's page, so these rows stay one short line
      list.length ? list.map(findingRow) : h('p', { class: 'muted' }, 'Nothing stands out yet.')),
    result.unclear.length ? h('section', { class: 'card glass' },
      h('h2', {}, 'No clear link yet'),
      h('div', { class: 'unclear-list' }, result.unclear.map(unclearRow))) : null,
    thin.length ? h('section', { class: 'card glass' },
      h('h2', {}, 'Nothing to compare yet'),
      h('div', { class: 'thin-list' }, thin.map(r => h('a', { href: r.href },
        h('span', {}, r.name), h('span', { class: 'hint' }, thinWhy(r)))))) : null);
}

/** Why there's nothing to compare yet: too few days, the same every time, or there nearly every day. */
function thinWhy(r) {
  if (r.n < COMPARE_SIDE) return days(r.n);
  if (r.measure === 'score' && r.split == null) return 'Always the same';
  if (r.lags[0].nWithout < COMPARE_SIDE) return 'Nearly every day';
  return days(r.n);
}

/** "Long sitting   +0.6 · 2 days later" with its days and one note under it. */
function unclearRow(r) {
  const x = r.shown;
  const when = x.type === 'threshold' ? x.words : LAG_WORDS[x.lag];
  const notes = noteClauses(r).slice(0, 1);
  return h('a', { class: 'unclear-row', href: r.href },
    h('span', { class: 'grow' }, h('span', {}, rowName(r)),
      h('small', { class: 'hint block' }, [days(r.n), ...notes].map((t, i) => (i ? t : cap(t))).join(' · '))),
    h('span', { class: 'unclear-gap' }, h('strong', {}, gap(x)), h('small', { class: 'hint' }, when)));
}
