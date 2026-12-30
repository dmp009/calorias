import {
  MEALS, STORAGE_KEY, parseNum, localDate, addDays, target, totals, trend, advice, validState, load, save,
  searchFoods, fromOFF, CLAUDE_PROMPT, parseClaude, GEMINI_MODELS, geminiBody, parseGemini, geminiError, withFallback, geminiClassicBody, geminiReason, VERSION,
  pickItem, hasMilk, forecast, mealBudget, pickIdeas,
} from './core.js';
import { FOODS } from './foods.js';
import { IDEAS } from './ideas.js';

const EXPORT_KEY = 'calorias.exported';
const GEMINI_KEY = 'calorias.gemini';   // aparte del estado: así nunca entra en las copias
const MEAL_NAMES = { desayuno: 'Desayuno', almuerzo: 'Almuerzo', cena: 'Cena', snack: 'Snack' };
const THIS_MEAL = { desayuno: 'este desayuno', almuerzo: 'este almuerzo', cena: 'esta cena' };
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
const day = () => selectedDay ?? localDate();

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
function toast(message, action) {
  const box = document.getElementById('toast');
  const close = () => box.replaceChildren();
  clearTimeout(toastTimer);
  box.replaceChildren(h('div', {}, h('span', {}, message),
    action ? button(action.label, () => { close(); action.run(); }) : button('Cerrar', close)));
  toastTimer = setTimeout(close, 8000);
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

function addEntries(items, meal, message) {
  const date = day();
  const ok = commit(s => s.entries.push(...items.map(item => ({ id: newId(), date, meal, ...pickItem(item) }))));
  if (ok) toast(message ?? `Añadido a ${MEAL_NAMES[meal].toLowerCase()} (${dateLabel(date).toLowerCase()}).`);
  return ok;
}

const itemKcal = i => totals([i]).kcal;
const milkNote = (name, tag = 'p') => state.profile?.milkWarning !== false && hasMilk(name)
  ? h(tag, { class: 'warn' }, 'Puede llevar leche con lactosa') : null;

/* ---------- navegación ---------- */

function show(name) {
  current = state.profile && state.weights.length ? name : 'ajustes';
  nav.hidden = !(state.profile && state.weights.length);
  for (const b of nav.children) {
    if (b.dataset.view === current) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  shownDate = localDate();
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

// El texto del centro va aparte del anillo para que el lector de pantalla lo lea.
function ring(left, pct) {
  const circle = (cls, attrs = {}) => svgEl('circle', { class: cls, cx: 60, cy: 60, r: 52, ...attrs });
  const svg = svgEl('svg', { viewBox: '0 0 120 120', 'aria-hidden': 'true' });
  svg.append(circle('track'));
  if (pct) svg.append(circle('fill', { pathLength: 100, 'stroke-dasharray': `${pct} 100`, transform: 'rotate(-90 60 60)' }));
  return h('div', { class: 'ring' },
    h('div', { role: 'progressbar', 'aria-label': 'Calorías consumidas', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': pct }, svg),
    h('div', { class: 'center' }, left >= 0 ? [h('div', { class: 'big' }, fmt(left)), h('p', {}, 'kcal restantes')]
      : [h('p', {}, 'Te has pasado por'), h('div', { class: 'big' }, fmt(-left)), h('p', {}, 'kcal')]));
}

function macroCard(key, label, grams, goalGrams) {
  const pct = grams === null || !goalGrams ? 0 : Math.min(100, Math.round(grams / goalGrams * 100));
  return h('section', { class: `card macro ${key}` }, h('h2', {}, label),
    h('p', { class: 'value' }, grams === null ? 'sin dato' : `${fmt(grams)} g`),
    h('p', { class: 'muted' }, `de ${fmt(goalGrams)} g`),
    h('div', { class: 'bar', 'aria-hidden': 'true' }, h('div', { style: `width:${pct}%` })));
}

function viewToday() {
  const date = day();
  const entries = state.entries.filter(e => e.date === date);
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

  view.append(
    h('div', { class: 'row between' },
      button('‹', () => move(-1), { 'aria-label': 'Día anterior' }),
      h('h1', {}, dateLabel(date)),
      button('›', () => move(1), { 'aria-label': 'Día siguiente', disabled: date >= localDate() })),
    h('section', { class: 'card hero' }, ring(left, pct),
      h('p', { class: 'muted' }, `${fmt(sum.kcal)} de ${fmt(t.kcal)} kcal`)),
    h('div', { class: 'macros' },
      macroCard('carbs', 'Carbohidratos', known('carbs100', sum.carbs), t.carbs),
      macroCard('protein', 'Proteína', sum.protein, t.protein),
      macroCard('fat', 'Grasa', known('fat100', sum.fat), t.fat)),
  );
  if (sum.missing) {
    view.append(h('p', { class: 'muted' }, `Carbohidratos y grasa: faltan en ${sum.missing} ${sum.missing === 1 ? 'alimento' : 'alimentos'}.`));
  }
  if (backupDue()) {
    view.append(h('section', { class: 'card notice' },
      h('p', {}, 'Hace más de 30 días que no guardas una copia de tus datos.'),
      button('Ir a la copia de seguridad', () => show('ajustes'))));
  }
  if (!entries.length) view.append(h('p', { class: 'muted' }, 'Todavía no hay nada registrado este día.'));
  for (const meal of MEALS) {
    const list = entries.filter(e => e.meal === meal);
    if (list.length) view.append(mealGroup(meal, list));
  }
  view.append(h('div', { class: 'row' },
    button('Añadir comida', () => show('anadir'), { class: 'primary grow' }),
    button('¿Qué como?', () => { mealsMode = 'ideas'; ideaMeal = null; show('comidas'); })));
}

function mealGroup(meal, list) {
  const saveBox = h('div');
  const openSave = () => {
    const name = h('input', { type: 'text', value: MEAL_NAMES[meal], maxlength: 60 });
    saveBox.replaceChildren(form(() => {
      const n = name.value.trim();
      if (!n) return toast('Escribe un nombre para la comida.');
      const items = list.map(pickItem);
      if (commit(s => s.meals.push({ id: newId(), name: n, items }))) {
        saveBox.replaceChildren();
        toast('Guardada en Comidas.');
      }
    }, field('Nombre de la comida', name), h('button', { type: 'submit', class: 'primary' }, 'Guardar')));
    name.focus();
  };
  return card(
    h('div', { class: 'row between' }, h('h2', {}, MEAL_NAMES[meal]), h('span', { class: 'muted' }, `${fmt(totals(list).kcal)} kcal`)),
    h('ul', {}, list.map(entryRow)),
    h('div', { class: 'row' }, button('Guardar como comida', openSave),
      button('Borrar todo', () => removeEntries(list, `${MEAL_NAMES[meal]}: todo borrado.`), { 'aria-label': `Borrar todo: ${MEAL_NAMES[meal]}` })),
    saveBox);
}

function entryRow(entry) {
  const li = h('li');
  const row = button('', () => {
    if (li.children.length > 1) return li.lastChild.remove();
    const grams = numberInput(dec(entry.grams));
    li.append(form(() => {
      const g = parseNum(grams.value);
      if (!(g > 0)) return toast('Escribe los gramos (mayor que 0).');
      if (commit(s => { s.entries.find(e => e.id === entry.id).grams = g; })) show('hoy');
    }, field('Gramos', grams), h('div', { class: 'row' },
      h('button', { type: 'submit', class: 'primary' }, 'Guardar'),
      button('Borrar', () => removeEntries([entry], 'Registro borrado.')))));
  }, { class: 'item' });
  row.append(h('span', {}, entry.name, h('br'), h('span', { class: 'muted' }, `${nf1.format(entry.grams)} g`), milkNote(entry.name, 'span')),
    h('span', {}, `${fmt(itemKcal(entry))} kcal`));
  li.append(row);
  return li;
}

function removeEntries(list, message) {
  const ids = new Set(list.map(e => e.id));
  const removed = state.entries.map((entry, index) => ({ entry, index })).filter(r => ids.has(r.entry.id));
  if (!commit(s => { s.entries = s.entries.filter(e => !ids.has(e.id)); })) return;
  show('hoy');
  toast(message, { label: 'Deshacer', run: () => {
    if (commit(s => removed.forEach(r => s.entries.splice(r.index, 0, r.entry)))) show(current);
  } });
}

/* ---------- Añadir ---------- */

function viewAdd() {
  const meal = mealSelect();
  const body = h('div');
  const modes = { buscar: ['Buscar', addSearch], foto: ['Foto', addPhoto], mano: ['A mano', addManual] };
  const tabs = h('div', { class: 'row', role: 'group', 'aria-label': 'Forma de añadir' });
  const open = key => {
    addMode = key;
    tabs.replaceChildren(...Object.entries(modes).map(([k, [label]]) =>
      button(label, () => open(k), { class: 'grow', 'aria-pressed': String(k === key) })));
    body.replaceChildren();
    modes[key][1](body, meal);
  };
  view.append(h('h1', {}, 'Añadir'),
    h('p', { class: 'muted' }, `Se añadirá a: ${dateLabel(day())}`),
    field('Momento del día', meal), tabs, h('p'), body);
  open(addMode);
}

function foodPanel(food, meal) {
  const unit = h('select', {}, h('option', { value: '1' }, 'Gramos'),
    food.portions.map(p => h('option', { value: String(p.grams) }, `${p.label} (${nf1.format(p.grams)} g)`)));
  const amount = numberInput(food.portions.length ? '1' : '100');
  if (food.portions.length) unit.selectedIndex = 1;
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
    addEntries([{ ...food, grams: g }], meal.value);
  }, h('h2', {}, food.name), h('p', { class: 'muted' }, `${fmt(food.kcal100)} kcal por 100 g`), milkNote(food.name),
  field('Medida', unit), field('Cantidad', amount), preview, h('button', { type: 'submit', class: 'primary' }, 'Añadir'));
}

function addSearch(body, meal) {
  const q = h('input', { type: 'search', autocomplete: 'off', enterkeyhint: 'search', placeholder: 'Ej. arroz, pollo, palta' });
  const panel = h('section', { class: 'card', hidden: true });
  const local = h('ul');
  const packed = h('div');
  const pick = food => {
    panel.hidden = false;
    panel.replaceChildren(foodPanel(food, meal));
    panel.scrollIntoView({ block: 'nearest' });
  };
  const rows = foods => foods.map(f => h('li', {},
    button('', () => pick(f), { class: 'item' })));
  const fill = (ul, foods) => {
    const lis = rows(foods);
    lis.forEach((li, i) => li.firstChild.append(h('span', {}, foods[i].name), h('span', { class: 'muted' }, `${fmt(foods[i].kcal100)} kcal/100 g`)));
    ul.replaceChildren(...lis);
  };

  q.addEventListener('input', () => {
    const found = searchFoods(FOODS, q.value);
    panel.hidden = true;
    packed.replaceChildren();
    fill(local, found);
    if (q.value.trim() && !found.length) local.append(h('li', { class: 'muted' }, 'Sin resultados en la lista básica. Prueba con envasados o escríbelo a mano.'));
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
    panel, local, packed, h('p', { class: 'muted' }, 'Datos de Open Food Facts (ODbL), USDA FoodData Central y etiquetas de productos.'));
}

function addManual(body, meal) {
  const name = h('input', { type: 'text', maxlength: 80 });
  const grams = numberInput(), kcal = numberInput(), protein = numberInput(), carbs = numberInput(), fat = numberInput();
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
    if (addEntries([item], meal.value)) {
      for (const i of [name, grams, kcal, protein, carbs, fat]) i.value = '';
    }
  }, field('Nombre', name), field('Gramos', grams), field('Calorías totales (kcal)', kcal),
  field('Proteína total en gramos (opcional)', protein), field('Carbohidratos totales en gramos (opcional)', carbs),
  field('Grasa total en gramos (opcional)', fat), h('button', { type: 'submit', class: 'primary' }, 'Añadir'))));
}

/* ---------- Gemini: la clave solo viaja a Google ---------- */

const geminiKey = () => { try { return localStorage.getItem(GEMINI_KEY); } catch { return null; } };

async function gemini(path, key, body) {
  let res;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'x-goog-api-key': key, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
  } catch (e) {
    if (e.name === 'TimeoutError') throw Object.assign(new Error('Gemini tardó demasiado. Inténtalo de nuevo.'), { status: 504, reason: 'sin respuesta en 30 s' });
    throw new Error('No pude conectar con Gemini. Revisa la conexión.');
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw Object.assign(new Error(geminiError(res.status, text)), { status: res.status, reason: geminiReason(text) });
  }
  try {
    return await res.json();
  } catch {
    throw new Error('La respuesta de Gemini llegó incompleta. Inténtalo de nuevo.');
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

function directPhoto(review, result) {
  const key = geminiKey();
  if (!key) {
    return h('section', { class: 'card notice' }, h('h2', {}, 'Foto directa'),
      h('p', {}, 'Con una clave de Gemini, la app abre la cámara y calcula la comida sin copiar ni pegar.'),
      button('Configurar en Ajustes', () => show('ajustes')));
  }
  const buttons = [];
  const analyze = async getImage => {
    buttons.forEach(b => { b.disabled = true; });
    const status = h('p', { role: 'status' }, 'Analizando la foto…');
    result.replaceChildren(status);
    let image, used;
    try {
      image = await getImage();
      const reply = await withFallback((model, classic) => {
        used = model;
        return classic
          ? gemini(`models/${model}:generateContent`, key, geminiClassicBody(image))
          : gemini('interactions', key, geminiBody(image, model));
      }, ms => {
        status.textContent = 'Gemini está ocupado. Reintentando…';
        return new Promise(r => setTimeout(r, ms));
      });
      review(parseGemini(reply), used);
    } catch (e) {
      result.replaceChildren(h('p', { role: 'alert' }, e.message),
        e.details ? h('p', { class: 'muted' }, `Detalle (versión ${VERSION}): ${e.details.join(' · ')}`) : '',
        image ? button('Reintentar con la misma foto', () => analyze(() => image)) : '', h('p'));
    }
    buttons.forEach(b => { b.disabled = false; });
  };
  const picker = (label, attrs, cls) => {
    const input = h('input', { type: 'file', accept: 'image/*', hidden: true, ...attrs });
    input.addEventListener('change', () => {
      const file = input.files[0];
      input.value = '';
      if (file) analyze(() => photoToJpeg(file));
    });
    const b = button(label, () => input.click(), { class: cls });
    buttons.push(b);
    return [b, input];
  };
  return card(h('div', { class: 'row' }, picker('Hacer foto', { capture: 'environment' }, 'primary grow'), picker('Elegir imagen', {}, 'grow')),
    h('p', { class: 'muted' }, 'La foto se envía a Google para analizarla. Encuadra solo la comida.'));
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
  const review = (items, model) => {
    const rows = items.map(item => {
      const grams = numberInput(dec(item.grams));
      const info = h('span', { class: 'muted' });
      const row = { item, grams, removed: false };
      const update = () => { info.textContent = `${fmt(itemKcal({ ...item, grams: parseNum(grams.value) ?? 0 }))} kcal`; };
      grams.addEventListener('input', update);
      update();
      const li = h('li', {}, field(`${item.name}: gramos`, grams), milkNote(item.name),
        h('div', { class: 'row between' }, info, button('Quitar', () => { row.removed = true; li.remove(); }, { 'aria-label': `Quitar ${item.name}` })), h('p'));
      return Object.assign(row, { li });
    });
    result.replaceChildren(card(h('h2', {}, 'Estimación: revisa los gramos'), model ? h('p', { class: 'muted' }, `Analizado con ${model}`) : '', form(() => {
      const chosen = rows.filter(r => !r.removed).map(r => ({ ...r.item, grams: parseNum(r.grams.value) }));
      if (!chosen.length) return toast('No queda ningún alimento.');
      if (chosen.some(i => !(i.grams > 0))) return toast('Todos los gramos deben ser mayores que 0.');
      if (addEntries(chosen, meal.value)) {
        result.replaceChildren();
        paste.value = '';
      }
    }, h('ul', {}, rows.map(r => r.li)), h('button', { type: 'submit', class: 'primary' }, 'Guardar'))));
  };

  body.append(directPhoto(review, result), result, h('details', { class: 'card', open: !geminiKey() },
    h('summary', {}, 'Copiar y pegar con Claude'),
    h('p', {}, '1. Copia el texto.'), button('Copiar texto', copy), promptBox,
    h('p', {}, '2. En la app de Claude, adjunta la foto de tu comida, pega el texto y envíalo.'),
    h('p', {}, '3. Copia la respuesta y pégala aquí.'),
    field('Respuesta de Claude', paste), button('Leer respuesta', read, { class: 'primary' })));
}

/* ---------- Comidas: ideas y mis comidas ---------- */

function viewMeals() {
  const body = h('div');
  const modes = { ideas: ['Ideas', mealIdeas], mias: ['Mis comidas', savedMeals] };
  const tabs = h('div', { class: 'row', role: 'group', 'aria-label': 'Tipo de comidas' });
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
  const hourly = defaultMeal();
  const meal = ideaMeal ?? (hourly === 'snack' ? 'cena' : hourly);
  const entries = state.entries.filter(e => e.date === date);
  const budget = mealBudget(goal(), entries, meal, now);
  const ideas = pickIdeas(IDEAS, meal, budget, FOODS, date);
  const list = h('div');
  let start = 0;
  const draw = () => list.replaceChildren(...[0, 1, 2].map(i => ideaCard(ideas[(start + i) % ideas.length], meal)));
  draw();

  body.append(...[
    h('div', { class: 'row', role: 'group', 'aria-label': 'Momento del día' }, Object.keys(THIS_MEAL).map(m =>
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
      title.scrollIntoView({ block: 'start' });
      title.focus({ preventScroll: true });
    }, { class: 'grow' })),
    h('p', { class: 'muted' }, 'Porciones aproximadas, con el peso ya cocinado salvo que el nombre diga lo contrario. Datos de USDA FoodData Central y etiquetas de productos.'),
  ].filter(Boolean));
}

function ideaCard(idea, meal) {
  const base = IDEAS.find(i => i.name === idea.name).items;
  const inputs = idea.items.map(i => numberInput(dec(i.grams)));
  const items = () => idea.items.map((i, n) => ({ ...i, grams: parseNum(inputs[n].value) }));
  const summary = h('p', { 'aria-live': 'polite' }), portions = h('p', { class: 'muted' });
  const update = () => {
    const now = items().map(i => ({ ...i, grams: i.grams > 0 ? i.grams : 0 }));
    const t = totals(now);
    portions.textContent = now.map((i, n) => {
      const unit = base[n][2], count = +(i.grams / unit).toFixed(6);
      return `${i.name} ${dec(i.grams)} g` + (count > 0 && Number.isInteger(count) ? ` (${count} ${count === 1 ? 'unidad' : 'unidades'})` : '');
    }).join(' · ');
    summary.textContent = `${fmt(t.kcal)} kcal · P ${fmt(t.protein)} g · C ${fmt(t.carbs)} g · G ${fmt(t.fat)} g`;
  };
  for (const input of inputs) input.addEventListener('input', update);
  update();
  const fields = h('div', { hidden: true }, idea.items.map((i, n) => field(`${i.name}: gramos`, inputs[n])));
  const edit = button('Cambiar gramos', () => {
    fields.hidden = !fields.hidden;
    edit.setAttribute('aria-expanded', String(!fields.hidden));
  }, { 'aria-expanded': 'false', 'aria-label': `Cambiar gramos: ${idea.name}` });
  return card(form(() => {
    const chosen = items();
    if (chosen.some(i => !(i.grams > 0))) return toast('Todos los gramos deben ser mayores que 0.');
    if (addEntries(chosen, meal, `«${idea.name}» añadida a ${MEAL_NAMES[meal].toLowerCase()} (${dateLabel(day()).toLowerCase()}).`)) show('hoy');
  }, h('h2', { tabindex: '-1' }, idea.name), summary, portions, fields,
  h('div', { class: 'row' }, h('button', { type: 'submit', class: 'primary', 'aria-label': `Añadir: ${idea.name}` }, 'Añadir'), edit)));
}

function savedMeals(body) {
  if (!state.meals.length) {
    body.append(h('p', { class: 'muted' }, 'Guarda una comida desde Hoy con «Guardar como comida» y podrás repetirla aquí.'));
  }
  for (const saved of state.meals) {
    const meal = mealSelect();
    const inputs = saved.items.map(i => numberInput(dec(i.grams)));
    body.append(card(h('h2', {}, saved.name), h('p', { class: 'muted' }, `${fmt(totals(saved.items).kcal)} kcal`),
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

function weightChart(points, today) {
  const kgs = points.map(p => p.kg);
  const min = Math.min(...kgs) - 0.5, max = Math.max(...kgs) + 0.5;
  const x = d => 40 + (29 - daysBetween(d, today)) * (290 / 29);
  const y = kg => 10 + (max - kg) / (max - min) * 120;
  const svg = svgEl('svg', { viewBox: '0 0 340 160', role: 'img', 'aria-label': `Peso de los últimos 30 días: de ${nf1.format(kgs[0])} a ${nf1.format(kgs.at(-1))} kg` });
  svg.append(
    svgEl('text', { x: 0, y: 14 }, nf1.format(max)), svgEl('text', { x: 0, y: 134 }, nf1.format(min)),
    svgEl('text', { x: 40, y: 156 }, 'Hace 30 días'), svgEl('text', { x: 330, y: 156, 'text-anchor': 'end' }, 'Hoy'),
    svgEl('polyline', { points: points.map(p => `${x(p.date)},${y(p.kg)}`).join(' ') }),
    ...points.map(p => svgEl('circle', { cx: x(p.date), cy: y(p.kg), r: 3 })));
  return svg;
}

function viewProgress() {
  const today = localDate();
  const weights = sortedWeights();
  const recent = weights.filter(w => w.date >= addDays(today, -29) && w.date <= today);
  const input = numberInput();
  view.append(h('h1', {}, 'Progreso'), card(form(() => {
    const kg = parseNum(input.value);
    if (kg === null || kg < 30 || kg > 300) return toast('Escribe un peso entre 30 y 300 kg.');
    const date = localDate();
    if (commit(s => { s.weights = [...s.weights.filter(w => w.date !== date), { date, kg }]; })) {
      show('progreso');
      toast('Peso guardado.');
    }
  }, field('Peso de hoy (kg)', input), h('button', { type: 'submit', class: 'primary' }, 'Registrar peso'))));

  view.append(card(h('h2', {}, 'Peso'), h('p', { class: 'muted' }, `Último registro: ${nf1.format(weights.at(-1).kg)} kg`),
    recent.length ? weightChart(recent, today) : h('p', {}, 'Sin registros en los últimos 30 días.')));

  const week = state.entries.filter(e => e.date >= addDays(today, -6) && e.date <= today);
  const days = new Set(week.map(e => e.date)).size;
  const t = trend(state.weights, today);
  view.append(card(h('h2', {}, 'Última semana'),
    h('p', {}, days ? `Media: ${fmt(totals(week).kcal / days)} kcal al día (${days} ${days === 1 ? 'día' : 'días'} con registros).` : 'Sin comidas registradas.'),
    h('p', {}, t ? `Ritmo: ${t.pctPerWeek > 0 ? '+' : ''}${nf1.format(t.pctPerWeek)} % de peso por semana.` : 'Para ver el ritmo, registra al menos 3 pesos en cada una de las dos últimas semanas.'),
    h('p', { class: 'muted' }, 'Ritmo recomendado al bajar de peso: entre 0,5 y 1 % por semana.')));

  const { profile } = state;
  if (profile.goalKg) view.append(goalCard(profile.goalKg, t, today));
  const change = advice(t, daysBetween(weights[0].date, today) + 1);
  if (!change || (profile.adjustedOn && daysBetween(profile.adjustedOn, today) < 14)) return;
  const now = goal(), next = goal({ ...profile, adjust: profile.adjust + change });
  if (now.kcal === next.kcal) return;
  view.append(h('section', { class: 'card notice' }, h('h2', {}, 'Sugerencia'),
    h('p', {}, change < 0 ? 'El peso está bajando más despacio de lo previsto.' : 'El peso está bajando muy rápido.'),
    h('p', {}, `Puedes cambiar el objetivo de ${fmt(now.kcal)} a ${fmt(next.kcal)} kcal.`),
    button('Aceptar', () => {
      if (commit(s => { s.profile.adjust += change; s.profile.adjustedOn = today; })) {
        show('progreso');
        toast('Objetivo actualizado.');
      }
    }, { class: 'primary' })));
}

function goalCard(goalKg, t, today) {
  const { tdee, kcal } = goal();
  const f = forecast({ kg: lastWeight(), goalKg, trend: t, deficit: tdee - kcal, today });
  const meta = `${nf1.format(goalKg)} kg`;
  const month = d => new Intl.DateTimeFormat('es', { month: 'long', year: 'numeric' }).format(new Date(`${d}T12:00`));
  return card(h('h2', {}, 'Peso meta'),
    !f ? h('p', {}, `Con los datos actuales no puedo estimar cuándo llegarías a ${meta}.`)
      : f.reached ? h('p', {}, `Has llegado a tu peso meta de ${meta}.`)
        : [h('p', {}, `A este ritmo llegarías a ${meta} hacia ${month(f.date)}.`),
          h('p', { class: 'muted' }, `Es orientativo. Calculado con ${f.source === 'real' ? 'tu ritmo real de las dos últimas semanas' : 'el déficit que has elegido, porque aún faltan pesos'}.`)]
  );
}

/* ---------- Ajustes: perfil y copia ---------- */

function resultCard() {
  const t = goal();
  return h('section', { class: 'card notice' }, h('h2', {}, 'Tu objetivo diario'),
    h('p', {}, `${fmt(t.kcal)} kcal y ${fmt(t.protein)} g de proteína.`),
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
  const milk = h('input', { type: 'checkbox', checked: p?.milkWarning !== false });
  const goalWeight = numberInput(p?.goalKg ? dec(p.goalKg) : '');

  view.append(result, card(form(() => {
    const year = new Date().getFullYear();
    const by = parseNum(birth.value), cm = parseNum(height.value), w = parseNum(weight.value);
    if (!sex.value) return toast('Elige el sexo.');
    if (!Number.isInteger(by) || by < 1900 || by > year) return toast('Escribe tu año de nacimiento, por ejemplo 1996.');
    if (cm === null || cm < 120 || cm > 230) return toast('La altura debe estar entre 120 y 230 cm.');
    if (w === null || w < 30 || w > 300) return toast('El peso debe estar entre 30 y 300 kg.');
    // Si no se toca, la meta se conserva tal cual, aunque ya se haya alcanzado.
    let goalKg = p?.goalKg;
    if (goalWeight.value !== (p?.goalKg ? dec(p.goalKg) : '')) {
      goalKg = goalWeight.value.trim() ? parseNum(goalWeight.value) : undefined;
      if (goalKg !== undefined && (goalKg === null || !(goalKg < w))) return toast('El peso meta debe ser un número menor que tu peso actual.');
    }
    if (goalKg !== undefined && goalKg / (cm / 100) ** 2 < 18.5) return toast('Ese peso meta queda por debajo de un IMC de 18,5. Elige uno más alto.');
    const ok = commit(s => {
      s.profile = {
        sex: sex.value, birthYear: by, heightCm: cm, activity: Number(activity.value), deficit: Number(deficit.value),
        adjust: s.profile?.adjust ?? 0, adjustedOn: s.profile?.adjustedOn ?? null, milkWarning: milk.checked,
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
  field('Actividad', activity), field('Déficit', deficit), field('Peso meta (kg), opcional', goalWeight),
  h('label', { class: 'check' }, milk, h('span', {}, 'Avisar de la leche con lactosa')),
  h('button', { type: 'submit', class: 'primary' }, ready ? 'Guardar cambios' : 'Calcular mi objetivo'))),
  ready ? geminiCard() : '', backupCard(), h('p', { class: 'muted' }, `Versión ${VERSION}`));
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
    if (!confirm(`Se sustituirán ${now} por ${data.entries.length} registros y ${data.weights.length} pesos de la copia. ¿Continuar?`)) return;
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
    state.profile ? button('Exportar copia', async () => {
      if (await download(JSON.stringify(state), `calorias-${localDate()}.json`)) {
        try { localStorage.setItem(EXPORT_KEY, localDate()); } catch { /* solo afecta al recordatorio */ }
      }
    }) : null,
    h('p'), importControl());
}

/* ---------- arranque ---------- */

function damaged() {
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
  const name = e.target.dataset.view;
  if (!name) return;
  if (name === 'hoy') selectedDay = null;
  ideaMeal = null;
  show(name);
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && state && localDate() !== shownDate) show(current);
});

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
