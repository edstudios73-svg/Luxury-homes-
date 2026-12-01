// Guest documents:
//  - the receipt, shown the moment a stay is reserved ("Pending payment") and again once the payment
//    is verified ("Paid");
//  - the booking confirmation, a separate document issued once the stay is paid: guest, residence,
//    location, check-in and check-out.
// "Download PDF" prints only the chosen document (the browser offers "Save as PDF").
import { dateRangeLabel, esc, formatDateTime, formatWeekday, icon, money, plural } from './utils.js';

const NETWORKS = { mtn: 'MTN MoMo', telecel: 'Telecel Cash', at: 'AT Money' };
export const propertyRef = (id) => `AUR-${String(id ?? 0).padStart(3, '0')}`;

/**
 * data: { status: 'pending' | 'paid', receiptNumber, bookingReference, issuedAt, guestName, guests,
 *         property: { name, area, city, id }, checkIn, checkOut, nights, total, paid, breakdown,
 *         payment: { network, sender, transactionId, verifiedAt, provider } }
 */
export function receiptHtml(d) {
  const paid = d.status === 'paid';
  const outstanding = Math.max(0, d.total - (paid ? d.total : d.paid || 0));
  const q = d.breakdown;
  const method = !paid ? 'Awaiting payment'
    : d.payment?.provider === 'momo_manual' ? `${esc(NETWORKS[d.payment.network] || 'Mobile Money')} · ${esc(d.payment.sender || '')}`
      : d.payment?.provider === 'bank_transfer' ? `Bank transfer${d.payment.network && d.payment.network !== 'Bank transfer' ? ` · ${esc(d.payment.network)}` : ''}`
        : d.payment?.provider === 'cash' ? 'Cash'
          : d.payment?.provider === 'moolre' ? `Moolre · ${esc(NETWORKS[String(d.payment.network || '').toLowerCase()] || 'Mobile Money')}`
          : d.payment?.provider === 'paystack' || d.payment?.provider === 'dev-sandbox'
            ? `Online · ${({ mobile_money: 'Mobile Money', card: 'Card', bank: 'Bank', bank_transfer: 'Bank transfer', ussd: 'USSD' })[d.payment.channel] || 'Online'}`
            : 'Card';
  return `<article class="rc ${paid ? 'rc--paid' : 'rc--pending'}" aria-label="${paid ? 'Payment receipt' : 'Booking receipt'}">
    <div class="rc-head">
      <div><img src="/assets/brand/logo-dark-160.png" alt="Aurelia Residence" width="378" height="160"><p class="muted2">Aurelia Residence · Accra, Ghana</p></div>
      <div class="rc-title"><h2>${paid ? 'Receipt' : 'Booking receipt'}</h2><p class="muted2">${esc(paid ? d.receiptNumber || '' : `No. ${d.bookingReference}`)}</p><p class="muted2">Issued ${esc(formatDateTime(paid ? d.payment?.verifiedAt || d.issuedAt : d.issuedAt))}</p></div>
    </div>
    <dl class="rc-kv">
      <dt>Customer</dt><dd>${esc(d.guestName)}</dd>
      <dt>Property</dt><dd>${esc(d.property.name)} · ${propertyRef(d.property.id)}</dd>
      <dt>Location</dt><dd>${esc(d.property.area)}, ${esc(d.property.city)}</dd>
      <dt>Stay</dt><dd>${dateRangeLabel(d.checkIn, d.checkOut)} · ${plural(d.nights, 'night')}</dd>
      <dt>Guests</dt><dd>${plural(d.guests, 'guest')}</dd>
      <dt>Booking ref</dt><dd>${esc(d.bookingReference)}</dd>
      <dt>Payment</dt><dd>${method}</dd>
    </dl>
    ${q ? `<div class="rc-lines">
      <div><span>${esc(q.basis_label)}</span><span>${money(q.subtotal, true)}</span></div>
      ${(q.fees || []).map((f) => `<div><span>${esc(f.label)}</span><span>${money(f.amount, true)}</span></div>`).join('')}
      <div><span>Paid</span><span>${money(paid ? d.total : d.paid || 0, true)}</span></div>
      <div class="rc-due"><span>Outstanding</span><span>${money(outstanding, true)}</span></div>
    </div>` : ''}
    <div class="rc-total">
      <div><p class="muted2">${paid ? 'Amount paid' : 'Amount due'}</p><strong>${money(paid ? d.total : outstanding, true)}</strong></div>
      <span class="rc-stamp">${paid ? 'Paid' : 'Pending payment'}</span>
    </div>
    <p class="rc-note">${paid
      ? 'Thank you. Your stay is confirmed. Present your booking reference at check-in.'
      : 'This receipt records your reservation. Your stay is confirmed once your payment is verified.'}</p>
  </article>`;
}

const day = (iso) => {
  const x = new Date(`${iso}T00:00:00`);
  return { d: x.toLocaleDateString('en-GB', { day: '2-digit' }), m: x.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) };
};

/**
 * Booking confirmation (separate from the payment receipt).
 * data: { bookingReference, confirmedAt, guestName, guests, nights, checkIn, checkOut,
 *         property: { name, area, city, id }, stay: { address, check_in_time, check_out_time } }
 */
export function bookingConfirmationHtml(d) {
  const a = day(d.checkIn);
  const b = day(d.checkOut);
  return `<article class="rc rc--booking" aria-label="Booking confirmation">
    <div class="rc-head">
      <div><img src="/assets/brand/logo-dark-160.png" alt="Aurelia Residence" width="378" height="160"><p class="muted2">Aurelia Residence · Accra, Ghana</p></div>
      <div class="rc-title"><h2>Booking confirmation</h2><p class="muted2">No. ${esc(d.bookingReference)}</p>${d.confirmedAt ? `<p class="muted2">Confirmed ${esc(formatDateTime(d.confirmedAt))}</p>` : ''}</div>
    </div>
    <div class="bc-guest"><span class="muted2">Guest</span><strong>${esc(d.guestName)}</strong></div>
    <div class="bc-dates">
      <div><span>Check-in</span><strong>${a.d}</strong><em>${a.m}</em><small>${esc(formatWeekday(d.checkIn))}${d.stay?.check_in_time ? ` · from ${esc(d.stay.check_in_time)}` : ''}</small></div>
      <div class="bc-nights">${plural(d.nights, 'night')}</div>
      <div><span>Check-out</span><strong>${b.d}</strong><em>${b.m}</em><small>${esc(formatWeekday(d.checkOut))}${d.stay?.check_out_time ? ` · by ${esc(d.stay.check_out_time)}` : ''}</small></div>
    </div>
    <dl class="rc-kv">
      <dt>Residence</dt><dd>${esc(d.property.name)} · ${propertyRef(d.property.id)}</dd>
      <dt>Location</dt><dd>${esc(d.property.area)}, ${esc(d.property.city)}</dd>
      ${d.stay?.address ? `<dt>Address</dt><dd>${esc(d.stay.address)}</dd>` : ''}
      <dt>Guests</dt><dd>${plural(d.guests, 'guest')}</dd>
      <dt>Booking ref</dt><dd>${esc(d.bookingReference)}</dd>
    </dl>
    <div class="rc-total"><div><p class="muted2">Status</p><strong class="bc-status">Confirmed</strong></div><span class="rc-stamp">Confirmed</span></div>
    <p class="rc-note">Please show this confirmation and a valid ID at check-in. We look forward to welcoming you.</p>
  </article>`;
}

/** Prints only the given document (or every receipt on the page). */
export function printReceipt(el) {
  const doc = el?.closest?.('.doc-block')?.querySelector('.rc') || null;
  document.querySelectorAll('.rc--print').forEach((x) => x.classList.remove('rc--print'));
  doc?.classList.add('rc--print');
  document.body.classList.add('printing-receipt');
  if (doc) document.body.classList.add('printing-one');
  const done = () => {
    document.body.classList.remove('printing-receipt', 'printing-one');
    doc?.classList.remove('rc--print');
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  window.print();
  setTimeout(done, 1500);
}

export const receiptActions = (extra = '') => `<div class="rc-actions"><button class="btn" type="button" data-print-receipt>${icon('download')} Download PDF</button>${extra}</div>`;
