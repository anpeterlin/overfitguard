// For tests about something else than the questions on a billing file: a clerk who gives the answer marked as likely to each of them, and says that
// assets left out are still in the value. Without this the fee tools stop and ask, as they should. check_feeblind.mjs holds the questions themselves to account.
// likely(F) changes F (feecheck.js) in place, so that feebill.js and feeyear.js go through it too. said = {question: answer} for the ones where the likely answer isn't the true one.
export const press = (F, l, said = {}) => { for (let i = 0; i < 20; i++) { const q = (l.quiz || []).find((x) => !x.v); if (!q) break; const v = said[q.ask] ?? q.likely; l = F.reply(l, q.id, q.opts.some((o) => o[0] === v) ? v : q.likely); } return l; };
// left = false: the question about assets left out isn't answered either.
export function likely(F, said, left = true) {
  if (F.pressed) return F; const check = F.check, billing = F.billing; F.pressed = true; F.unasked = { check, billing };      // as it is, for a test of the question itself
  F.billing = (text, map, ...rest) => { try { return billing(text, map, ...rest); } catch (e) { if (map || !e.grid?.quiz) throw e; const l = press(F, F.columns(e.grid), said); if (F.unsaid(l)) throw e; return billing(text, F.mapOf(l), ...rest); } };
  F.check = (a) => { for (let i = 0; ; i++) { try { return check(a); } catch (e) { if (i > 3) throw e; if (left && e.left && !(a.notSaid || []).some((s) => s.endsWith("|" + e.left.head))) { a = { ...a, notSaid: ["left=in|" + e.left.head].concat(a.notSaid || []) }; continue; } if (a.maps?.billing || !e.grid?.quiz) throw e; const l = press(F, F.columns(e.grid), said); if (F.unsaid(l)) throw e; a = { ...a, maps: { ...a.maps, billing: F.mapOf(l) } }; } } };
  return F;
}
