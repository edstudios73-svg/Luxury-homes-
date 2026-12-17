// Checkout (/checkout/<reference>): the fixed amount comes from the server. Mobile Money (to the
// business wallet) or a bank transfer (to the business account) is sent by the guest quoting the
// booking reference, then verified by staff. The page follows the status (open → submitted → paid)
// and, once verified, issues a booking confirmation and a separate payment receipt.
import { ApiError, api } from './api.js';
import { photoUrl, toast } from './components.js';
import { bookingConfirmationHtml, printReceipt, receiptActions, receiptHtml } from './receipt.js';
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

// ------------------------------------------------------------------ Steps
const stepsHtml = (current) => {
  const steps = ['Reserved', 'Payment', 'Verification', 'Confirmed'];
  const at = { open: 1, submitted: 2, paid: 3 }[current] ?? 1;
  return `<ol class="co-steps" aria-label="Progress">${steps.map((s, i) => `<li class="${i < at ? 'done' : i === at ? 'now' : ''}"><b>${i < at ? '✓' : i + 1}</b><span>${s}</span></li>`).join('')}</ol>`;
};

// ------------------------------------------------------------------ Open: choose method and pay
const MANUAL = ['momo_manual', 'bank_transfer'];


/** One button to the payment company's secure page; sending money yourself stays available below. */
function onlinePanel(v) {
  const retry = v.payment && ['failed', 'abandoned'].includes(v.payment.status) && !MANUAL.includes(v.payment.provider);
  // Any earlier Paystack attempt that did not go through, including one left waiting for a code or prompt.
  const tried = v.payment && v.payment.status !== 'success' && !MANUAL.includes(v.payment.provider);
  return `<section class="pay glass ps" aria-labelledby="pay-title">
    <header><p class="eyebrow">Secure payment</p><h1 id="pay-title">Pay securely</h1>
      <p class="lede-s">You'll pay on our secure payment page, then come straight back here for your booking confirmation and receipt.</p></header>
    ${retry ? `<p class="note note--error">${icon('alert')}<span>Your last payment did not go through and no money was taken. Try again, try another wallet on the payment page, or send Mobile Money directly below.</span></p>` : ''}
    ${(v.methods.notices || []).map((n) => {
      const t = (iso) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Accra' }).format(new Date(iso));
      const live = new Date(n.start) <= new Date();
      const net = { MTN: 'MTN MoMo', TELECEL: 'Telecel Cash', VODAFONE: 'Telecel Cash', AT: 'AT Money', AIRTEL: 'AT Money' }[n.network] || 'Mobile Money';
      const alt = net === 'Mobile Money' ? 'a card or bank' : `${['MTN MoMo', 'Telecel Cash', 'AT Money'].filter((w) => w !== net).join(' or ')}, a card or bank`;
      return `<p class="note note--warn">${icon('alert')}<span><b>${esc(net)} ${live ? 'is under maintenance' : `has maintenance from ${esc(t(n.start))} GMT`}${n.end ? ` until about ${esc(t(n.end))} GMT` : ''}.</b> ${live ? 'Payments on it may fail, so please use' : 'Pay before then, or use'} ${esc(alt)} on the payment page.</span></p>`;
    }).join('')}
    <div class="ps-box">
      <div class="ps-amount"><span>Total to pay</span><strong>${money(v.amount, true)}</strong><small>${esc(v.description || '')}</small></div>
      ${v.methods.card_provider === 'moolre' ? inAppMomo(v) : ''}
      ${v.methods.card_provider === 'moolre'
        ? `<details class="ps-secure"><summary>${icon('card')} Pay by card, or on our secure page instead</summary>
             <div id="pay-error" aria-live="assertive"></div>
             <button class="btn btn--lg btn--block ps-btn" type="button" id="card-pay">${icon('shield')} Pay ${money(v.amount, true)} on the secure page</button>
             <p class="ps-trust">${icon('shield')}<span>Pay with MTN MoMo, Telecel Cash, AT Money or a card on our secure payment page. We never see your PIN.</span></p>
           </details>`
        : `<div id="pay-error" aria-live="assertive"></div>
           <button class="btn btn--lg btn--block ps-btn" type="button" id="card-pay">${icon('shield')} Pay ${money(v.amount, true)} securely</button>
           <p class="ps-trust">${icon('shield')}<span>Pay by Mobile Money, card or bank on our secure payment page. We never see your card details or MoMo PIN. Your booking is confirmed automatically once the payment goes through.</span></p>`}
    </div>
    <details class="ps-help"${tried ? ' open' : ''}><summary>${icon('info')} Paying with Mobile Money? Read this</summary>
      <ol>
        <li>Choose your network and enter the MoMo number <b>registered on your phone</b>. Check the number carefully: the code is sent to it.</li>
        <li>If you're asked for a <b>one-time code</b>, it comes by SMS and can take <b>up to 2–3 minutes</b> when networks are busy. Keep the payment page open while you wait; do not press back.</li>
        <li>Then a prompt appears on your phone. Enter your MoMo PIN <b>within about a minute</b>.</li>
        <li><b>MTN: no prompt?</b> Dial <b>*170#</b> → <b>My Wallet</b> → <b>My Approvals</b>, and approve the payment there.</li>
        <li>Make sure the wallet has enough money for the amount and is within your daily limit.</li>
        <li>If you see <b>"Unable to perform transaction"</b>, try another wallet or network, or pay by card or bank.</li>
        <li><b>Code or prompt still not coming?</b> Send Mobile Money directly below instead. No code is needed, and we confirm your booking as soon as we see the money.</li>
      </ol></details>
    ${v.methods.momo || v.methods.bank ? `<details class="ps-other"${tried ? ' open' : ''}><summary>Code or prompt not coming? Send Mobile Money directly</summary>
      <div class="mcards" role="tablist" aria-label="Payment method">
        ${v.methods.momo ? `<button type="button" role="tab" class="mcard" data-method="momo" aria-selected="true"><span class="mcard__art"><img src="/assets/brand/pay/mtn-momo.webp" alt=""><img src="/assets/brand/pay/telecel-cash.webp" alt=""></span><span class="mcard__label">Send MoMo</span></button>` : ''}
        ${v.methods.bank ? `<button type="button" role="tab" class="mcard" data-method="bank" aria-selected="${v.methods.momo ? 'false' : 'true'}"><span class="mcard__art">${icon('building')}</span><span class="mcard__label">Bank transfer</span></button>` : ''}
      </div>
      <div id="method-body">${bodyFor(v.methods.momo ? 'momo' : 'bank', v)}</div></details>` : ''}
  </section>`;
}

function payPanel(v) {
  if (v.methods.card) return onlinePanel(v);
  const failed = v.payment?.status === 'failed' && MANUAL.includes(v.payment.provider);
  // Card payments go through the online gateway (Paystack), which is on hold: only direct transfers here.
  const first = v.methods.momo ? 'momo' : 'bank';
  const tab = (key, label, art, enabled) => `<button type="button" role="tab" class="mcard" data-method="${key}" aria-selected="${key === first}" ${enabled ? '' : 'disabled'}>
      <span class="mcard__art">${art}</span><span class="mcard__label">${label}</span>${enabled ? '' : '<span class="soon">Soon</span>'}</button>`;
  return `<section class="pay glass" aria-labelledby="pay-title">
    <header><p class="eyebrow">Secure payment</p><h1 id="pay-title">Complete your payment</h1>
      <p class="lede-s">Choose how you'd like to pay ${money(v.amount, true)}. Your booking is confirmed as soon as we verify it.</p></header>
    ${failed ? `<p class="note note--error">${icon('alert')}<span>We could not verify your last payment. Please check the details and try again, or contact us.</span></p>` : ''}
    <div class="mcards" role="tablist" aria-label="Payment method">
      ${tab('momo', 'Mobile Money', '<img src="/assets/brand/pay/mtn-momo.webp" alt=""><img src="/assets/brand/pay/telecel-cash.webp" alt=""><i>AT</i>', Boolean(v.methods.momo))}
      ${tab('bank', 'Bank transfer', icon('building'), true)}
    </div>
    <div id="method-body">${bodyFor(first, v)}</div>
  </section>`;
}

const bodyFor = (method, v) => (method === 'bank' ? bankBody(v) : method === 'card' ? cardBody(v) : momoBody(v));

const copyRow = (label, value, copy = value) => `<div class="copyrow"><div><span>${label}</span><strong>${esc(value)}</strong></div><button type="button" data-copy="${esc(copy)}">Copy</button></div>`;

const referenceBox = (v) => `<div class="refbox"><div><span>Payment reference</span><strong>${esc(v.booking.reference)}</strong>
  <small>Write this in the reference or note when you send the money, so we can match it to your booking.</small></div>
  <button type="button" data-copy="${esc(v.booking.reference)}">Copy</button></div>`;

function momoBody(v) {
  const m = v.methods.momo;
  if (!m) return '<p class="note">Mobile Money is not available right now. Please contact us to complete your booking.</p>';
  const list = m.wallets?.length ? m.wallets : [{ name: m.payee_name, number: m.payee_number, network: m.payee_network }];
  const logoFor = (n) => (/telecel/i.test(n) ? '/assets/brand/pay/telecel-cash.webp' : /mtn/i.test(n) ? '/assets/brand/pay/mtn-momo.webp' : null);
  // MTN first: most guests are on MTN.
  const sorted = [...list].sort((a, b) => Number(/mtn/i.test(b.network)) - Number(/mtn/i.test(a.network)));
  const wallet = (w) => `<div class="payee">
      <div class="payee__head">${logoFor(w.network) ? `<img src="${logoFor(w.network)}" alt="">` : ''}<div><span>${esc(w.network || 'Mobile Money')}</span><strong>${esc(w.name)}</strong></div></div>
      ${copyRow('Wallet number', localPhone(w.number), localPhone(w.number).replace(/\s/g, ''))}
    </div>`;
  return `<form id="pay-form" class="pay-form" data-method="momo" novalidate>
    <p class="step-h"><b>1</b>Send ${money(v.amount, true)} to ${sorted.length > 1 ? 'either of our Mobile Money wallets' : 'our Mobile Money wallet'}</p>
    ${sorted.length > 1 ? '<p class="lede-s">Send to the wallet on your own network: it is quicker and usually cheaper. Pay one wallet only.</p>' : ''}
    <div class="wallets">${sorted.map(wallet).join('')}</div>
    <div class="payee">${copyRow('Amount', money(v.amount, true), (v.amount / 100).toFixed(2))}</div>
    ${referenceBox(v)}
    <p class="lede-s">Use your MoMo app or USSD menu. MTN, Telecel and AT wallets can all send to ${sorted.length > 1 ? 'these numbers' : 'this number'}.</p>
    <p class="step-h"><b>2</b>Confirm the number you paid from</p>
    <fieldset class="nets"><legend class="visually-hidden">Network you paid from</legend>
      ${NETS.map((n) => `<label class="net"><input type="radio" name="network" value="${n.code}" required>${n.logo ? `<img src="${n.logo}" alt="">` : '<i>AT</i>'}${esc(n.name)}</label>`).join('')}
    </fieldset>
    <p class="field-error" data-error-for="network" hidden></p>
    <div class="field"><label for="sender">Mobile Money number you paid from</label><input class="input" id="sender" name="sender_number" type="tel" inputmode="tel" autocomplete="tel" placeholder="024 123 4567" required></div>
    <p class="note">${icon('shield')}<span>Enter your PIN <b>only on your own phone</b>. We will never ask for it.</span></p>
    <div id="pay-error" aria-live="assertive"></div>
    <button class="btn btn--lg btn--block" type="submit">I've sent ${money(v.amount, true)}</button>
    ${trustFoot()}
  </form>`;
}

function bankBody(v) {
  const b = v.methods.bank;
  if (!b) {
    return `<div class="pay-form" data-offline="bank">
    <div class="bank-hero"><span class="bank-ico">${icon('building')}</span><div><strong>Pay from any bank in Ghana</strong><span>Instant GhIPSS transfer from your banking app, internet banking or any branch.</span></div></div>
    <ol class="how"><li><b>1</b><span>Get our account details and your booking reference</span></li><li><b>2</b><span>Transfer ${money(v.amount, true)} from your bank</span></li><li><b>3</b><span>Confirm the account you paid from. We verify it and send your receipt</span></li></ol>
    <div id="pay-error" aria-live="assertive"></div>
    <button class="btn btn--lg btn--block" type="button" data-offline-go>Get bank details</button>
    ${trustFoot()}
  </div>`;
  }
  return `<form id="pay-form" class="pay-form" data-method="bank" novalidate>
    <p class="step-h"><b>1</b>Transfer ${money(v.amount, true)} to our bank account</p>
    <div class="payee">
      <div class="payee__head"><span class="bank-ico">${icon('building')}</span><div><span>${esc(b.bank_name)}</span><strong>${esc(b.account_name)}</strong></div></div>
      ${copyRow('Account number', b.account_number)}
      ${b.branch ? copyRow('Branch', b.branch) : ''}
      ${b.swift ? copyRow('SWIFT / sort code', b.swift) : ''}
      ${copyRow('Amount', money(v.amount, true), (v.amount / 100).toFixed(2))}
    </div>
    ${referenceBox(v)}
    <p class="lede-s">Pay from your banking app, internet banking or at any branch. GhIPSS instant transfers usually arrive within minutes.</p>
    <p class="step-h"><b>2</b>Confirm the account you paid from</p>
    <div class="form-row form-row--2">
      <div class="field"><label for="bank_name">Your bank</label><input class="input" id="bank_name" name="bank_name" autocomplete="off" placeholder="e.g. GCB Bank" required maxlength="80"></div>
      <div class="field"><label for="account_name">Name on the account</label><input class="input" id="account_name" name="account_name" autocomplete="name" placeholder="As it appears on the account" required maxlength="120"></div>
    </div>
    <div id="pay-error" aria-live="assertive"></div>
    <button class="btn btn--lg btn--block" type="submit">I've transferred ${money(v.amount, true)}</button>
    ${trustFoot()}
  </form>`;
}

function cardBody(v) {
  if (!v.methods.card) {
    return `<div class="pay-form" data-offline="card">
    <div class="cc" aria-hidden="true"><span class="cc__chip"></span><span class="cc__brand">Aurelia</span><span class="cc__num">•••• •••• •••• ••••</span><span class="cc__row"><span>Card holder</span><span>MM / YY</span></span><span class="cc__logos"><img src="/assets/brand/pay/card.webp" alt=""></span></div>
    <p class="lede-s">Pay ${money(v.amount, true)} with Visa or Mastercard on our payment provider's secure page. Card details never touch our servers.</p>
    <div id="pay-error" aria-live="assertive"></div>
    <button class="btn btn--lg btn--block" type="button" data-offline-go>Pay ${money(v.amount, true)} by card</button>
    <div class="foot"><span>Visa</span><span>Mastercard</span><span>${icon('shield')} 3-D Secure</span></div>
  </div>`;
  }
  return `<div class="pay-form">
    <p class="lede-s">You'll enter your card on our payment provider's secure page. Card details never touch our servers.</p>
    <div id="pay-error" aria-live="assertive"></div>
    <button class="btn btn--lg btn--block" type="button" id="card-pay">Pay ${money(v.amount, true)} by card</button>
    <div class="foot"><span>Visa</span><span>Mastercard</span><span>${icon('shield')} 3-D Secure</span></div>
  </div>`;
}

const trustFoot = () => `<div class="foot"><span>${icon('shield')} Verified by our team</span><span>${icon('receipt')} Receipt on screen and by email</span></div>`;

// In-app Mobile Money: the guest picks a network and enters their number here, and the USSD prompt is
// sent straight to their phone (no hosted page). Moolre may first ask for a one-time SMS code.
function inAppMomo(v) {
  return `<form id="momo-charge-form" class="pay-form momo-charge" novalidate>
    <p class="step-h"><b>1</b>Choose your mobile money network</p>
    <fieldset class="nets"><legend class="visually-hidden">Your mobile money network</legend>
      ${NETS.map((n) => `<label class="net"><input type="radio" name="network" value="${n.code}" required>${n.logo ? `<img src="${n.logo}" alt="">` : '<i>AT</i>'}${esc(n.name)}</label>`).join('')}
    </fieldset>
    <p class="field-error" data-error-for="network" hidden></p>
    <p class="step-h"><b>2</b>Enter your Mobile Money number</p>
    <div class="field"><input class="input" id="momo-number" name="number" type="tel" inputmode="tel" autocomplete="tel" placeholder="024 123 4567" required></div>
    <p class="field-error" data-error-for="number" hidden></p>
    <div class="field" id="momo-otp" hidden><label for="otp">One-time code (SMS)</label><input class="input" id="otp" name="otpcode" inputmode="numeric" autocomplete="one-time-code" placeholder="Enter the code sent to your phone"></div>
    <div id="momo-charge-error" aria-live="assertive"></div>
    <button class="btn btn--lg btn--block ps-btn" type="submit" id="momo-charge-btn">${icon('phone')} Send prompt to my phone</button>
    <p class="ps-trust">${icon('shield')}<span>You'll get a prompt on your phone to approve with your Mobile Money PIN — enter it <b>only on your own phone</b>. Your booking is confirmed automatically once you approve.</span></p>
  </form>`;
}

function promptSentPanel(v) {
  return `<section class="pay glass wait" aria-labelledby="co-prompt">
    <div class="ring-phone"><span>${icon('phone')}</span></div>
    <div><p class="eyebrow">Check your phone</p>
      <h1 id="co-prompt" style="margin-top:.25rem">Approve the payment on your phone</h1>
      <p class="lede-s" style="margin-top:.35rem">We've sent a Mobile Money prompt for ${money(v.amount, true)} to your phone — enter your PIN to approve it. No prompt after a few seconds? On MTN dial <b>*170#</b> → My Wallet → My Approvals. Keep this page open; it confirms your booking by itself.</p></div>
    <ol class="track">
      <li class="done"><b>✓</b>Reservation held</li>
      <li class="done"><b>✓</b>Prompt sent to your phone</li>
      <li class="now"><b>3</b>Waiting for your approval…</li>
      <li><b>4</b>Booking confirmed, receipt issued</li>
    </ol>
    <div id="co-confirm-fallback" aria-live="polite"></div>
  </section>`;
}

function bindMomoCharge(v) {
  const form = $('#momo-charge-form');
  if (!form) return;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    form.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
    form.querySelectorAll('.field-error').forEach((x) => { x.hidden = true; x.textContent = ''; });
    const errBox = $('#momo-charge-error');
    errBox.innerHTML = '';
    const network = form.querySelector('[name="network"]:checked')?.value;
    const number = form.number?.value?.trim();
    const otpcode = form.otpcode?.value?.trim();
    withLoading($('#momo-charge-btn'), async () => {
      try {
        const res = await api.post(`/payments/sessions/${encodeURIComponent(v.reference)}/charge`, { network, number, otpcode: otpcode || undefined });
        if (res.status === 'otp_required') {
          const otp = $('#momo-otp');
          if (otp) otp.hidden = false;
          $('#otp')?.focus();
          $('#momo-charge-btn').innerHTML = `${icon('check')} Confirm code & pay`;
          errBox.innerHTML = `<p class="note">${icon('info')}<span>${esc(res.message || 'Enter the one-time code sent to your phone by SMS, then tap Confirm.')}</span></p>`;
          return;
        }
        if (res.status === 'prompt_sent') {
          root.innerHTML = `${stepsHtml('submitted')}<div class="co-grid">${bill(v)}${promptSentPanel(v)}</div>`;
          const left = root.querySelector('[data-left]');
          if (left) countdown(left, v.expires_at);
          startConfirming();
          window.scrollTo({ top: 0 });
        }
      } catch (err) {
        if (err.details) {
          for (const [k, msg] of Object.entries(err.details)) {
            form.querySelector(`[name="${k}"]`)?.setAttribute('aria-invalid', 'true');
            const el = form.querySelector(`[data-error-for="${k}"]`);
            if (el) { el.textContent = msg; el.hidden = false; }
          }
        }
        errBox.innerHTML = `<p class="note note--error">${icon('alert')}<span>${esc(err.message)}</span></p>`;
      }
    });
  });
}

function bindOpen(v) {
  $('.mcards')?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-method]');
    if (!b || b.disabled) return;
    document.querySelectorAll('[data-method].mcard').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    $('#method-body').innerHTML = bodyFor(b.dataset.method, v);
    bindForms(v);
  });
  bindMomoCharge(v);
  bindForms(v);
}

function showErrors(form, err) {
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

// Bank transfer and card show as normal options; until they are connected, trying one explains that the
// method is being fixed and offers Mobile Money, which works now.
function bindOffline() {
  const box = document.querySelector('[data-offline]');
  const go = box?.querySelector('[data-offline-go]');
  if (!go) return;
  go.addEventListener('click', () => withLoading(go, async () => {
    await new Promise((r) => setTimeout(r, 700));
    const label = box.dataset.offline === 'card' ? 'Card payments' : 'Bank transfers';
    box.querySelector('#pay-error').innerHTML = `<div class="fixing" role="alert">
      <span class="fixing__ico">${icon('settings')}</span>
      <div><strong>Currently under technical fix</strong><p>${label} are temporarily unavailable while we complete a technical update. Your dates are still held. Please pay by Mobile Money and your booking is confirmed just as quickly.</p>
      <button class="btn btn--sm" type="button" data-use-momo>Pay with Mobile Money</button></div></div>`;
    box.querySelector('[data-use-momo]').addEventListener('click', () => document.querySelector('.mcard[data-method="momo"]')?.click());
  }));
}

function bindForms(v) {
  bindOffline();
  $('#card-pay')?.addEventListener('click', (e) => withLoading(e.currentTarget, async () => {
    try {
      const res = await api.post(`/payments/sessions/${encodeURIComponent(v.reference)}/card`);
      const target = safeUrl(res.authorization_url);
      if (!target) throw new Error('The payment provider returned an invalid address.');
      document.body.insertAdjacentHTML('beforeend', `<div class="ps-leaving" role="status"><img src="/assets/brand/logo-160.webp" alt="" height="40"><span class="spinner"></span><p>Opening the secure payment page…</p><small>Never share your MoMo PIN or card PIN with anyone.</small></div>`);
      location.href = target;
      await new Promise(() => {});
    } catch (err) { $('#pay-error').innerHTML = `<p class="note note--error">${icon('alert')}<span>${esc(err.message)}</span></p>`; }
  }));
  const form = $('#pay-form');
  if (!form) return;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    form.querySelectorAll('.field-error').forEach((x) => { x.hidden = true; x.textContent = ''; });
    form.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
    const data = { ...Object.fromEntries(new FormData(form)), method: form.dataset.method };
    withLoading(form.querySelector('[type="submit"]'), async () => {
      try {
        view = await api.post(`/payments/sessions/${encodeURIComponent(v.reference)}/transfer`, data);
        render();
        window.scrollTo({ top: 0 });
      } catch (err) { showErrors(form, err); }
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
  const bank = p.provider === 'bank_transfer';
  const from = bank ? `Bank transfer · ${esc(p.network || '')}` : `${esc(netName(p.network))} · ${esc(p.sender || '')}`;
  return `<section class="pay glass wait" aria-labelledby="wait-title">
    <div class="ring-phone"><span>${icon(bank ? 'building' : 'phone')}</span></div>
    <div><p class="eyebrow">${from}</p>
      <h1 id="wait-title" style="margin-top:.25rem">We're verifying your payment</h1>
      <p class="lede-s" style="margin-top:.35rem">We're checking our ${bank ? 'account' : 'wallet'} for ${money(v.amount, true)} with reference <b style="color:#fff">${esc(v.booking.reference)}</b>. Your dates stay held meanwhile, and this page updates by itself.</p></div>
    <ol class="track">
      <li class="done"><b>✓</b>Reservation held</li>
      <li class="done"><b>✓</b>Payment details received</li>
      <li class="now"><b>3</b>Verifying in our ${bank ? 'account' : 'wallet'}…</li>
      <li><b>4</b>Booking confirmed, documents issued</li>
    </ol>
    <a class="btn btn--outline btn--sm" href="/bookings">View in Bookings</a>
  </section>`;
}

// ------------------------------------------------------------------ Paid: booking confirmation + receipt
function paidView(v) {
  const p = v.payment || {};
  const b = v.booking;
  const common = { bookingReference: b.reference, guestName: b.guest_name, guests: b.guests, property: v.property, checkIn: b.check_in, checkOut: b.check_out, nights: b.nights };
  return `<div class="ok-head"><div class="ok-ring">${icon('check')}</div><p class="eyebrow">Payment verified</p><h1>You're booked.</h1><p>Your booking confirmation and payment receipt are below.</p></div>
  <div class="doc-tabs" role="tablist" aria-label="Documents">
    <button type="button" role="tab" aria-selected="true" data-doc="booking">Booking confirmation</button>
    <button type="button" role="tab" aria-selected="false" data-doc="receipt">Payment receipt</button>
  </div>
  <section class="doc-block" data-doc-panel="booking">
    ${bookingConfirmationHtml({ ...common, confirmedAt: b.confirmed_at, stay: v.stay })}
    ${receiptActions('<a class="btn btn--outline" href="/bookings">Manage booking</a>')}
  </section>
  <section class="doc-block" data-doc-panel="receipt" hidden>
    ${receiptHtml({
      ...common, status: 'paid', receiptNumber: p.receipt_number, issuedAt: b.created_at, total: p.amount || v.amount,
      paid: p.amount || v.amount, breakdown: b.price_breakdown,
      payment: { network: p.network, sender: p.sender, verifiedAt: p.verified_at, provider: p.provider, channel: p.channel },
    })}
    ${receiptActions('<a class="btn btn--outline" href="/bookings">Manage booking</a>')}
  </section>`;
}

function closed(v) {
  return `<section class="pay glass"><header><p class="eyebrow">Payment</p><h1>${v.status === 'cancelled' ? 'This booking was cancelled' : 'This payment link has expired'}</h1></header>
    <p class="lede-s">The reservation was released because payment was not completed in time. You can reserve again in a minute.</p>
    <a class="btn btn--lg btn--block" href="/properties/${esc(v.property.slug)}">Reserve again</a></section>`;
}

// ------------------------------------------------------------------ Returning from the online gateway
// After paying on the provider's page, the guest comes back here with the online payment still "pending"
// (the booking is confirmed by a webhook or by re-verifying). We detect that, show a "confirming" screen
// and poll the server (which re-checks with the gateway) until the booking is paid — so the page never
// sits frozen on the payment step.
const ONLINE_PENDING = ['initialized', 'pending', 'processing'];
const isManual = (prov) => ['momo_manual', 'bank_transfer', 'cash', 'card_terminal'].includes(prov);
const isOnlinePending = (v) => Boolean(v.payment && !isManual(v.payment.provider) && ONLINE_PENDING.includes(v.payment.status));
let forcePay = false; // set when the guest asks to pay again, so we show the pay panel instead of confirming

function confirmingPanel(v) {
  return `<section class="pay glass wait" aria-labelledby="co-confirm">
    <div class="ring-phone"><span>${icon('shield')}</span></div>
    <div><p class="eyebrow">Secure payment</p>
      <h1 id="co-confirm" style="margin-top:.25rem">Confirming your payment…</h1>
      <p class="lede-s" style="margin-top:.35rem">We're checking your payment of ${money(v.amount, true)} with the provider. This can take a few moments after you approve on your phone. Please keep this page open — it updates by itself.</p></div>
    <ol class="track">
      <li class="done"><b>✓</b>Reservation held</li>
      <li class="done"><b>✓</b>Payment started</li>
      <li class="now"><b>3</b>Confirming with the provider…</li>
      <li><b>4</b>Booking confirmed, receipt issued</li>
    </ol>
    <div id="co-confirm-fallback" aria-live="polite"></div>
  </section>`;
}

function startConfirming() {
  clearInterval(poll);
  let tries = 0;
  const MAX = 24; // ~2 minutes at 5s
  const tick = async () => {
    tries += 1;
    let next;
    try {
      next = await api.post(`/payments/sessions/${encodeURIComponent(reference)}/refresh`);
    } catch { if (tries >= MAX) clearInterval(poll); return; }
    if (next.status === 'paid') { clearInterval(poll); view = next; render(); window.scrollTo({ top: 0 }); return; }
    if (next.payment && ['failed', 'abandoned'].includes(next.payment.status)) { clearInterval(poll); forcePay = true; view = next; render(); return; }
    if (tries >= MAX) {
      clearInterval(poll);
      const fb = $('#co-confirm-fallback');
      if (fb) {
        fb.innerHTML = `<p class="note" style="margin-top:1rem">${icon('info')}<span>Still confirming. If you completed the payment, your booking will be confirmed automatically — you can check it anytime under <a class="link" href="/bookings">Bookings</a>. If you didn't finish, <button type="button" data-retry-pay style="background:none;border:0;padding:0;color:inherit;font:inherit;text-decoration:underline;cursor:pointer">try payment again</button>.</span></p>`;
        fb.querySelector('[data-retry-pay]')?.addEventListener('click', () => { forcePay = true; render(); });
      }
    }
  };
  tick();
  poll = setInterval(tick, 5000);
}

// ------------------------------------------------------------------ Render + live status
function render() {
  clearInterval(poll);
  const v = view;
  root.onclick = onCopy;
  if (v.status === 'paid') {
    document.querySelector('.co').classList.add('co--single');
    root.innerHTML = `${stepsHtml('paid')}${paidView(v)}`;
    root.querySelector('.doc-tabs').addEventListener('click', (e) => {
      const t = e.target.closest('[data-doc]');
      if (!t) return;
      root.querySelectorAll('[data-doc]').forEach((x) => x.setAttribute('aria-selected', String(x === t)));
      root.querySelectorAll('[data-doc-panel]').forEach((x) => { x.hidden = x.dataset.docPanel !== t.dataset.doc; });
    });
    root.querySelectorAll('[data-print-receipt]').forEach((btn) => btn.addEventListener('click', () => printReceipt(btn)));
    return;
  }
  document.querySelector('.co').classList.remove('co--single');
  // Returned from the gateway with an online payment still pending: confirm it and advance automatically.
  if (v.status === 'open' && isOnlinePending(v) && !forcePay) {
    root.innerHTML = `${stepsHtml('submitted')}<div class="co-grid">${bill(v)}${confirmingPanel(v)}</div>`;
    const left = root.querySelector('[data-left]');
    if (left) countdown(left, v.expires_at);
    startConfirming();
    return;
  }
  const panel = v.status === 'open' ? payPanel(v) : v.status === 'submitted' ? waitPanel(v) : closed(v);
  root.innerHTML = `${stepsHtml(v.status)}<div class="co-grid">${bill(v)}${panel}</div>`;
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
