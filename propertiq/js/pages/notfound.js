// 404: a short message and the way back.
import { $, icon, renderShell } from '../core.js';

renderShell();
$('#main').innerHTML = `<h1>This page isn't here</h1><p class="lede">The link may be old, or the property may have been taken down.</p>
  <div class="pq-row"><a class="btn" href="/homes">${icon('home')} See all properties</a><a class="btn btn--outline" href="/map">${icon('compass')} Open the map</a></div>`;
