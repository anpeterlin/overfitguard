// One line of plain text that a person typed and others will read.
// Taken out: control characters, and characters nobody can see. Some of those turn the text around (U+202E shows "evil" as "live"),
// others hide inside a name so that two names look the same. The joiners that Persian and Indian scripts need (U+200C, U+200D) stay.
const HIDDEN = /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0\ufff9-\ufffb]|\udb40[\udc00-\udfff]/g;
export const cleanText = (v, max = 200) => { const s = String(v == null ? '' : v).replace(HIDDEN, '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim(); return s.length > max ? s.slice(0, /[\ud800-\udbff]/.test(s[max - 1]) ? max - 1 : max) : s; };
