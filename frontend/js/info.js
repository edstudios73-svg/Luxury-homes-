// Legal pages and the 404 page. Policy numbers come from the editable booking settings.
import { getSettings, initPage } from './app.js';

initPage();

getSettings().then((s) => {
  document.querySelectorAll('[data-setting]').forEach((el) => {
    const v = s[el.dataset.setting];
    if (v === undefined || v === null || v === '') return;
    const min = Number(v);
    el.textContent = el.dataset.format === 'duration'
      ? (min % 60 === 0 && min >= 120 ? `${min / 60} hours` : min === 60 ? '1 hour' : `${min} minutes`)
      : v;
  });
});
