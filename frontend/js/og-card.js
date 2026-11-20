// Draws a residence's 1200×630 link-preview card in the browser (same design as the hand-made cards):
// cover photo, dark shade, Aurelia logo, category · city, name in Bodoni, location, price per night and
// Book instantly / bedrooms / baths / sleeps chips. Returns a JPEG blob ready to upload.

const W = 1200;
const H = 630;
const LEFT = 72;
const SINGULAR = { luxury_apartment: 'Luxury apartment', serviced_apartment: 'Serviced apartment', modern_house: 'Modern house', luxury_home: 'Luxury home' };

const loadImage = (src) => new Promise((resolve, reject) => {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.decoding = 'async';
  img.onload = () => resolve(img);
  img.onerror = () => reject(new Error('The cover photo could not be loaded.'));
  img.src = src;
});

/** Cover photo: a File/Blob (just chosen) or a URL (already uploaded). */
async function coverSource(cover) {
  if (cover instanceof Blob) return await createImageBitmap(cover);
  return await loadImage(cover);
}

function drawCover(ctx, img) {
  const iw = img.width;
  const ih = img.height;
  const s = Math.max(W / iw, H / ih);
  const w = iw * s;
  const h = ih * s;
  ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Splits the name into lines that fit, shrinking the type if it needs more than two lines. */
function fitTitle(ctx, text) {
  for (const size of [84, 74, 64, 56]) {
    ctx.font = `400 ${size}px "Bodoni Moda", Georgia, serif`;
    const words = text.split(/\s+/);
    const lines = [];
    let line = '';
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (ctx.measureText(next).width > 640 && line) { lines.push(line); line = w; } else line = next;
    }
    if (line) lines.push(line);
    if (lines.length <= 2 || size === 56) return { size, lines: lines.slice(0, 3) };
  }
  return { size: 56, lines: [text] };
}

const plural = (n, w) => `${n} ${w}${Number(n) === 1 ? '' : 's'}`;

export async function renderOgCard(p, cover) {
  await Promise.all([
    document.fonts.load('400 84px "Bodoni Moda"'),
    document.fonts.load('800 44px "Manrope"'),
    document.fonts.load('600 17px "Manrope"'),
  ]).catch(() => {});
  const [img, logo] = await Promise.all([coverSource(cover), loadImage('/assets/brand/logo.png').catch(() => null)]);
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#050505';
  ctx.fillRect(0, 0, W, H);
  drawCover(ctx, img);

  // Shade: strong on the left for the text, light on the right so the room shows.
  let g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0, 'rgba(5,5,5,.94)'); g.addColorStop(0.4, 'rgba(5,5,5,.78)'); g.addColorStop(0.75, 'rgba(5,5,5,.15)'); g.addColorStop(1, 'rgba(5,5,5,.05)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  g = ctx.createLinearGradient(0, H, 0, H * 0.6);
  g.addColorStop(0, 'rgba(5,5,5,.6)'); g.addColorStop(1, 'rgba(5,5,5,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

  if (logo) ctx.drawImage(logo, LEFT, 60, (58 * logo.width) / logo.height, 58);

  // Bottom block: price, then chips (bottom edge 60 px from the card's bottom)
  const chipsY = H - 60 - 40;
  const priceY = chipsY - 18 - 6;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 44px "Manrope", sans-serif';
  if ('letterSpacing' in ctx) ctx.letterSpacing = '-0.9px';
  const price = `GHS ${(Number(p.nightly_rate) / 100).toLocaleString('en-GB', { maximumFractionDigits: 0 })}`;
  ctx.fillText(price, LEFT, priceY);
  const pw = ctx.measureText(price).width;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  ctx.font = '400 20px "Manrope", sans-serif';
  ctx.fillStyle = '#a1a1aa';
  ctx.fillText('per night', LEFT + pw + 12, priceY);

  const chips = [['Book instantly', true], [plural(p.bedrooms, 'bedroom'), false], [plural(p.bathrooms, 'bath'), false], [`Sleeps ${p.max_guests}`, false]];
  ctx.font = '600 17px "Manrope", sans-serif';
  let x = LEFT;
  for (const [label, solid] of chips) {
    const w = ctx.measureText(label).width + 36;
    roundRect(ctx, x, chipsY, w, 40, 20);
    if (solid) { ctx.fillStyle = '#ffffff'; ctx.fill(); } else {
      ctx.fillStyle = 'rgba(255,255,255,.1)'; ctx.fill();
      ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(255,255,255,.24)'; ctx.stroke();
    }
    ctx.fillStyle = solid ? '#050505' : '#f5f5f5';
    ctx.fillText(label, x + 18, chipsY + 26);
    x += w + 10;
  }

  // Middle block: eyebrow, name, location, centred between the logo and the price
  const { size, lines } = fitTitle(ctx, p.name);
  const lineH = size * 0.96;
  const blockH = 20 + 14 + lines.length * lineH + 14 + 30;
  const top = 118;
  const bottom = priceY - 50;
  let y = top + Math.max(0, (bottom - top - blockH) / 2);
  ctx.font = '700 15px "Manrope", sans-serif';
  if ('letterSpacing' in ctx) ctx.letterSpacing = '3.6px';
  ctx.fillStyle = '#c9b38a';
  const place = p.city === 'Accra' ? 'Accra' : p.area;
  ctx.fillText(`${SINGULAR[p.category] || 'Residence'} · ${place}`.toUpperCase(), LEFT, y + 15);
  y += 20 + 14;
  ctx.font = `400 ${size}px "Bodoni Moda", Georgia, serif`;
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${(-0.02 * size).toFixed(1)}px`;
  ctx.fillStyle = '#ffffff';
  for (const l of lines) { y += lineH; ctx.fillText(l, LEFT, y - size * 0.18); }
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  y += 14;
  ctx.font = '400 24px "Manrope", sans-serif';
  ctx.fillStyle = 'rgba(245,245,245,.85)';
  ctx.fillText(`${p.area}, ${p.city}`, LEFT, y + 24);

  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.88));
  if (!blob) throw new Error('The preview card could not be drawn.');
  return new File([blob], 'link-preview.jpg', { type: 'image/jpeg' });
}
