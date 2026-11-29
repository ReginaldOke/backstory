// Every pattern in the diary, each with a small sketch of its chart, opening its own page.
import { h, iconButton } from '../lib/ui.js';
import { allPatterns } from '../lib/pattern-list.js';
import { findingRow } from './home.js';

export function PatternsView() {
  const list = allPatterns();
  return h('div', { class: 'view patterns-page' },
    h('header', { class: 'top-bar' }, iconButton('‹', 'Back', () => history.back()), h('span', { class: 'eyebrow' }, 'Patterns'), h('span')),
    h('section', { class: 'card glass findings' },
      list.length ? list.map(x => findingRow({ title: x.title, href: `#/insight/${x.id}`, bad: x.bad, kind: x.kind }))
        : h('p', { class: 'muted' }, 'Nothing stands out yet.')));
}
