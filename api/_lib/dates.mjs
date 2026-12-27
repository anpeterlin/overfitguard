// Days, the way our letters state them: in Chicago. "Covered until January 10" means to the end of that day there, so
// every end date is stored and compared as its last second.
const DAY = 86400, ZONE = 'America/Chicago';
/** The Chicago date, as 2027-01-30. One time zone everywhere, so no two places disagree. */
export const localDay = (sec) => new Date(sec * 1000).toLocaleDateString('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: ZONE });
/** The last second of a Chicago date. Midnight is 6:00 UTC in winter and 5:00 in summer. */
function lastSecond(y, m, d) {
  const winter = Date.UTC(y, m, d + 1, 6) / 1000, hour = Number(new Date(winter * 1000).toLocaleTimeString('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: ZONE }));
  return winter - hour * 3600 - 1;
}
export const endOfDay = (sec) => { const [y, m, d] = localDay(sec).split('-').map(Number); return lastSecond(y, m - 1, d); };
/** The end of the day `months` later. The 31st, or February 29, becomes the last day of a shorter month. */
export function lastDay(sec, months) {
  const [y, m, d] = localDay(sec).split('-').map(Number), most = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate(); return lastSecond(y, m - 1 + months, Math.min(d, most));
}
/** Whole days from one moment's date to another's: 0 on the same date, negative once it is past. */
export const daysUntil = (sec, nowSec) => Math.round((Date.parse(localDay(sec)) - Date.parse(localDay(nowSec))) / (DAY * 1000));
