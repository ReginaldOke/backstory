// Every spot marked on the body so far, on the 3D figure: brighter and bigger where it's hurt more often
// and more, with a list of the places that come up most. Opened from the small body in Patterns.
import { h, sheet, segmented } from '../lib/ui.js';
import * as R from '../lib/repos.js';
import { addDays, localDate } from '../lib/dates.js';
import { regionById } from '../lib/regions.js';
import { Body3D, RegionList, webglAvailable } from './body3d.js';

const RANGES = [['30', '30 days'], ['90', '90 days'], ['all', 'All time']];

/** The spots marked in a range, grouped by place: one marker each, sized by how often, with how much. */
function spotsSince(since) {
  const data = R.snapshot();
  const dateOf = new Map(data.dailyEntries.map(e => [e.id, e.date]));
  const groups = new Map();
  for (const m of data.painMarkers) {
    const date = dateOf.get(m.dailyEntryId);
    if (!date || (since && date < since) || !regionById[m.regionId]) continue;
    // Taps close together on the same place count as one spot
    const p = m.modelPoint, key = p ? `${m.regionId}|${Math.round(p.x / 0.06)}|${Math.round(p.y / 0.06)}|${Math.round(p.z / 0.06)}` : m.regionId;
    const g = groups.get(key) ?? { regionId: m.regionId, side: m.side, modelPoint: p ?? null, n: 0, sum: 0 };
    g.n++; g.sum += m.intensity ?? 5;
    groups.set(key, g);
  }
  const list = [...groups.values()];
  const most = Math.max(1, ...list.map(g => g.n));
  return list.map(g => ({
    regionId: g.regionId, side: g.side, modelPoint: g.modelPoint, intensity: g.sum / g.n,
    scale: 0.7 + 0.9 * (g.n / most), count: g.n,
    label: `${regionById[g.regionId].displayName} · ${g.n} ${g.n === 1 ? 'time' : 'times'}, ${(g.sum / g.n).toFixed(0)}/10 on average`,
  }));
}

/** The places marked most, as rows: name, how many times, average pain. */
function topPlaces(spots) {
  const by = new Map();
  for (const s of spots) {
    const name = regionById[s.regionId].displayName;
    const x = by.get(name) ?? { name, n: 0, sum: 0 };
    x.n += s.count; x.sum += s.intensity * s.count;
    by.set(name, x);
  }
  return [...by.values()].sort((a, b) => b.n - a.n).slice(0, 5);
}

export function openPainMap() {
  sheet(() => {
    let range = '90';
    const stage = h('div', { class: 'pain-map-stage' });
    const list = h('div', { class: 'pain-map-list' });
    const draw = () => {
      const since = range === 'all' ? null : addDays(localDate(), -(Number(range) - 1));
      const spots = spotsSince(since);
      stage.replaceChildren(webglAvailable() ? Body3D({ markers: spots, readOnly: true }) : RegionList({ markers: spots }));
      const top = topPlaces(spots);
      list.replaceChildren(...(top.length ? top.map(x => h('div', { class: 'pain-map-row' },
        h('span', { class: 'grow' }, x.name), h('span', { class: 'muted' }, `${x.n} ${x.n === 1 ? 'time' : 'times'}`), h('strong', {}, `${(x.sum / x.n).toFixed(1)}`))) : [h('p', { class: 'muted' }, 'No spots marked in this time.')]));
    };
    draw();
    return h('div', { class: 'stack pain-map' },
      h('h2', {}, 'Where it’s hurt'),
      segmented(RANGES, range, v => { range = v; draw(); }, 'How far back'),
      stage, list);
  }, { full: true });
}
