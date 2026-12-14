// The sitting limit your check-ins point to, and how long you've sat today, for the move nudges
// (lib/reminders.js) and the ones set ahead on iPhone (lib/native.js).
import * as R from './repos.js';
import { satToday } from './reminders-core.js';
import { sittingLimit } from './pattern-list.js';

/**
 * The learned sitting limit, if the nudges should use it: only when the phone can tell when you move
 * (so a day's sitting is known) and it hasn't been turned off. { factor, limitMin, lag, sat } or null.
 */
export function sitting(now = new Date()) {
  const s = R.settings();
  if (!s.motionOk || !s.reminder.enabled || s.reminder.sitWarn === false) return null;
  const lim = sittingLimit();
  if (!lim) return null;
  return { ...lim, sat: satToday(s.sitToday, s.lastMovementAt, now, s.reminder.activeHours) };
}
