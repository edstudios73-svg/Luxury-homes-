// Checkout (/checkout/<reference>): the fixed amount comes from the server. Mobile Money is sent by
// the guest straight to the business wallet, then verified by staff; the page follows the status
// (open → submitted → paid) and shows a printable receipt once the payment is verified.
import { ApiError, api } from './api.js';
import { photoUrl, toast } from './components.js';
import { $, dateRangeLabel, esc, formatDateTime, icon, money, plural, safeUrl, withLoading } from './utils.js';

const reference = decodeURIComponent(location.pathname.split('/').filter(Boolean)[1] || '');
const root = $('#co-root');
const NETS = [
  { code: 'mtn', name: 'MTN MoMo', logo: '/assets/brand/pay/mtn-momo.webp' },
  { code: 'telecel', name: 'Telecel Cash', logo: '/assets/brand/pay/telecel-cash.webp' },
  { code: 'at', name: 'AT Money', logo: null },
];
const netName = (code) => NETS.find((n) => n.code === code)?.name || code;
const localPhone = (p) => (p || '').replace(/^\+233/, '0').replace(/^(\d{3})(\d{3})(\d{4})$/, '$1 $2 $3');
let view;
let poll;
let tick;

function countdown(el, until) {
  clearInterval(tick);
  const end = new Date(until).getTime();
  const draw = () => {
    const ms = end - Date.now();
    if (ms <= 0) { el.textContent = 'expired'; clearInterval(tick); return; }
    const h = Math.floor(ms / 3600000);
    const m = Math.floor((ms % 3600000) / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    el.textContent = h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}:${String(s).padStart(2, '0')}`;
  };
  draw();
  tick = setInterval(draw, 1000);
}

const STATUS = {
  open: ['st-open', 'Awaiting payment'],
  submitted: ['st-submitted', 'Verifying payment'],
  paid: ['st-paid', 'Paid'],
  expired: ['st-expired', 'Expired'],
  cancelled: ['st-cancelled', 'Cancelled'],
};

function bill(v) {
  const [cls, label] = STATUS[v.status] || STATUS.open;
  const b = v.booking;
  return `<aside class="bill" aria-label="Payment summary">
    <div class="bill__prop">
      ${v.property.cover_url ? `<img src="${esc(photoUrl(v.property.cover_url, { small: true }))}" alt="">` : '<span></span>'}
      <div><p class="eyebrow">Booking ${esc(b.reference)}</p><h2>${esc(v.property.name)}</h2>
        <p>${icon('pin')} ${esc(v.property.area)}, ${esc(v.property.city)} · Ref ${esc(v.property.reference)}</p></div>
    </div>
    <div class="bill__rows">
      <div><span>Guest</span><span>${esc(b.guest_name)}</span></div>
      <div><span>Stay</span><span>${dateRangeLabel(b.check_in, b.check_out)} · ${plural(b.nights, 'night')}</span></div>
      <div><span>Description</span><span>${esc(v.description)}</span></div>
      <div><span>Payment ref</span><span class="mono">${esc(v.reference.slice(0, 8))}…${esc(v.reference.slice(-4))}</span></div>
      <div><span>Status</span><span class="pill-status ${cls}">${label}</span></div>
    </div>
    <div class="bill__amount">
      <span class="eyebrow">Amount payable</span>
      <strong><small>${esc(v.currency)}</small>${money(v.amount, true).replace(/^GHS\s*/, '')}</strong>
      <p>Fixed by ${esc(v.business.name)}${['open', 'submitted'].includes(v.status) ? ` · ${v.status === 'open' ? 'Pay within' : 'Dates held for'} <b data-left>--:--</b>` : ''}</p>
    </div>
  </aside>`;
}

// ------------------------------------------------------------------ Open: choose method and pay
function payPanel(v) {
  const momo = v.methods.momo;
  const failed = v.payment?.status === 'failed' && v.payment.provider === 'momo_manual';
  return `<section class="pay glass" aria-labelledby="pay-title">
    <header><p class="eyebrow">Payment</p><h1 id="pay-title">How would you like to pay?</h1></header>
    <div class="methods" role="tablist" aria-label="Payment method">
      <button type="button" role="tab" aria-selected="true" data-method="momo">${icon('phone')}Mobile Money</button>
      <button type="button" role="tab" aria-selected="false" data-method="card" ${v.methods.card ? '' : 'disabled'}><img class="invert" src="/assets/brand/pay/card.webp" alt="">Card${v.methods.card ? '' : '<span class="soon">Soon</span>'}</button>
      <button type="button" role="tab" aria-selected="false" data-method="bank" disabled>${icon('building')}Bank / GhQR<span class="soon">Soon</span></button>
    </div>
    <div id="method-body">${momo ? momoBody(v, failed) : '<p class="note">Mobile Money is not available right now. Please contact us to complete your booking.</p>'}</div>
  </section>`;
}

function momoBody(v, failed) {
  const m = v.methods.momo;
  const payeeLogo = /telecel/i.test(m.payee_network) ? '/assets/brand/pay/telecel-cash.webp' : /mtn/i.test(m.payee_network) ? '/assets/brand/pay/mtn-momo.webp' : null;
  return `<form id="momo-form" class="pay" style="padding:0;background:none;box-shadow:none" novalidate>
    ${failed ? `<p class="note note--error">${icon('alert')}<span>We could not verify your last payment (transaction ID ${esc(v.payment.transaction_id)}). Please check it and try again, or contact us.</span></p>` : ''}
    <p class="step-h"><b>1</b>Send exactly ${money(v.amount, true)} to</p>
    <div class="payee">
      <div class="payee__head">${payeeLogo ? `<img src="${payeeLogo}" alt="">` : ''}<div><span>${esc(m.payee_network || 'Mobile Money')}</span><strong>${esc(m.payee_name)}</strong></div></div>
      <div class="copyrow"><div><span>Number</span><br><strong>${esc(localPhone(m.payee_number))}</strong></div><button type="button" data-copy="${esc(localPhone(m.payee_number).replace(/\s/g, ''))}">Copy</button></div>
      <div class="copyrow"><div><span>Amount</span><br><strong>${money(v.amount, true)}</strong></div><button type="button" data-copy="${(v.amount / 100).toFixed(2)}">Copy</button></div>
      <div class="copyrow"><div><span>Reference</span><br><strong>${esc(v.booking.reference)}</strong></div><button type="button" data-copy="${esc(v.booking.reference)}">Copy</button></div>
    </div>
    <p class="lede-s">Use your MoMo app or USSD menu. Any network works: MTN, Telecel and AT wallets can all send to this number.</p>
    <p class="step-h"><b>2</b>Tell us how you paid</p>
    <fieldset class="nets" style="border:0;padding:0;margin:0"><legend class="visually-hidden">Network you paid from</legend>
      ${NETS.map((n) => `<label class="net"><input type="radio" name="network" value="${n.code}" required>${n.logo ? `<img src="${n.logo}" alt="">` : '<i>AT</i>'}${esc(n.name)}</label>`).join('')}
    </fieldset>
    <p class="field-error" data-error-for="network" hidden></p>
    <div class="field"><label for="sender">Number you paid from</label><input class="input" id="sender" name="sender_number" type="tel" inputmode="tel" autocomplete="tel" placeholder="024 123 4567" required></div>
    <div class="field"><label for="txn">Transaction ID</label><input class="input" id="txn" name="transaction_id" autocomplete="off" autocapitalize="characters" placeholder="From your Mobile Money SMS" required maxlength="40"><p class="field-hint">You'll find it in the confirmation SMS from your network.</p></div>
    <p class="note">${icon('shield')}<span>Enter your PIN <b>only on your own phone</b>. We will never ask for it. Your booking is confirmed once we see the money in our wallet.</span></p>
    <div id="pay-error" aria-live="assertive"></div>
    <button class="btn btn--lg btn--block" type="submit">I've sent ${money(v.amount, true)}</button>
    <div class="foot"><span>${icon('shield')} Verified by our team</span><span>${icon('receipt')} Receipt by email</span></div>
  </form>`;
}

function cardBody(v) {
  return `<div class="pay" style="padding:0;background:none;box-shadow:none">
    <p class="lede-s">You'll enter your card on our payment provider's secure page. Card details never touch our servers.</p>
    <div id="pay-error" aria-live="assertive"></div>
    <button class="btn btn--lg btn--block" type="button" id="card-pay">Pay ${money(v.amount, true)} by card</button>
    <div class="foot"><span>Visa</span><span>Mastercard</span><span>${icon('shield')} 3-D Secure</span></div>
  </div>`;
}

function bindOpen(v) {
  root.addEventListener('click', onCopy);
  $('.methods').addEventListener('click', (e) => {
    const b = e.target.closest('[data-method]');
    if (!b || b.disabled) return;
    document.querySelectorAll('[data-method]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    $('#method-body').innerHTML = b.dataset.method === 'card' ? cardBody(v) : momoBody(v, false);
    bindForms(v);
  });
  bindForms(v);
}

function bindForms(v) {
  $('#card-pay')?.addEventListener('click', (e) => withLoading(e.currentTarget, async () => {
    try {
      const res = await api.post(`/payments/sessions/${encodeURIComponent(v.reference)}/card`);
      const target = safeUrl(res.authorization_url);
      if (!target) throw new Error('The payment provider returned an invalid address.');
      location.href = target;
      await new Promise(() => {});
    } catch (err) { $('#pay-error').innerHTML = `<p class="note note--error">${icon('alert')}<span>${esc(err.message)}</span></p>`; }
  }));
  const form = $('#momo-form');
  if (!form) return;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    form.querySelectorAll('.field-error').forEach((x) => { x.hidden = true; x.textContent = ''; });
    form.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
    const data = Object.fromEntries(new FormData(form));
    withLoading(form.querySelector('[type="submit"]'), async () => {
      try {
        view = await api.post(`/payments/sessions/${encodeURIComponent(v.reference)}/momo`, data);
        render();
        window.scrollTo({ top: 0 });
      } catch (err) {
        if (err.details) {
          for (const [k, msg] of Object.entries(err.details)) {
            const input = form.querySelector(`[name="${k}"]`);
            input?.setAttribute('aria-invalid', 'true');
            let el = form.querySelector(`[data-error-for="${k}"]`);
            if (!el && input) { el = document.createElement('p'); el.className = 'field-error'; el.dataset.errorFor = k; input.closest('.field')?.append(el); }
            if (el) { el.textContent = msg; el.hidden = false; }
          }
        }
        $('#pay-error').innerHTML = `<p class="note note--error">${icon('alert')}<span>${esc(err.message)}</span></p>`;
      }
    });
  });
}

async function onCopy(e) {
  const b = e.target.closest('[data-copy]');
  if (!b) return;
  try { await navigator.clipboard.writeText(b.dataset.copy); toast('Copied', 'success', 1500); } catch { toast(b.dataset.copy, 'info'); }
}

// ------------------------------------------------------------------ Submitted: staff verifying
function waitPanel(v) {
  const p = v.payment || {};
  return `<section class="pay glass wait" aria-labelledby="wait-title">
    <div class="ring-phone"><span>${icon('phone')}</span></div>
    <div><p class="eyebrow">${esc(netName(p.network))} · ${esc(p.sender || '')}</p>
      <h1 id="wait-title" style="margin-top:.25rem">We're verifying your payment</h1>
      <p class="lede-s" style="margin-top:.35rem">We're checking our wallet for ${money(v.amount, true)} with transaction ID <b style="color:#fff">${esc(p.transaction_id || '')}</b>. Your dates stay held meanwhile. This page updates by itself.</p></div>
    <ol class="track">
      <li class="done"><b>✓</b>Reservation held</li>
      <li class="done"><b>✓</b>Payment details received</li>
      <li class="now"><b>3</b>Verifying in our wallet…</li>
      <li><b>4</b>Booking confirmed and receipt sent</li>
    </ol>
    <a class="btn btn--outline btn--sm" href="/bookings">View in Bookings</a>
  </section>`;
}

// ------------------------------------------------------------------ Paid: receipt
function receipt(v) {
  const p = v.payment || {};
  const b = v.booking;
  return `<div class="ok-head"><div class="ok-ring">${icon('check')}</div><p class="eyebrow">Payment verified</p><h1>You're booked.</h1><p>A confirmation has been sent to your email.</p></div>
  <article class="rc" aria-label="Receipt">
    <div class="rc-head"><div><img src="/assets/brand/logo-dark-160.png" alt="${esc(v.business.name)}"><p class="muted2" style="margin-top:6px">${esc(v.business.name)} · Ghana${v.business.phone ? ` · ${esc(v.business.phone)}` : ''}</p></div>
      <div style="text-align:right"><h2>Receipt</h2><p class="muted2">${esc(p.receipt_number || '')}</p></div></div>
    <dl class="rc-kv">
      <dt>Customer</dt><dd>${esc(b.guest_name)}</dd>
      <dt>Property</dt><dd>${esc(v.property.name)} · ${esc(v.property.reference)}</dd>
      <dt>Stay</dt><dd>${dateRangeLabel(b.check_in, b.check_out)} · ${plural(b.nights, 'night')}</dd>
      <dt>Booking ref</dt><dd>${esc(b.reference)}</dd>
      <dt>Transaction ref</dt><dd>${esc(p.transaction_id || '')}</dd>
      <dt>Method</dt><dd>${p.provider === 'momo_manual' ? `${esc(netName(p.network))} · ${esc(p.sender || '')}` : 'Card'}</dd>
      <dt>Date</dt><dd>${p.verified_at ? formatDateTime(p.verified_at) : ''}</dd>
      <dt>Status</dt><dd>Paid in full</dd>
      <dt>Outstanding</dt><dd>GHS 0.00</dd>
    </dl>
    <div class="rc-total"><div><p class="muted2">Amount paid</p><strong>${money(p.amount || v.amount, true)}</strong></div><span class="paid-stamp">PAID</span></div>
  </article>
  <div class="rc-actions"><button class="btn" type="button" id="print">${icon('download')} Download PDF</button><a class="btn btn--outline" href="/bookings">Manage booking</a></div>`;
}

function closed(v) {
  return `<section class="pay glass"><header><p class="eyebrow">Payment</p><h1>${v.status === 'cancelled' ? 'This booking was cancelled' : 'This payment link has expired'}</h1></header>
    <p class="lede-s">The dates were released because payment was not completed in time. If they are still free you can reserve again.</p>
    <a class="btn btn--lg btn--block" href="/properties/${esc(v.property.slug)}">Check availability again</a></section>`;
}

// ------------------------------------------------------------------ Render + live status
function render() {
  clearInterval(poll);
  const v = view;
  if (v.status === 'paid') {
    document.querySelector('.co').classList.add('co--single');
    root.innerHTML = receipt(v);
    $('#print').addEventListener('click', () => window.print());
    return;
  }
  const panel = v.status === 'open' ? payPanel(v) : v.status === 'submitted' ? waitPanel(v) : closed(v);
  root.innerHTML = `<div class="co-grid">${bill(v)}${panel}</div>`;
  const left = root.querySelector('[data-left]');
  if (left) countdown(left, v.expires_at);
  if (v.status === 'open') bindOpen(v);
  if (v.status === 'submitted') poll = setInterval(refresh, 15000);
}

async function refresh() {
  try {
    const next = await api.get(`/payments/sessions/${encodeURIComponent(reference)}`);
    if (next.status !== view.status || next.payment?.status !== view.payment?.status) { view = next; render(); }
  } catch { /* keep the current screen */ }
}

try {
  view = await api.get(`/payments/sessions/${encodeURIComponent(reference)}`);
  render();
} catch (err) {
  root.innerHTML = `<section class="pay glass"><header><p class="eyebrow">Payment</p><h1>${err instanceof ApiError && err.status === 404 ? 'Payment link not found' : 'Checkout could not be loaded'}</h1></header>
    <p class="lede-s">${esc(err.message)}</p><a class="btn btn--block" href="/bookings">Go to Bookings</a></section>`;
}
