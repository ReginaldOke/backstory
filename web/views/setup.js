// Setup: pick stressors, pick helpers, reminders. Also reused from Settings to edit the lists.
import { h, segmented, toast, iconButton, confirmSheet, vibrate } from '../lib/ui.js';
import * as R from '../lib/repos.js';
import { isExercise } from '../lib/repos.js';
import * as reminders from '../lib/reminders.js';
import { notificationStatus } from '../lib/notify.js';
import { SelectCard } from './controls.js';
import { quickAddFactor } from './factor.js';
import { makeSortable } from './sortable.js';
import { ROLE_ICON, MEASURE_OPTIONS, NUDGE_EVERY, everyShort } from '../lib/labels.js';

const STEPS = ['stressors', 'helpers', 'reminders'];

export function SetupView(ctx) {
  const editing = ctx.params.get('edit') === '1';
  // Opened from the check-in's ••• menu: start in edit mode, and go back there when done
  const back = ctx.params.get('back');
  const asked = ctx.params.get('step') || 'stressors';
  // Exercise only has an editor (it isn't a setup step)
  const steps = asked === 'exercise' ? [...STEPS, 'exercise'] : STEPS;
  let step = Math.max(0, steps.indexOf(asked));
  const root = h('div', { class: 'flow setup' });

  function go(n) {
    // Editing from Settings walks stressors then helpers; reminders live in Settings already
    if (n < 0 || n >= steps.length || (editing && !LISTS[steps[n]]) || (back && n !== step)) return finish();
    step = n;
    render();
  }

  function finish() {
    if (!R.settings().onboarded) {
      R.setSettings({ onboarded: true });
      reminders.reschedule();
      toast('Saved');
    }
    location.hash = back ? `#${back}` : editing ? '#/settings' : '#/';
  }

  function render() {
    const id = steps[step];
    root.replaceChildren(
      h('header', { class: 'flow-head' },
        step > 0 || editing ? iconButton('‹', 'Back', () => go(step - 1)) : h('span'),
        editing ? h('span') : h('div', { class: 'progress inline', 'aria-hidden': 'true' }, STEPS.map((_, i) => h('i', { class: i < step ? 'done' : i === step ? 'now' : '' }))),
        h('span')),
      h('div', { class: 'flow-body' }, content(id)),
      h('div', { class: 'flow-footer single' },
        h('button', { type: 'button', class: 'btn primary wide', onclick: () => go(step + 1) },
          back || (editing && id === 'helpers') ? 'Done' : editing ? 'Next' : id === 'reminders' ? 'Finish' : 'Next')));
    root.querySelector('h1')?.focus({ preventScroll: true });
  }

  function content(id) {
    if (editing && LISTS[id]) return listEditor(id);
    if (LISTS[id]) {
      const L = LISTS[id];
      const list = h('div', { class: 'card-grid sortable' });
      // Edit: the way into moving, renaming and deleting (holding a card works too). Tapping away from the
      // cards stops; the footer's button leaves
      const done = h('button', { type: 'button', class: 'chip glass done-edit', onclick: () => sort.setEditing(true) }, 'Edit');
      // Your list, in your order. Switched-off ones stay until you leave, then live in Add your own
      // (Setup offers exercise among the helpers; the editors keep it to its own page, as the check-in does)
      const mine = f => (id === 'stressors' ? ['trigger', 'unsure'] : ['helper']).includes(f.role);
      const shown = new Set(R.factors.all().filter(f => mine(f) && !f.routineId).map(f => f.id));
      const fill = () => list.replaceChildren(
        ...R.factors.all({ archived: true }).filter(f => shown.has(f.id)).sort((a, b) => a.sortWeight - b.sortWeight).map(f => h('div', { class: 'sortable-item', 'data-id': f.id },
          SelectCard({
            icon: f.icon || ROLE_ICON[f.role], title: f.name,
            detail: `${MEASURE_OPTIONS.find(([m]) => m === f.measureType)?.[1] ?? ''}${f.role === 'unsure' ? ' · not sure yet' : ''}`,
            on: !f.isArchived,
            onToggle: on => R.factors.setArchived(f.id, !on),
          }),
          h('button', {
            type: 'button', class: 'del', 'aria-label': `Delete ${f.name}`, onclick: async () => {
              const logged = R.factors.logs(f.id).length;
              const ok = await confirmSheet(`Delete ${f.name}?`, logged ? `This also deletes the ${logged} day${logged === 1 ? '' : 's'} you logged it.` : 'It comes off your check-in.', 'Delete', { danger: true });
              if (!ok) return;
              R.factors.remove(f.id);
              shown.delete(f.id);
              fill();
            },
          }, '✕'))),
        h('button', {
          type: 'button', class: 'select-card add', onclick: async () => {
            const added = await quickAddFactor({ role: L.role, exercise: !!L.exercise });
            for (const f of added) shown.add(f.id);
            if (added.length) fill();
          },
        }, h('span', { class: 'well', 'aria-hidden': 'true' }, '+'), h('span', { class: 'card-title' }, 'Add your own')));
      const sort = makeSortable(list, {
        onEditChange: on => { done.hidden = on; if (!on) list.querySelector('.rename-input')?.blur(); },
        onReorder: ids => R.factors.reorder(ids),
        onTap: (item, e) => renameInline(item, R.factors.get(item.dataset.id), e.target.closest('.card-top') ? 'icon' : 'name'),
      });
      fill();
      return h('div', { class: 'stack' },
        h('div', { class: 'row between' }, h('h1', { tabindex: -1 }, L.ask), done),
        h('p', { class: 'muted' }, id === 'stressors' ? 'Pick the ones you want to track.' : 'Pick the ones you do.'),
        list,
        id === 'stressors' ? h('a', { class: 'hint safety-link', href: '#/help' }, 'Back Story can’t diagnose anything. See warning signs that need a doctor ›') : null);
    }
    // reminders
    const s = R.settings();
    const perm = notificationStatus();
    const permBtn = h('button', {
      type: 'button', class: 'btn glass wide', disabled: perm !== 'default',
      onclick: async () => { await Notification.requestPermission(); render(); },
    }, perm === 'granted' ? 'Notifications on ✓' : perm === 'denied' ? 'Notifications blocked in browser settings' : perm === 'unsupported' ? 'Notifications not supported here' : 'Allow notifications');
    return h('div', { class: 'stack' },
      h('h1', { tabindex: -1 }, 'Nudges to move'),
      h('p', { class: 'muted' }, 'If you sit still too long, you’ll get a reminder to move.'),
      h('section', { class: 'card glass stack' },
        h('h2', {}, 'Nudge after sitting still for'),
        segmented(NUDGE_EVERY.filter(m => m >= 30).map(m => [m, everyShort(m)]), s.reminder.intervalMin,
          v => { R.setSettings({ reminder: { ...R.settings().reminder, intervalMin: v } }); }, 'Nudge interval'),
        h('p', { class: 'hint' }, 'Weekdays, 9am to 5pm. Change this in Settings.')),
      h('section', { class: 'card glass stack' },
        h('h2', {}, 'Evening check-in at'),
        h('input', { type: 'time', class: 'glass-input', value: s.checkinTime, 'aria-label': 'Check-in reminder time', onchange: e => R.setSettings({ checkinTime: e.target.value }) })),
      // The iOS app asks for notifications itself; a browser that can't show them says nothing
      perm === 'unsupported' ? null : permBtn);
  }

  render();
  return root;
}

// Just the last character typed (an emoji can be several code points), so a new one replaces the old
const lastGlyph = text => {
  const parts = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text.trim())];
  return parts.at(-1)?.segment ?? '';
};
const isEmoji = text => /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u.test(text);

/**
 * While editing the list, a card's emoji and name are fields: type over either, and it saves as you
 * leave them. The card (a button) is swapped for a plain look-alike while typing, as fields can't sit in a button.
 */
function renameInline(item, f, focus) {
  const open = item.querySelector('.rename-card');
  if (!f || open) { open?.querySelector(focus === 'icon' ? '.icon-input' : '.name-input')?.focus(); return; }
  const btn = item.querySelector('.select-card');
  const icon = h('input', { class: 'rename-input icon-input', value: f.icon || '', 'aria-label': `Emoji for ${f.name}`, autocomplete: 'off' });
  const name = h('input', { class: 'rename-input name-input', value: f.name, maxlength: 40, enterkeyhint: 'done', 'aria-label': 'Name', autocomplete: 'off' });
  const card = h('div', { class: 'select-card rename-card', 'aria-pressed': btn.getAttribute('aria-pressed') },
    h('span', { class: 'card-top' }, icon, h('span', { class: 'tick', 'aria-hidden': 'true' }, '✓')),
    h('span', { class: 'card-text' }, name));
  item.classList.add('renaming');
  // Only an emoji goes in this field: anything else leaves the current one, which stays selected to type over
  let shown = f.icon || '';
  const pick = () => icon.select();
  icon.addEventListener('focus', pick);
  icon.addEventListener('click', pick);
  icon.addEventListener('input', () => {
    const glyph = lastGlyph(icon.value);
    if (!isEmoji(glyph)) { icon.value = shown; pick(); return; }
    icon.value = shown = glyph;
    name.focus();
  });
  const save = () => {
    // Wait a moment: focus may just be moving between the two fields
    setTimeout(() => {
      if (card.contains(document.activeElement) || !card.isConnected) return;
      const patch = { name: name.value.replace(/\s+/g, ' ').trim() || f.name, icon: shown || f.icon };
      if (patch.name !== f.name || patch.icon !== f.icon) R.factors.save(f.id, patch);
      Object.assign(f, patch);
      btn.querySelector('.well').textContent = patch.icon;
      btn.querySelector('.card-title').textContent = patch.name;
      card.replaceWith(btn);
      item.classList.remove('renaming');
    }, 0);
  };
  for (const el of [icon, name]) {
    el.addEventListener('blur', save);
    el.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); el.blur(); } });
  }
  btn.replaceWith(card);
  const first = focus === 'icon' ? icon : name;
  first.focus();
  first.select();
}

/**
 * A check-in page's list, to edit: hold a card to move it, tap its name or emoji to change them, pick
 * Time or Count from its pill, and the bin takes it off the page (back into Add, its data kept).
 */
function listEditor(id) {
  const L = LISTS[id];
  const list = h('div', { class: 'card-grid sortable editor' });
  const mine = () => R.factors.all().filter(f => L.has(f) && !f.routineId).sort((a, b) => a.sortWeight - b.sortWeight);
  const card = f => {
    const item = h('div', { class: 'sortable-item', 'data-id': f.id });
    const bin = h('button', {
      type: 'button', class: 'card-bin', 'aria-label': `Remove ${f.name}`, onclick: async e => {
        e.stopPropagation();
        // Days it was logged on, not log entries: a routine can log twice in a day
        const days = new Set(R.factors.logs(f.id).filter(l => Number(l.value) > 0).map(l => l.date)).size;
        if (days) {
          const ok = await confirmSheet(`Remove ${f.name}?`,
            `You’ve logged it on ${days} day${days === 1 ? '' : 's'}. That data stays, and you can add it back any time.`, 'Remove', { danger: true });
          if (!ok) return;
        }
        R.factors.setArchived(f.id, true);
        vibrate(8);
        // It shrinks out, and the others close up behind it
        item.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(.8)' }], { duration: 220, easing: 'ease-in' }).finished.then(fill, fill);
      },
    });
    bin.innerHTML = BIN;
    const face = h('div', { class: 'select-card edit-card', 'aria-pressed': 'true' },
      h('span', { class: 'card-top' }, h('span', { class: 'well', 'aria-hidden': 'true' }, f.icon || ROLE_ICON[f.role]), bin),
      h('span', { class: 'card-text' }, h('span', { class: 'card-title' }, f.name)));
    item.append(face, measurePill(f));
    return item;
  };
  const addWord = `Add ${L.one === 'exercise' ? 'exercise' : `a ${L.one}`}`;
  const addBtn = h('button', {
    type: 'button', class: 'select-card add', onclick: async () => {
      await quickAddFactor({ role: L.role, exercise: !!L.exercise });
      fill();
    },
  }, h('span', { class: 'well', 'aria-hidden': 'true' }, '+'), h('span', { class: 'card-title' }, addWord));
  function fill() { list.replaceChildren(...mine().map(card), addBtn); }
  fill();
  // A tap on a card renames it (its emoji, or its name); holding one picks it up to move
  list.addEventListener('click', e => {
    const item = e.target.closest('.sortable-item');
    if (!item || e.target.closest('.card-bin, .card-measure, .rename-card')) return;
    renameInline(item, R.factors.get(item.dataset.id), e.target.closest('.card-top') ? 'icon' : 'name');
  });
  makeSortable(list, { onReorder: ids => R.factors.reorder(ids), settle: true });
  return h('div', { class: 'stack' }, h('h1', { tabindex: -1 }, L.title), list);
}
const BIN = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 7h15M9.5 7V5.2c0-.7.5-1.2 1.2-1.2h2.6c.7 0 1.2.5 1.2 1.2V7M6.5 7l.8 11.3c.1 1 .9 1.7 1.9 1.7h5.6c1 0 1.8-.7 1.9-1.7L17.5 7M10.2 11v5M13.8 11v5"/></svg>';

// The lists an editor can open, matching the check-in's pages
const LISTS = {
  stressors: { title: 'Stressors', ask: 'What tends to set it off?', one: 'stressor', role: 'trigger', has: f => ['trigger', 'unsure'].includes(f.role) && !isExercise(f) },
  helpers: { title: 'Helpers', ask: 'What tends to help?', one: 'helper', role: 'helper', has: f => f.role === 'helper' && !isExercise(f) },
  exercise: { title: 'Exercise', ask: 'Exercise', one: 'exercise', role: 'helper', exercise: true, has: isExercise },
};
/** The list a check-in step shows, if it has one to edit. */
export const listFor = stepId => ({ stressors: 'stressors', helpers: 'helpers', move: 'exercise' })[stepId] ?? null;

/**
 * How a card is tracked, as a pill over the phone's own menu: shown while editing, and choosing never
 * brings up the keyboard.
 */
function measurePill(f) {
  const label = h('span', {}, MEASURE_OPTIONS.find(([m]) => m === f.measureType)?.[1] ?? 'Time');
  const detail = () => `${MEASURE_OPTIONS.find(([m]) => m === f.measureType)?.[1] ?? ''}${f.role === 'unsure' ? ' · not sure yet' : ''}`;
  const kinds = MEASURE_OPTIONS.filter(([m], i) => i < 3 || m === f.measureType);
  return h('label', { class: 'card-measure' }, label, h('span', { class: 'caret', 'aria-hidden': 'true' }, '▾'),
    h('select', {
      'aria-label': `How to track ${f.name}`,
      onchange: e => {
        R.factors.save(f.id, { measureType: e.target.value });
        f.measureType = e.target.value;
        label.textContent = MEASURE_OPTIONS.find(([m]) => m === f.measureType)[1];
        const d = e.target.closest('.sortable-item')?.querySelector('.card-detail');
        if (d) d.textContent = detail();
      },
    }, kinds.map(([m, text]) => h('option', { value: m, selected: m === f.measureType }, text))));
}
