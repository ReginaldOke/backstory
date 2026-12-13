// What the pain feels like, on the pain step: a quiet word under the slider ("Ache") that opens a sheet to
// pick another, add your own, hold one to move it, or swipe one left to delete it, as with a routine's moves.
import { h, sheet, vibrate } from '../lib/ui.js';
import * as R from '../lib/repos.js';
import { painTypes, addPainType, removePainType, findPainType, MAX_TYPE } from '../lib/pain-types.js';
import { dragHandles } from './sortable.js';

const save = list => R.setSettings({ painTypes: list }, { quiet: true });

/** value(): the word showing now; onPick(word) when another is chosen. */
export function painTypeButton({ value, onPick }) {
  const word = h('span', { class: 'pain-type-word' });
  const btn = h('button', { type: 'button', class: 'pain-type' }, word, h('span', { class: 'pain-type-chev', 'aria-hidden': 'true' }));
  const paint = () => {
    word.textContent = value();
    btn.setAttribute('aria-label', `Feels like: ${value()}. Change`);
  };
  paint();
  btn.addEventListener('click', () => openPainTypes(value(), w => {
    onPick(w);
    paint();
    word.animate?.([{ opacity: 0, transform: 'translateY(3px)' }, { opacity: 1, transform: 'none' }], { duration: 240, easing: 'cubic-bezier(.2, .9, .25, 1)' });
  }));
  return btn;
}

function openPainTypes(current, onPick) {
  let list = painTypes(R.settings());
  let openRow = null;
  const closeOpen = () => { openRow?.slide(0); openRow = null; };

  sheet(close => {
    const pick = w => { onPick(w); vibrate(4); close(); };
    const rows = h('div', { class: 'pick-list type-list' });

    function row(w) {
      const on = w.toLocaleLowerCase() === String(current ?? '').toLocaleLowerCase();
      const del = h('button', { type: 'button', class: 'type-del', 'aria-label': `Delete ${w}`, tabindex: -1, onclick: () => remove(w, el) }, 'Delete');
      const inner = h('button', {
        type: 'button', class: `pick-row type-pick${on ? ' on' : ''}`, 'aria-pressed': String(on),
        onclick: () => { if (openRow) return closeOpen(); pick(w); },
      }, h('span', { class: 'grow' }, w), on ? h('span', { class: 'pick-tick', 'aria-hidden': 'true' }, '✓') : null);
      const el = h('div', { class: 'drag-row type-row', 'data-word': w }, del, inner);
      swipeToDelete(el, inner);
      return el;
    }

    function paint() {
      rows.replaceChildren(...list.map(row));
      rows.classList.toggle('one', list.length < 2);
    }

    function remove(w, el) {
      if (list.length < 2) return;
      list = removePainType(list, w);
      save(list);
      openRow = null;
      el.style.height = `${el.offsetHeight}px`;
      el.classList.add('removing');
      requestAnimationFrame(() => { el.style.height = '0px'; });
      setTimeout(() => { el.remove(); rows.classList.toggle('one', list.length < 2); }, 240);
      // Deleting the word this check-in is on moves it to the top of what's left
      if (w.toLocaleLowerCase() === String(current ?? '').toLocaleLowerCase()) { current = list[0]; onPick(current); }
      vibrate(8);
    }

    // Swipe a row left to show Delete; a short swipe springs back. The last word can't go.
    function swipeToDelete(el, inner) {
      let sw = null;
      // The row narrows to make room for Delete, so its word stays in view
      el.slide = x => { inner.style.width = x ? `calc(100% - ${-x}px)` : ''; el.classList.toggle('open', x < 0); };
      inner.addEventListener('pointerdown', e => {
        if (e.button > 0 || list.length < 2) return;
        sw = { x: e.clientX, y: e.clientY, base: openRow === el ? -84 : 0, on: false };
      });
      inner.addEventListener('pointermove', e => {
        if (!sw || rows.classList.contains('dragging')) return;
        if (!e.buttons) { sw = null; return; }
        const dx = e.clientX - sw.x, dy = e.clientY - sw.y;
        if (!sw.on) {
          if (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
          sw.on = true;
          if (openRow && openRow !== el) closeOpen();
          el.classList.add('swiping');
          try { inner.setPointerCapture(e.pointerId); } catch { /* pointer gone */ }
        }
        sw.dx = Math.min(0, Math.max(-110, sw.base + dx));
        el.slide(sw.dx);
      });
      const end = () => {
        if (!sw) return;
        const { on, dx = 0 } = sw;
        sw = null;
        if (!on) return;
        el.classList.remove('swiping');
        // The tap that ends a swipe doesn't pick the row
        inner.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); }, { capture: true, once: true });
        if (dx < -42) { el.slide(-84); openRow = el; vibrate(4); } else { el.slide(0); if (openRow === el) openRow = null; }
      };
      inner.addEventListener('pointerup', end);
      inner.addEventListener('pointercancel', end);
    }

    paint();
    // Hold a word, then drag, to move it. The top one is what new check-ins start on.
    dragHandles(rows, {
      hold: true, skip: '.type-del',
      onLift: closeOpen,
      onReorder: els => { list = els.map(el => el.dataset.word); save(list); },
    });

    const input = h('input', {
      type: 'text', class: 'glass-input', maxlength: MAX_TYPE, placeholder: 'Add your own', 'aria-label': 'Add your own word',
      enterkeyhint: 'done', autocapitalize: 'sentences', autocomplete: 'off',
      oninput: () => { addBtn.hidden = !input.value.trim(); },
    });
    const addBtn = h('button', { type: 'submit', class: 'btn small primary', hidden: true }, 'Add');
    const add = h('form', {
      class: 'row type-add', onsubmit: e => {
        e.preventDefault();
        const typed = input.value;
        if (!typed.trim()) return;
        list = addPainType(list, typed);
        save(list);
        pick(findPainType(list, typed) ?? list.at(-1));
      },
    }, input, addBtn);

    return h('div', { class: 'stack pain-type-sheet', onclick: e => { if (openRow && !e.target.closest('.type-row.open')) closeOpen(); } },
      h('h2', {}, 'What does it feel like?'), rows, add);
  });
}
