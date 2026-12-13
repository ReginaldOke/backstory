// The PDF summary for a physio or doctor: which days, a name and date of birth if wanted, Apple Health and
// notes in or out, then iOS's own share sheet. The PDF is made on the phone (lib/clinician.js).
import { h, sheet, segmented, field, shareOrDownload, toast } from '../lib/ui.js';
import * as R from '../lib/repos.js';
import { localDate, addDays, daysBetween } from '../lib/dates.js';
import { clinicianModel, clinicianPdf, clinicianFilename } from '../lib/clinician.js';
import { healthSwitch } from './controls.js';

// Letter in the US and Canada, A4 everywhere else
const paper = () => { try { return ['US', 'CA'].includes(new Intl.Locale(navigator.language).maximize().region) ? 'letter' : 'a4'; } catch { return 'a4'; } };

export function openClinicianSheet() {
  const today = localDate(), first = R.firstDataDate() ?? today;
  const saved = R.settings().clinician ?? {};
  // All of it, unless that's more than 90 days
  let range = daysBetween(first, today) >= 90 ? '90' : 'all';
  const from = h('input', { type: 'date', class: 'glass-input', value: addDays(today, -29), max: today, 'aria-label': 'From' });
  const to = h('input', { type: 'date', class: 'glass-input', value: today, max: today, 'aria-label': 'To' });
  const custom = h('div', { class: 'row', hidden: true }, from, h('span', { class: 'hint' }, 'to'), to);
  const name = h('input', { type: 'text', class: 'glass-input', value: saved.name ?? '', maxlength: 60, autocomplete: 'name' });
  const dob = h('input', { type: 'date', class: 'glass-input', value: saved.dob ?? '', max: today });
  const health = healthSwitch();
  const notes = h('input', { type: 'checkbox', class: 'switch', 'aria-label': 'Include notes' });
  const status = h('p', { class: 'hint', 'aria-live': 'polite' });

  const make = async () => {
    const store = { name: name.value.trim(), dob: dob.value };
    R.setSettings({ clinician: store }, { quiet: true });
    const [start, end] = range === 'custom' ? [from.value, to.value].sort() : [range === 'all' ? null : addDays(today, 1 - Number(range)), today];
    status.textContent = 'Making the PDF…';
    // A frame for the words to show before the work starts
    await new Promise(r => setTimeout(r, 30));
    try {
      const dobWords = store.dob ? new Date(`${store.dob}T12:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
      const data = R.snapshot();
      const upTo = end === today ? data : { ...data, dailyEntries: data.dailyEntries.filter(e => e.date <= end) };
      const model = clinicianModel(upTo, R.factors.all(), { today: end, from: start, name: store.name, dob: dobWords, health: health ? health.input.checked : false, notes: notes.checked });
      const bytes = clinicianPdf(model, { paper: paper() });
      status.textContent = '';
      await shareOrDownload(clinicianFilename(localDate()), bytes, 'application/pdf');
    } catch (e) {
      status.textContent = '';
      toast('Couldn’t make the PDF.');
      console.error(e);
    }
  };

  sheet(() => h('div', { class: 'stack clinician-sheet' },
    h('h2', {}, 'PDF summary'),
    field('Days', segmented([['30', '30 days'], ['90', '90 days'], ['all', 'All'], ['custom', 'Custom']], range, v => { range = v; custom.hidden = v !== 'custom'; }, 'Days')),
    custom,
    field('Name', name),
    field('Date of birth', dob),
    health?.row,
    h('label', { class: 'row between' }, h('span', {}, 'Include notes'), notes),
    h('button', { type: 'button', class: 'btn primary', onclick: make }, 'Share PDF'),
    status));
}
