// The wording of every automatic email a customer gets, apart from sign-in (signin.mjs), subscription renewals
// (renewals.mjs) and Manager Verification (sale.mjs). Plain facts about their own account, purchase or payment.
import { BRANDS } from './brand.mjs';
import { localDay } from './dates.mjs';
import { compose } from './email.mjs';

export { localDay };

const OG = BRANDS.overfitguard, OB = BRANDS.obeloro, SITE = OG.site;
export const URLS = { account: `${SITE}/account`, bill: `${SITE}/fee-billing`, check: `${SITE}/fee-check`, year: `${SITE}/fee-year`, sheet: `${SITE}/fact-sheet`, track: `${SITE}/track-record-check`, proof: `${SITE}/proof`, refund: `${SITE}/refund`, terms: `${SITE}/terms`, pricing: `${SITE}/pricing`, app: `${SITE}/web/` };
export const day = (sec) => new Date(sec * 1000).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Chicago' });
export const money = (cents, currency) => new Intl.NumberFormat('en-US', { style: 'currency', currency: (currency || 'usd').toUpperCase() }).format((cents || 0) / 100);
/** Obeloro's own pages. A letter about a purchase goes out under the name it was bought under, and links there. */
export const OURLS = { account: `${OB.site}/account`, bill: `${OB.site}/fee-billing`, check: `${OB.site}/fee-check`, year: `${OB.site}/fee-year`, refund: `${OB.site}/refund`, terms: `${OB.site}/terms`, pricing: `${OB.site}/pricing`, help: `${OB.site}/help` };
const fee = (brand) => brand?.key === 'obeloro', urls = (brand) => (fee(brand) ? OURLS : URLS);
const TOOLS = [[URLS.proof, 'Check a backtest you advertise'], [URLS.track, 'Check the returns in an ad'], [URLS.sheet, 'Make a fact sheet'], [URLS.bill, 'Work out client fees and make the bills'], [URLS.check, 'Check fees already charged'], [URLS.year, 'Test a year of fees']], STRATEGY = TOOLS.slice(0, 3);
const FEES = [[OURLS.check, 'Check fees already charged'], [OURLS.year, 'Test a year of fees'], [OURLS.bill, 'Work out client fees and make the bills']];
const ALL = [[URLS.app, 'Test a strategy'], ...TOOLS];
const NAME = OG.product;
/** The end of Stripe's long id: enough to find the order, short enough for a phone. */
export const orderNo = (id) => String(id || '').replace(/[^A-Za-z0-9]/g, '').slice(-10).toUpperCase();

/** brand: the site they signed in on. open: Obeloro has the fee tools now, so OverfitGuard no longer names them. */
export const accountCreated = ({ brand = OG, open = false } = {}) => compose({
  brand, subject: `Your ${brand.name} account is ready`, title: 'Your account is ready', preview: 'What you can do now, and how to sign in again.',
  parts: ['There is no password. When you want to sign in, enter this email address and we send you a code.',
    'You don\u2019t need to pay to start. The checks are free, and your files stay on your computer.', { links: fee(brand) ? FEES : open ? ALL.slice(0, 4) : ALL },
    { button: [urls(brand).account, 'Open my account'] }, 'Your account page shows your purchases, receipts, saved files and the people at your firm.', fee(brand) ? 'The same account works on www.overfitguard.com, which we also run.' : null,
    { small: 'If you didn\u2019t create this account, reply and we will delete it.' }] });

/** s: {brand, covers, id, name, firm, amount, created, arrived, until, email, receipt, pdf}; arrived = when a bank payment came in */
export const toolkitPurchase = (s) => compose({
  brand: s.brand, subject: `Your ${s.what || NAME}: receipt and how to start`, title: 'Thank you for your purchase', preview: `Payment confirmed. Covered until ${day(s.until)}.`,
  parts: [s.name ? `Hello ${s.name},` : 'Hello,', `Your payment of ${s.amount} is confirmed.`,
    { rows: [['What you bought', `${s.what || NAME}, 12 months`], ...(s.firm ? [['Firm', s.firm]] : []), ['Paid', `${s.amount} on ${day(s.arrived || s.created)}`], ['Covers you until', day(s.until)], ['Renews', 'No. This was one payment.'], ['Order', orderNo(s.id)]] },
    s.pdf || s.receipt ? { links: [...(s.receipt ? [[s.receipt, 'View your invoice and receipt']] : []), ...(s.pdf ? [[s.pdf, 'Download the invoice (PDF)']] : [])] } : null,
    { list: ['Open a tool, add your file, and fix anything it flags.', `Sign in with this address (${s.email}) and save your files.`, 'Keep what you save with the files you added. We don\u2019t have a copy.'] },
    { button: [urls(s.brand).account, 'Open my account'] }, { links: fee(s.brand) ? FEES : s.covers?.length === 1 ? STRATEGY : TOOLS },
    fee(s.brand) ? 'It covers fee checks, the yearly fee test and fee billing for your firm. Up to 4 colleagues can use it too. Add them on your account page.'
      : s.covers?.length === 1 ? 'It covers one strategy in the backtest check, the track record check and the fact sheet builder. Up to 4 colleagues can use it too. Add them on your account page. Fee billing and fee checks are a separate purchase, at www.obeloro.com.'
        : 'It covers one strategy in the backtest check, the track record check and the fact sheet builder, and the fee tools for your firm. Up to 4 colleagues can use it too. Add them on your account page.', { links: [[urls(s.brand).refund, 'Refund policy']] },
    { small: 'We will email you 30 days and 7 days before it ends.' }] });

const thing = (what) => (what === NAME || what === OB.product ? `the ${what}` : `a ${what}`);

export const bankPending = (s) => compose({
  brand: s.brand, subject: 'We have your order. Your bank payment is on its way', title: 'Your bank payment is on its way', preview: 'Bank payments usually take up to 4 business days.',
  parts: [`Thank you. We have your order for ${thing(s.what)} (${s.amount}). Bank payments usually take up to 4 business days to arrive.`, 'We will email you as soon as it does, and your access turns on then. You don\u2019t need to do anything.', { rows: [['Order', orderNo(s.id)]] }] });

export const bankFailed = (s) => compose({
  brand: s.brand, subject: 'Your payment didn\u2019t go through', title: 'Your payment didn\u2019t go through', preview: 'You haven\u2019t been charged. Here is how to try again.',
  parts: [`Your bank didn\u2019t complete the payment of ${s.amount} for ${thing(s.what)}, so your order was not finished.`, 'You can try again with a card or another account.', { button: [urls(s.brand).pricing, 'Try again'] }] });

/** kind: '30' | '7' | 'end'. `other` = until when something else still covers them, if anything does; otherFree = it is free access, not a purchase.
 *  covers: what ends. open: each site sells its own toolkit now, so someone who had both is told about both. */
export function toolkitEnding({ kind, until, free, other, otherFree, covers = ['strategy', 'fees'], open = false }) {
  const fees = covers.includes('fees'), both = open && covers.length === 2, brand = covers[0] === 'fees' ? OB : OG, url = urls(brand), over = kind === 'end', onlyFees = brand === OB;
  const cover = `Your ${otherFree ? 'free access' : 'other purchase'} covers you until ${day(other || 0)}`;
  const thing = free ? `free access to the ${brand.product}` : brand.product, title = other ? `One of your toolkit purchases ${over ? 'ended' : 'ends'} on ${day(until)}` : `Your ${thing} ${over ? 'ended' : 'ends'} on ${day(until)}`;
  if (other) return compose({ brand, subject: title, title, preview: `${cover}.`,
    parts: [fees ? `${cover}, so fee billing and fee checks ${over ? 'still work' : 'keep working'}.` : `${cover}.`, `The one strategy tied to the purchase that ${over ? 'ended can’t get new files now' : 'ends can’t get new files after that day'}. To keep making files for it, buy another 12 months for $495.`, { button: [`${url.account}#buy`, 'Open my account'] }, { small: 'If you don’t need more files for that strategy, you don’t need to do anything.' }] });
  const keep = onlyFees ? 'bills or fee records' : open ? 'fact sheets, backtest or track record files' : 'fact sheets, backtest or track record files, bills or fee records';
  return compose({
    brand, subject: over ? `Your ${thing} has ended` : title, title, preview: over ? 'Files you saved still check out. Buying again is optional.' : 'It does not renew by itself. Here is what changes.',
    parts: [over ? 'You can’t save new files now. Nothing was charged, and nothing will be.' : 'It does not renew by itself, and you won’t be charged. After that day you can’t save new files.',
      { list: ['Files you already saved are yours, and their seals can still be checked.', 'The free checks keep working.', ...(over ? [] : [`Before it ends, save any ${both ? 'fact sheets, backtest or track record files, bills or fee records' : keep} you still need.`])] },
      ...(both ? ['The strategy tools and the fee tools are now two separate toolkits. Buy only the one you need. Each is $495 for 12 months.', over || free ? null : 'If you buy before the last day of the one you have, the new 12 months start when it ends, so you lose no time.', { links: [[`${URLS.account}#buy`, 'Strategy tools: the Adviser toolkit, at www.overfitguard.com'], [`${OURLS.account}#buy`, 'Fee tools: the Obeloro toolkit, at www.obeloro.com']] }]
        : [over || free ? `To ${over ? 'keep' : 'go on'} saving files, buy 12 months for $495. They start the day you pay by card, or the day a bank payment arrives.` : 'To carry on, add another 12 months for $495 on your account page. They start when these end, so you lose no time.', { button: [`${url.account}#buy`, over || free ? 'Buy 12 months' : 'Add 12 months'] }]),
      { small: 'If you don’t want to continue, you don’t need to do anything.' }] });
}

/** A bank payment that came in for an order that was closed when its buyer deleted the account. */
export const paidAfterClosing = (s) => compose({
  brand: s.brand, subject: `Your bank payment of ${s.amount} will be refunded`, title: 'Your payment will be refunded', preview: 'It arrived after you deleted your account.',
  parts: [`Your bank payment of ${s.amount} for ${thing(s.what)} arrived after you deleted your account. That order was closed, so the payment gives you no access.`, 'We will send the whole amount back to the account you paid from. You don\u2019t need to do anything. Once we send it, it usually takes 5 to 10 business days to appear.',
    { rows: [['Order', orderNo(s.id)]] }, 'If you still want it, reply to this email and we will help you.'] });

export const refunded = ({ amount, full, what, ends, subscription, brand }) => compose({
  brand, subject: `Your refund of ${amount}`, title: `We refunded ${amount}`, preview: 'It usually takes 5 to 10 business days to appear.',
  parts: [`We sent ${amount} back to the card or account you paid with${what ? `, for ${what}` : ''}. It usually takes 5 to 10 business days to appear.`,
    full && ends ? 'The access that came with this payment has ended. Files you already saved can still be checked.' : null,
    subscription ? 'This refund does not cancel your subscription. If you want to stop it, cancel it on your account page, or reply to this email and we will do it for you.' : null, 'If this is a surprise, reply to this email.', { links: [[urls(brand).account, 'Open my account'], [urls(brand).refund, 'Refund policy']] }] });

export const paymentFailed = ({ amount, next, url }) => compose({
  subject: 'We couldn\u2019t take your subscription payment', title: 'We couldn\u2019t take your subscription payment', preview: 'Update your card to keep your access.',
  parts: [`Your payment of ${amount} for OverfitGuard didn\u2019t go through. You still have access for now.`, next ? `We will try again on ${day(next)}. To use another card, update it before then.` : 'To keep your access, update your card.',
    { button: [url || URLS.account, url ? 'Pay or update my card' : 'Open my account'] }, { small: 'If you meant to stop, you can cancel on your account page. There is no fee.' }] });

export const cancelled = ({ plan, until, ended }) => compose({
  subject: ended ? `Your ${plan} subscription has ended` : `Your ${plan} subscription is canceled`, title: ended ? `Your ${plan} subscription has ended` : `Your ${plan} subscription is canceled`,
  preview: ended ? 'You won\u2019t be charged again.' : `You keep access until ${day(until)}. You won\u2019t be charged again.`,
  parts: [ended ? 'You won\u2019t be charged again. The free checks keep working, and reports you issued can still be verified.' : `You won\u2019t be charged again. You keep your access until ${day(until)}, the end of the period you paid for.`,
    ended ? null : 'Changed your mind? You can turn it back on from your account page before that day.', { button: [URLS.account, 'Open my account'] }, 'If something didn\u2019t work for you, reply and tell us. We read every message.'] });

export const personAdded = ({ owner, firm, brand = OG, open = false }) => compose({
  brand, subject: `You can now use your firm\u2019s ${brand.name} toolkit`, title: 'You can now use your firm\u2019s toolkit', preview: 'How to sign in and what you can do.',
  parts: [`${owner} added you to the ${fee(brand) ? OB.product : 'OverfitGuard Adviser toolkit'}${firm ? ` for ${firm}` : ''}. ${fee(brand) ? 'You can save sealed records of fee checks and yearly fee tests, and the bills you make.' : `You can save fact sheets and sealed records of backtest and track record checks${open ? '' : ', and use the fee tools'}.`}`, 'Sign in with this email address. There is no password: we send you a code.', { button: [urls(brand).account, 'Sign in'] }, { links: fee(brand) ? FEES : open ? STRATEGY : TOOLS },
    { small: 'Don\u2019t know this person? You can ignore this email. Nothing happens unless you sign in.' }] });

/** About fees, so it is Obeloro's once Obeloro is open. */
export const quarterReminder = ({ quarter, january, brand = OG }) => compose({
  brand, subject: `${quarter} is over: bill and check your fees`, title: `${quarter} is over`, preview: 'The reminder you asked for.',
  parts: ['You asked us to remind you each quarter.', { links: [[urls(brand).bill, 'Work out this quarter\u2019s fees and make the bills'], [urls(brand).check, 'Check the fees after they are charged'], ...(january ? [[urls(brand).year, 'Test the whole year in one go, for your yearly compliance review']] : [])] },
    'Add your last saved file on the page and your settings fill in by themselves.', { small: 'To stop these reminders, reply \u201cstop\u201d or turn them off on your account page.' }, { links: [[urls(brand).account, 'Open my account']] }] });

export const messageReceived = ({ brand = OG } = {}) => compose({
  brand, subject: 'We got your message', title: 'We got your message', preview: 'We aim to answer within 1 business day.',
  parts: [`Thank you for writing to ${brand.name}. We read every message, and we aim to answer by email within 1 business day.`, 'To add something, reply to this email.', { links: [[`${brand.site}/help`, 'Questions and answers'], [urls(brand).account, 'My account']] }, { small: 'If you didn\u2019t write to us, you can ignore this.' }] });

export const accountDeleted = ({ brand = OG } = {}) => compose({
  brand, subject: `Your ${brand.name} account is deleted`, title: 'Your account is deleted', preview: 'What we removed and what we must keep.',
  parts: [fee(brand) ? 'You had one account for Obeloro and OverfitGuard, so it is gone on both.' : null, 'We deleted your account and removed your email address from our records of the files you saved. The seals on those files can still be checked.', 'We won\u2019t send you reminders any more.', 'Our payment processor keeps payment records, for tax and legal reasons. Emails between us stay in our mailbox, and copies in our database backups go after 7 days.', { small: 'If you didn\u2019t ask for this, reply right away.' }] });
