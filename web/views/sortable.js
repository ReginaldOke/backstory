// Hold-to-edit grid, like the iPhone home screen: hold a card to start editing, then drag cards to
// reorder (the others glide out of the way) or tap ✕ to delete. Tap Done, or outside the cards, to stop.
import { vibrate } from '../lib/ui.js';

const HOLD_MS = 420;
const SLOP = 8;
// The controls on a card that work on their own, never starting a drag or counting as a tap on the card
const SKIP = '.del, input, select, .card-measure, .card-toggle, .card-bin, .select-card.add';
const GLIDE = { duration: 320, easing: 'cubic-bezier(.2, .9, .25, 1)' };

/**
 * Moves el (before ref) and glides every other item from where it is on screen to its new place. Where it
 * is includes any glide still under way, which is cancelled and picked up from there, so items never jump.
 */
function glide(parent, items, el, ref) {
  const others = items.filter(x => x !== el);
  const before = new Map(others.map(x => [x, x.getBoundingClientRect()]));
  for (const x of others) x.getAnimations().forEach(a => { if (a.id === 'glide') a.cancel(); });
  parent.insertBefore(el, ref);
  for (const x of others) {
    const a = before.get(x), b = x.getBoundingClientRect();
    const dx = a.left - b.left, dy = a.top - b.top;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) x.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { ...GLIDE, id: 'glide' });
  }
}

/**
 * Where an item sits on screen once any glide under way has finished: its box, less the shift the glide
 * has it at right now. (Other items only ever slide, so the shift is all there is to take off.)
 */
function layoutBox(el) {
  const r = el.getBoundingClientRect(), t = getComputedStyle(el).transform;
  const m = t && t !== 'none' ? new DOMMatrixReadOnly(t) : null;
  const dx = m?.m41 ?? 0, dy = m?.m42 ?? 0;
  return { left: r.left - dx, top: r.top - dy, right: r.right - dx, bottom: r.bottom - dy, width: r.width, height: r.height };
}
/** The slot the carried item is following the finger from: its box with its own transform taken off. */
function slotOf(el) {
  const keep = el.style.transform;
  el.style.transform = 'none';
  const r = el.getBoundingClientRect();
  el.style.transform = keep;
  return r;
}

/**
 * grid: container whose element children with [data-id] are the sortable items.
 * onEditChange(editing), onReorder(ids in the new order).
 */
// settle: no edit mode to stay in; a hold picks a card up, and letting go puts it down and that's all
export function makeSortable(grid, { onEditChange = () => {}, onReorder = () => {}, onTap = null, settle = false }) {
  let editing = false, press = null, drag = null, swallowClick = false;
  const items = () => [...grid.children].filter(el => el.dataset.id);

  // A pointer can be gone by the time a hold completes; the hold still counts
  const capture = id => { try { grid.setPointerCapture(id); } catch { /* no live pointer */ } };

  function setEditing(on) {
    if (editing === on) return;
    editing = on;
    grid.classList.toggle('editing', on);
    onEditChange(on);
  }

  /** Moves `el` to sit before `ref` (or at the end), animating every other card from where it was. */
  const moveWithGlide = (el, ref) => glide(grid, items(), el, ref);

  function startDrag(el, e) {
    el.getAnimations().forEach(a => a.cancel());
    const r = slotOf(el);
    drag = { el, offX: e.clientX - r.left, offY: e.clientY - r.top, startOrder: items().map(x => x.dataset.id) };
    el.classList.add('lifted');
    vibrate(10);
    follow(e);
  }

  // The lifted card is positioned relative to its own slot, which moves as the order changes
  function follow(e) {
    const { el, offX, offY } = drag;
    const slot = slotOf(el);
    el.style.transform = `translate(${e.clientX - offX - slot.left}px, ${e.clientY - offY - slot.top}px) scale(1.06)`;
  }

  // Which card the finger is over goes by where the cards sit, not where they are mid-glide
  function overTarget(e) {
    const { el } = drag;
    for (const x of items()) {
      if (x === el) continue;
      const r = layoutBox(x);
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) continue;
      const list = items();
      // Dropping onto a later card goes after it, onto an earlier card before it
      const ref = list.indexOf(x) > list.indexOf(el) ? x.nextElementSibling : x;
      moveWithGlide(el, ref);
      vibrate(4);
      return;
    }
  }

  function endDrag() {
    const { el, startOrder } = drag;
    drag = null;
    const from = el.style.transform;
    el.style.transform = '';
    el.classList.remove('lifted');
    el.animate([{ transform: from }, { transform: 'none' }], GLIDE);
    const order = items().map(x => x.dataset.id);
    if (order.join() !== startOrder.join()) onReorder(order);
    if (settle) setEditing(false);
  }

  grid.addEventListener('pointerdown', e => {
    const el = e.target.closest('[data-id]');
    // iOS often sends no click after a long press, so a flag left over from the last press mustn't eat this tap
    swallowClick = false;
    if (!el || e.target.closest(SKIP) || e.button > 0) return;
    press = { el, x: e.clientX, y: e.clientY, id: e.pointerId };
    if (editing) return; // in edit mode a drag starts as soon as the finger moves
    press.timer = setTimeout(() => {
      if (!press) return;
      setEditing(true);
      swallowClick = true;
      capture(press.id);
      startDrag(press.el, press.last ?? e);
    }, HOLD_MS);
  });

  grid.addEventListener('pointermove', e => {
    if (drag) { e.preventDefault(); follow(e); overTarget(e); return; }
    if (!press) return;
    press.last = e;
    const moved = Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP;
    if (!moved) return;
    if (editing) {
      capture(press.id);
      swallowClick = true;
      startDrag(press.el, e);
    } else {
      clearTimeout(press.timer); // it's a scroll, not a hold
      press = null;
    }
  });

  const release = () => {
    if (press) clearTimeout(press.timer);
    press = null;
    if (drag) endDrag();
  };
  grid.addEventListener('pointerup', release);
  grid.addEventListener('pointercancel', release);

  // Stop the page scrolling under a drag (iOS needs a non-passive touchmove listener for this)
  grid.addEventListener('touchmove', e => { if (drag) e.preventDefault(); }, { passive: false });
  grid.addEventListener('contextmenu', e => { if (e.target.closest('[data-id]')) e.preventDefault(); });
  // A card that's a link mustn't be dragged off as a link
  grid.addEventListener('dragstart', e => e.preventDefault());

  // While editing, taps don't toggle cards; the click that ends a hold never does
  grid.addEventListener('click', e => {
    if (e.target.closest(SKIP)) return;
    if (swallowClick || editing) {
      e.stopPropagation();
      e.preventDefault();
      // A plain tap on a card while editing is the card's own edit (renaming, for example)
      const item = e.target.closest('[data-id]');
      if (!swallowClick && editing) item ? onTap?.(item, e) : setEditing(false);
      swallowClick = false;
    }
  }, true);

  return { setEditing, get editing() { return editing; } };
}

/**
 * Vertical drag-to-reorder list; the other rows glide out of the way. Rows are children with .drag-row.
 * By default a row is dragged by its .grip (routine moves). hold: press anywhere on a row and hold to
 * lift it instead (Today's sections), so ordinary taps and scrolling still work. Near the top or bottom
 * of the screen the page scrolls along. skip: what a hold can't start on. scale: how big a lifted row
 * is drawn. onReorder(rows in their new order) runs on drop if anything moved.
 */
export function dragHandles(list, { onReorder = () => {}, hold = false, skip = 'input, textarea, .vslider, .grip', onLift = () => {}, onDrop = () => {}, onHold = null, scale = hold ? 0.97 : 1.02 }) {
  let drag = null, press = null, swallowUntil = 0, raf = 0;
  const rows = () => [...list.children].filter(el => el.classList.contains('drag-row'));

  function glideTo(el, ref) {
    glide(list, rows(), el, ref);
    vibrate(4);
  }

  // The lifted row follows the finger from its slot in the layout; it swaps once the finger passes the
  // middle of a neighbour, judged by where the neighbour sits rather than where it is mid-glide, so a
  // swap never flips straight back
  function follow() {
    const { el, offY, y } = drag;
    el.style.transform = `translateY(${y - offY - slotOf(el).top}px) scale(${scale})`;
    const list_ = rows(), i = list_.indexOf(el);
    const prev = list_[i - 1], next = list_[i + 1];
    const mid = x => { const b = layoutBox(x); return b.top + b.height / 2; };
    if (next && y > mid(next)) { glideTo(el, next.nextElementSibling); follow(); }
    else if (prev && y < mid(prev)) { glideTo(el, prev); follow(); }
  }

  // Scroll the page while the finger rests near an edge
  function edgeScroll() {
    if (!drag) return;
    const edge = 90, { y } = drag;
    const speed = y < edge ? -(edge - y) / 6 : y > innerHeight - edge ? (y - (innerHeight - edge)) / 6 : 0;
    if (speed) { scrollBy(0, speed); follow(); }
    raf = requestAnimationFrame(edgeScroll);
  }

  function lift(el, e, target) {
    try { target.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    el.getAnimations().forEach(a => a.cancel());
    drag = { el, offY: e.clientY - slotOf(el).top, y: e.clientY, y0: e.clientY, start: rows() };
    el.classList.add('lifted');
    list.classList.add('dragging');
    vibrate(hold ? 12 : 8);
    onLift();
    if (hold) raf = requestAnimationFrame(edgeScroll);
  }

  list.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    if (!hold) {
      const grip = e.target.closest('.grip');
      if (!grip) return;
      e.preventDefault();
      lift(grip.closest('.drag-row'), e, grip);
      return;
    }
    // Lists can nest (notes inside a Today section): the innermost one takes the hold
    if (e.dragClaimed) return;
    const el = e.target.closest('.drag-row');
    if (!el || !list.contains(el) || e.target.closest(skip)) return;
    e.dragClaimed = true;
    press = { el, x: e.clientX, y: e.clientY, target: e.target, mouse: e.pointerType === 'mouse' };
    press.timer = setTimeout(() => { if (press) { lift(press.el, press.last ?? e, list); press = null; } }, HOLD_MS);
  });
  list.addEventListener('pointermove', e => {
    if (drag) { e.preventDefault(); drag.y = e.clientY; follow(); return; }
    if (!press) return;
    press.last = e;
    const dx = e.clientX - press.x, dy = e.clientY - press.y;
    if (Math.hypot(dx, dy) <= SLOP) return;
    clearTimeout(press.timer);
    // With a mouse there's no scrolling to tell apart, so pressing and pulling up or down lifts it straight
    // away; with a finger, moving before the hold completes is a scroll or a swipe, not a drag
    if (press.mouse && Math.abs(dy) > Math.abs(dx)) { const { el } = press; press = null; lift(el, e, list); drag.offY -= dy; follow(); return; }
    press = null;
  });
  const drop = () => {
    if (press) { clearTimeout(press.timer); press = null; }
    if (!drag) return;
    cancelAnimationFrame(raf);
    swallowUntil = performance.now() + 400;
    const { el, start, y, y0 } = drag;
    drag = null;
    const from = el.style.transform;
    el.style.transform = '';
    list.classList.remove('dragging');
    // It keeps its lifted look (and stays above the others) until it has settled into place
    el.animate([{ transform: from }, { transform: 'none' }], GLIDE).finished.then(() => { if (drag?.el !== el) el.classList.remove('lifted'); });
    const now = rows();
    if (now.some((r, i) => r !== start[i])) { onReorder(now); vibrate(6); }
    // Held and let go without moving: the row's options, like a long press on iPhone
    else if (onHold && Math.abs(y - y0) <= SLOP) onHold(el);
    onDrop();
  };
  list.addEventListener('pointerup', drop);
  list.addEventListener('pointercancel', drop);
  list.addEventListener('touchmove', e => { if (drag) e.preventDefault(); }, { passive: false });
  // The release of a hold isn't a tap on whatever was under the finger; nor is the long-press menu
  list.addEventListener('click', e => { if (performance.now() < swallowUntil) { e.stopPropagation(); e.preventDefault(); } }, true);
  if (hold) list.addEventListener('contextmenu', e => { if (e.target.closest('.drag-row')) e.preventDefault(); });
  // A row that's a link (a routine card) mustn't be dragged off as a link
  list.addEventListener('dragstart', e => e.preventDefault());
}
