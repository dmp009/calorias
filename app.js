import {
  MEALS, STORAGE_KEY, parseNum, localDate, addDays, target, totals, trend, advice, validState, load, save,
  searchFoods, fromOFF, CLAUDE_PROMPT, parseClaude, GEMINI_MODELS, geminiBody, parseGemini, geminiError, withFallback, geminiClassicBody, geminiReason, VERSION,
  pickItem, hasMilk, forecast, mealBudget, pickIdeas, coverFor, monthDays, planWeek, planIdea, swapMeal, shoppingList, pendingMeals,
  labelNames, withLabels, planMeal, editPlan, matchFoods, chatPrompt, chatBody, chatClassicBody, parseChat,
  plain, allFoods, makeFood, oddFood, labelBody, labelClassicBody, parseLabel,
  recentItems, lastMeal, MEASURES, measureTrend,
} from './core.js';
import { FOODS } from './foods.js';
import { IDEAS, SHOP } from './ideas.js';
import { getPhoto, putPhoto, deletePhoto, makePhoto } from './photos.js';

const EXPORT_KEY = 'calorias.exported';
const GEMINI_KEY = 'calorias.gemini';   // aparte del estado: así nunca entra en las copias
const SHOP_KEY = 'calorias.compra';   // lo marcado en la lista de compra, también aparte
const SKIP_KEY = 'calorias.avisos';   // comidas que hoy no se van a registrar: { date, meals }
const DAYS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
// `less` y `more` acompañan a la sugerencia de comer menos o más.
const GOAL_TEXT = {
  perder: { name: 'Perder grasa', pace: 'Ritmo recomendado al bajar de peso: entre 0,5 y 1 % por semana.',
    less: 'El peso está bajando más despacio de lo previsto.', more: 'El peso está bajando muy rápido.' },
  recomponer: { name: 'Perder grasa y ganar músculo', pace: 'Es normal que el peso cambie poco: fíjate también en tus medidas.',
    less: 'El peso está subiendo más de lo previsto.', more: 'El peso está bajando más de lo previsto.' },
  mantener: { name: 'Mantener el peso', pace: 'Lo normal es moverse menos de un 0,25 % por semana.',
    less: 'El peso está subiendo más de lo previsto.', more: 'El peso está bajando más de lo previsto.' },
  musculo: { name: 'Ganar músculo', pace: 'Ritmo recomendado al ganar peso: entre 0,1 y 0,5 % por semana.',
    less: 'El peso está subiendo más de lo previsto.', more: 'El peso está subiendo menos de lo previsto.' },
};
const MEAL_NAMES = { desayuno: 'Desayuno', almuerzo: 'Almuerzo', cena: 'Cena', snack: 'Snack' };
const TO_MEAL = { desayuno: 'el desayuno', almuerzo: 'el almuerzo', cena: 'la cena', snack: 'el snack' };
const THIS_MEAL = { desayuno: 'este desayuno', almuerzo: 'este almuerzo', snack: 'este snack', cena: 'esta cena' };
const MEAL_TIMES = { desayuno: '09:00', almuerzo: '14:00', cena: '21:00', snack: '17:30' };   // solo sugerencias
const REASONS = {
  menor: 'Eres menor de 18: te muestro mantenimiento. Consulta con un profesional antes de hacer déficit.',
  imc: 'Tu peso ya es bajo para tu altura: no aplico déficit. Consulta con un profesional.',
  minimo: 'He subido el objetivo al mínimo recomendado.',
  gastoBajo: 'Tu gasto estimado ya es bajo: no aplico déficit. Consulta con un profesional antes de comer menos.',
};

const view = document.getElementById('view');
const nav = document.getElementById('nav');
const nf = new Intl.NumberFormat('es', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('es', { maximumFractionDigits: 1 });
const fmt = n => nf.format(n);
const dec = n => String(Math.round(n * 10) / 10).replace('.', ',');

let state;
let selectedDay = null;   // null = hoy, aunque pase la medianoche
let current = 'hoy';
let shownDate = localDate();
let addMode = 'buscar';
let mealsMode = 'ideas';
let ideaMeal = null;   // null = según la hora
let addMeal = null;   // null = según la hora
let chat = [];   // solo en memoria: { who, text, el, items?, saved?, old? }
let chatText = '';   // borrador del mensaje
let chatBusy = false;
let chatStatus = '';
let chatError = [];
let drawChat = () => {};   // redibuja el chat que esté en pantalla
let drafts = {};   // cambios del plan aún sin guardar, por día, momento e idea: redibujar no debe perderlos
let planDay = null;   // 0 = lunes; null = el del día elegido en Hoy
let memo = {};   // página de Hoy: { date, i }
let progDay = null, progMonth = null;   // null = hoy
let detail = null;   // diálogo de una comida abierto
let urls = [];   // [url, elemento] de fotos propias, para liberarlas
let shownKcal = 0, countFrame;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const day = () => selectedDay ?? localDate();
const foods = () => allFoods(state.foods, FOODS);   // los propios y la lista básica

/* ---------- utilidades de pantalla: todo texto entra como nodo de texto ---------- */

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  const { value, ...rest } = attrs;
  for (const [k, v] of Object.entries(rest)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter(x => x != null && x !== false));
  if (value !== undefined) el.value = value;
  return el;
}
const button = (label, onclick, attrs = {}) => h('button', { type: 'button', onclick, ...attrs }, label);
const field = (label, control) => h('label', { class: 'field' }, h('span', {}, label), control);
const numberInput = (value = '', attrs = {}) => h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', value, ...attrs });
const card = (...kids) => h('section', { class: 'card' }, ...kids);
const form = (onsubmit, ...kids) => h('form', { novalidate: true, onsubmit: e => { e.preventDefault(); onsubmit(); } }, ...kids);

let toastTimer;
const toastBox = document.getElementById('toast');
function toast(message, action) {
  const close = () => toastBox.replaceChildren();
  clearTimeout(toastTimer);
  // Un diálogo modal tapa el resto de la página: el aviso tiene que ir dentro.
  (document.querySelector('dialog[open]') ?? document.body).append(toastBox);
  toastBox.replaceChildren(h('div', {}, h('span', {}, message),
    action ? button(action.label, () => { close(); action.run(); }) : button('Cerrar', close)));
  toastTimer = setTimeout(close, action ? 8000 : 4000);
}

// Guarda una copia modificada; si falla, el estado y lo escrito en pantalla quedan como estaban.
function commit(change) {
  const next = structuredClone(state);
  change(next);
  if (!validState(next)) {
    toast('Hay una cifra que no es válida. No se ha guardado.');
    return false;
  }
  if (!save(localStorage, next)) {
    toast('No se pudo guardar: la memoria del teléfono puede estar llena. No se ha perdido nada anterior.');
    return false;
  }
  state = next;
  return true;
}

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const defaultMeal = () => {
  const hour = new Date().getHours();
  return hour < 11 ? 'desayuno' : hour < 16 ? 'almuerzo' : hour < 19 ? 'snack' : 'cena';
};
const mealSelect = (value = defaultMeal()) => h('select', { value }, MEALS.map(m => h('option', { value: m }, MEAL_NAMES[m])));
const dateLabel = d => d === localDate() ? 'Hoy' : d === addDays(localDate(), -1) ? 'Ayer' :
  new Intl.DateTimeFormat('es', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${d}T12:00`));
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
const sortedWeights = () => [...state.weights].sort((a, b) => a.date.localeCompare(b.date));
const lastWeight = () => sortedWeights().at(-1)?.kg;
const goal = (profile = state.profile) => target(profile, lastWeight(), new Date().getFullYear());
const goalKind = () => state.profile.goal ?? 'perder';

function addEntries(items, meal, message, date = day()) {
  const ok = commit(s => s.entries.push(...items.map(item => ({ id: newId(), date, meal, ...pickItem(item) }))));
  if (!ok) return false;
  memo = { date, i: MEALS.indexOf(meal) };
  toast(message ?? `Añadido a ${MEAL_NAMES[meal].toLowerCase()} (${dateLabel(date).toLowerCase()}).`);
  return date;
}

const itemKcal = i => totals([i]).kcal;
const milkNote = (name, tag = 'p') => state.profile?.milkWarning !== false && hasMilk(name)
  ? h(tag, { class: 'warn' }, 'Puede llevar leche con lactosa') : null;

const byKcal = items => [...items].sort((a, b) => itemKcal(b) - itemKcal(a));
function mealTitle(items) {
  const names = [...new Set(byKcal(items).map(i => i.name.replace(/ \([^)]*\)$/, '')))];   // sin la marca entre paréntesis
  return names.length <= 2 ? names.join(' y ') : `${names[0]}, ${names[1]} y ${names.length - 2} más`;
}

/* ---------- portadas ---------- */

// Borrar una comida espera a la foto que se esté guardando: si no, reaparecería después.
let savingPhoto = Promise.resolve();
const storePhoto = (key, file, { replace }) => {
  const job = (async () => {
    if (replace || !await getPhoto(key)) await putPhoto(key, await makePhoto(file));
  })();
  savingPhoto = job.catch(() => {});
  return job;
};

const track = (blob, el) => {
  const url = URL.createObjectURL(blob);
  urls.push([url, el]);
  return url;
};

// Primero la imagen de ejemplo (o el fondo liso) y, si hay foto propia, la sustituye al llegar.
function cover(el, date, meal, items, { mini, words, foot } = {}) {
  const key = coverFor(items);
  let note, texture;
  if (key) {
    el.style.backgroundImage = `url("./img/${key}${mini ? '-mini' : ''}.webp")`;
    foot?.append(note = h('span', { class: 'sample' }, 'Imagen orientativa'));
  } else {
    el.classList.add('plain');
    if (words) el.append(texture = h('span', { class: 'words', 'aria-hidden': 'true' }, byKcal(items).slice(0, 4).map(i => h('span', {}, i.name))));
  }
  getPhoto(`${date}|${meal}`).then(photo => {
    if (!photo || !el.isConnected) return;
    el.style.backgroundImage = `url("${track(mini ? photo.mini : photo.full, el)}")`;
    el.classList.remove('plain');
    note?.remove();
    texture?.remove();
  });
}

/* ---------- navegación ---------- */

function show(name) {
  current = state.profile && state.weights.length ? name : 'ajustes';
  nav.hidden = !(state.profile && state.weights.length);
  for (const b of nav.children) {
    if (b.dataset.view === current) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  shownDate = localDate();
  if (current !== 'comidas') drafts = {};
  urls = urls.filter(([url, el]) => detail?.contains(el) || URL.revokeObjectURL(url));
  view.className = current === 'hoy' ? 'hoy' : '';
  view.replaceChildren();
  ({ hoy: viewToday, anadir: viewAdd, comidas: viewMeals, progreso: viewProgress, ajustes: viewSettings })[current]();
  window.scrollTo(0, 0);
}

/* ---------- Hoy ---------- */

const svgEl = (tag, attrs, text) => {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text) n.textContent = text;
  return n;
};

function count(el, to) {
  cancelAnimationFrame(countFrame);
  const from = shownKcal, start = performance.now();
  const frame = now => {
    const p = calm.matches ? 1 : Math.min(1, Math.max(0, (now - start) / 600));
    shownKcal = from + (to - from) * (1 - (1 - p) ** 3);
    el.textContent = fmt(Math.abs(Math.round(shownKcal)));
    if (p < 1) countFrame = requestAnimationFrame(frame);
  };
  frame(start);
}

function skippedMeals() {
  try {
    const x = JSON.parse(localStorage.getItem(SKIP_KEY));
    return x?.date === localDate() && Array.isArray(x.meals) ? x.meals : [];
  } catch { return []; }
}
const pendingNow = () => pendingMeals(state.reminders, state.entries, skippedMeals(), new Date());
let shownPending = '';

function pendingBand(meals) {
  const names = meals.map(m => TO_MEAL[m]);
  const text = names.length > 1 ? `${names.slice(0, -1).join(', ')} y ${names.at(-1)}` : names[0];
  return h('div', { class: 'band' }, h('p', {}, `Falta registrar ${text}.`),
    button('Hoy no', () => {
      try { localStorage.setItem(SKIP_KEY, JSON.stringify({ date: localDate(), meals: [...skippedMeals(), ...meals] })); } catch { return toast('No se pudo guardar.'); }
      show('hoy');
    }),
    button('Añadir', () => { addMeal = meals[0]; show('anadir'); }, { 'aria-label': `Añadir ${names[0]}` }));
}

let goPage = () => {};

function viewToday() {
  const date = day();
  const entries = state.entries.filter(e => e.date === date);
  const lists = MEALS.map(m => entries.filter(e => e.meal === m));
  const t = goal(), sum = totals(entries);
  const left = Math.round(t.kcal - sum.kcal);
  const pct = Math.min(100, Math.round(sum.kcal / t.kcal * 100));
  // Si ningún alimento del día tiene el dato, es "sin dato" y no 0.
  const known = (key, grams) => entries.length && entries.every(e => e[key] === undefined) ? null : grams;
  const move = n => {
    const d = addDays(day(), n);
    selectedDay = d >= localDate() ? null : d;
    show('hoy');
  };
  const add = meal => { addMeal = meal; show('anadir'); };
  const pending = date === localDate() ? pendingNow() : [];
  shownPending = pending.join();
  if (memo.date !== date) {
    const last = lists.findLastIndex(l => l.length);
    memo = { date, i: last >= 0 ? last : MEALS.indexOf(defaultMeal()) };
  }

  const pages = MEALS.map((meal, i) => {
    const list = lists[i];
    if (!list.length) {
      return h('div', { class: 'page plain' }, h('div', { class: 'cap' },
        h('small', {}, MEAL_NAMES[meal]), h('b', {}, 'Aún sin registrar'),
        h('div', { class: 'row' }, button(`Añadir ${TO_MEAL[meal]}`, () => add(meal), { class: 'primary' }),
          button('¿Qué como?', () => { mealsMode = 'ideas'; ideaMeal = meal; show('comidas'); }))));
    }
    const pic = h('span', { class: 'pic' });
    const milky = list.find(e => hasMilk(e.name));
    const foot = h('span', { class: 'cap' }, h('small', {}, MEAL_NAMES[meal]), h('b', {}, mealTitle(list)),
      h('span', {}, `${fmt(totals(list).kcal)} kcal`), milky && milkNote(milky.name, 'span'));
    cover(pic, date, meal, list, { words: true, foot });
    return button([pic, foot], () => openDetail(date, meal), { class: 'page' });
  });

  const segments = lists.map(list => h('i', { style: `flex-grow:${totals(list).kcal}` }));
  const thumbs = MEALS.map((meal, i) => {
    const list = lists[i];
    const pic = h('span', { class: 'thumb' }, list.length ? null : '+');
    if (list.length) cover(pic, date, meal, list, { mini: true });
    return button([pic, h('span', {}, MEAL_NAMES[meal]), h('b', {}, list.length ? fmt(totals(list).kcal) : 'Añadir')], () => {
      if (!list.length) return add(meal);
      if (memo.i === i) openDetail(date, meal);
      else goPage(i);
    });
  });
  const mark = i => {
    memo.i = i;
    segments.forEach((s, n) => s.classList.toggle('on', n === i));
    thumbs.forEach((b, n) => b.toggleAttribute('aria-current', n === i));
  };

  const pager = h('div', { class: 'pager', onscroll: () => {
    const w = pager.clientWidth;
    if (!w) return;
    const x = pager.scrollLeft / w;
    if (!calm.matches) pages.forEach((p, i) => { const pic = p.querySelector('.pic'); if (pic) pic.style.transform = `translateX(${(x - i) * 9}%)`; });
    const n = Math.max(0, Math.min(MEALS.length - 1, Math.round(x)));
    if (n !== memo.i) mark(n);
  } }, pages);
  goPage = (i, behavior = calm.matches ? 'instant' : 'smooth') =>
    pager.scrollTo({ left: Math.max(0, Math.min(MEALS.length - 1, i)) * pager.clientWidth, behavior });

  const number = h('b');
  const macro = (label, grams, goalGrams) => h('div', {}, h('span', {}, label),
    h('p', {}, h('strong', {}, grams === null ? 'sin dato' : fmt(grams)), ` / ${fmt(goalGrams)} g`));

  view.append(...[
    h('div', { class: 'datebar' },
      button('‹', () => move(-1), { 'aria-label': 'Día anterior' }),
      h('h1', {}, dateLabel(date)),
      button('›', () => move(1), { 'aria-label': 'Día siguiente', disabled: date >= localDate() })),
    pager,
    // Un solo aviso a la vez: en pantallas pequeñas no caben dos.
    pending.length ? pendingBand(pending) : backupDue() && h('div', { class: 'band' },
      h('p', {}, 'Hace más de 30 días que no guardas una copia de tus datos.'),
      button('Ir a la copia de seguridad', () => show('ajustes'))),
    h('div', { class: 'low' },
      h('p', { class: 'big' }, number, h('span', {}, left < 0 ? 'kcal de más' : 'kcal te quedan', h('br'), `de ${fmt(t.kcal)}`)),
      h('div', { class: 'seg', role: 'progressbar', 'aria-label': 'Calorías consumidas', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct },
        segments, h('i', { class: 'rest', style: `flex-grow:${Math.max(0, left)}` })),
      h('div', { class: 'mac' }, macro('Proteína', sum.protein, t.protein),
        macro('Carbohidratos', known('carbs100', sum.carbs), t.carbs), macro('Grasa', known('fat100', sum.fat), t.fat)),
      sum.missing ? h('p', { class: 'muted' }, `Carbohidratos y grasa: faltan en ${sum.missing} ${sum.missing === 1 ? 'alimento' : 'alimentos'}.`) : null,
      h('div', { class: 'day' }, thumbs)),
  ].filter(Boolean));
  count(number, left);
  mark(memo.i);
  goPage(memo.i, 'instant');
  pager.dispatchEvent(new Event('scroll'));
}

/* ---------- detalle de una comida ---------- */

function openDetail(date, meal) {
  const list = state.entries.filter(e => e.date === date && e.meal === meal);
  if (!list.length || detail) return;
  const key = `${date}|${meal}`;
  const changed = {};   // id → gramos, solo lo que la persona ha movido: lo demás no se redondea
  const gramsOf = e => e.id in changed ? changed[e.id] : e.grams;
  const draft = () => list.map(e => ({ ...e, grams: gramsOf(e) > 0 ? gramsOf(e) : 0 }));
  let selected = 0, max = 500, expected = null;

  const dlg = h('dialog', { class: 'det', 'aria-label': `${MEAL_NAMES[meal]}, ${dateLabel(date)}` });
  const close = () => {
    document.body.append(toastBox);   // antes de quitar el diálogo, para no perder el aviso
    if (dlg.open) dlg.close();
    dlg.remove();
    if (detail === dlg) detail = null;
  };
  dlg.addEventListener('close', close);

  const heading = h('h2', {}, mealTitle(list)), kcal = h('b'), info = h('p', { class: 'muted center' }), warn = h('div');
  const input = numberInput('', { 'aria-label': 'Gramos' });
  const scale = h('div');
  const rail = h('div', { class: 'rail', role: 'slider', tabindex: '0', 'aria-label': 'Regla de gramos', 'aria-valuemin': 0 }, scale);
  const saveGrams = () => Object.values(changed).every(g => g > 0)
    ? commit(s => { for (const e of s.entries) if (e.id in changed) e.grams = changed[e.id]; })
    : toast('Todos los gramos deben ser mayores que 0.');
  const saveButton = button('', () => {
    if (!saveGrams()) return;
    close();
    show('hoy');
  }, { class: 'primary' });

  const paint = () => {
    const entry = list[selected], g = gramsOf(entry);
    const now = draft();
    const left = Math.round(goal().kcal - totals(state.entries.filter(e => e.date === date && !list.some(x => x.id === e.id))).kcal - totals(now).kcal);
    kcal.textContent = `${fmt(totals(now).kcal)} kcal`;
    info.textContent = `g de ${entry.name}: ${fmt(itemKcal(now[selected]))} kcal`;
    saveButton.textContent = left < 0 ? `Guardar, ${fmt(-left)} kcal de más` : `Guardar, te quedan ${fmt(left)}`;
    rail.setAttribute('aria-valuemax', max);
    rail.setAttribute('aria-valuenow', g);
    rail.setAttribute('aria-valuetext', `${dec(g)} gramos`);
  };
  const sync = () => {
    const g = gramsOf(list[selected]);
    max = Math.max(max, Math.ceil(g * 1.5 / 100) * 100);
    scale.style.setProperty('--w', `${max * 2}px`);
    rail.scrollLeft = g * 2;
    expected = rail.scrollLeft;
  };
  const set = (g, from) => {
    changed[list[selected].id] = Math.max(0, g);
    if (from !== input) input.value = dec(Math.max(0, g));
    if (from !== rail) sync();
    paint();
  };
  const step = n => set(Math.max(0, gramsOf(list[selected]) + n));
  const chips = list.map((e, i) => button(e.name, () => choose(i)));
  const choose = i => {
    rail.style.overflowX = 'hidden';   // corta la inercia para que no mueva el alimento nuevo
    selected = i;
    max = 500;
    input.value = dec(gramsOf(list[i]));
    sync();
    rail.style.overflowX = '';
    chips.forEach((c, n) => c.setAttribute('aria-pressed', String(n === i)));
    warn.replaceChildren(milkNote(list[i].name) ?? '');
    paint();
  };
  rail.addEventListener('scroll', () => {
    const x = rail.scrollLeft;
    // El desplazamiento que provoca el propio código no cambia los gramos.
    if (expected !== null && Math.abs(x - expected) < 1) return;
    expected = null;
    const g = Math.round(x / 2);
    if (g !== Math.round(gramsOf(list[selected]))) set(g, rail);
  });
  rail.addEventListener('keydown', e => {
    const n = { ArrowLeft: -5, ArrowRight: 5 }[e.key];
    if (n) { e.preventDefault(); step(n); }
  });
  input.addEventListener('input', () => set(parseNum(input.value) ?? 0, input));

  const photo = h('div', { class: 'photo' }, h('div', { class: 'pic' }));
  const paintPhoto = () => {
    const pic = h('div', { class: 'pic' });
    photo.firstChild.replaceWith(pic);
    cover(pic, date, meal, list, { words: true, foot: pic });
  };
  let y0 = null;
  const release = () => { y0 = null; dlg.style.transform = ''; };
  photo.addEventListener('pointerdown', e => { y0 = e.clientY; photo.setPointerCapture(e.pointerId); });
  photo.addEventListener('pointermove', e => { if (y0 !== null) dlg.style.transform = `translateY(${Math.max(0, e.clientY - y0)}px)`; });
  photo.addEventListener('pointerup', e => {
    if (y0 === null) return;
    if (e.clientY - y0 > 110) close();
    else release();
  });
  photo.addEventListener('pointercancel', release);

  const removePhoto = button('Quitar foto', async () => {
    const old = await getPhoto(key);
    try { await deletePhoto(key); } catch { return toast('No se pudo quitar la foto.'); }
    refresh();
    toast('Foto quitada.', { label: 'Deshacer', run: () => old && putPhoto(key, old).then(refresh, () => toast('No se pudo recuperar la foto.')) });
  }, { hidden: true });
  const refresh = async () => {
    paintPhoto();
    removePhoto.hidden = !await getPhoto(key);
    show(current);
  };
  getPhoto(key).then(p => { removePhoto.hidden = !p; });
  const file = h('input', { type: 'file', accept: 'image/*', hidden: true });
  file.addEventListener('change', async () => {
    const chosen = file.files[0];
    file.value = '';
    if (!chosen) return;
    try { await storePhoto(key, chosen, { replace: true }); } catch { return toast('No se pudo guardar la foto. Prueba con otra.'); }
    refresh();
    toast('Foto guardada.');
  });

  const saveBox = h('div');
  const menu = h('div', { class: 'menu card', hidden: true },
    button('Añadir alimento', () => {
      if (!saveGrams()) return;
      selectedDay = date >= localDate() ? null : date;
      addMeal = meal;
      close();
      show('anadir');
    }),
    button('Hacer o elegir foto', () => { openMenu(false); file.click(); }),
    removePhoto,
    button('Guardar como comida', () => {
      openMenu(false);
      saveAsMeal(saveBox, MEAL_NAMES[meal], () => {
        if (!list.every(e => !(e.id in changed) || changed[e.id] > 0)) return toast('Todos los gramos deben ser mayores que 0.');
        return list.map(e => pickItem({ ...e, grams: gramsOf(e) }));
      });
    }),
    button('Borrar todo', () => {
      if (removeEntries(list, `${MEAL_NAMES[meal]}: todo borrado.`)) close();
    }, { 'aria-label': `Borrar todo: ${MEAL_NAMES[meal]}` }));
  const more = button('⋯', () => openMenu(menu.hidden), { class: 'rnd more', 'aria-label': 'Más opciones', 'aria-expanded': 'false' });
  const openMenu = on => { menu.hidden = !on; more.setAttribute('aria-expanded', String(on)); };

  dlg.append(photo, button('✕', close, { class: 'rnd shut', 'aria-label': 'Cerrar' }), more, menu, file,
    h('div', { class: 'ed' },
      h('div', { class: 'row between head' }, h('div', { class: 'grow' }, h('p', { class: 'muted' }, MEAL_NAMES[meal]), heading), kcal),
      warn, saveBox,
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Alimentos' }, chips),
      h('div', { class: 'ruler' }, rail),
      h('div', { class: 'gr' }, button('−5', () => step(-5), { 'aria-label': 'Menos 5 gramos' }), input,
        button('+5', () => step(5), { 'aria-label': 'Más 5 gramos' })),
      info,
      h('div', { class: 'two' }, button('Quitar', () => {
        const { id } = list[selected];
        const rest = Object.fromEntries(Object.entries(changed).filter(([other, g]) => other !== id && g > 0));
        if (removeEntries([list[selected]], 'Registro borrado.', rest)) close();
      }), saveButton)));
  document.body.append(dlg);
  detail = dlg;
  dlg.showModal();
  choose(0);   // con el diálogo ya abierto: antes la regla no se puede desplazar
  paintPhoto();
}

// `getItems` avisa y no devuelve nada si hay algo que corregir.
function saveAsMeal(box, value, getItems) {
  const name = h('input', { type: 'text', value, maxlength: 60 });
  box.replaceChildren(form(() => {
    const n = name.value.trim();
    if (!n) return toast('Escribe un nombre para la comida.');
    const items = getItems();
    if (!items) return;
    if (commit(s => s.meals.push({ id: newId(), name: n, items }))) {
      box.replaceChildren();
      toast('Guardada en Comidas.');
    }
  }, field('Nombre de la comida', name), h('button', { type: 'submit', class: 'primary' }, 'Guardar')));
  name.focus();
}

// `changes` (id → gramos) se guarda en el mismo paso; Deshacer deja los registros como estaban.
function removeEntries(list, message, changes = {}) {
  const ids = new Set(list.map(e => e.id));
  const before = state.entries.map((entry, index) => ({ entry, index })).filter(r => ids.has(r.entry.id) || r.entry.id in changes);
  const ok = commit(s => {
    for (const e of s.entries) if (e.id in changes) e.grams = changes[e.id];
    s.entries = s.entries.filter(e => !ids.has(e.id));
  });
  if (!ok) return false;
  // Una comida vacía pierde su foto, pero se retiene para Deshacer.
  const photos = [...new Set(list.map(e => `${e.date}|${e.meal}`))]
    .filter(key => !state.entries.some(e => `${e.date}|${e.meal}` === key))
    .map(key => [key, savingPhoto.then(() => getPhoto(key)).then(async photo => {
      if (photo) await deletePhoto(key).catch(() => {});
      return photo;
    })]);
  show('hoy');
  toast(message, { label: 'Deshacer', run: async () => {
    if (!commit(s => before.forEach(({ entry, index }) => {
      const at = s.entries.findIndex(e => e.id === entry.id);
      if (at < 0) s.entries.splice(index, 0, entry);
      else s.entries[at] = entry;
    }))) return;
    for (const [key, saved] of photos) {
      const photo = await saved;
      if (photo && !await getPhoto(key)) await putPhoto(key, photo).catch(() => toast('Los registros volvieron, pero la foto no.'));
    }
    show(current);
  } });
  return true;
}

/* ---------- Añadir ---------- */

function viewAdd() {
  const meal = mealSelect(addMeal ?? defaultMeal());
  meal.addEventListener('change', () => { addMeal = meal.value; });
  const body = h('div'), repeat = h('div');
  const add = item => {
    const added = addEntries([item], meal.value);
    drawRepeat();
    return added;
  };
  const drawRepeat = () => {
    const date = day(), key = meal.value;
    const last = !state.entries.some(e => e.date === date && e.meal === key) && lastMeal(state.entries, key, date);
    if (!last) return repeat.replaceChildren();
    const when = date === localDate() && last.date === addDays(date, -1) ? 'de ayer'
      : `del ${new Intl.DateTimeFormat('es', daysBetween(last.date, date) < 7 ? { weekday: 'long' } : { day: 'numeric', month: 'long' }).format(new Date(`${last.date}T12:00`))}`;
    repeat.replaceChildren(card(h('p', { class: 'muted' }, `${mealTitle(last.items)} · ${fmt(totals(last.items).kcal)} kcal`),
      button(`Repetir ${TO_MEAL[key]} ${when}`, () => repeatMeal(last.items, key), { class: 'primary' })));
  };
  meal.addEventListener('change', drawRepeat);
  const modes = {
    foto: ['Foto', () => addPhoto(body, meal)],
    buscar: ['Buscar', () => addSearch(body, add, undefined, true)],
    mano: ['A mano', () => addManual(body, add)],
  };
  const tabs = h('div', { class: 'row', role: 'group', 'aria-label': 'Forma de añadir' });
  const open = key => {
    addMode = key;
    tabs.replaceChildren(...Object.entries(modes).map(([k, [label]]) =>
      button(label, () => open(k), { class: 'grow', 'aria-pressed': String(k === key) })));
    body.replaceChildren();
    modes[key][1]();
  };
  view.append(h('h1', {}, 'Añadir'),
    h('p', { class: 'muted' }, `Se añadirá a: ${dateLabel(day())}`),
    field('Momento del día', meal), repeat, tabs, h('p'), body);
  drawRepeat();
  open(addMode);
}

function repeatMeal(items, meal) {
  const before = new Set(state.entries.map(e => e.id));
  if (!addEntries(items, meal)) return;
  const added = new Set(state.entries.filter(e => !before.has(e.id)).map(e => e.id));
  show('hoy');
  toast(`Añadido a ${MEAL_NAMES[meal].toLowerCase()} (${dateLabel(day()).toLowerCase()}).`, { label: 'Deshacer',
    run: () => removeEntries(state.entries.filter(e => added.has(e.id)), 'Comida quitada.') });
}

function foodPanel(food, onAdd, start) {
  const unit = h('select', {}, h('option', { value: '1' }, 'Gramos'),
    food.portions.map(p => h('option', { value: String(p.grams) }, `${p.label} (${nf1.format(p.grams)} g)`)));
  const amount = numberInput(food.portions.length ? '1' : '100');
  if (food.portions.length) unit.selectedIndex = 1;
  if (start) { unit.selectedIndex = 0; amount.value = dec(start); }
  const preview = h('p', { 'aria-live': 'polite' });
  const grams = () => (parseNum(amount.value) ?? 0) * (unit.selectedIndex ? Number(unit.value) : 1);
  const update = () => {
    const g = grams();
    const t = totals([{ ...food, grams: g }]);
    preview.textContent = g > 0 ? `${nf1.format(g)} g · ${fmt(t.kcal)} kcal · ${nf1.format(t.protein)} g de proteína` : 'Escribe una cantidad.';
  };
  unit.addEventListener('change', () => { amount.value = unit.selectedIndex ? '1' : '100'; update(); });
  amount.addEventListener('input', update);
  update();
  return form(() => {
    const g = grams();
    if (!(g > 0)) return toast('Escribe una cantidad mayor que 0.');
    onAdd({ ...food, grams: g });
  }, h('h2', {}, food.name), h('p', { class: 'muted' }, `${fmt(food.kcal100)} kcal por 100 g`), milkNote(food.name),
  field('Medida', unit), field('Cantidad', amount), preview, h('button', { type: 'submit', class: 'primary' }, 'Añadir'));
}

// Con `onChoose`, tocar un alimento lo elige sin pedir cantidad. Con `manage`, los propios se crean, editan y borran.
function addSearch(body, onAdd, onChoose, manage) {
  const q = h('input', { type: 'search', autocomplete: 'off', enterkeyhint: 'search', placeholder: 'Ej. arroz, pollo, palta' });
  const panel = h('section', { class: 'card', hidden: true });
  const local = h('ul');
  const packed = h('div');
  // El formulario ocupa el sitio del buscador; al salir, vuelve con la cantidad del alimento abierta.
  const edit = (food, typed) => {
    const back = saved => {
      body.replaceChildren();
      const open = addSearch(body, onAdd, onChoose, manage);
      if (!saved) return body.querySelector('input[type=search]').focus();
      open(saved);
      const title = body.querySelector('h2[tabindex]');
      title.focus();
    };
    body.replaceChildren();
    foodForm(body, food, typed, back);
  };
  const remove = food => {
    const index = state.foods.findIndex(f => f.id === food.id);
    if (index < 0 || !commit(s => s.foods.splice(index, 1))) return;
    show('anadir');
    view.querySelector('input[type=search]')?.focus();
    toast('Alimento borrado.', { label: 'Deshacer', run: () => { if (commit(s => s.foods.splice(index, 0, food))) show(current); } });
  };
  const newFood = typed => button('Nuevo alimento', () => edit(undefined, typed));
  const pick = onChoose ?? ((food, start) => {
    panel.hidden = false;
    const amount = foodPanel(food, item => {
      onAdd(item);
      drawRecent();
    }, start);
    panel.replaceChildren(amount);
    if (manage && food.id) {
      amount.querySelector('h2').setAttribute('tabindex', '-1');
      panel.append(h('p'), h('div', { class: 'row' },
        button('Editar', () => edit(food), { class: 'grow', 'aria-label': `Editar ${food.name}` }),
        button('Borrar', () => remove(food), { class: 'grow', 'aria-label': `Borrar ${food.name}` })));
    }
    panel.scrollIntoView({ block: 'nearest' });
  });
  const rows = foods => foods.map(f => h('li', {},
    button('', () => pick(f), { class: 'item' })));
  const fill = (ul, foods) => {
    const lis = rows(foods);
    lis.forEach((li, i) => li.firstChild.append(h('span', {}, foods[i].name), h('span', { class: 'muted' }, `${fmt(foods[i].kcal100)} kcal/100 g`)));
    ul.replaceChildren(...lis);
  };

  const recent = h('div');
  const drawRecent = () => {
    const used = recentItems(state.entries, day());
    recent.replaceChildren(used.length ? card(h('h2', {}, 'Recientes'), h('ul', {}, used.map(r => h('li', {}, button([h('span', {}, r.name),
      h('span', { class: 'muted' }, `${dec(r.grams)} g · ${fmt(itemKcal(r))} kcal`)], () => {
      // Lo que sigue en la lista trae sus porciones y cifras de ahora.
      pick(foods().find(f => plain(f.name) === plain(r.name)) ?? { ...r, portions: [] }, r.grams);
    }, { class: 'item' }))))) : '');
  };
  drawRecent();

  let mine = '';
  if (manage) {
    const ul = h('ul');
    fill(ul, state.foods ?? []);
    mine = card(h('h2', {}, 'Mis alimentos'), ul.children.length ? ul : h('p', { class: 'muted' }, 'Guarda aquí tus productos con las cifras de su etiqueta.'), newFood());
  }

  q.addEventListener('input', () => {
    const found = searchFoods(foods(), q.value);
    recent.hidden = !!q.value.trim();
    if (mine) mine.hidden = !!q.value.trim();
    panel.hidden = true;
    packed.replaceChildren();
    fill(local, found);
    if (q.value.trim() && !found.length) {
      local.append(h('li', { class: 'muted' }, 'Sin resultados en la lista básica. Prueba con envasados o escríbelo a mano.'),
        manage ? h('li', {}, newFood(q.value.trim().slice(0, 80))) : '');
    }
  });

  const searchPacked = async () => {
    const text = q.value.trim();
    if (!text) return toast('Escribe qué buscar.');
    packed.replaceChildren(h('p', { class: 'muted' }, 'Buscando…'));
    try {
      const url = `https://search.openfoodfacts.org/search?q=${encodeURIComponent(text)}&page_size=20&fields=code,product_name,brands,nutriments`;
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) throw new Error(res.status);
      const found = (await res.json()).hits.map(fromOFF).filter(Boolean);
      if (q.value.trim() !== text) return;
      const ul = h('ul');
      fill(ul, found);
      packed.replaceChildren(h('h2', {}, 'Envasados'), found.length ? ul : h('p', { class: 'muted' }, 'No encontré productos con calorías.'));
    } catch {
      if (q.value.trim() === text) {
        packed.replaceChildren(h('p', {}, 'No pude consultar los envasados. Revisa la conexión e inténtalo de nuevo, o usa «A mano» con la etiqueta.'));
      }
    }
  };

  body.append(form(searchPacked, field('Alimento', q), h('button', { type: 'submit' }, 'Buscar envasados')),
    h('p'), panel, recent, mine, local, packed, h('p', { class: 'muted' }, 'Datos de Open Food Facts (ODbL), USDA FoodData Central y etiquetas de productos.'));
  return pick;
}

// Crear o editar un alimento propio. `done(guardado)` vuelve al buscador; sin argumento si se cancela.
function foodForm(body, food, typed = '', done) {
  const shown = v => v === undefined ? '' : String(Math.round(v * 100) / 100).replace('.', ',');
  const name = h('input', { type: 'text', maxlength: 80, value: food?.name ?? typed });
  const inputs = {
    per: numberInput('100'), kcal: numberInput(shown(food?.kcal100)), protein: numberInput(shown(food?.protein100)),
    carbs: numberInput(shown(food?.carbs100)), fat: numberInput(shown(food?.fat100)), portion: numberInput(shown(food?.portions[0]?.grams)),
  };
  const warning = h('p', { class: 'warn', role: 'alert' });
  const save = h('button', { type: 'submit', class: 'primary' }, 'Guardar');
  let accepted;   // cifras raras que ya se avisaron: el segundo toque las guarda
  const el = form(() => {
    const values = { name: name.value };
    for (const [key, input] of Object.entries(inputs)) values[key] = input.value.trim() ? parseNum(input.value) ?? NaN : undefined;
    const { food: made, error } = makeFood(values);
    if (error) return toast(error);
    if ((state.foods ?? []).some(f => f.id !== food?.id && plain(f.name) === plain(made.name))) return toast('Ya tienes un alimento con ese nombre. Escribe otro.');
    if (oddFood(made) && accepted !== JSON.stringify(made)) {
      accepted = JSON.stringify(made);
      warning.textContent = 'Las calorías no cuadran con la proteína, los carbohidratos y la grasa. Revísalas o guarda igualmente.';
      save.textContent = 'Guardar igualmente';
      return;
    }
    const saved = { id: food?.id ?? newId(), ...made };
    if (!commit(s => {
      s.foods ??= [];
      const at = s.foods.findIndex(f => f.id === saved.id);
      if (at < 0) s.foods.push(saved);
      else s.foods[at] = saved;
    })) return;
    toast('Alimento guardado.');
    done(saved);
  }, field('Nombre', name), field('Cifras por cada (g o ml)', inputs.per), field('Calorías (kcal)', inputs.kcal),
  field('Proteína (g)', inputs.protein), field('Carbohidratos (g, opcional)', inputs.carbs), field('Grasa (g, opcional)', inputs.fat),
  field('Peso de una porción (g o ml, opcional)', inputs.portion), warning, h('div', { class: 'row' }, save, button('Cancelar', () => done(food))));
  el.addEventListener('input', () => { warning.textContent = ''; save.textContent = 'Guardar'; accepted = undefined; });

  let autoName;   // el nombre puesto por una foto se puede cambiar por el de otra; el escrito a mano, no
  const fill = label => {
    if (!name.value.trim() || name.value === autoName) name.value = autoName = label.name;
    for (const [key, input] of Object.entries(inputs)) {
      // Las cifras se cambian todas juntas, para no mezclar bases; el peso de la porción no depende de ellas.
      if (key !== 'portion' || label.portion) input.value = shown(label[key]);
    }
    el.dispatchEvent(new Event('input'));
  };

  const title = h('h2', { tabindex: '-1' }, food ? 'Editar alimento' : 'Nuevo alimento');
  body.append(card(title, labelPhoto(el, fill), el));
  title.focus();
}

// Foto de la etiqueta: rellena el formulario para revisarlo, sin guardar nada.
function labelPhoto(formEl, fill) {
  const key = geminiKey();
  if (!key) {
    return h('div', {}, h('p', { class: 'muted' }, 'Con una clave de Gemini puedes rellenarlo con una foto de la etiqueta.'),
      h('p', {}, button('Configurar en Ajustes', () => show('ajustes'))));
  }
  const buttons = [];
  const result = h('div');
  const analyze = async getImage => {
    buttons.forEach(b => { b.disabled = true; });
    const status = h('p', { role: 'status' }, 'Leyendo la etiqueta…');
    result.replaceChildren(status);
    let image;
    try {
      image = await getImage();
      const reply = await askPhoto(key, model => labelBody(image, model), () => labelClassicBody(image), status);
      if (!formEl.isConnected) return;   // ya se cerró el formulario o se cambió de pantalla
      fill(parseLabel(reply));
      result.replaceChildren(h('p', { role: 'status' }, 'Comprueba las cifras con la etiqueta.'));
    } catch (e) {
      if (!formEl.isConnected) return;
      result.replaceChildren(h('p', { role: 'alert' }, e.message),
        e.details ? h('p', { class: 'muted' }, `Detalle (versión ${VERSION}): ${e.details.join(' · ')}`) : '',
        image ? h('p', {}, button('Reintentar con la misma foto', () => analyze(() => image))) : '');
    }
    buttons.forEach(b => { b.disabled = false; });
  };
  return h('div', {}, h('div', { class: 'row' },
    photoPicker(buttons, 'Foto de la etiqueta', { capture: 'environment' }, 'primary grow', file => analyze(() => photoToJpeg(file))),
    photoPicker(buttons, 'Elegir imagen', {}, 'grow', file => analyze(() => photoToJpeg(file)))),
  h('p', { class: 'muted' }, 'La foto de la etiqueta se envía a Google para leerla. La app no la guarda.'), result);
}

function addManual(body, onItem, startGrams) {
  const name = h('input', { type: 'text', maxlength: 80 });
  const grams = numberInput(startGrams ? dec(startGrams) : ''), kcal = numberInput(), protein = numberInput(), carbs = numberInput(), fat = numberInput();
  body.append(card(form(() => {
    const n = name.value.trim(), g = parseNum(grams.value), k = parseNum(kcal.value);
    const p = protein.value.trim() ? parseNum(protein.value) : 0;
    if (!n || !(g > 0) || k === null || k < 0 || p === null || p < 0) return toast('Completa nombre, gramos y calorías con números válidos.');
    const item = { name: n, grams: g, kcal100: k * 100 / g, protein100: p * 100 / g };
    for (const [key, input] of [['carbs100', carbs], ['fat100', fat]]) {
      if (!input.value.trim()) continue;
      const v = parseNum(input.value);
      if (v === null || v < 0 || v > g) return toast('Revisa carbohidratos y grasa: déjalos vacíos o escribe gramos válidos.');
      item[key] = v * 100 / g;
    }
    if (k / g > 9.02 || p > g) return toast('Revisa las cifras: no son posibles para esos gramos.');
    if (onItem(item)) {
      for (const i of [name, grams, kcal, protein, carbs, fat]) i.value = '';
    }
  }, field('Nombre', name), field('Gramos', grams), field('Calorías totales (kcal)', kcal),
  field('Proteína total en gramos (opcional)', protein), field('Carbohidratos totales en gramos (opcional)', carbs),
  field('Grasa total en gramos (opcional)', fat), h('button', { type: 'submit', class: 'primary' }, startGrams ? 'Cambiar' : 'Añadir'))));
}

/* ---------- editor de ingredientes ---------- */

// Con `grams` sustituye un alimento; sin él, añade uno pidiendo la cantidad.
function pickFood(title, grams, onPick) {
  if (detail) return;
  const opener = document.activeElement;
  const dlg = h('dialog', { class: 'det list', 'aria-label': title });
  const close = () => {
    if (!dlg.isConnected) return;   // el evento `close` llega después: no debe quitar el foco de lo recién elegido
    document.body.append(toastBox);
    if (dlg.open) dlg.close();
    dlg.remove();
    if (detail === dlg) detail = null;
    opener?.focus();
  };
  dlg.addEventListener('close', close);
  const pick = item => { close(); onPick(item); };
  const search = h('div'), manual = h('div', { hidden: true });
  addSearch(search, pick, grams && (food => pick({ ...food, grams })));
  addManual(manual, pick, grams);
  const byHand = button('Escribir a mano', () => {
    manual.hidden = !manual.hidden;
    byHand.setAttribute('aria-expanded', String(!manual.hidden));
    if (!manual.hidden) manual.scrollIntoView({ block: 'nearest' });
  }, { 'aria-expanded': 'false' });
  dlg.append(h('div', { class: 'row between' }, h('h2', { class: 'grow' }, title), button('✕', close, { 'aria-label': 'Cerrar' })),
    search, byHand, h('p'), manual);
  document.body.append(dlg);
  detail = dlg;
  dlg.showModal();
}

// No es un formulario: va dentro del de quien lo usa.
function itemEditor(start, onChange = () => {}) {
  const rows = [];
  const list = h('ul', { class: 'editor' });
  const total = h('p', { 'aria-live': 'polite' });
  const items = () => rows.map(r => pickItem({ ...r.item, grams: parseNum(r.grams.value) }));
  const paint = () => {
    const now = items().map(i => ({ ...i, grams: i.grams > 0 ? i.grams : 0 }));
    rows.forEach((r, n) => { r.info.textContent = `${fmt(itemKcal(now[n]))} kcal`; });
    const t = totals(now);
    total.textContent = `Total: ${fmt(t.kcal)} kcal · P ${fmt(t.protein)} g · C ${fmt(t.carbs)} g · G ${fmt(t.fat)} g`;
  };
  const changed = () => { paint(); onChange(); };
  const makeRow = item => {
    const row = { item, grams: numberInput(item.grams == null ? '' : dec(item.grams), { 'aria-label': `${item.name}: gramos` }), info: h('span', { class: 'muted grow' }) };
    row.grams.addEventListener('input', changed);
    row.li = h('li', {}, h('p', {}, item.name), item.estimated && h('p', { class: 'muted' }, 'Estimado por Gemini'), milkNote(item.name),
      h('div', { class: 'row' }, row.grams, h('span', { class: 'muted' }, 'g'), row.info,
        button('Cambiar', e => {
          e.currentTarget.focus();   // Safari no enfoca al tocar: así el foco vuelve aquí
          const g = parseNum(row.grams.value);
          pickFood(`Cambiar ${item.name}`, g > 0 ? g : 100, food => {
            const next = makeRow(food);
            rows[rows.indexOf(row)] = next;
            row.li.replaceWith(next.li);
            next.li.querySelector('button').focus();
            changed();
          });
        }, { 'aria-label': `Cambiar ${item.name}` }),
        button('Quitar', () => {
          const at = rows.indexOf(row);
          rows.splice(at, 1);
          row.li.remove();
          changed();
          toast(`Quitado: ${item.name}.`, { label: 'Deshacer', run: () => {
            rows.splice(at, 0, row);
            list.insertBefore(row.li, rows[at + 1]?.li ?? null);
            changed();
          } });
        }, { 'aria-label': `Quitar ${item.name}` })));
    return row;
  };
  const append = item => {
    const row = makeRow(item);
    rows.push(row);
    list.append(row.li);
  };
  start.forEach(append);
  paint();
  const el = h('div', {}, list, button('Añadir ingrediente', e => {
    e.currentTarget.focus();
    pickFood('Añadir ingrediente', undefined, food => { append(food); changed(); });
  }), total);
  const check = () => {
    const now = items();
    const problem = !now.length ? 'No queda ningún alimento.' : now.some(i => !(i.grams > 0)) && 'Todos los gramos deben ser mayores que 0.';
    if (problem) toast(problem);
    return !problem;
  };
  return { el, items, check };
}

/* ---------- Gemini: la clave solo viaja a Google ---------- */

const geminiKey = () => { try { return localStorage.getItem(GEMINI_KEY); } catch { return null; } };

async function gemini(path, key, body) {
  const signal = AbortSignal.timeout(30000);
  // `status` 0: la conexión se cortó, así que vale la pena probar otra vez.
  const cut = (message, e) => Object.assign(new Error(message), { status: 0, reason: `conexión cortada (${e.name}: ${e.message})`.slice(0, 160) });
  const late = () => Object.assign(new Error('Gemini tardó demasiado. Inténtalo de nuevo.'), { status: 504, reason: 'sin respuesta en 30 s' });
  let res;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-goog-api-key': key, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (signal.aborted) throw late();   // no todos los navegadores lo llaman TimeoutError
    if (!navigator.onLine) throw new Error('No hay conexión a internet.');
    throw cut('Se cortó la conexión con Gemini. Inténtalo de nuevo o cambia entre wifi y datos.', e);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw Object.assign(new Error(geminiError(res.status, text)), { status: res.status, reason: geminiReason(text) });
  }
  try {
    return await res.json();
  } catch (e) {
    throw signal.aborted ? late() : cut('La respuesta de Gemini llegó incompleta. Inténtalo de nuevo.', e);
  }
}

async function photoToJpeg(file) {
  let image;
  try { image = await createImageBitmap(file); } catch { throw new Error('No puedo leer esa imagen. Prueba con otra foto.'); }
  const scale = Math.min(1, 1280 / Math.max(image.width, image.height));
  const canvas = h('canvas', { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas.toDataURL('image/jpeg', 0.85).split(',')[1];
}

// Llamada con una foto, probando otros modelos si falla; `body(model)` y `classic(model)` arman la petición.
const askPhoto = (key, body, classic, status) => withFallback((model, old) => old
  ? gemini(`models/${model}:generateContent`, key, classic(model))
  : gemini('interactions', key, body(model)),
ms => {
  status.textContent = 'Gemini está ocupado. Reintentando…';
  return new Promise(r => setTimeout(r, ms));
});

// Botón que abre la cámara o la galería; `buttons` junta los que se bloquean mientras se analiza.
function photoPicker(buttons, label, attrs, cls, onFile) {
  const input = h('input', { type: 'file', accept: 'image/*', hidden: true, ...attrs });
  input.addEventListener('change', () => {
    const file = input.files[0];
    input.value = '';
    if (file) onFile(file);
  });
  const b = button(label, () => input.click(), { class: cls });
  buttons.push(b);
  return [b, input];
}

function directPhoto(review, result) {
  const key = geminiKey();
  if (!key) {
    return h('section', { class: 'card notice' }, h('h2', {}, 'Foto directa'),
      h('p', {}, 'Con una clave de Gemini, la app abre la cámara y calcula la comida sin copiar ni pegar.'),
      button('Configurar en Ajustes', () => show('ajustes')));
  }
  const buttons = [];
  const analyze = async (getImage, file) => {
    buttons.forEach(b => { b.disabled = true; });
    const status = h('p', { role: 'status' }, 'Analizando la foto…');
    const shot = h('img', { class: 'shot', alt: 'Foto elegida' });
    result.replaceChildren(shot, status);
    shot.onerror = () => { shot.hidden = true; };
    shot.src = track(file, shot);
    let image, used;
    const names = labelNames(foods());
    try {
      image = await getImage();
      const reply = await askPhoto(key, model => geminiBody(image, used = model, names),
        model => { used = model; return geminiClassicBody(image, names); }, status);
      review(parseGemini(reply), used, file);
    } catch (e) {
      result.replaceChildren(shot, h('p', { role: 'alert' }, e.message),
        e.details ? h('p', { class: 'muted' }, `Detalle (versión ${VERSION}): ${e.details.join(' · ')}`) : '',
        image ? h('div', { class: 'row' }, button('Reintentar con la misma foto', () => analyze(() => image, file)),
          button('Armar la lista a mano', () => review([], undefined, file))) : '', h('p'));
    }
    buttons.forEach(b => { b.disabled = false; });
  };
  const picker = (label, attrs, cls) => photoPicker(buttons, label, attrs, cls, file => analyze(() => photoToJpeg(file), file));
  return card(h('div', { class: 'row' }, picker('Hacer foto', { capture: 'environment' }, 'primary grow'), picker('Elegir imagen', {}, 'grow')),
    h('p', { class: 'muted' }, 'La foto y los nombres de tus productos se envían a Google para analizarla. Encuadra solo la comida.'));
}

function addPhoto(body, meal) {
  const paste = h('textarea', { autocomplete: 'off' });
  const promptBox = h('textarea', { readonly: true, hidden: true, 'aria-label': 'Texto para Claude', value: CLAUDE_PROMPT });
  const result = h('div');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(CLAUDE_PROMPT);
      toast('Texto copiado.');
    } catch {
      promptBox.hidden = false;
      promptBox.select();
      toast('No pude copiarlo solo: cópialo del cuadro.');
    }
  };
  const read = () => {
    try {
      review(parseClaude(paste.value));
    } catch (e) {
      result.replaceChildren(h('p', { role: 'alert' }, e.message));
    }
  };
  const review = (items, model, file) => {
    const editor = itemEditor(withLabels(items, foods()));
    const shot = file && h('img', { class: 'shot', alt: 'Foto elegida' });
    if (shot) shot.src = track(file, shot);
    result.replaceChildren(...[shot, card(h('h2', {}, 'Estimación: revisa los alimentos'), model ? h('p', { class: 'muted' }, `Analizado con ${model}`) : '', form(() => {
      if (!editor.check()) return;
      const date = addEntries(editor.items(), meal.value);
      if (!date) return;
      result.replaceChildren();
      paste.value = '';
      if (!file) return meal.dispatchEvent(new Event('change'));   // la comida ya no está vacía: quita «Repetir»
      const key = `${date}|${meal.value}`;
      show('hoy');
      storePhoto(key, file, { replace: false }).then(
        () => { if (current === 'hoy') show('hoy'); },
        () => toast('La comida se guardó, pero la foto no.'));
    }, editor.el, h('button', { type: 'submit', class: 'primary' }, 'Guardar')))].filter(Boolean));
  };

  body.append(directPhoto(review, result), result, h('details', { class: 'card', open: !geminiKey() },
    h('summary', {}, 'Copiar y pegar con Claude'),
    h('p', {}, '1. Copia el texto.'), button('Copiar texto', copy), promptBox,
    h('p', {}, '2. En la app de Claude, adjunta la foto de tu comida, pega el texto y envíalo.'),
    h('p', {}, '3. Copia la respuesta y pégala aquí.'),
    field('Respuesta de Claude', paste), button('Leer respuesta', read, { class: 'primary' })));
}

/* ---------- Comidas: ideas, plan y mis comidas ---------- */

function viewMeals() {
  const body = h('div');
  const modes = { ideas: ['Ideas', mealIdeas], plan: ['Plan', mealPlan], mias: ['Mis comidas', savedMeals], chat: ['Chat', mealChat] };
  const tabs = h('div', { class: 'row moments', role: 'group', 'aria-label': 'Tipo de comidas' });
  const open = key => {
    mealsMode = key;
    tabs.replaceChildren(...Object.entries(modes).map(([k, [label]]) =>
      button(label, () => open(k), { class: 'grow', 'aria-pressed': String(k === key) })));
    body.replaceChildren();
    modes[key][1](body);
  };
  view.append(h('h1', {}, 'Comidas'), tabs, h('p'), body);
  open(mealsMode);
}

function mealIdeas(body) {
  const date = day();
  const now = date === localDate() ? defaultMeal() : null;
  const meal = ideaMeal ?? defaultMeal();
  const entries = state.entries.filter(e => e.date === date);
  const budget = mealBudget(goal(), entries, meal, now);
  const ideas = pickIdeas(IDEAS, meal, budget, FOODS, date);
  const list = h('div');
  let start = 0;
  const draw = () => list.replaceChildren(...[0, 1, 2].map(i => ideaCard(ideas[(start + i) % ideas.length], meal, budget.kcal)));
  draw();

  body.append(...[
    h('div', { class: 'row moments', role: 'group', 'aria-label': 'Momento del día' }, Object.keys(THIS_MEAL).map(m =>
      button(MEAL_NAMES[m], () => { ideaMeal = m; body.replaceChildren(); mealIdeas(body); body.querySelector('[aria-pressed=true]').focus(); }, { class: 'grow', 'aria-pressed': String(m === meal) }))),
    h('p', {}, `Para ${THIS_MEAL[meal]}: unas ${fmt(budget.kcal)} kcal`),
    !now && h('p', { class: 'muted' }, `Se añadirá a: ${dateLabel(date)}`),
    (budget.left <= 0 || budget.low) && h('section', { class: 'card notice' }, h('p', {}, budget.left <= 0
      ? 'Ya llegaste a tu objetivo de este día. Si tienes hambre, estas son opciones ligeras; no hace falta saltarse la comida.'
      : `Te quedan unas ${fmt(budget.left)} kcal. Te muestro opciones ligeras; no hace falta saltarse la comida.`)),
    entries.some(e => e.meal === meal) && h('p', { class: 'muted' }, `Ya registraste ${THIS_MEAL[meal]}: lo que añadas se sumará.`),
    list,
    h('div', { class: 'row' }, button('Ver otras', () => {
      start = (start + 3) % ideas.length;
      draw();
      const title = list.querySelector('h2');
      list.firstChild.scrollIntoView({ block: 'start' });
      title.focus({ preventScroll: true });
    }, { class: 'grow' })),
    h('p', { class: 'muted' }, 'Porciones aproximadas, con el peso ya cocinado salvo que el nombre diga lo contrario. Datos de USDA FoodData Central y etiquetas de productos.'),
  ].filter(Boolean));
}

function chatReply({ text, meal, items, bad }, known, date) {
  const msg = { who: 'app', text, el: h('div', {}, text && h('p', { class: 'msg' }, text)) };
  if (bad) msg.el.append(h('p', { class: 'muted' }, 'La comida propuesta tenía cifras imposibles y no la muestro. Pídela de otra forma.'));
  if (!items.length) return msg;
  const editor = itemEditor(matchFoods(items, known));
  const select = mealSelect(meal ?? defaultMeal());
  const save = h('button', { type: 'submit', class: 'primary' }, 'Guardar');
  const saveBox = h('div'), note = h('p', { class: 'muted' });
  const draw = () => { note.textContent = `Se añadirá a: ${dateLabel(date)}${msg.old ? '. Hay una propuesta más reciente abajo' : ''}`; note.hidden = msg.saved || (date === localDate() && !msg.old); };
  msg.items = editor.items;
  msg.draw = draw;
  draw();
  msg.el.append(card(form(() => {
    if (!editor.check() || !addEntries(editor.items(), select.value, undefined, date)) return;
    msg.saved = true;
    draw();
    save.disabled = true;
    save.textContent = 'Guardado';
  }, editor.el, field('Momento del día', select), note, h('div', { class: 'row' }, save,
    button('Guardar en Mis comidas', () => saveAsMeal(saveBox, mealTitle(editor.items()).slice(0, 60), () => editor.check() && editor.items())))), saveBox));
  return msg;
}

async function sendChat() {
  const message = chatText.trim(), key = geminiKey();
  if (!message || chatBusy || !key) return;
  const date = day();
  const prompt = chatPrompt({
    date, today: localDate(), now: defaultMeal(), goal: goal(), entries: state.entries, message,
    foods: foods().map(f => f.name), usual: [...new Set([...Object.keys(SHOP), ...labelNames(foods())])],
    history: chat.map(m => ({ who: m.who, text: m.text, items: m.items?.().filter(i => i.grams > 0), saved: m.saved })),
  });
  const known = [...foods(), ...state.entries.filter(e => e.date === date || e.date === addDays(date, -1))];
  const mine = { who: 'yo', text: message, el: h('p', { class: 'msg me' }, message) };
  chat.push(mine);
  chatText = '';
  chatError = [];
  chatBusy = true;
  chatStatus = 'Pensando…';
  drawChat();
  try {
    const reply = await withFallback((model, classic) => classic
      ? gemini(`models/${model}:generateContent`, key, chatClassicBody(prompt))
      : gemini('interactions', key, chatBody(prompt, model)),
    ms => {
      chatStatus = 'Gemini está ocupado. Reintentando…';
      drawChat();
      return new Promise(r => setTimeout(r, ms));
    });
    const answer = chatReply(parseChat(reply), known, date);
    if (answer.items) for (const m of chat) if (m.items) { m.old = true; m.draw(); }
    chat.push(answer);
    chatBusy = false;
    drawChat();
    mine.el.scrollIntoView({ block: 'start' });   // la tarjeta es más alta que la pantalla: se lee desde la pregunta
  } catch (e) {
    chat = chat.filter(m => m !== mine);
    chatText = message;
    chatError = [h('p', { role: 'alert' }, e.message),
      e.details ? h('p', { class: 'muted' }, `Detalle (versión ${VERSION}): ${e.details.join(' · ')}`) : ''];
    chatBusy = false;
    drawChat();
  }
}

function mealChat(body) {
  if (!geminiKey()) {
    body.append(h('section', { class: 'card notice' }, h('h2', {}, 'Chat'),
      h('p', {}, 'Con una clave de Gemini puedes contarle a la app qué comiste o pedirle ideas.'),
      button('Configurar en Ajustes', () => show('ajustes'))));
    return;
  }
  const log = h('div', { role: 'log', 'aria-live': 'polite' });
  const input = h('textarea', { rows: 2, maxlength: 500, autocomplete: 'off', value: chatText });
  input.addEventListener('input', () => { chatText = input.value; });
  const examples = h('div', {}, ['Me comí 2 huevos y una arepa', '¿Qué ceno con pollo y arroz?', '¿Cuánta proteína me falta?'].map(text =>
    h('p', {}, button(text, () => { input.value = chatText = text; input.focus(); }))));
  const status = h('p', { role: 'status' }), error = h('div');
  const send = h('button', { type: 'submit', class: 'primary' }, 'Enviar');
  const clear = button('Borrar conversación', () => { chat = []; chatError = []; drawChat(); });
  drawChat = () => {
    const nodes = chat.map(m => m.el);
    chat.forEach(m => m.draw?.());   // «Hoy» cambia al pasar la medianoche
    [...log.children].filter(el => !nodes.includes(el)).forEach(el => el.remove());
    log.append(...nodes.filter(el => el.parentNode !== log));   // solo lo nuevo, para no releerlo todo
    examples.hidden = chat.length > 0;
    clear.hidden = !chat.length;
    input.value = chatText;
    input.disabled = send.disabled = clear.disabled = chatBusy;
    status.textContent = chatBusy ? chatStatus : '';
    error.replaceChildren(...chatError);
  };
  const date = day();
  body.append(h('div', { class: 'chat' }, date !== localDate() && h('p', { class: 'muted' }, `Se añadirá a: ${dateLabel(date)}`),
    examples, log, status, error, form(sendChat, field('Mensaje', input), send),
    h('p', { class: 'muted' }, 'Se envía a Google lo que escribas, los alimentos de la app, tu objetivo, lo que te queda y las comidas de ese día y el anterior. No se envían tu peso, edad ni fotos. La conversación se borra al cerrar la app.'),
    clear));
  drawChat();
}

const thumb = items => {
  const key = coverFor(items);
  return key && h('img', { class: 'cardpic', src: `./img/${key}.webp`, alt: '', loading: 'lazy' });
};

// `expected`: kcal previstas para la comida. `plan` ({ day, redraw }) solo desde el plan, donde añadir no lleva a Hoy.
function ideaCard(idea, meal, expected, plan) {
  const base = IDEAS.find(i => i.name === idea.name);
  const units = new Map(base.items.map(([name, , unit]) => [name, unit]));
  const summary = h('p', { 'aria-live': 'polite' }), portions = h('p', { class: 'muted' });
  const gap = h('p', { class: 'warn', 'aria-live': 'polite' });
  const draft = plan && `${plan.day}|${meal}|${idea.name}`, unsaved = plan && drafts[draft];
  let touched = idea.edited || !!unsaved;
  const update = () => {
    const now = editor.items().map(i => ({ ...i, grams: i.grams > 0 ? i.grams : 0 }));
    const t = totals(now);
    portions.textContent = now.map(i => {
      const count = +(i.grams / units.get(i.name)).toFixed(6);
      return `${i.name} ${dec(i.grams)} g` + (count > 0 && Number.isInteger(count) ? ` (${count} ${count === 1 ? 'unidad' : 'unidades'})` : '');
    }).join(' · ');
    summary.textContent = `${fmt(t.kcal)} kcal · P ${fmt(t.protein)} g · C ${fmt(t.carbs)} g · G ${fmt(t.fat)} g`;
    const diff = t.kcal - expected;
    gap.textContent = `Unas ${fmt(Math.abs(diff))} kcal ${diff < 0 ? 'menos' : 'más'} de lo previsto para ${THIS_MEAL[meal]}.`;
    gap.hidden = !touched || Math.abs(diff) <= 0.05 * expected;
  };
  const editor = itemEditor(unsaved || idea.items, () => {
    touched = true;
    if (plan) drafts[draft] = editor.items();
    update();
  });
  update();
  const saveBox = h('div');
  const savePlan = (items, message) => {
    if (!commit(s => { s.plan = editPlan(s.plan, plan.day, meal, items); })) return;
    delete drafts[draft];
    plan.redraw(`[data-edit=${meal}]`);
    toast(message);
  };
  const actions = plan
    ? [button('Guardar en el plan', () => { if (editor.check()) savePlan(editor.items(), 'Guardado en el plan.'); }),
      idea.edited && button('Volver a la original', () => savePlan(null, 'Vuelve la idea original.'))]
    : button('Guardar en Mis comidas', () => saveAsMeal(saveBox, idea.name, () => editor.check() && editor.items()));
  const fields = h('div', { hidden: !unsaved }, editor.el, h('div', { class: 'row' }, actions), h('p'));
  const edit = button('Editar', () => {
    fields.hidden = !fields.hidden;
    edit.setAttribute('aria-expanded', String(!fields.hidden));
  }, { 'data-edit': meal, 'aria-expanded': String(!!unsaved), 'aria-label': `Editar: ${idea.name}` });
  const logged = plan && h('p', { class: 'muted', hidden: !state.entries.some(e => e.date === day() && e.meal === meal) },
    `Ya registraste ${THIS_MEAL[meal]}: lo que añadas se sumará.`);
  // El nombre de la comida se pide en otro formulario, fuera de este.
  return card(thumb(idea.items), form(() => {
    if (!editor.check()) return;
    if (!addEntries(editor.items(), meal, `«${idea.name}» añadida a ${MEAL_NAMES[meal].toLowerCase()} (${dateLabel(day()).toLowerCase()}).`)) return;
    if (plan) logged.hidden = false;
    else show('hoy');
  }, h('h2', { tabindex: '-1' }, idea.name + (idea.edited ? ' (editada)' : '')), summary, portions, base.how && !idea.edited && h('p', { class: 'muted' }, `Cómo hacerlo: ${base.how}`), gap, fields, logged,
  h('div', { class: 'row' }, h('button', { type: 'submit', class: 'primary', 'aria-label': `Añadir: ${idea.name}` }, 'Añadir'), edit)), saveBox);
}

// Sin almacenamiento, o con algo que no es una lista, la compra aparece sin marcar.
function readMarks() {
  try {
    const marks = JSON.parse(localStorage.getItem(SHOP_KEY));
    return new Set(Array.isArray(marks) ? marks : []);
  } catch { return new Set(); }
}
function writeMarks(marks) {
  try { localStorage.setItem(SHOP_KEY, JSON.stringify([...marks])); } catch { /* solo se pierden las marcas */ }
}

function mealPlan(body) {
  const t = goal();
  const summary = `${GOAL_TEXT[goalKind()].name}: unas ${fmt(t.kcal)} kcal al día.`;
  const footnote = h('p', { class: 'muted' }, 'Orientativo: no sustituye a un nutricionista.');
  const redraw = focus => {
    const y = window.scrollY;
    body.replaceChildren();
    mealPlan(body);
    window.scrollTo(0, y);
    body.querySelector(focus)?.focus({ preventScroll: true });
  };
  const create = () => {
    const previous = state.plan, marks = readMarks();
    if (!commit(s => { s.plan = planWeek(IDEAS, t, FOODS, Date.now() % 2147483646 + 1); })) return;
    writeMarks([]);
    drafts = {};
    redraw('[data-day][aria-pressed=true]');
    if (previous) toast('Plan nuevo creado.', { label: 'Deshacer', run: () => {
      if (!commit(s => { s.plan = previous; })) return;
      writeMarks(marks);
      show(current);
    } });
  };

  const { plan } = state;
  if (!plan) {
    body.append(card(h('p', {}, summary), button('Crear mi plan', create, { class: 'primary' })), footnote);
    return;
  }
  const date = day();
  const chosen = planDay ?? (new Date(`${date}T12:00`).getDay() + 6) % 7;
  const dishes = Object.keys(THIS_MEAL).map(meal => [meal, planMeal(IDEAS, t, FOODS, plan[chosen], meal)]);
  const sum = totals(dishes.flatMap(([, idea]) => idea.items));
  // Las porciones no crecen sin límite: con metas muy altas, o tras cambiar de meta, el día puede no cuadrar.
  const short = [Math.abs(sum.kcal - t.kcal) > 0.06 * t.kcal && `${fmt(Math.abs(sum.kcal - t.kcal))} kcal ${sum.kcal < t.kcal ? 'menos' : 'más'}`,
    sum.protein < 0.95 * t.protein && `${fmt(t.protein - sum.protein)} g menos de proteína`].filter(Boolean).join(' y ');

  body.append(...[
    h('div', { class: 'row between' }, h('p', { class: 'grow' }, summary), button('Cambiar', () => show('ajustes'), { 'aria-label': 'Cambiar mi meta' })),
    h('div', { class: 'week', role: 'group', 'aria-label': 'Día de la semana' }, DAYS.map((name, i) =>
      button('LMXJVSD'[i], () => { planDay = i; redraw('[data-day][aria-pressed=true]'); },
        { 'data-day': i, 'aria-label': name, 'aria-pressed': String(i === chosen) }))),
    h('p', {}, `Total del ${DAYS[chosen]}: ${fmt(sum.kcal)} kcal · ${fmt(sum.protein)} g de proteína`),
    short && h('p', { class: 'warn' }, `Este día queda con ${short} que tu objetivo. Cambia alguna comida o crea otro plan.`),
    h('p', { class: 'muted' }, `Se añadirá a: ${dateLabel(date)}`),
    ...dishes.flatMap(([meal, idea]) => [h('div', { class: 'row between' }, h('b', { class: 'grow' }, MEAL_NAMES[meal]),
      button('Cambiar', () => {
        if (commit(s => { s.plan = swapMeal(IDEAS, s.plan, chosen, meal); })) redraw(`[data-swap=${meal}]`);
      }, { 'data-swap': meal, 'aria-label': `Cambiar comida: ${idea.name}` })),
    ideaCard(idea, meal, totals(planIdea(IDEAS, t, FOODS, meal, idea.name).items).kcal, { day: chosen, redraw })]),
    h('div', { class: 'row' }, button('Lista de compra', openShopping, { class: 'primary grow' }), button('Crear otro plan', create, { class: 'grow' })),
    footnote,
  ].filter(Boolean));
}

function openShopping() {
  if (!state.plan || detail) return;
  const sections = shoppingList(IDEAS, SHOP, state.plan, goal(), FOODS);
  const marks = readMarks();
  const amount = i => `${fmt(i.amount)} ${i.unit === 'g' ? 'g' : i.amount === 1 ? 'unidad' : 'unidades'}`;
  const note = 'Cantidades aproximadas en crudo para una persona. Resta lo que ya tengas en casa.';

  const dlg = h('dialog', { class: 'det list', 'aria-label': 'Lista de compra' });
  const close = () => {
    document.body.append(toastBox);
    if (dlg.open) dlg.close();
    dlg.remove();
    if (detail === dlg) detail = null;
  };
  dlg.addEventListener('close', close);

  const share = async () => {
    const text = ['Lista de compra', ...sections.map(s => [s.section, ...s.items.map(i => `- ${i.label}: ${amount(i)}`)].join('\n'))].join('\n\n');
    if (navigator.share) {
      try { return await navigator.share({ text }); } catch (e) { if (e.name === 'AbortError') return; }
    }
    try {
      await navigator.clipboard.writeText(text);
      toast('Lista copiada.');
    } catch {
      toast('No se pudo compartir ni copiar la lista.');
    }
  };

  dlg.append(h('div', { class: 'row between' }, h('h2', {}, 'Lista de compra'), button('✕', close, { 'aria-label': 'Cerrar' })),
    h('p', { class: 'muted' }, note),
    ...sections.map(s => card(h('h2', {}, s.section), s.items.map(i => {
      const text = `${i.label}: ${amount(i)}`;   // con la cantidad: si cambia, deja de estar marcado
      const box = h('input', { type: 'checkbox', checked: marks.has(text) });
      box.addEventListener('change', () => {
        if (box.checked) marks.add(text);
        else marks.delete(text);
        writeMarks(marks);
      });
      return h('label', { class: 'check' }, box, h('span', {}, text));
    }))),
    button('Compartir', share, { class: 'primary' }));
  document.body.append(dlg);
  detail = dlg;
  dlg.showModal();
}

function savedMeals(body) {
  if (!state.meals.length) {
    body.append(h('p', { class: 'muted' }, 'Guarda una comida desde Hoy con «Guardar como comida» y podrás repetirla aquí.'));
  }
  for (const saved of state.meals) {
    const meal = mealSelect();
    const inputs = saved.items.map(i => numberInput(dec(i.grams)));
    body.append(card(thumb(saved.items), h('h2', {}, saved.name), h('p', { class: 'muted' }, `${fmt(totals(saved.items).kcal)} kcal`),
      form(() => {
        const items = saved.items.map((i, n) => ({ ...i, grams: parseNum(inputs[n].value) }));
        if (items.some(i => !(i.grams > 0))) return toast('Todos los gramos deben ser mayores que 0.');
        addEntries(items, meal.value, `«${saved.name}» añadida (${dateLabel(day()).toLowerCase()}).`);
      }, saved.items.map((i, n) => field(`${i.name}: gramos`, inputs[n])), field('Momento del día', meal),
      h('div', { class: 'row' }, h('button', { type: 'submit', class: 'primary' }, 'Añadir'),
        button('Borrar', () => {
          const index = state.meals.findIndex(m => m.id === saved.id);
          if (!commit(s => s.meals.splice(index, 1))) return;
          show('comidas');
          toast('Comida borrada.', { label: 'Deshacer', run: () => { if (commit(s => s.meals.splice(index, 0, saved))) show(current); } });
        }, { 'aria-label': `Borrar ${saved.name}` })))));
  }
}

/* ---------- Progreso ---------- */

// `points`: { date, value }, por fecha.
function lineChart(points, today, unit, days, label) {
  const values = points.map(p => p.value);
  const min = Math.min(...values) - 0.5, max = Math.max(...values) + 0.5;
  const x = d => 40 + (days - 1 - daysBetween(d, today)) * (290 / (days - 1));
  const y = v => 10 + (max - v) / (max - min) * 120;
  const line = points.map(p => `${x(p.date)},${y(p.value)}`).join(' ');
  const svg = svgEl('svg', { class: 'chart', viewBox: '0 0 340 160', role: 'slider', tabindex: '0', 'aria-label': label,
    'aria-valuemin': 1, 'aria-valuemax': points.length });
  const rule = svgEl('line', { y1: 4, y2: 134 }), dot = svgEl('circle', { r: 7, class: 'now' });
  const gradient = svgEl('linearGradient', { id: `area-${unit}`, x1: 0, y1: 0, x2: 0, y2: 1 });
  gradient.append(svgEl('stop', { 'stop-color': '#f0b08c', 'stop-opacity': '.4' }), svgEl('stop', { offset: 1, 'stop-color': '#f0b08c', 'stop-opacity': 0 }));
  svg.append(gradient,
    svgEl('text', { x: 0, y: 14 }, nf1.format(max)), svgEl('text', { x: 0, y: 134 }, nf1.format(min)),
    svgEl('text', { x: 40, y: 156 }, `Hace ${days} días`), svgEl('text', { x: 330, y: 156, 'text-anchor': 'end' }, 'Hoy'),
    svgEl('polygon', { fill: `url(#area-${unit})`, points: `${x(points[0].date)},140 ${line} ${x(points.at(-1).date)},140` }),
    svgEl('polyline', { points: line }),
    ...points.map(p => svgEl('circle', { cx: x(p.date), cy: y(p.value), r: 3 })), rule, dot);
  const readout = h('p', { class: 'readout' });
  let at;
  const pick = i => {
    at = Math.max(0, Math.min(points.length - 1, i));
    const p = points[at], diff = p.value - values[0];
    rule.setAttribute('x1', x(p.date)); rule.setAttribute('x2', x(p.date));
    dot.setAttribute('cx', x(p.date)); dot.setAttribute('cy', y(p.value));
    const text = `${dateLabel(p.date)}: ${nf1.format(p.value)} ${unit} (${diff > 0 ? '+' : ''}${nf1.format(diff)} ${unit} desde el primero)`;
    readout.textContent = text;
    svg.setAttribute('aria-valuenow', at + 1);
    svg.setAttribute('aria-valuetext', text);
  };
  const touch = e => {
    const box = svg.getBoundingClientRect(), px = (e.clientX - box.left) / box.width * 340;
    pick(points.reduce((best, p, i) => Math.abs(x(p.date) - px) < Math.abs(x(points[best].date) - px) ? i : best, 0));
  };
  svg.addEventListener('pointerdown', e => { svg.setPointerCapture(e.pointerId); touch(e); });
  svg.addEventListener('pointermove', e => { if (e.buttons) touch(e); });
  svg.addEventListener('keydown', e => {
    const n = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (n) { e.preventDefault(); pick(at + n); }
  });
  pick(points.length - 1);
  return [readout, svg];
}

// Portada del día elegido y calendario del mes con las miniaturas de cada día.
function progressDays() {
  const today = localDate();
  const byDay = state.entries.reduce((map, e) => map.set(e.date, [...map.get(e.date) ?? [], e]), new Map());
  // La comida con más calorías representa al día.
  const main = entries => MEALS.map(meal => [meal, entries.filter(e => e.meal === meal)]).filter(([, l]) => l.length)
    .sort((a, b) => totals(b[1]).kcal - totals(a[1]).kcal)[0];
  const long = (d, options) => new Intl.DateTimeFormat('es', options).format(new Date(`${d}T12:00`));
  const head = h('div', { class: 'ph' }), cal = h('div', { class: 'cal' });

  const drawHead = () => {
    const date = progDay ?? today, entries = byDay.get(date) ?? [];
    const best = main(entries);
    const pic = h('div', { class: 'pic' });
    const left = Math.round(goal().kcal - totals(entries).kcal);
    const foot = h('div', { class: 'cap' }, h('small', {}, long(date, { weekday: 'long', day: 'numeric', month: 'long' })),
      h('b', {}, best ? mealTitle(best[1]) : 'Sin comidas registradas'),
      best && h('span', {}, `${fmt(totals(entries).kcal)} kcal en el día, ${fmt(Math.abs(left))} por ${left < 0 ? 'encima' : 'debajo'}`));
    head.replaceChildren(pic, foot);
    if (best) cover(pic, date, best[0], best[1], { foot });
    else pic.classList.add('plain');
    foot.append(button('Ver este día', () => {
      selectedDay = date >= today ? null : date;
      memo = {};
      show('hoy');
    }, { class: 'primary' }));
  };

  const drawCal = () => {
    const month = progMonth ?? today.slice(0, 7);
    const { offset, days } = monthDays(`${month}-01`);
    const go = date => { progMonth = date.slice(0, 7); drawCal(); };
    const cells = days.map(date => {
      const entries = byDay.get(date) ?? [], best = main(entries);
      const pic = h('span', { class: 'thumb' });
      const b = button([pic, h('b', {}, String(Number(date.slice(8))))], () => {
        progDay = date;
        cells.forEach(c => c.setAttribute('aria-pressed', String(c === b)));
        drawHead();
      }, { disabled: date > today, 'aria-pressed': String(date === (progDay ?? today)),
        'aria-label': `${long(date, { day: 'numeric', month: 'long' })}, ${entries.length ? `${fmt(totals(entries).kcal)} kcal` : 'sin registros'}` });
      if (best) cover(pic, date, best[0], best[1], { mini: true });
      return b;
    });
    cal.replaceChildren(
      h('div', { class: 'month' },
        button('‹', () => go(addDays(days[0], -1)), { 'aria-label': 'Mes anterior' }),
        h('h2', {}, long(days[0], { month: 'long', year: 'numeric' })),
        button('›', () => go(addDays(days.at(-1), 1)), { 'aria-label': 'Mes siguiente', disabled: month >= today.slice(0, 7) })),
      ...[...'LMXJVSD'].map(d => h('span', { class: 'wd', 'aria-hidden': 'true' }, d)),
      ...Array.from({ length: offset }, () => h('span')), ...cells);
  };

  view.append(h('h1', { class: 'sr' }, 'Progreso'), head, cal);
  drawHead();
  drawCal();
}

function viewProgress() {
  const today = localDate();
  const weights = sortedWeights();
  const recent = weights.filter(w => w.date >= addDays(today, -29) && w.date <= today);
  const input = numberInput();
  progressDays();

  view.append(card(h('h2', {}, 'Peso'), h('p', { class: 'muted' }, `Último registro: ${nf1.format(weights.at(-1).kg)} kg`),
    recent.length ? lineChart(recent.map(w => ({ date: w.date, value: w.kg })), today, 'kg', 30, 'Peso de los últimos 30 días') : h('p', {}, 'Sin registros en los últimos 30 días.')));

  view.append(card(form(() => {
    const kg = parseNum(input.value);
    if (kg === null || kg < 30 || kg > 300) return toast('Escribe un peso entre 30 y 300 kg.');
    const date = localDate();
    if (commit(s => { s.weights = [...s.weights.filter(w => w.date !== date), { date, kg }]; })) {
      show('progreso');
      toast('Peso guardado.');
    }
  }, field('Peso de hoy (kg)', input), h('button', { type: 'submit', class: 'primary' }, 'Registrar peso'))));

  view.append(measuresCard(trend(state.weights, today), today));

  const week = state.entries.filter(e => e.date >= addDays(today, -6) && e.date <= today);
  const days = new Set(week.map(e => e.date)).size;
  const t = trend(state.weights, today);
  const { profile } = state;
  const kind = goalKind();
  view.append(card(h('h2', {}, 'Última semana'),
    h('p', {}, days ? `Media: ${fmt(totals(week).kcal / days)} kcal al día (${days} ${days === 1 ? 'día' : 'días'} con registros).` : 'Sin comidas registradas.'),
    h('p', {}, t ? `Ritmo: ${t.pctPerWeek > 0 ? '+' : ''}${nf1.format(t.pctPerWeek)} % de peso por semana.` : 'Para ver el ritmo, registra al menos 3 pesos en cada una de las dos últimas semanas.'),
    h('p', { class: 'muted' }, GOAL_TEXT[kind].pace)));

  if (profile.goalKg && kind !== 'mantener') view.append(goalCard(profile.goalKg, t, today));
  const change = advice(t, daysBetween(weights[0].date, today) + 1, kind);
  if (!change || (profile.adjustedOn && daysBetween(profile.adjustedOn, today) < 14)) return;
  const now = goal(), next = goal({ ...profile, adjust: profile.adjust + change });
  if (now.kcal === next.kcal) return;
  view.append(h('section', { class: 'card notice' }, h('h2', {}, 'Sugerencia'),
    h('p', {}, GOAL_TEXT[kind][change < 0 ? 'less' : 'more']),
    h('p', {}, `Puedes cambiar el objetivo de ${fmt(now.kcal)} a ${fmt(next.kcal)} kcal.`),
    button('Aceptar', () => {
      if (commit(s => { s.profile.adjust += change; s.profile.adjustedOn = today; })) {
        show('progreso');
        toast('Objetivo actualizado.');
      }
    }, { class: 'primary' })));
}

function measuresCard(weightTrend, today) {
  const rows = [...state.measures ?? []].sort((a, b) => a.date.localeCompare(b.date));
  const inputs = { cintura: numberInput(), cadera: numberInput(), brazo: numberInput() };
  const label = key => key[0].toUpperCase() + key.slice(1);
  const input = key => field(`${label(key)} (cm)`, inputs[key]);

  const save = () => {
    const values = {};
    for (const [key, [min, max]] of Object.entries(MEASURES)) {
      const text = inputs[key].value.trim();
      if (!text) continue;
      const cm = parseNum(text);
      if (cm === null || cm < min || cm > max) return toast(`${label(key)}: escribe entre ${min} y ${max} cm.`);
      values[key] = cm;
    }
    const date = localDate();
    const old = state.measures?.find(m => m.date === date);
    // La cintura es obligatoria, salvo al corregir otra medida de un día que ya la tiene.
    if (values.cintura === undefined && old?.cintura === undefined) return toast('Escribe la medida de la cintura.');
    if (!Object.keys(values).length) return toast('Escribe al menos una medida.');
    if (commit(s => { s.measures = [...(s.measures ?? []).filter(m => m.date !== date), { ...old, date, ...values }]; })) {
      show('progreso');
      toast('Medidas guardadas.');
    }
  };

  const lines = Object.keys(MEASURES).flatMap(key => {
    const last = rows.findLast(m => m[key] !== undefined);
    if (!last) return [];
    const t = measureTrend(rows, key, today);
    let change = '';
    if (t) {
      const span = t.days < 14 ? `${t.days} ${t.days === 1 ? 'día' : 'días'}` : `${Math.round(t.days / 7)} semanas`;
      const diff = Math.round(t.diff * 10) / 10;
      change = diff ? `, ${nf1.format(Math.abs(diff))} cm ${diff < 0 ? 'menos' : 'más'} en ${span}` : `, sin cambios en ${span}`;
    }
    return h('p', {}, `${label(key)}: ${nf1.format(last[key])} cm${change}`);
  });

  const points = rows.filter(m => m.cintura !== undefined && m.date >= addDays(today, -89) && m.date <= today)
    .map(m => ({ date: m.date, value: m.cintura }));
  const waist = measureTrend(rows, 'cintura', today);

  const removeLast = () => {
    const last = rows.at(-1);
    const index = state.measures.findIndex(m => m.date === last.date);
    const removed = state.measures[index];
    if (!commit(s => s.measures.splice(index, 1))) return;
    show('progreso');
    toast('Medida borrada.', { label: 'Deshacer', run: () => { if (commit(s => s.measures.splice(index, 0, removed))) show(current); } });
  };

  return card(h('h2', {}, 'Medidas'),
    h('p', { class: 'muted' }, 'Mide la cintura a la altura del ombligo, por la mañana y sin apretar. Basta una vez por semana.'),
    form(save, input('cintura'), h('details', {}, h('summary', {}, 'Añadir cadera y brazo (opcional)'), input('cadera'), input('brazo')),
      h('p'), h('button', { type: 'submit', class: 'primary' }, 'Guardar medidas')),
    lines.length ? h('p') : null, lines,
    waist?.diff < 0 && weightTrend && Math.abs(weightTrend.pctPerWeek) <= 0.25
      ? h('p', {}, 'Tu cintura baja aunque el peso se mantenga: puede ser buena señal.') : null,
    points.length ? lineChart(points, today, 'cm', 90, 'Cintura de los últimos 90 días') : null,
    rows.length ? [h('p'), button('Borrar última medida', removeLast)] : null);
}

function goalCard(goalKg, t, today) {
  const { tdee, kcal } = goal();
  const f = forecast({ kg: lastWeight(), goalKg, trend: t, deficit: tdee - kcal, today, up: goalKind() === 'musculo' });
  const meta = `${nf1.format(goalKg)} kg`;
  const month = d => new Intl.DateTimeFormat('es', { month: 'long', year: 'numeric' }).format(new Date(`${d}T12:00`));
  return card(h('h2', {}, 'Peso meta'),
    !f ? h('p', {}, `Con los datos actuales no puedo estimar cuándo llegarías a ${meta}.`)
      : f.reached ? h('p', {}, `Has llegado a tu peso meta de ${meta}.`)
        : [h('p', {}, `A este ritmo llegarías a ${meta} hacia ${month(f.date)}.`),
          h('p', { class: 'muted' }, `Es orientativo. Calculado con ${f.source === 'real' ? 'tu ritmo real de las dos últimas semanas' : 'tu objetivo de calorías, porque aún faltan pesos'}.`)]
  );
}

/* ---------- Ajustes: perfil y copia ---------- */

function resultCard() {
  const t = goal();
  return h('section', { class: 'card notice' }, h('h2', {}, 'Tu objetivo diario'),
    h('p', {}, `${GOAL_TEXT[goalKind()].name}: ${fmt(t.kcal)} kcal y ${fmt(t.protein)} g de proteína.`),
    h('p', { class: 'muted' }, `Gasto estimado: ${fmt(t.tdee)} kcal al día.`),
    t.reason ? h('p', {}, t.reason === 'minimo' && t.kcal === t.tdee ? REASONS.gastoBajo : REASONS[t.reason]) : null);
}

function viewSettings() {
  const p = state.profile;
  const ready = p && state.weights.length;
  view.append(h('h1', {}, ready ? 'Ajustes' : 'Tu perfil'));
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1);
  const installed = navigator.standalone || matchMedia('(display-mode: standalone)').matches;
  if (!ready && ios && !installed) {
    view.append(h('section', { class: 'card notice' },
      h('h2', {}, 'Antes de empezar: instala la app'),
      h('p', {}, 'En Safari, toca Compartir → Añadir a pantalla de inicio y abre la app desde el icono. Los datos que guardes en Safari no pasan a la app instalada.')));
  }
  const result = h('div');
  if (ready) result.append(resultCard());

  const kg = lastWeight();
  const sex = h('select', { value: p?.sex ?? '' }, h('option', { value: '' }, 'Elige'), h('option', { value: 'h' }, 'Hombre'), h('option', { value: 'm' }, 'Mujer'));
  const birth = numberInput(p ? String(p.birthYear) : '', { inputmode: 'numeric' });
  const height = numberInput(p ? dec(p.heightCm) : '');
  const weight = numberInput(kg ? dec(kg) : '');
  const activity = h('select', { value: String(p?.activity ?? 1.375) },
    h('option', { value: '1.2' }, 'Poca: trabajo sentado, casi sin ejercicio'),
    h('option', { value: '1.375' }, 'Ligera: ejercicio 1 a 3 días por semana'),
    h('option', { value: '1.55' }, 'Moderada: ejercicio 3 a 5 días por semana'),
    h('option', { value: '1.725' }, 'Alta: ejercicio intenso 6 o 7 días'));
  const deficit = h('select', { value: String(p?.deficit ?? 400) },
    [300, 400, 500].map(d => h('option', { value: String(d) }, `${d} kcal menos al día`)));
  const aim = h('select', { value: p?.goal ?? 'perder' },
    Object.entries(GOAL_TEXT).map(([value, { name }]) => h('option', { value }, name)));
  const milk = h('input', { type: 'checkbox', checked: p?.milkWarning !== false });
  const goalWeight = numberInput(p?.goalKg ? dec(p.goalKg) : '');
  const strength = h('p', { class: 'muted' }, 'Esta meta necesita entrenamiento de fuerza.');
  const deficitField = field('Déficit', deficit), goalWeightField = field('Peso meta (kg), opcional', goalWeight);
  const fitFields = () => {
    deficitField.hidden = aim.value !== 'perder';
    strength.hidden = !['recomponer', 'musculo'].includes(aim.value);
    goalWeightField.hidden = aim.value === 'mantener';
  };
  aim.addEventListener('change', fitFields);
  fitFields();

  view.append(result, card(form(() => {
    const year = new Date().getFullYear();
    const by = parseNum(birth.value), cm = parseNum(height.value), w = parseNum(weight.value);
    if (!sex.value) return toast('Elige el sexo.');
    if (!Number.isInteger(by) || by < 1900 || by > year) return toast('Escribe tu año de nacimiento, por ejemplo 1996.');
    if (cm === null || cm < 120 || cm > 230) return toast('La altura debe estar entre 120 y 230 cm.');
    if (w === null || w < 30 || w > 300) return toast('El peso debe estar entre 30 y 300 kg.');
    // Si no se toca, el peso meta se conserva tal cual, aunque ya se haya alcanzado.
    const changed = !!p && aim.value !== (p.goal ?? 'perder');
    let goalKg = p?.goalKg;
    if (aim.value !== 'mantener') {
      const up = aim.value === 'musculo';
      const fits = x => up ? x > w && x / (cm / 100) ** 2 <= 30 : x < w;
      if (goalWeight.value !== (p?.goalKg ? dec(p.goalKg) : '')) {
        goalKg = goalWeight.value.trim() ? parseNum(goalWeight.value) : undefined;
        if (goalKg !== undefined && (goalKg === null || !fits(goalKg))) {
          return toast(up ? 'El peso meta debe ser mayor que tu peso actual y no pasar de un IMC de 30.' : 'El peso meta debe ser un número menor que tu peso actual.');
        }
      } else if (changed && goalKg !== undefined && !fits(goalKg)) goalKg = undefined;
      if (goalKg !== undefined && goalKg / (cm / 100) ** 2 < 18.5) return toast('Ese peso meta queda por debajo de un IMC de 18,5. Elige uno más alto.');
    }
    const ok = commit(s => {
      s.profile = {
        sex: sex.value, birthYear: by, heightCm: cm, activity: Number(activity.value), deficit: Number(deficit.value),
        // Con otra meta, el ajuste acumulado y el ritmo anterior ya no sirven.
        adjust: changed ? 0 : s.profile?.adjust ?? 0, adjustedOn: changed ? localDate() : s.profile?.adjustedOn ?? null,
        goal: aim.value, milkWarning: milk.checked,
        ...(goalKg !== undefined && { goalKg }),
      };
      // Solo se anota un peso si es nuevo, para no inventar registros en la tendencia.
      if (weight.value !== (kg ? dec(kg) : '')) {
        const date = localDate();
        s.weights = [...s.weights.filter(x => x.date !== date), { date, kg: w }];
      }
    });
    if (!ok) return;
    show('ajustes');
    view.querySelector('h1').after(button('Ir a Hoy', () => show('hoy'), { class: 'primary' }), h('p'));
  },
  field('Sexo (para la fórmula)', sex), field('Año de nacimiento', birth), field('Altura (cm)', height), field('Peso (kg)', weight),
  field('Actividad', activity), field('Mi meta', aim), strength, deficitField, goalWeightField,
  h('label', { class: 'check' }, milk, h('span', {}, 'Avisar de la leche con lactosa')),
  h('button', { type: 'submit', class: 'primary' }, ready ? 'Guardar cambios' : 'Calcular mi objetivo'))),
  ready ? remindersCard() : '', ready ? geminiCard() : '', backupCard(), h('p', { class: 'muted' }, `Versión ${VERSION}`));
}

function remindersCard() {
  const rows = MEALS.map(meal => {
    const saved = state.reminders?.[meal];
    const on = h('input', { type: 'checkbox', checked: !!saved });
    const time = h('input', { type: 'time', value: saved ?? MEAL_TIMES[meal], 'aria-label': `Hora de ${TO_MEAL[meal]}` });
    return { meal, on, time };
  });
  const siri = h('div');
  const draw = () => {
    const active = MEALS.filter(m => state.reminders?.[m]);
    siri.replaceChildren(...active.length ? [
      h('p', {}, 'Para que el iPhone te avise con la app cerrada, dile a Siri:'),
      h('ul', {}, active.map(m => {
        const t = state.reminders[m];
        return h('li', { class: 'say' }, `«Recuérdame registrar ${TO_MEAL[m]} todos los días a ${t.startsWith('01') ? 'la' : 'las'} ${t}»`);
      })),
      h('p', { class: 'muted' }, 'Se guardan en la app Recordatorios del iPhone. Si cambias aquí una hora o la quitas, cámbiala también allí.')] : []);
  };
  draw();
  return card(h('h2', {}, 'Recordatorios'),
    h('p', { class: 'muted' }, 'Pasada la hora, Hoy te muestra qué comida falta por registrar.'),
    form(() => {
      const active = rows.filter(r => r.on.checked);
      if (active.some(r => !r.time.value)) return toast('Elige una hora para cada comida marcada.');
      const reminders = Object.fromEntries(active.map(r => [r.meal, r.time.value.slice(0, 5)]));
      if (!commit(s => { s.reminders = reminders; })) return;
      draw();
      toast(active.length ? 'Recordatorios guardados.' : 'Recordatorios desactivados.');
    }, rows.map(r => h('div', { class: 'remind' }, h('label', { class: 'check' }, r.on, h('span', {}, MEAL_NAMES[r.meal])), r.time)),
    h('button', { type: 'submit', class: 'primary' }, 'Guardar recordatorios')), siri);
}

function geminiCard() {
  const box = card();
  const draw = () => {
    if (geminiKey()) {
      return box.replaceChildren(h('h2', {}, 'Foto directa con Gemini'), h('p', {}, 'Clave guardada en este teléfono.'),
        h('div', { class: 'row' },
          button('Probar clave', async e => {
            const b = e.currentTarget;
            b.disabled = true;
            try { await gemini(`models/${GEMINI_MODELS[0]}`, geminiKey()); toast('La clave funciona.'); } catch (err) { toast(err.message); }
            b.disabled = false;
          }),
          button('Borrar clave', () => { localStorage.removeItem(GEMINI_KEY); draw(); toast('Clave borrada de este teléfono.'); })));
    }
    const input = h('input', { type: 'password', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const submit = h('button', { type: 'submit', class: 'primary' }, 'Probar y guardar');
    box.replaceChildren(h('h2', {}, 'Foto directa con Gemini'),
      h('p', { class: 'muted' }, 'Crea una clave solo para esta app en Google AI Studio y pégala aquí. Se guarda en este teléfono y no entra en las copias. En el nivel gratuito, Google puede usar tus fotos para mejorar sus productos.'),
      h('p', {}, h('a', { href: 'https://aistudio.google.com/apikey', target: '_blank', rel: 'noopener noreferrer' }, 'Abrir Google AI Studio')),
      form(async () => {
        const key = input.value.trim();
        if (!/^[\x21-\x7e]+$/.test(key)) return toast('Pega la clave completa, sin espacios.');
        submit.disabled = true;
        try {
          await gemini(`models/${GEMINI_MODELS[0]}`, key);
          try { localStorage.setItem(GEMINI_KEY, key); } catch { throw new Error('No se pudo guardar la clave en el teléfono.'); }
          draw();
          toast('La clave funciona y está guardada.');
        } catch (e) {
          toast(e.message);
        }
        submit.disabled = false;
      }, field('Clave de Gemini', input), submit));
  };
  draw();
  return box;
}

function backupDue() {
  let since;
  try { since = localStorage.getItem(EXPORT_KEY); } catch { return false; }
  since ||= state.entries.map(e => e.date).sort()[0];
  return !!since && daysBetween(since, localDate()) >= 30;
}

async function download(text, filename) {
  const file = new File([text], filename, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return true;
    } catch (e) {
      if (e.name === 'AbortError') return false;
    }
  }
  const url = URL.createObjectURL(file);
  h('a', { href: url, download: filename }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}

function importControl() {
  const input = h('input', { type: 'file', accept: '.json,application/json' });
  input.addEventListener('change', async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    let data;
    try { data = JSON.parse(await file.text()); } catch { data = null; }
    if (!validState(data)) return toast('Ese archivo no es una copia válida. No se ha cambiado nada.');
    const now = state ? `tus ${state.entries.length} registros de comida y ${state.weights.length} pesos actuales` : 'los datos dañados';
    if (!confirm(`Se sustituirán ${now} por ${data.entries.length} registros y ${data.weights.length} pesos de la copia.${state?.foods?.length ? ` También «Mis alimentos»: tienes ${state.foods.length} y la copia trae ${data.foods?.length ?? 0}.` : ''}${state?.measures?.length || data.measures?.length ? ` Y las medidas: tienes ${state?.measures?.length ?? 0} y la copia trae ${data.measures?.length ?? 0}.` : ''} ¿Continuar?`)) return;
    if (!save(localStorage, data)) return toast('No se pudo guardar la copia. No se ha cambiado nada.');
    state = data;
    show('hoy');
    toast('Copia restaurada.');
  });
  return field('Restaurar desde una copia', input);
}

function backupCard() {
  return card(h('h2', {}, 'Copia de seguridad'),
    h('p', { class: 'muted' }, 'Tus datos solo están en este teléfono. Guarda una copia de vez en cuando.'),
    h('p', { class: 'muted' }, 'Las fotos de tus comidas se quedan solo en este teléfono y no entran en la copia.'),
    state.profile ? button('Exportar copia', async () => {
      if (await download(JSON.stringify(state), `calorias-${localDate()}.json`)) {
        try { localStorage.setItem(EXPORT_KEY, localDate()); } catch { /* solo afecta al recordatorio */ }
      }
    }) : null,
    h('p'), importControl());
}

/* ---------- arranque ---------- */

function damaged() {
  detail?.close();
  view.replaceChildren(h('h1', {}, 'No puedo leer tus datos'),
    card(h('p', {}, 'Los datos guardados parecen dañados. No los he modificado.'),
      button('Descargar el contenido', async () => {
        try {
          await download(localStorage.getItem(STORAGE_KEY) ?? '', 'calorias-datos-danados.json');
        } catch {
          toast('El navegador no permite leer los datos guardados.');
        }
      }, { class: 'primary' }),
      h('p'), importControl()));
}

nav.addEventListener('click', e => {
  const name = e.target.closest('[data-view]')?.dataset.view;
  if (!name) return;
  if (name === 'hoy') { selectedDay = null; memo = {}; }
  if (name === 'anadir') addMode = 'foto';
  if (name === 'progreso') progDay = progMonth = null;
  addMeal = null;
  ideaMeal = planDay = null;
  show(name);
});
document.addEventListener('keydown', e => {
  const n = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!n || current !== 'hoy' || detail || /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName)) return;
  e.preventDefault();
  goPage(memo.i + n);
});
addEventListener('resize', () => { if (current === 'hoy') goPage(memo.i, 'instant'); });
function refreshToday() {
  if (document.hidden || !state) return;
  if (localDate() !== shownDate) show(current);
  else if (current === 'hoy' && !detail && !selectedDay && pendingNow().join() !== shownPending) show('hoy');
}
document.addEventListener('visibilitychange', refreshToday);
setInterval(() => { if (current === 'hoy' && !detail) refreshToday(); }, 30000);

// Otra pestaña guardó: se adopta su estado para no pisarlo.
addEventListener('storage', e => {
  if (e.key !== STORAGE_KEY || !state) return;
  try { state = load(localStorage); } catch { state = undefined; return damaged(); }
  if (current !== 'anadir') show(current);
});

try {
  state = load(localStorage);
} catch {
  damaged();
}
if (state) show('hoy');

navigator.storage?.persist?.().catch(() => {});
// Al llegar una versión nueva: recargar si la app se acaba de abrir; si no, avisar para no perder lo escrito.
if (navigator.serviceWorker?.controller) {
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (current === 'hoy' && performance.now() < 10000) location.reload();
    else toast('Hay una versión nueva.', { label: 'Actualizar', run: () => location.reload() });
  }, { once: true });
}
navigator.serviceWorker?.register('./sw.js').catch(() => {});
