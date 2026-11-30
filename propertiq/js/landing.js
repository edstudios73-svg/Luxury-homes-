import { PROPERTIES } from './data.js';

// Landing page: the "slide to explore" control (the same as Aurelia Residence).
// The slider is a normal link, so a tap, a click or Enter opens the residences; dragging the
// house knob to the end does the same with a little more ceremony.
const slide = document.getElementById('explore');
const knob = slide.querySelector('.slide__knob');
let startX = 0;
let max = 0;
let x = 0;
let dragging = false;
let moved = false;

function set(px) {
  x = Math.max(0, Math.min(max, px));
  slide.style.setProperty('--drag', `${x}px`);
  slide.style.setProperty('--fade', String(max ? 1 - (x / max) * 1.4 : 1));
}

slide.addEventListener('dragstart', (e) => e.preventDefault());
knob.addEventListener('pointerdown', (e) => {
  e.preventDefault(); // no text selection or native link drag
  dragging = true;
  moved = false;
  startX = e.clientX - x;
  max = slide.clientWidth - knob.offsetWidth - 10;
  slide.classList.add('is-dragging');
  knob.setPointerCapture(e.pointerId);
});
knob.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  if (Math.abs(e.clientX - startX - x) > 2) moved = true;
  set(e.clientX - startX);
});
function release() {
  if (!dragging) return;
  dragging = false;
  slide.classList.remove('is-dragging');
  if (x > max * 0.78) {
    set(max);
    slide.classList.add('is-done');
    setTimeout(() => { location.href = slide.href; }, 160);
  } else {
    set(0);
  }
}
knob.addEventListener('pointerup', release);
knob.addEventListener('pointercancel', release);
// A drag that did not reach the end should not also count as a click.
slide.addEventListener('click', (e) => { if (moved && !slide.classList.contains('is-done')) e.preventDefault(); moved = false; });

// Coming back with the browser's back button: reset the knob.
window.addEventListener('pageshow', () => { slide.classList.remove('is-done'); set(0); });

// The number of properties on the site.
const count = document.querySelector('[data-count-all]');
if (count) count.textContent = PROPERTIES.length;
