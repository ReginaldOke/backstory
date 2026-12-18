// Feedback: a few words, and on the phone a screenshot or photo or two, emailed to support.
import { h, sheet, toast, vibrate } from '../lib/ui.js';
import { sendFeedbackMail, isNative, FEEDBACK_EMAIL } from '../lib/native.js';

const MAX_PHOTOS = 3, SUBJECT = 'Back Story feedback';

export function openFeedbackSheet() {
  sheet(close => {
    const photos = []; // { url, data, blob } — a preview and the JPEG to attach
    const text = h('textarea', { class: 'notes glass feedback-text', rows: 5, maxlength: 4000, 'aria-label': 'Your feedback' });
    const send = h('button', { type: 'button', class: 'btn primary wide', disabled: true, onclick: submit }, 'Send');
    const ready = () => { send.disabled = !text.value.trim() && !photos.length; };
    text.addEventListener('input', ready);
    const input = h('input', {
      type: 'file', accept: 'image/*', multiple: true, hidden: true,
      onchange: async e => {
        for (const f of [...e.target.files].slice(0, MAX_PHOTOS - photos.length)) { const p = await shrink(f).catch(() => null); if (p) photos.push(p); }
        e.target.value = '';
        paint();
      },
    });
    const strip = h('div', { class: 'feedback-photos' });
    const add = h('button', { type: 'button', class: 'btn wide feedback-add', onclick: () => input.click() }, h('span', { 'aria-hidden': 'true' }, '+'), 'Photo');
    function paint() {
      strip.hidden = !photos.length;
      add.hidden = photos.length > 0;
      strip.replaceChildren(
        ...photos.map((p, i) => h('div', { class: 'feedback-photo' },
          h('img', { src: p.url, alt: `Photo ${i + 1}` }),
          h('button', { type: 'button', class: 'feedback-remove', 'aria-label': 'Remove photo', onclick: () => { URL.revokeObjectURL(p.url); photos.splice(i, 1); paint(); } }, '×'))),
        photos.length < MAX_PHOTOS ? h('button', { type: 'button', class: 'feedback-tile', onclick: () => input.click() }, h('span', { 'aria-hidden': 'true' }, '+'), 'Add') : null);
      ready();
    }
    async function submit() {
      const body = text.value.trim();
      send.disabled = true;
      const result = await sendFeedbackMail({ subject: SUBJECT, body, images: photos.map(p => p.data) });
      if (result === 'sent') { close(); vibrate(10); toast('Thanks, it’s on its way'); return; }
      if (result === 'saved') { close(); toast('Saved in your Mail drafts'); return; }
      if (result === 'cancelled') { ready(); return; }
      // On the website a mail link can't carry photos, so they go through the share sheet (pick Mail),
      // with the address in the text and copied, since a share can't fill in who it's to
      if (photos.length && !isNative) {
        const files = photos.map((p, i) => new File([p.blob], `photo-${i + 1}.jpg`, { type: 'image/jpeg' }));
        if (navigator.canShare?.({ files })) {
          navigator.clipboard?.writeText(FEEDBACK_EMAIL).catch(() => {});
          try {
            await navigator.share({ files, title: SUBJECT, text: `To: ${FEEDBACK_EMAIL}\n\n${body}` });
            close(); toast('Thanks'); return;
          } catch (e) { if (e.name === 'AbortError') { ready(); return; } }
        }
      }
      // No Mail account, or a browser that can't share photos: a plain mail link
      location.href = `mailto:${FEEDBACK_EMAIL}?subject=${encodeURIComponent(SUBJECT)}&body=${encodeURIComponent(body + (isNative ? '' : '\n\n—\nBack Story on the web'))}`;
      if (photos.length) toast('Add your photo to the email');
      close();
    }
    paint();
    return h('div', { class: 'stack feedback-sheet' },
      h('h2', {}, 'Send feedback'),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'What’s wrong, or what could be better?'), text),
      strip, add, input, send);
  });
}

/** A picked image made small enough to email: at most 1600 px on its longest side, as JPEG. */
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.82));
  if (!blob) return null;
  const data = await new Promise(res => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
  return { url: URL.createObjectURL(blob), data, blob };
}
