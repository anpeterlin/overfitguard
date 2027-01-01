// The wording of every automatic email a customer gets, apart from sign-in (signin.mjs), subscription renewals
// (renewals.mjs) and Manager Verification (sale.mjs). Plain facts about their own account, purchase or payment.
import { localDay } from './dates.mjs';
import { compose } from './email.mjs';

export { localDay };

const SITE = 'https://www.overfitguard.com';
export const URLS = { account: `${SITE}/account`, bill: `${SITE}/fee-billing`, check: `${SITE}/fee-check`, year: `${SITE}/fee-year`, sheet: `${SITE}/fact-sheet`, track: `${SITE}/track-record-check`, proof: `${SITE}/proof`, refund: `${SITE}/refund`, terms: `${SITE}/terms`, pricing: `${SITE}/pricing`, app: `${SITE}/web/` };
export const day = (sec) => new Date(sec * 1000).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Chicago' });
export const money = (cents, currency) => new Intl.NumberFormat('en-US', { style: 'currency', currency: (currency || 'usd').toUpperCase() }).format((cents || 0) / 100);
const TOOLS = [[URLS.proof, 'Check a backtest you advertise'], [URLS.track, 'Check the returns in an ad'], [URLS.sheet, 'Make a fact sheet'], [URLS.bill, 'Work out client fees and make the bills'], [URLS.check, 'Check fees already charged'], [URLS.year, 'Test a year of fees']];
const ALL = [[URLS.app, 'Test a strategy'], ...TOOLS];
const NAME = 'Adviser toolkit';
/** The end of Stripe's long id: enough to find the order, short enough for a phone. */
export const orderNo = (id) => String(id || '').replace(/[^A-Za-z0-9]/g, '').slice(-10).toUpperCase();

export const accountCreated = () => compose({
  subject: 'Your OverfitGuard account is ready', title: 'Your account is ready', preview: 'What you can do now, and how to sign in again.',
  parts: ['There is no password. When you want to sign in, enter this email address and we send you a code.',
    'You don\u2019t need to pay to start. The checks are free, and your files stay on your computer.', { links: ALL },
    { button: [URLS.account, 'Open my account'] }, 'Your account page shows your purchases, receipts, saved files and the people at your firm.',
    { small: 'If you didn\u2019t create this account, reply and we will delete it.' }] });

/** s: {id, name, firm, amount, created, arrived, until, email, receipt, pdf}; arrived = when a bank payment came in */
export const toolkitPurchase = (s) => compose({
  subject: `Your ${NAME}: receipt and how to start`, title: 'Thank you for your purchase', preview: `Payment confirmed. Covered until ${day(s.until)}.`,
  parts: [s.name ? `Hello ${s.name},` : 'Hello,', `Your payment of ${s.amount} is confirmed.`,
    { rows: [['What you bought', `${NAME}, 12 months`], ...(s.firm ? [['Firm', s.firm]] : []), ['Paid', `${s.amount} on ${day(s.arrived || s.created)}`], ['Covers you until', day(s.until)], ['Renews', 'No. This was one payment.'], ['Order', orderNo(s.id)]] },
    s.pdf || s.receipt ? { links: [...(s.receipt ? [[s.receipt, 'View your invoice and receipt']] : []), ...(s.pdf ? [[s.pdf, 'Download the invoice (PDF)']] : [])] } : null,
    { list: ['Open a tool, add your file, and fix anything it flags.', `Sign in with this address (${s.email}) and save your files.`, 'Keep what you save with the files you added. We don\u2019t have a copy.'] },
    { button: [URLS.account, 'Open my account'] }, { links: TOOLS },
    'It covers one strategy in the backtest check, the track record check and the fact sheet builder, and the fee tools for your firm. Up to 4 colleagues can use it too. Add them on your account page.', { links: [[URLS.refund, 'Refund policy']] },
    { small: 'We will email you 30 days and 7 days before it ends.' }] });

const thing = (what) => (what === NAME ? `the ${NAME}` : `a ${what}`);

export const bankPending = (s) => compose({
  subject: 'We have your order. Your bank payment is on its way', title: 'Your bank payment is on its way', preview: 'Bank payments usually take up to 4 business days.',
  parts: [`Thank you. We have your order for ${thing(s.what)} (${s.amount}). Bank payments usually take up to 4 business days to arrive.`, 'We will email you as soon as it does, and your access turns on then. You don\u2019t need to do anything.', { rows: [['Order', orderNo(s.id)]] }] });

export const bankFailed = (s) => compose({
  subject: 'Your payment didn\u2019t go through', title: 'Your payment didn\u2019t go through', preview: 'You haven\u2019t been charged. Here is how to try again.',
  parts: [`Your bank didn\u2019t complete the payment of ${s.amount} for ${thing(s.what)}, so your order was not finished.`, 'You can try again with a card or another account.', { button: [URLS.pricing, 'Try again'] }] });

/** kind: '30' | '7' | 'end'. `other` = until when something else still covers them, if anything does; otherFree = it is free access, not a purchase. */
export function toolkitEnding({ kind, until, free, other, otherFree }) {
  const cover = `Your ${otherFree ? 'free access' : 'other purchase'} covers you until ${day(other || 0)}`;
  const thing = free ? 'free access to the Adviser toolkit' : NAME, over = kind === 'end', title = other ? `One of your toolkit purchases ${over ? 'ended' : 'ends'} on ${day(until)}` : `Your ${thing} ${over ? 'ended' : 'ends'} on ${day(until)}`;
  if (other) return compose({ subject: title, title, preview: `${cover}.`,
    parts: [`${cover}, so fee billing and fee checks ${over ? 'still work' : 'keep working'}.`, `The one strategy tied to the purchase that ${over ? 'ended can\u2019t get new files now' : 'ends can\u2019t get new files after that day'}. To keep making files for it, buy another 12 months for $495.`, { button: [`${URLS.account}#buy`, 'Open my account'] }, { small: 'If you don\u2019t need more files for that strategy, you don\u2019t need to do anything.' }] });
  return compose({
    subject: over ? `Your ${thing} has ended` : title, title, preview: over ? 'Files you saved still check out. Buying again is optional.' : 'It does not renew by itself. Here is what changes.',
    parts: [over ? 'You can\u2019t save new files now. Nothing was charged, and nothing will be.' : 'It does not renew by itself, and you won\u2019t be charged. After that day you can\u2019t save new files.',
      { list: ['Files you already saved are yours, and their seals can still be checked.', 'The free checks keep working.', ...(over ? [] : ['Before it ends, save any fact sheets, backtest or track record files, bills or fee records you still need.'])] },
      over || free ? `To ${over ? 'keep' : 'go on'} saving files, buy 12 months for $495. They start the day you pay by card, or the day a bank payment arrives.` : 'To carry on, add another 12 months for $495 on your account page. They start when these end, so you lose no time.', { button: [`${URLS.account}#buy`, over || free ? 'Buy 12 months' : 'Add 12 months'] },
      { small: 'If you don\u2019t want to continue, you don\u2019t need to do anything.' }] });
}

/** A bank payment that came in for an order that was closed when its buyer deleted the account. */
export const paidAfterClosing = (s) => compose({
  subject: `Your bank payment of ${s.amount} will be refunded`, title: 'Your payment will be refunded', preview: 'It arrived after you deleted your account.',
  parts: [`Your bank payment of ${s.amount} for ${thing(s.what)} arrived after you deleted your account. That order was closed, so the payment gives you no access.`, 'We will send the whole amount back to the account you paid from. You don\u2019t need to do anything. Once we send it, it usually takes 5 to 10 business days to appear.',
    { rows: [['Order', orderNo(s.id)]] }, 'If you still want it, reply to this email and we will help you.'] });

export const refunded = ({ amount, full, what, ends, subscription }) => compose({
  subject: `Your refund of ${amount}`, title: `We refunded ${amount}`, preview: 'It usually takes 5 to 10 business days to appear.',
  parts: [`We sent ${amount} back to the card or account you paid with${what ? `, for ${what}` : ''}. It usually takes 5 to 10 business days to appear.`,
    full && ends ? 'The access that came with this payment has ended. Files you already saved can still be checked.' : null,
    subscription ? 'This refund does not cancel your subscription. If you want to stop it, cancel it on your account page, or reply to this email and we will do it for you.' : null, 'If this is a surprise, reply to this email.', { links: [[URLS.account, 'Open my account'], [URLS.refund, 'Refund policy']] }] });

export const paymentFailed = ({ amount, next, url }) => compose({
  subject: 'We couldn\u2019t take your subscription payment', title: 'We couldn\u2019t take your subscription payment', preview: 'Update your card to keep your access.',
  parts: [`Your payment of ${amount} for OverfitGuard didn\u2019t go through. You still have access for now.`, next ? `We will try again on ${day(next)}. To use another card, update it before then.` : 'To keep your access, update your card.',
    { button: [url || URLS.account, url ? 'Pay or update my card' : 'Open my account'] }, { small: 'If you meant to stop, you can cancel on your account page. There is no fee.' }] });

export const cancelled = ({ plan, until, ended }) => compose({
  subject: ended ? `Your ${plan} subscription has ended` : `Your ${plan} subscription is canceled`, title: ended ? `Your ${plan} subscription has ended` : `Your ${plan} subscription is canceled`,
  preview: ended ? 'You won\u2019t be charged again.' : `You keep access until ${day(until)}. You won\u2019t be charged again.`,
  parts: [ended ? 'You won\u2019t be charged again. The free checks keep working, and reports you issued can still be verified.' : `You won\u2019t be charged again. You keep your access until ${day(until)}, the end of the period you paid for.`,
    ended ? null : 'Changed your mind? You can turn it back on from your account page before that day.', { button: [URLS.account, 'Open my account'] }, 'If something didn\u2019t work for you, reply and tell us. We read every message.'] });

export const personAdded = ({ owner, firm }) => compose({
  subject: 'You can now use your firm\u2019s OverfitGuard toolkit', title: 'You can now use your firm\u2019s toolkit', preview: 'How to sign in and what you can do.',
  parts: [`${owner} added you to the OverfitGuard Adviser toolkit${firm ? ` for ${firm}` : ''}. You can save fact sheets and sealed records of backtest and track record checks, and use the fee tools.`, 'Sign in with this email address. There is no password: we send you a code.', { button: [URLS.account, 'Sign in'] }, { links: TOOLS },
    { small: 'Don\u2019t know this person? You can ignore this email. Nothing happens unless you sign in.' }] });

export const quarterReminder = ({ quarter, january }) => compose({
  subject: `${quarter} is over: bill and check your fees`, title: `${quarter} is over`, preview: 'The reminder you asked for.',
  parts: ['You asked us to remind you each quarter.', { links: [[URLS.bill, 'Work out this quarter\u2019s fees and make the bills'], [URLS.check, 'Check the fees after they are charged'], ...(january ? [[URLS.year, 'Test the whole year in one go, for your yearly compliance review']] : [])] },
    'Add your last saved file on the page and your settings fill in by themselves.', { small: 'To stop these reminders, reply \u201cstop\u201d or turn them off on your account page.' }, { links: [[URLS.account, 'Open my account']] }] });

export const messageReceived = () => compose({
  subject: 'We got your message', title: 'We got your message', preview: 'We aim to answer within 1 business day.',
  parts: ['Thank you for writing to OverfitGuard. We read every message, and we aim to answer by email within 1 business day.', 'To add something, reply to this email.', { links: [[`${SITE}/help`, 'Questions and answers'], [URLS.account, 'My account']] }, { small: 'If you didn\u2019t write to us, you can ignore this.' }] });

export const accountDeleted = () => compose({
  subject: 'Your OverfitGuard account is deleted', title: 'Your account is deleted', preview: 'What we removed and what we must keep.',
  parts: ['We deleted your account and removed your email address from our records of the files you saved. The seals on those files can still be checked.', 'We won\u2019t send you reminders any more.', 'Our payment processor keeps payment records, for tax and legal reasons. Emails between us stay in our mailbox, and copies in our database backups go after 7 days.', { small: 'If you didn\u2019t ask for this, reply right away.' }] });
