// Every pattern in the diary, each with a small sketch of its chart, opening its own page; then, quietly,
// what's logged but not yet enough to say anything about.
import { h, iconButton } from '../lib/ui.js';
import { allPatterns, engineNow } from '../lib/pattern-list.js';
import { days } from '../lib/engine-words.js';
import { findingRow } from './home.js';

export function PatternsView() {
  const list = allPatterns();
  const thin = engineNow().thin.slice(0, 8);
  return h('div', { class: 'view patterns-page' },
    h('header', { class: 'top-bar' }, iconButton('‹', 'Back', () => history.back()), h('span', { class: 'eyebrow' }, 'Patterns'), h('span')),
    h('section', { class: 'card glass findings' },
      list.length ? list.map(findingRow) : h('p', { class: 'muted' }, 'Nothing stands out yet.')),
    thin.length ? h('section', { class: 'card glass' },
      h('h2', {}, 'No clear link yet'),
      h('div', { class: 'thin-list' }, thin.map(r => h('a', { href: r.href },
        h('span', {}, r.name), h('span', { class: 'hint' }, days(r.n)))))) : null);
}
