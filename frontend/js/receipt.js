// The guest receipt, shown the moment a stay is reserved ("Pending payment") and again once the
// payment is verified ("Paid"). Printing it (Download PDF → Save as PDF) prints only the receipt.
import { dateRangeLabel, esc, formatDateTime, icon, money, plural } from './utils.js';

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
  const method = paid
    ? (d.payment?.provider === 'momo_manual' ? `${esc(NETWORKS[d.payment.network] || 'Mobile Money')} · ${esc(d.payment.sender || '')}` : 'Card')
    : 'Mobile Money · awaiting payment';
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
      ${paid && d.payment?.transactionId ? `<dt>Transaction ref</dt><dd>${esc(d.payment.transactionId)}</dd>` : ''}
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

/** Prints only the receipt (the browser offers "Save as PDF"). */
export function printReceipt() {
  document.body.classList.add('printing-receipt');
  const done = () => { document.body.classList.remove('printing-receipt'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
  setTimeout(done, 1500);
}

export const receiptActions = (extra = '') => `<div class="rc-actions"><button class="btn" type="button" data-print-receipt>${icon('download')} Download PDF</button>${extra}</div>`;
