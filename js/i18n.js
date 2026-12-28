const T = {
  en: { title: 'Toy Dam', load: 'Filling the pond', load2: 'Slow only the first time', hint: 'Poke the wall', hint2: 'You can move the houses first', again: 'Again', slow: 'Slow motion', level: 'Water level', lang: 'Русский',
    nogpu: 'This toy needs WebGPU', nogpu2: 'Your browser does not have it switched on. It works in a recent Chrome or Edge, and in Safari 26 or newer on Mac and iPhone.', broke: 'The game did not start', lost: 'The graphics card dropped out', lost2: 'Usually a reload is enough.', reload: 'Reload' },
  ru: { title: 'Игрушечная плотина', load: 'Набираю воду', load2: 'Долго только в первый раз', hint: 'Ткни в стену', hint2: 'Домики можно передвинуть', again: 'Заново', slow: 'Замедлить', level: 'Уровень воды', lang: 'English',
    nogpu: 'Этой игрушке нужен WebGPU', nogpu2: 'В этом браузере он не включён. Игра работает в свежих Chrome и Edge, а на Маке и айфоне в Safari 26 и новее.', broke: 'Игра не запустилась', lost: 'Видеокарта отключилась', lost2: 'Обычно хватает перезагрузить страницу.', reload: 'Перезагрузить' } };
let saved = null; try { saved = localStorage.getItem('toy-dam-lang'); } catch {}
export let lang = saved || ((navigator.languages?.[0] || navigator.language || 'en').toLowerCase().match(/^(ru|be|uk|kk)/) ? 'ru' : 'en');
export const t = k => T[lang][k];
export function apply() { document.documentElement.lang = lang; document.title = t('title'); for (const e of document.querySelectorAll('[data-t]')) e.textContent = t(e.dataset.t); for (const e of document.querySelectorAll('[data-a]')) { e.setAttribute('aria-label', t(e.dataset.a)); e.title = t(e.dataset.a); } }
export function toggle() { lang = lang === 'ru' ? 'en' : 'ru'; try { localStorage.setItem('toy-dam-lang', lang); } catch {} apply(); }
