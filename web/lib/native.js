// The iOS app: the same web code runs inside a Capacitor shell, which adds real notifications (they
// fire with the app closed, with action buttons) and Apple Health. In a browser all of this is a no-op.
import * as R from './repos.js';
import { localDate, addDays } from './dates.js';
import { parseHM, learnTravel, nextActiveTime, SIT_BURST, SIT_GAP } from './reminders-core.js';
import { parseReminder, reminderOn, sitNudge } from './labels.js';
import { sitting } from './sitting.js';
import { careNotice } from './care.js';
import { newPatterns } from './pattern-list.js';
import { sumByDay, averageByDay, standHoursByDay, workoutsByDay } from './health-days.js';

const Cap = globalThis.Capacitor;
export const isNative = !!Cap?.isNativePlatform?.();
const plugin = name => (isNative ? Cap.registerPlugin(name) : null);
const Notes = plugin('LocalNotifications');
const Health = plugin('Health');
const Motion = plugin('MotionHistory');
const App = plugin('AppLaunch');
let onMotion = null;

// Found by the notifications plugin in the app's bundled web files
const SOUND = 'nudge.wav';
const DAYS_AHEAD = 7; // iOS keeps at most 64 pending notifications
const MOVE_ID = 1;
const CARE_ID = 2;
const PATTERN_ID = 3;
// The two sitting nudges that follow the first (NudgeKeeper in AppViewController.swift knows these ids)
const SIT_IDS = [11, 12];

/** Listen for notification taps, and read Apple Health and motion when the app opens or comes back. */
export async function startNative({ respond, onMotion: motionSeen }) {
  if (!isNative) return;
  onMotion = motionSeen;
  await Notes.registerActionTypes({
    types: [
      { id: 'MOVE', actions: [{ id: 'moved', title: 'Moving now' }, { id: 'snoozed', title: 'Snooze 10 min' }] },
      { id: 'ROUTINE', actions: [{ id: 'start', title: 'Start', foreground: true }] },
    ],
  });
  Notes.addListener('localNotificationActionPerformed', ({ actionId, notification: n }) => {
    const x = n.extra ?? {};
    if (x.eventId && ['moved', 'already_moved', 'snoozed'].includes(actionId)) return respond(x.eventId, actionId);
    if (x.hash) location.hash = x.hash;
  });
  // Someone who already allowed notifications gets the motion question now; everyone else after a first check-in
  const { display } = await Notes.checkPermissions();
  const { permission } = await Motion.status();
  if (display === 'granted' || permission === 'authorized') readMotionNow();
  syncNotifications();
  // Steps and sleep are read again on every open, on coming back to the app, and every 15 minutes while
  // it's open, so a day's steps keep counting after its check-in (each sync rewrites the last 60 days)
  const refresh = () => { if (R.settings().healthSync && !document.hidden) syncHealth().catch(() => {}); };
  refresh();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    refresh();
    if (R.settings().motionAsked) readMotionNow();
  });
  setInterval(refresh, 15 * 60_000);
  setInterval(() => { if (!document.hidden && R.settings().motionAsked) readMotionNow(); }, 5 * 60_000);
}

/** After a first check-in, when the reason is clear: may the app send reminders, and read motion to time them? */
export async function askPermissions() {
  if (!isNative || R.settings().permissionsAsked) return;
  R.setSettings({ permissionsAsked: true }, { quiet: true });
  const { display } = await Notes.checkPermissions();
  if (display === 'prompt' || display === 'prompt-with-rationale') await Notes.requestPermissions();
  await readMotionNow();
  syncNotifications();
}

/** Reads iPhone's motion record since the last known movement (at most a day back). Asks permission the first time. */
export async function readMotionNow() {
  if (!isNative) return;
  const dayAgo = Date.now() - 86_400_000;
  const last = R.settings().lastMovementAt ? +new Date(R.settings().lastMovementAt) : dayAgo;
  const record = await Motion.query({ from: new Date(Math.max(last, dayAgo)).toISOString(), stepsMinutes: 10 }).catch(() => null);
  if (!record) return;
  R.setSettings({ motionAsked: true, motionOk: record.available && record.permission === 'authorized' }, { quiet: true });
  if (record.available && record.permission === 'authorized') { onMotion?.(record); learnTravelNow(); }
}

/** Once a day: the week's motion record, for when you usually travel, so nudges keep out of those times. */
async function learnTravelNow() {
  const today = localDate();
  if (R.settings().travelLearnedOn === today) return;
  const week = await Motion.query({ from: new Date(Date.now() - 7 * 86_400_000).toISOString(), stepsMinutes: 0 }).catch(() => null);
  if (!week?.available) return;
  R.setSettings({ travel: learnTravel(week.periods ?? []), travelLearnedOn: today }, { quiet: true });
  syncNotifications();
}

/** Asks iPhone to allow notifications, if it hasn't been asked already. True if they're allowed. */
export async function requestNotes() {
  if (!isNative) return false;
  let { display } = await Notes.checkPermissions();
  if (display !== 'granted' && display !== 'denied') display = (await Notes.requestPermissions()).display;
  syncNotifications();
  return display === 'granted';
}

export async function notificationPermission() {
  if (!isNative) return null;
  return (await Notes.checkPermissions()).display;
}

let timer = 0, lastPlan = '';
/** Re-plans every pending system notification from what's stored. Cheap; called after any change. */
export function syncNotifications() {
  if (!isNative) return;
  clearTimeout(timer);
  timer = setTimeout(plan, 300);
}

async function plan() {
  const s = R.settings();
  const now = new Date();
  const list = [];
  const at = (date, hm) => { const d = new Date(`${date}T00:00:00`); const m = parseHM(hm); d.setHours(Math.floor(m / 60), m % 60); return d; };

  // The movement reminder ahead, if there is one
  const move = R.reminders.pending();
  if (move && new Date(move.scheduledFor) > now) {
    // Set ahead of time, so it can't know what happens before it fires: no claim about how long you've been still.
    // Nearing your sitting limit it says so, with the next two lined up ten minutes apart; a walk while the
    // app is closed takes those two away and turns the first back into a plain nudge (NudgeKeeper)
    const sit = move.kind === 'sit' && sitting(now);
    const sent = sit && s.sitSent?.date === localDate(now) ? s.sitSent.n : 0;
    const due = new Date(move.scheduledFor);
    list.push({ id: MOVE_ID, ...(sit ? sitNudge({ limitMin: sit.limitMin, sat: sit.sat + (due - now) / 60_000, lag: sit.lag, n: sent }) : { title: 'Time to move', body: 'A short walk or stretch will do.' }), actionTypeId: 'MOVE', schedule: { at: due }, extra: { eventId: move.id } });
    if (sit) for (let k = sent + 1; k < SIT_BURST; k++) {
      const at = new Date(+due + (k - sent) * SIT_GAP * 60_000);
      if (nextActiveTime(at, s.reminder.activeHours)?.getTime() === at.getTime()) list.push({ id: SIT_IDS[k - 1], ...sitNudge({ limitMin: sit.limitMin, sat: sit.sat + (at - now) / 60_000, lag: sit.lag, n: k }), actionTypeId: 'MOVE', schedule: { at }, extra: { eventId: move.id } });
    }
  }
  // Check-ins and routines for the next week, skipping today's if they're already done
  let id = 100;
  for (let k = 0; k < DAYS_AHEAD; k++) {
    const date = localDate(new Date(now.getTime() + k * 86_400_000));
    if (s.checkinTime && !R.checkins.entryFor(date)) {
      const when = at(date, s.checkinTime);
      if (when > now) list.push({ id: id++, ...checkinNudge(date), schedule: { at: when }, extra: { hash: '#/checkin' } });
    }
    for (const r of R.routines.all()) {
      r.schedule.filter(e => reminderOn(e, date)).forEach((e, i) => {
        const when = at(date, parseReminder(e).time);
        if (when <= now || R.routines.completionsOn(date, r.id).length > i) return;
        list.push({ id: id++, title: R.routineLabel(r), body: `${r.items.length} moves. Tap to start.`, actionTypeId: 'ROUTINE', schedule: { at: when }, extra: { hash: `#/routine/${r.id}` } });
      });
    }
  }
  // A new pattern you haven't opened yet: a nudge the next morning to have a look (gone once it's seen)
  const fresh = newPatterns()[0];
  if (fresh) {
    const when = new Date(now); when.setDate(when.getDate() + 1); when.setHours(9, 30, 0, 0);
    list.push({ id: PATTERN_ID, title: 'New pattern', body: fresh.title, schedule: { at: when }, extra: { hash: fresh.href ?? `#/insight/${fresh.id}` } });
  }
  // Ticks run every 20 seconds; only touch iOS when the plan changes
  const sig = JSON.stringify(list.map(n => [n.title, +n.schedule.at]));
  if (sig === lastPlan) return notifyCareIfAllowed(s, now);
  // The rules and the nudge's time go to the native side too, so a background check can push it
  // back after a walk while the app is closed (NudgeKeeper in AppViewController.swift)
  const { intervalMin, minWalkMin, minSteps, activeHours } = s.reminder;
  Motion.setNudge?.({ moveAt: move && new Date(move.scheduledFor) > now ? move.scheduledFor : null, intervalMin, minWalkMin, minSteps, activeHours }).catch(() => {});
  // Scheduling would raise iPhone's permission prompt, so nothing is planned until it's been allowed
  const { display } = await Notes.checkPermissions();
  if (display !== 'granted') return;
  lastPlan = sig;
  const { notifications: pending } = await Notes.getPending();
  const stale = pending.filter(n => n.id !== CARE_ID);
  if (stale.length) await Notes.cancel({ notifications: stale.map(n => ({ id: n.id })) });
  // iOS plays nothing unless a sound is named: the app's own chime (nudge.wav, at the top of the web files), and a buzz on silent
  if (list.length) await Notes.schedule({ notifications: list.slice(0, 60).map(n => ({ sound: SOUND, ...n })) });
  await notifyCare(s, now);
}

/** Takes today's check-in reminder off the lock screen and Notification Centre once it's done. */
export async function clearDeliveredCheckin() {
  if (!isNative) return;
  const { notifications = [] } = await Notes.getDeliveredNotifications().catch(() => ({}));
  const done = notifications.filter(n => n.title === CHECKIN_TITLE);
  if (done.length) await Notes.removeDeliveredNotifications({ notifications: done }).catch(() => {});
}

async function notifyCareIfAllowed(s, now) {
  const { display } = await Notes.checkPermissions();
  if (display === 'granted') await notifyCare(s, now);
}

/** Once for each thing Home's care notice raises. Nothing health-related in the text, as it can show on a locked phone. */
async function notifyCare(s, now) {
  const care = careNotice(R.checkins.all(), localDate(now), s.careDismissed ?? {});
  if (!care || s.careNotified?.[care.key]) return;
  R.setSettings({ careNotified: { ...s.careNotified, [care.key]: true } }, { quiet: true });
  await Notes.schedule({ notifications: [{
    id: CARE_ID, title: 'Something to check with a doctor', body: 'From your recent check-ins. Open the app to see what.',
    sound: SOUND, schedule: { at: new Date(now.getTime() + 3000) }, extra: { hash: '#/' },
  }] });
}

/** For the Reminders sheet: whether iOS lets the app notify, how many are lined up, and the next one. */
export async function notificationSummary() {
  if (!isNative) return null;
  const { display } = await Notes.checkPermissions();
  const { notifications = [] } = await Notes.getPending().catch(() => ({}));
  const when = n => +new Date(n.schedule?.at ?? 0);
  const next = [...notifications].sort((a, b) => when(a) - when(b))[0];
  return { allowed: display === 'granted', pending: notifications.length, next: next ? { title: next.title, at: new Date(when(next)) } : null };
}

/** A test notification in five seconds (lock the phone to see it arrive). Returns false if not allowed. */
export async function testNotification() {
  if (!isNative) return false;
  let { display } = await Notes.checkPermissions();
  if (display !== 'granted') display = (await Notes.requestPermissions()).display;
  if (display !== 'granted') return false;
  syncNotifications();
  await Notes.schedule({ notifications: [{ id: 99, title: 'Time to move', body: 'This is how your nudges will look and sound.', sound: SOUND, actionTypeId: 'MOVE', schedule: { at: new Date(Date.now() + 5000) } }] });
  return true;
}

/** Minutes covered by a set of [start, end] ms intervals, overlaps counted once. */
function covered(spans) {
  let total = 0, end = -Infinity;
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    if (b <= end) continue;
    total += b - Math.max(a, end);
    end = b;
  }
  return total / 60_000;
}

// Steps and sleep are asked for when connecting. Everything else is switched on one at a time from the
// Apple Health screen, and only what's switched on is asked for and read.
const HEALTH_CORE = ['steps', 'sleep'];
export const HEALTH_EXTRAS = [
  { key: 'workouts', label: 'Workouts', read: ['workouts'] },
  { key: 'stand', label: 'Stand hours', read: ['appleStandHour'] },
  { key: 'exercise', label: 'Exercise minutes', read: ['exerciseTime'] },
  { key: 'distance', label: 'Walking distance', read: ['distance'] },
  { key: 'heart', label: 'Heart rate', read: ['restingHeartRate', 'heartRateVariability'] },
];
const extraOn = key => (R.settings().healthTypes ?? []).includes(key);
export { extraOn as healthExtraOn };

/** Asks for read access to steps and sleep (iOS shows its own sheet the first time). */
export async function connectHealth() {
  if (!isNative) return false;
  const { available } = await Health.isAvailable();
  if (!available) return false;
  await Health.requestAuthorization({ read: HEALTH_CORE });
  R.setSettings({ healthSync: true });
  return syncHealth();
}

/**
 * Switches one extra on (asking iOS for it the first time) or off, then syncs. The choice is saved first,
 * so leaving the screen while iOS asks or the sync runs doesn't lose it; it's undone only if iOS refuses.
 */
export async function setHealthExtra(key, on) {
  if (!isNative) return false;
  const t = HEALTH_EXTRAS.find(x => x.key === key);
  const pick = want => {
    const now = new Set(R.settings().healthTypes ?? []);
    if (want) now.add(key); else now.delete(key);
    R.setSettings({ healthTypes: [...now] });
  };
  pick(on);
  if (!on) return 0;
  try { await Health.requestAuthorization({ read: t.read }); } catch (e) { pick(false); throw e; }
  return syncHealth();
}

/** Pulls the last 60 days of daily steps and nightly sleep into the diary. Returns how many days changed. */
export async function syncHealth(days = 60) {
  if (!isNative) return 0;
  const end = new Date(), start = new Date(end.getTime() - days * 86_400_000);
  const range = { startDate: start.toISOString(), endDate: end.toISOString() };
  const rows = new Map();
  const row = date => rows.get(date) ?? rows.set(date, { date }).get(date);

  // What came back is kept, so the Apple Health screen can say exactly what was found (or what failed)
  const report = { at: new Date().toISOString(), errors: [] };
  const failed = what => e => { report.errors.push(`${what}: ${e?.message ?? e}`); return {}; };
  const { samples: steps = [] } = await Health.queryAggregated({ dataType: 'steps', ...range, bucket: 'day', aggregation: 'sum' }).catch(failed('Steps'));
  report.stepDays = steps.filter(x => x.value > 0).length;
  for (const x of steps) if (x.value > 0) row(localDate(new Date(x.startDate))).steps = Math.round(x.value);

  // Sleep counts toward the morning you woke up. Apple Watch and sleep apps record time asleep; an
  // iPhone on its own only records time in bed (from the Sleep schedule), so that's used when it's all
  // there is. Overlapping samples (phone and watch, say) are merged so no minute counts twice.
  const { samples: sleep = [] } = await Health.readSamples({ dataType: 'sleep', ...range, limit: 5000 }).catch(failed('Sleep'));
  report.sleepSamples = sleep.length;
  report.sleepStates = [...new Set(sleep.map(x => x.sleepState ?? 'unknown'))];
  const nights = new Map(); // woke date -> { asleep: [[start, end]], inBed: [[start, end]] }
  for (const x of sleep) {
    if (x.sleepState === 'awake') continue;
    const night = nights.get(localDate(new Date(x.endDate))) ?? { asleep: [], inBed: [] };
    nights.set(localDate(new Date(x.endDate)), night);
    night[x.sleepState === 'inBed' ? 'inBed' : 'asleep'].push([+new Date(x.startDate), +new Date(x.endDate)]);
  }
  for (const [date, { asleep, inBed }] of nights) {
    const slept = covered(asleep) >= 60, min = slept ? covered(asleep) : covered(inBed);
    if (min >= 60) Object.assign(row(date), { sleepHours: Math.round(min / 6) / 10, inBed: slept ? 0 : 1 });
  }

  await syncMoreHealth(range, row, report, failed);

  const n = R.health.merge([...rows.values()], 'healthkit');
  report.sleepNights = [...rows.values()].filter(r => r.sleepHours != null).length;
  R.setSettings({ healthReport: report }, { quiet: true });
  // The first time sleep or steps arrive, they go on Home's chart straight away (switch them off from its •••)
  const added = R.settings().healthOnChart ?? [];
  const fresh = ['sleepHours', 'steps'].filter(key => !added.includes(key) && R.health.has(key));
  if (fresh.length) R.setSettings({ chartExtras: [...new Set([...(R.settings().chartExtras ?? []), ...fresh])], healthOnChart: [...added, ...fresh] });
  return n;
}

/**
 * Workouts, Watch stand hours and exercise minutes, walking distance, resting heart rate and heart rate
 * variability, each only once it's switched on. Without a Watch most stay empty, except workouts that another
 * app (Strava, a surf app) saved to Health.
 */
async function syncMoreHealth(range, row, report, failed) {
  if (extraOn('workouts')) {
    const { workouts = [] } = await Health.queryWorkouts({ ...range, limit: 1000 }).catch(failed('Workouts'));
    report.workouts = workouts.length;
    for (const [date, list] of workoutsByDay(workouts)) row(date).workouts = list;
  }
  if (extraOn('stand')) {
    const { samples = [] } = await Health.readSamples({ dataType: 'appleStandHour', ...range, limit: 5000 }).catch(failed('Stand hours'));
    for (const [date, n] of standHoursByDay(samples)) row(date).standHours = n;
  }
  if (extraOn('exercise')) {
    const { samples = [] } = await Health.readSamples({ dataType: 'exerciseTime', ...range, limit: 20000 }).catch(failed('Exercise minutes'));
    for (const [date, min] of sumByDay(samples)) if (min > 0) row(date).exerciseMinutes = Math.round(min);
  }
  if (extraOn('distance')) {
    const { samples = [] } = await Health.queryAggregated({ dataType: 'distance', ...range, bucket: 'day', aggregation: 'sum' }).catch(failed('Walking distance'));
    for (const x of samples) if (x.value > 0) row(localDate(new Date(x.startDate))).walkingKm = Math.round(x.value / 100) / 10;
  }
  // Resting heart rate and heart rate variability, which can drop when pain or stress is up
  if (extraOn('heart')) {
    const { samples: rhr = [] } = await Health.queryAggregated({ dataType: 'restingHeartRate', ...range, bucket: 'day', aggregation: 'average' }).catch(failed('Resting heart rate'));
    for (const x of rhr) if (x.value > 0) row(localDate(new Date(x.startDate))).restingHeartRate = Math.round(x.value);
    const { samples: hrv = [] } = await Health.readSamples({ dataType: 'heartRateVariability', ...range, limit: 5000 }).catch(failed('Heart rate variability'));
    for (const [date, ms] of averageByDay(hrv)) if (ms > 0) row(date).hrvMs = Math.round(ms);
  }
}

/**
 * Keeps the screen on (while on a routine, say), so the phone doesn't sleep between moves. Returns a
 * function that lets it sleep again. Counted, so one routine page handing over to another never lets it
 * drop in between. It's asked for again whenever the page comes back into view or is touched, as a
 * browser drops its wake lock when the page is hidden, and iOS can forget it after the app is put away.
 */
let awake = 0, lock = null;
const holdOn = () => {
  if (!awake || document.visibilityState !== 'visible') return;
  if (isNative) { App.keepAwake({ on: true }).catch(() => {}); return; }
  if (lock || !navigator.wakeLock) return;
  lock = 'asking';
  navigator.wakeLock.request('screen').then(l => {
    if (!awake) { l.release().catch(() => {}); lock = null; return; }
    lock = l;
    l.addEventListener('release', () => { if (lock === l) lock = null; });
  }).catch(() => { lock = null; });
};
const letGo = () => {
  if (isNative) App.keepAwake({ on: false }).catch(() => {});
  // One still being asked for is let go when it arrives, unless a routine page wants it again by then
  else if (lock && lock !== 'asking') { lock.release().catch(() => {}); lock = null; }
};
let listening = false;

export function keepAwake() {
  if (!listening) {
    listening = true;
    document.addEventListener('visibilitychange', holdOn);
    // In a browser, a touch asks again if the lock was dropped (the app's own setting doesn't drop)
    if (!isNative) document.addEventListener('pointerdown', () => { if (awake && !lock) holdOn(); }, true);
  }
  awake++;
  holdOn();
  let done = false;
  // Let go a moment later, so the next page can take it over without the screen ever being let sleep
  return () => { if (done) return; done = true; setTimeout(() => { if (--awake === 0) letGo(); }, 0); };
}

/** Opens a form video search: in the app, straight into the YouTube app when it's there; in a browser, a new tab. */
export async function openVideo(url) {
  if (!isNative) { window.open(url, '_blank', 'noopener'); return; }
  try { await App.openVideo({ url }); } catch { window.open(url, '_blank'); }
}

// From three days in a row, the evening reminder says what's at stake
const STREAK_WORTH = 3;
const CHECKIN_TITLE = 'Time to check in';

/** The check-in reminder for a date: the streak it would keep going, counted up to the day before. */
export function checkinNudge(date) {
  let n = 0;
  for (let d = addDays(date, -1); R.checkins.entryFor(d); d = addDays(d, -1)) n++;
  return { title: CHECKIN_TITLE, body: n >= STREAK_WORTH ? `Keep your ${n}-day streak going.` : 'Takes about a minute.' };
}

/**
 * iPhone's rating card, from a good moment, at most every four months (iOS itself shows it at most three
 * times a year, and may not show it at all, so a later good day gets another chance).
 */
export function askForReview() {
  const last = R.settings().reviewAsked;
  if (!isNative || (last && last > addDays(localDate(), -120))) return;
  R.setSettings({ reviewAsked: localDate() }, { quiet: true });
  App?.askForReview().catch(() => {});
}

export const FEEDBACK_EMAIL = 'backstoryapp.support@gmail.com';
/**
 * Feedback through iPhone's Mail sheet, with photos attached (base64 JPEG). Resolves 'sent', 'saved',
 * 'cancelled' or 'failed'; 'unavailable' off the phone or with no Mail account, for a plain mail link instead.
 */
export async function sendFeedbackMail({ subject, body, images = [] }) {
  if (!isNative || !App?.sendFeedback) return 'unavailable';
  try { return (await App.sendFeedback({ to: FEEDBACK_EMAIL, subject, body, images })).result ?? 'failed'; } catch { return 'unavailable'; }
}
