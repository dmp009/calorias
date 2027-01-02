import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { parseNum, localDate, target, totals, trend, advice, validState, load, save,
  searchFoods, fromOFF, parseClaude, CLAUDE_PROMPT, geminiBody, parseGemini, geminiError, withFallback, GEMINI_MODELS, geminiReason, VERSION, pickItem, hasMilk, forecast, addDays,
  mealBudget, scaleIdea, pickIdeas, planWeek, planIdea, swapMeal, shoppingList, pendingMeals,
  labelNames, withLabels, planMeal, editPlan, geminiClassicBody, emptyState, matchFoods, chatPrompt, chatBody, chatClassicBody, parseChat,
  allFoods, makeFood, oddFood, labelBody, labelClassicBody, parseLabel,
  recentItems, lastMeal, MEASURES, measureTrend } from './core.js';
import { FOODS } from './foods.js';
import { IDEAS, SHOP } from './ideas.js';

test('números y fechas', () => {
  assert.equal(parseNum('72,5'), 72.5); assert.equal(parseNum('1.200'), 1200); assert.equal(parseNum('0,125'), 0.125); assert.equal(parseNum(''), null); assert.equal(parseNum('abc'), null);
  assert.equal(parseNum('1e999'), null);
  assert.equal(localDate(new Date(2026, 11, 29, 23, 59)), '2026-12-29');
});

test('objetivo', () => {
  const p = { sex: 'h', birthYear: 1996, heightCm: 175, activity: 1.375, deficit: 400, adjust: 0 };
  // reposo 1748,75; gasto 2404,53
  assert.deepEqual(target(p, 80, 2026), { kcal: 2005, protein: 128, fat: 67, carbs: 223, tdee: 2405, reason: null });
  const menor = target({ ...p, birthYear: 2010 }, 80, 2026);
  assert.equal(menor.reason, 'menor'); assert.equal(menor.kcal, menor.tdee);
  const imc = target(p, 50, 2026);
  assert.equal(imc.reason, 'imc'); assert.equal(imc.kcal, imc.tdee);
  const low = target({ ...p, sex: 'm', heightCm: 155, activity: 1.2, deficit: 500 }, 50, 2026);
  assert.equal(low.kcal, 1200); assert.equal(low.reason, 'minimo');
});

test('totales', () => {
  const sin = { grams: 150, kcal100: 200, protein100: 10 };
  assert.deepEqual(totals([sin]), { kcal: 300, protein: 15, carbs: 0, fat: 0, missing: 1 });
  assert.deepEqual(totals([sin, { ...sin, carbs100: 20, fat100: 4 }]), { kcal: 600, protein: 30, carbs: 30, fat: 6, missing: 1 });
});

test('tendencia y consejo', () => {
  const day = i => localDate(new Date(2026, 11, 16 + i));
  const weights = Array.from({ length: 14 }, (_, i) => ({ date: day(i), kg: i < 7 ? 80 : 79.2 }));
  const t = trend(weights, day(13));
  assert.ok(Math.abs(t.pctPerWeek + 1) < 1e-9); assert.ok(Math.abs(t.avg - 79.2) < 1e-9);
  assert.ok(Math.abs(t.kgPerWeek + 0.8) < 1e-9);
  assert.equal(trend(weights.slice(0, 9), day(13)), null);   // 2 en la última semana
  assert.equal(trend(weights.slice(5), day(13)), null);      // 2 en la anterior
  assert.equal(advice({ pctPerWeek: -0.1 }, 21), -100);
  assert.equal(advice({ pctPerWeek: -1.3 }, 21), 100);
  assert.equal(advice({ pctPerWeek: -0.7 }, 21), null);
  assert.equal(advice({ pctPerWeek: -0.1 }, 10), null);
  assert.equal(advice(null, 21), null);
});

test('guardado', () => {
  const empty = load({ getItem: () => null });
  assert.ok(validState(empty)); assert.equal(empty.profile, null);
  assert.throws(() => load({ getItem: () => '{roto' }));
  assert.throws(() => load({ getItem: () => '{"version":1}' }));
  assert.equal(save({ setItem() { throw new Error('lleno'); } }, {}), false);
  assert.equal(save({ setItem() {} }, empty), true);
});

test('validState rechaza datos malos', () => {
  const item = { name: 'Arroz', grams: 100, kcal100: 130, protein100: 2 };
  const good = {
    version: 1,
    profile: { sex: 'h', birthYear: 1996, heightCm: 175, activity: 1.375, deficit: 400, adjust: 0, adjustedOn: null },
    entries: [{ id: 'a', date: '2026-12-29', meal: 'cena', ...item }],
    meals: [{ id: 'b', name: 'Cena', items: [item] }],
    weights: [{ date: '2026-12-29', kg: 80 }],
  };
  assert.ok(validState(good));
  const bad = fn => { const c = structuredClone(good); fn(c); return validState(c); };
  assert.equal(validState(null), false);
  assert.equal(bad(s => delete s.entries), false);
  assert.equal(bad(s => delete s.meals), false);
  assert.equal(bad(s => delete s.weights), false);
  assert.equal(bad(s => { s.entries[0].grams = NaN; }), false);
  assert.equal(bad(s => { s.entries[0].kcal100 = -1; }), false);
  assert.equal(bad(s => { s.entries[0].date = '29/12/2026'; }), false);
  assert.equal(bad(s => { s.weights[0].date = '2026-13-01'; }), false);
  assert.equal(bad(s => { s.weights[0].kg = '80'; }), false);
  assert.equal(bad(s => { s.meals[0].items[0].protein100 = Infinity; }), false);
  assert.equal(bad(s => { s.profile.heightCm = -1; }), false);
  assert.equal(bad(s => { s.profile.adjust = -100; }), true);
  for (const key of ['carbs100', 'fat100']) {
    assert.equal(bad(s => { s.entries[0][key] = 0; s.meals[0].items[0][key] = 12.5; }), true);
    for (const v of [-1, Infinity, '3', null]) {
      assert.equal(bad(s => { s.entries[0][key] = v; }), false, `${key} ${v}`);
      assert.equal(bad(s => { s.meals[0].items[0][key] = v; }), false, `${key} ${v}`);
    }
  }
});

test('alimentos', () => {
  assert.ok(FOODS.length >= 140);
  assert.ok(FOODS.every(f => f.kcal100 >= 0 && f.kcal100 <= 902 && f.protein100 >= 0 && f.protein100 <= 100));
  assert.ok(FOODS.every(f => [f.carbs100, f.fat100].every(v => Number.isFinite(v) && v >= 0 && v <= 100)));
  assert.equal(new Set(FOODS.map(f => f.name)).size, FOODS.length);
  assert.ok(searchFoods(FOODS, 'platano').length);           // sin tilde
  assert.ok(searchFoods(FOODS, 'palta').some(f => /aguacate/i.test(f.name)));
  assert.deepEqual(searchFoods(FOODS, '  '), []);
  assert.ok(searchFoods(FOODS, 'a').length <= 20);
  assert.match(searchFoods(FOODS, 'pan')[0].name, /^Pan/);
});

test('las calorías de las etiquetas cuadran con sus macros', () => {
  const labels = JSON.parse(readFileSync(new URL('./scripts/foods_es.json', import.meta.url), 'utf8')).filter(f => f.label);
  assert.ok(labels.length);
  for (const { name, label: { kcal, protein, carbs, fat } } of labels) {
    const sum = 4 * protein + 4 * carbs + 9 * fat;
    // La fibra también suma, por eso hay margen.
    assert.ok(Math.abs(sum - kcal) <= Math.max(8, 0.08 * kcal), `${name}: ${sum} de ${kcal}`);
    assert.equal(FOODS.find(f => f.name === name)?.kcal100, kcal, name);
  }
});

test('envasados', () => {
  assert.equal(fromOFF({ product_name: 'X', nutriments: { proteins_100g: 5 } }), null);
  assert.equal(fromOFF({ product_name: 'X', nutriments: { 'energy-kcal_100g': 950 } }), null);
  assert.equal(fromOFF({ nutriments: { 'energy-kcal_100g': 100 } }), null);
  assert.equal(fromOFF({ product_name: 'Yogur', brands: ['xx:onei'], nutriments: { 'energy-kcal_100g': 118, proteins_100g: 10 } }).name, 'Yogur (onei)');
  const sin = fromOFF({ product_name: 'X', nutriments: { 'energy-kcal_100g': 100 } });
  assert.equal(sin.name, 'X · proteína sin dato'); assert.equal(sin.protein100, 0);
});

test('respuesta de Claude', () => {
  const ok = '[{"alimento":"Arroz","gramos":200,"kcal":260,"proteina":5}]';
  const item = [{ name: 'Arroz', grams: 200, kcal100: 130, protein100: 2.5 }];
  assert.deepEqual(parseClaude('Claro:\n```json\n' + ok + '\n```'), item);
  assert.deepEqual(parseClaude(ok + '\nNota [1]: es una estimación.'), item);
  for (const bad of ['hola', '[]', ok.replace('200', '0'), ok.replace('260', '"mucho"'), ok.replace('260', '-1'),
    ok.replace('260', '9000'), ok.slice(0, -5), ok.replace(']', ',{"alimento":"Pan"}]')]) assert.throws(() => parseClaude(bad), bad);
  assert.match(CLAUDE_PROMPT, /Responde solo con JSON/);
});

test('carbohidratos y grasa en todas las entradas', () => {
  const off = n => fromOFF({ product_name: 'X', nutriments: { 'energy-kcal_100g': 100, ...n } });
  const full = off({ carbohydrates_100g: '12.5', fat_100g: 0 });
  assert.equal(full.carbs100, 12.5); assert.equal(full.fat100, 0);
  for (const n of [{}, { carbohydrates_100g: -1, fat_100g: 101 }, { carbohydrates_100g: '', fat_100g: 'x' }]) {
    assert.ok(!('carbs100' in off(n)) && !('fat100' in off(n)));
  }
  const reply = extra => `[{"alimento":"Arroz","gramos":200,"kcal":260,"proteina":5${extra}}]`;
  const [item] = parseClaude(reply(',"carbohidratos":56,"grasa":1'));
  assert.equal(item.carbs100, 28); assert.equal(item.fat100, 0.5);
  for (const extra of ['', ',"carbohidratos":null,"grasa":null']) {
    const [old] = parseClaude(reply(extra));
    assert.ok(!('carbs100' in old) && !('fat100' in old));
  }
  for (const extra of [',"carbohidratos":201', ',"grasa":201', ',"grasa":-1', ',"carbohidratos":"3"']) {
    assert.throws(() => parseClaude(reply(extra)), extra);
  }
  const schema = geminiBody('QUJD', GEMINI_MODELS[0]).response_format.schema.properties.alimentos.items;
  for (const key of ['carbohidratos', 'grasa']) {
    assert.ok(schema.required.includes(key)); assert.ok(schema.properties[key]); assert.ok(CLAUDE_PROMPT.includes(`"${key}"`));
  }
  assert.match(CLAUDE_PROMPT, /leche/);
  const base = { name: 'A', grams: 1, kcal100: 2, protein100: 3 };
  assert.deepEqual(pickItem({ ...base, aliases: [], portions: [] }), base);
  assert.deepEqual(pickItem({ ...base, carbs100: 0, fat100: 4, id: 'z' }), { ...base, carbs100: 0, fat100: 4 });
});

test('aviso de leche', () => {
  for (const name of ['Leche entera', 'Leche descremada', 'Café con leche', 'Batido de fresa con leche', 'Capuchino',
    'Arroz con leche', 'Leche semidescremada (2%)', 'Puré de papa con leche', 'CAFE CON LECHE', 'Cappuccino',
    'Leche condensada', 'Arepa con queso y café con leche']) assert.equal(hasMilk(name), true, name);
  for (const name of ['Leche sin lactosa', 'Café con leche deslactosada', 'Leche de soya', 'Leche de almendras', 'Leche de coco',
    'Dulce de leche', 'Chocolate con leche', 'Queso mozzarella de leche entera', 'Yogur natural entero', 'Leche de tigre',
    'Crema de leche espesa', 'Helado de vainilla', 'Leche entera, sin lactosa', 'Leche de avena', 'Capuchino con leche de soya',
    'Lechuga', 'Mantequilla']) assert.equal(hasMilk(name), false, name);
  const s = { version: 1, profile: { sex: 'h', birthYear: 1996, heightCm: 175, activity: 1.375, deficit: 400, adjust: 0 },
    entries: [], meals: [], weights: [] };
  for (const [v, ok] of [[true, true], [false, true], ['no', false]]) {
    assert.equal(validState({ ...s, profile: { ...s.profile, milkWarning: v } }), ok);
  }
});

test('predicción del peso meta', () => {
  const today = '2026-12-29';
  const base = { kg: 80, goalKg: 74, trend: null, deficit: 400, today };
  assert.deepEqual(forecast(base), { date: addDays(today, 116), source: 'plan' });
  assert.deepEqual(forecast({ ...base, trend: { kgPerWeek: -0.5 } }), { date: addDays(today, 84), source: 'real' });
  for (const kgPerWeek of [0, 0.3, -0.01]) assert.equal(forecast({ ...base, trend: { kgPerWeek } }), null);
  assert.equal(forecast({ ...base, deficit: 0 }), null);
  assert.equal(forecast({ ...base, deficit: -100 }), null);
  assert.equal(forecast({ ...base, goalKg: undefined }), null);
  assert.deepEqual(forecast({ ...base, kg: 74 }), { reached: true });
  assert.deepEqual(forecast({ ...base, kg: 70, trend: { kgPerWeek: 0.5 } }), { reached: true });
  assert.equal(forecast({ ...base, goalKg: 40, deficit: 300 }), null);   // más de 2 años
  const s = { version: 1, profile: { sex: 'h', birthYear: 1996, heightCm: 175, activity: 1.375, deficit: 400, adjust: 0 },
    entries: [], meals: [], weights: [] };
  for (const [v, ok] of [[70, true], [0, false], ['70', false], [null, false], [Infinity, false]]) {
    assert.equal(validState({ ...s, profile: { ...s.profile, goalKg: v } }), ok, String(v));
  }
});

test('envasado con tres decimales no se lee como miles', () => {
  assert.equal(fromOFF({ product_name: 'X', nutriments: { 'energy-kcal_100g': 12.345, proteins_100g: 1.234 } }).protein100, 1.234);
});

test('foto con Gemini', () => {
  const body = geminiBody('QUJD', GEMINI_MODELS[0]);
  assert.equal(body.store, false);
  assert.deepEqual(body.input[0], { type: 'image', data: 'QUJD', mime_type: 'image/jpeg' });
  const reply = text => ({ steps: [{ type: 'user_input', content: [{ type: 'text', text: 'no usar' }] }, { type: 'thought' },
    { type: 'model_output', content: [{ type: 'text', text }] }] });
  assert.deepEqual(parseGemini(reply('{"alimentos":[{"alimento":"Arroz","gramos":200,"kcal":260,"proteina":5}]}')),
    [{ name: 'Arroz', grams: 200, kcal100: 130, protein100: 2.5 }]);
  assert.throws(() => parseGemini(reply('{"alimentos": []}')), /No reconozco comida/);
  assert.throws(() => parseGemini(reply('[{"alimento":"Arroz","gramos":0,"kcal":1,"proteina":0}]')));
  assert.throws(() => parseGemini({}), /ningún resultado/);
  const classic = text => ({ candidates: [{ content: { parts: [{ text: 'pienso [1]', thought: true }, { text }] } }] });
  assert.equal(parseGemini(classic('```json\n[{"alimento":"Pan","gramos":50,"kcal":130,"proteina":4}]\n```'))[0].kcal100, 260);
  assert.throws(() => parseGemini(classic('```json\n[]\n```')), /No reconozco comida/);
  assert.equal(geminiReason('{"error":{"code":"service_unavailable","message":"high demand"}}'), 'high demand');
  assert.equal(geminiReason('<html>'), '');
  assert.match(geminiError(400, '"reason": "API_KEY_INVALID"'), /clave/);
  assert.match(geminiError(429), /límite/);
  assert.match(geminiError(503), /saturado/);
  assert.match(geminiError(400), /error 400/);
});

test('reintentos de Gemini', async () => {
  const run = async statuses => {
    const used = [];
    const result = withFallback(async (model, classic) => {
      used.push(classic ? 'clásica' : model);
      const status = statuses[used.length - 1];
      if (status != null) throw Object.assign(new Error(`fallo ${status}`), { status, reason: 'motivo' });
      return 'ok';
    }, async () => {}).catch(e => [e.message, e.details.length, e.details[0]]);
    return [await result, used];
  };
  const [a, b, c] = GEMINI_MODELS;
  assert.deepEqual(await run([]), ['ok', [a]]);
  assert.deepEqual(await run([503]), ['ok', [a, b]]);
  assert.deepEqual(await run([429, 404]), ['ok', [a, b, c]]);
  assert.deepEqual(await run([503, 500, 503]), ['ok', [a, b, c, 'clásica']]);
  assert.deepEqual(await run([503, 503, 503, 503]), [['fallo 503', 4, `${a}: 503 motivo`], [a, b, c, 'clásica']]);
  assert.deepEqual(await run([0]), ['ok', [a, b]]);   // un corte de conexión también prueba el siguiente
  assert.deepEqual(await run([0, 0, 0, 0]), [['fallo 0', 4, `${a}: motivo`], [a, b, c, 'clásica']]);
  assert.deepEqual(await run([401]), [['fallo 401', 1, `${a}: 401 motivo`], [a]]);
  assert.deepEqual((await run([503, 400]))[0].slice(0, 2), ['fallo 400', 2]);
});

test('la versión visible coincide con la caché', () => {
  assert.match(readFileSync(new URL('./sw.js', import.meta.url), 'utf8'), new RegExp(`'calorias-v${VERSION}'`));
});

test('batidos y malteadas avisan aunque no nombren la leche', () => {
  for (const n of ['Batido de fresa', 'Malteada de vainilla', 'Milkshake de chocolate', 'Torta tres leches']) assert.equal(hasMilk(n), true, n);
  for (const n of ['Huevo batido', 'Batido de plátano con leche de avena', 'Batido vegetal de mango', 'Batido sin lactosa', 'Latte de soya', 'Capuchino de avena', 'Capuchino sin leche', 'Galletas sin leche']) assert.equal(hasMilk(n), false, n);
});

const GOAL = { kcal: 2000, protein: 120 };
const eaten = (meal, kcal) => ({ meal, grams: 100, kcal100: kcal, protein100: 0 });
const MOMENTS = ['desayuno', 'almuerzo', 'cena'];

test('presupuesto de cada comida', () => {
  const at = (entries, meal, now) => mealBudget(GOAL, entries, meal, now);
  assert.deepEqual(MOMENTS.map(m => at([], m, 'desayuno').kcal), [500, 700, 600]);
  assert.equal(at([], 'almuerzo', 'desayuno').low, false);
  assert.ok(Math.abs(at([], 'almuerzo', 'desayuno').protein - 42) < 1e-9);
  assert.equal(at([eaten('desayuno', 800)], 'almuerzo', 'almuerzo').kcal, Math.round(1200 * 0.35 / 0.75));
  assert.equal(at([], 'cena', 'cena').kcal, 750);
  const full = at([eaten('desayuno', 900), eaten('almuerzo', 1000)], 'cena', 'cena');
  assert.equal(full.kcal, 360); assert.equal(full.low, true); assert.equal(full.left, 100);
  const over = at([eaten('desayuno', 1300), eaten('almuerzo', 1000)], 'cena', 'cena');
  assert.equal(over.left, -300); assert.equal(over.kcal, 360); assert.equal(over.low, true);
  const again = at([eaten('almuerzo', 700)], 'almuerzo', 'almuerzo').kcal;
  assert.ok(Number.isFinite(again) && again > 0);
  assert.equal(at([], 'cena', null).kcal, 600);
});

test('datos de las ideas', () => {
  for (const [m, n] of Object.entries({ desayuno: 26, almuerzo: 25, cena: 25, snack: 23 })) assert.equal(IDEAS.filter(i => i.meal === m).length, n, m);
  assert.equal(new Set(IDEAS.map(i => i.name)).size, IDEAS.length);
  for (const idea of IDEAS) {
    assert.equal(hasMilk(idea.name), false, idea.name);
    for (const [name] of idea.items) {
      assert.ok(FOODS.some(f => f.name === name), name);
      assert.equal(hasMilk(name), false, name);
    }
  }
});

test('las ideas se hacen sin horno, parrilla ni olla a presión', () => {
  for (const { name, how = '', items } of IDEAS) assert.doesNotMatch([name, how, ...items.map(i => i[0])].join(' '), /horno|parrilla|presión|freidora/i, name);
  const old = IDEAS.find(i => i.was);
  assert.equal(planIdea(IDEAS, { kcal: 2000 }, FOODS, old.meal, old.was).name, old.name);
});

test('ideas escaladas al objetivo', () => {
  const bad = [];
  for (let kcal = 1200; kcal <= 4400; kcal += 100) {
    for (const idea of IDEAS) {
      const want = mealBudget({ kcal, protein: 120 }, [], idea.meal, 'desayuno').kcal;
      const { name, items } = scaleIdea(idea, want, FOODS);
      assert.equal(name, idea.name);
      const got = totals(items).kcal;
      if (Math.abs(got - want) > 0.2 * want) bad.push(`${kcal} ${name}: ${Math.round(got)} de ${want}`);
      items.forEach((item, n) => {
        const unit = idea.items[n][2];
        assert.ok(item.grams > 0, name);
        if (unit) assert.ok(Math.abs(item.grams / unit - Math.round(item.grams / unit)) < 1e-9, name);
      });
    }
  }
  assert.deepEqual(bad, []);
});

test('lo que va por gramos no se dispara para compensar las unidades', () => {
  for (const kcal of [1500, 2000, 2700, 3300, 4000]) for (const m of PLAN_MEALS) for (const idea of IDEAS.filter(i => i.meal === m)) {
    const base = totals(idea.items.map(([name, grams]) => ({ ...FOODS.find(f => f.name === name), grams }))).kcal;
    const { items } = planIdea(IDEAS, { kcal }, FOODS, m, idea.name);
    const want = kcal * { desayuno: 0.25, almuerzo: 0.35, snack: 0.1, cena: 0.3 }[m];
    items.forEach((item, n) => {
      const [name, grams, unit] = idea.items[n];
      if (!unit) assert.ok(item.grams <= grams * Math.max(1.6, want / base) + 5, `${kcal} ${idea.name}: ${item.grams} g de ${name}`);
    });
  }
});

test('con el día pasado las ideas son ligeras de verdad', () => {
  for (const kcal of [1200, 1600, 2000, 2600]) for (const m of MOMENTS) {
    const budget = mealBudget({ kcal, protein: 120 }, [eaten('snack', kcal + 500)], m, m);
    for (const { name, items } of pickIdeas(IDEAS, m, budget, FOODS, '2026-12-29').slice(0, 3)) {
      const got = totals(items).kcal;
      assert.ok(got <= budget.kcal * 1.2, `${kcal} ${name}: ${Math.round(got)} de ${budget.kcal}`);
    }
  }
});

test('orden de las ideas', () => {
  const before = structuredClone(IDEAS);
  const budget = { kcal: 600, protein: 0 };
  for (const m of MOMENTS) {
    const today = pickIdeas(IDEAS, m, budget, FOODS, '2026-12-29');
    assert.equal(today.length, IDEAS.filter(i => i.meal === m).length);
    assert.notEqual(today[0].name, pickIdeas(IDEAS, m, budget, FOODS, '2026-12-30')[0].name, m);
    const rich = pickIdeas(IDEAS, m, { kcal: 600, protein: 200 }, FOODS, '2026-12-29');
    // Las que se alejan más de un 15 % de las calorías van detrás aunque lleven más proteína.
    const fit = rich.filter(i => Math.abs(totals(i.items).kcal - 600) <= 90);
    assert.ok(totals(fit[0].items).protein >= totals(fit.at(-1).items).protein, m);
  }
  assert.deepEqual(IDEAS, before);
});

test('la app sin conexión incluye las ideas', () => {
  assert.match(readFileSync(new URL('./sw.js', import.meta.url), 'utf8'), /'\.\/ideas\.js'/);
});

import { coverFor, monthDays } from './core.js';

test('portada según el alimento dominante', () => {
  const item = (name, grams, kcal100 = 100) => ({ name, grams, kcal100 });
  assert.equal(coverFor([item('Huevo frito', 200), item('Pan', 100)]), 'huevo');
  assert.equal(coverFor([item('Espaguetis cocidos', 200)]), 'pasta');
  assert.equal(coverFor([item('Salmón a la plancha', 100)]), 'salmon');
  assert.equal(coverFor([item('Papas fritas', 100)]), 'papas-fritas');
  assert.equal(coverFor([item('Pasta de tomate', 200)]), null);
  assert.equal(coverFor([item('Arroz', 900), item('Huevo', 100)]), 'arroz');
  assert.equal(coverFor([item('Arroz blanco cocido', 300), item('Pechuga de pollo asada', 150)]), 'pollo');
  assert.equal(coverFor([item('Tortilla de maíz', 100), item('Pollo', 200)]), 'wrap');
  for (const name of ['Galletas de avena', 'Bebida de avena', 'Salchicha de pollo', 'Jamón de cerdo', 'Tortilla española', 'Fresas']) {
    assert.equal(coverFor([item(name, 100)]), null, name);
  }
  assert.equal(coverFor([]), null);
  assert.equal(coverFor([item('Huevo', 100, 0)]), null);
});

test('días del mes', () => {
  const dic = monthDays('2026-12-30');
  assert.equal(dic.offset, 1); assert.equal(dic.days.length, 31); assert.equal(dic.days[0], '2026-12-01'); assert.equal(dic.days.at(-1), '2026-12-31');
  assert.equal(monthDays('2028-02-10').days.length, 29);
});

test('la app sin conexión incluye las fotos', () => {
  const sw = readFileSync(new URL('./sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes("'./photos.js'"));
  const names = [...sw.matchAll(/'\.\/img\/([a-z-]+)\.webp'/g)].map(m => m[1]);
  assert.equal(names.length, 34);
  for (const name of names) assert.ok(existsSync(new URL(`./img/${name}.webp`, import.meta.url)), name);
  // Toda imagen que se puede elegir está en la lista.
  for (const f of FOODS) {
    const key = coverFor([{ ...f, grams: 100 }]);
    if (key) assert.ok(names.includes(key) && names.includes(`${key}-mini`), key);
  }
});

const PROFILE = { sex: 'h', birthYear: 1996, heightCm: 175, activity: 1.375, deficit: 400, adjust: 0 };

test('metas', () => {
  const of = (goal, kg = 80, extra = {}) => target({ ...PROFILE, ...extra, ...(goal && { goal }) }, kg, 2026);
  for (const [goal, kcal, protein] of [[undefined, 2005, 128], ['perder', 2005, 128], ['recomponer', 2205, 160], ['mantener', 2405, 128], ['musculo', 2655, 144]]) {
    assert.equal(of(goal).kcal, kcal, goal); assert.equal(of(goal).protein, protein, goal);
    const menor = of(goal, 80, { birthYear: 2010 });
    assert.equal(menor.kcal, menor.tdee, goal); assert.equal(menor.reason, 'menor', goal);
    const bajo = of(goal, 50);
    assert.ok(bajo.kcal >= bajo.tdee, goal);
  }
  assert.ok(of('musculo', 50).kcal > of('musculo', 50).tdee);
  assert.equal(of('musculo', 50).reason, null);
  assert.equal(of('recomponer', 50).reason, 'imc');
});

test('consejo y previsión según la meta', () => {
  const at = (pct, goal) => advice({ pctPerWeek: pct }, 14, goal);
  for (const [goal, cut, cutNo, add, addNo] of [['perder', -0.24, -0.26, -1.01, -0.99], ['recomponer', 0.26, 0.24, -1.01, -0.99],
    ['mantener', 0.26, 0.24, -0.26, -0.24], ['musculo', 0.51, 0.49, 0.09, 0.11]]) {
    assert.equal(at(cut, goal), -100, goal); assert.equal(at(cutNo, goal), null, goal);
    assert.equal(at(add, goal), 100, goal); assert.equal(at(addNo, goal), null, goal);
  }
  const today = '2026-12-29';
  const up = { kg: 70, goalKg: 72, trend: null, deficit: -250, today, up: true };
  assert.deepEqual(forecast(up), { date: addDays(today, 62), source: 'plan' });
  assert.deepEqual(forecast({ ...up, trend: { kgPerWeek: 0.5 } }), { date: addDays(today, 28), source: 'real' });
  assert.equal(forecast({ ...up, trend: { kgPerWeek: -0.5 } }), null);
  assert.deepEqual(forecast({ ...up, kg: 72 }), { reached: true });
});

test('validState con meta y plan', () => {
  const s = { version: 1, profile: PROFILE, entries: [], meals: [], weights: [] };
  for (const [goal, ok] of [['perder', true], ['musculo', true], ['x', false], ['toString', false], [['perder'], false], [null, false]]) {
    assert.equal(validState({ ...s, profile: { ...PROFILE, goal } }), ok, String(goal));
  }
  const day = { desayuno: 'a', almuerzo: 'b', snack: 'c', cena: 'd' };
  const week = Array(7).fill(day);
  assert.ok(validState({ ...s, plan: week }));
  const { cena, ...short } = day;
  for (const plan of [[], week.slice(1), [...week.slice(1), short], [...week.slice(1), { ...day, snack: 1 }], null, {}]) {
    assert.equal(validState({ ...s, plan }), false, JSON.stringify(plan));
  }
});

const PLAN_MEALS = ['desayuno', 'almuerzo', 'snack', 'cena'];

test('menú semanal', () => {
  for (const [kcal, protein] of [[1221, 124], [1482, 139], [1632, 173], [2334, 205], [1500, 99], [1946, 131], [2246, 164], [2696, 148], [3215, 160], [3581, 190], [4000, 210], [4400, 200]]) {
    const want = { kcal, protein };
    for (const seed of [1, 2, 3]) {
      const plan = planWeek(IDEAS, want, FOODS, seed);
      assert.equal(plan.length, 7);
      assert.deepEqual(planWeek(IDEAS, want, FOODS, seed), plan);
      assert.equal(new Set(plan.flatMap(d => PLAN_MEALS.map(m => d[m]))).size, 28, `${kcal} semilla ${seed}`);
      for (const d of plan) {
        const sum = totals(PLAN_MEALS.flatMap(m => planIdea(IDEAS, want, FOODS, m, d[m]).items));
        assert.ok(Math.abs(sum.kcal - kcal) <= 0.06 * kcal, `${kcal} semilla ${seed}: ${Math.round(sum.kcal)} kcal`);
        assert.ok(sum.protein >= 0.95 * protein, `${kcal} semilla ${seed}: ${Math.round(sum.protein)} de ${protein} g`);
        assert.ok(sum.protein <= 1.65 * protein, `${kcal} semilla ${seed}: sobran ${Math.round(sum.protein - protein)} g`);
      }
    }
  }
});

test('crear otro plan propone platos distintos', () => {
  for (const want of [{ kcal: 1482, protein: 139 }, { kcal: 2000, protein: 130 }, { kcal: 3600, protein: 162 }]) {
    const names = new Set([1, 2, 3, 4, 5].flatMap(seed => planWeek(IDEAS, want, FOODS, seed * 7919).flatMap(d => PLAN_MEALS.map(m => d[m]))));
    assert.ok(names.size >= 40, `${want.kcal}: ${names.size}`);
  }
});

test('el plan y las ideas no se pasan de proteína con una meta normal', () => {
  const want = { kcal: 2039, protein: 131 };
  for (const seed of [1, 2, 3]) for (const d of planWeek(IDEAS, want, FOODS, seed * 7919)) {
    const { protein } = totals(PLAN_MEALS.flatMap(m => planIdea(IDEAS, want, FOODS, m, d[m]).items));
    assert.ok(protein <= 1.35 * want.protein, `${Math.round(protein)} g`);
  }
  for (const date of ['2027-01-01', '2027-01-05', '2027-01-12']) {
    const [first] = pickIdeas(IDEAS, 'almuerzo', { kcal: 714, protein: 46 }, FOODS, date);
    assert.ok(totals(first.items).protein <= 69, first.name);
  }
});

test('cambiar una comida del plan', () => {
  const want = { kcal: 2000, protein: 130 };
  let plan = planWeek(IDEAS, want, FOODS, 1);
  const before = structuredClone(plan);
  const seen = new Set();
  for (let i = 0; i < 4; i++) {
    const next = swapMeal(IDEAS, plan, 2, 'snack');
    assert.equal(new Set(next.map(d => d.snack)).size, 7);
    assert.notEqual(next[2].snack, plan[2].snack);
    seen.add(next[2].snack);
    plan = next;
  }
  assert.equal(seen.size, 4);
  assert.deepEqual(swapMeal(IDEAS, before, 0, 'cena')[1], before[1]);
  assert.deepEqual(before, planWeek(IDEAS, want, FOODS, 1));
  const gone = planIdea(IDEAS, want, FOODS, 'cena', 'Ya no existe');
  assert.equal(gone.name, IDEAS.find(i => i.meal === 'cena').name);
  assert.ok(gone.items.length);
});

test('lista de compra', () => {
  for (const idea of IDEAS) for (const [name] of idea.items) assert.ok(SHOP[name], name);
  const want = { kcal: 2000, protein: 130 };
  const day = { desayuno: 'Arepa con huevos y queso fresco', almuerzo: 'Pasta boloñesa', snack: 'Huevo cocido con tomate', cena: 'Sopa de lentejas con huevo' };
  const rows = shoppingList(IDEAS, SHOP, Array(7).fill(day), want, FOODS);
  assert.deepEqual(rows.map(r => r.section), ['Carnes y pescados', 'Lácteos y huevos', 'Granos y harinas', 'Verduras y frutas', 'Despensa']
    .filter(s => rows.some(r => r.section === s)));
  const items = rows.flatMap(r => r.items);
  assert.equal(items.filter(i => i.label === 'Huevos').length, 1);
  const eggs = ['desayuno', 'snack', 'cena'].flatMap(m => planIdea(IDEAS, want, FOODS, m, day[m]).items)
    .filter(i => /^Huevo/.test(i.name)).reduce((s, i) => s + i.grams / (i.name === 'Huevo frito' ? 46 : 50), 0);
  assert.deepEqual(items.find(i => i.label === 'Huevos'), { label: 'Huevos', amount: Math.round(eggs * 7), unit: 'u' });
  assert.ok(items.every(i => i.unit === 'u' ? Number.isInteger(i.amount) : i.amount % 10 === 0 && i.amount > 0));
});

test('recordatorios de comidas', () => {
  const at = (h, m) => new Date(2026, 11, 30, h, m);
  const times = { cena: '20:30', desayuno: '09:00', almuerzo: '14:00' };
  const eaten = [{ date: '2026-12-30', meal: 'desayuno' }, { date: '2026-12-29', meal: 'almuerzo' }];
  assert.deepEqual(pendingMeals(undefined, [], [], at(23, 0)), []);
  assert.deepEqual(pendingMeals(times, [], [], at(8, 59)), []);
  assert.deepEqual(pendingMeals(times, [], [], at(9, 0)), ['desayuno']);
  assert.deepEqual(pendingMeals(times, eaten, [], at(14, 5)), ['almuerzo']);   // lo de ayer no cuenta
  assert.deepEqual(pendingMeals(times, [], ['almuerzo'], at(21, 0)), ['desayuno', 'cena']);
  assert.deepEqual(pendingMeals({ cena: '13:00', almuerzo: '14:00' }, [], [], at(21, 0)), ['cena', 'almuerzo']);   // por hora

  const s = { version: 1, profile: null, entries: [], meals: [], weights: [] };
  assert.ok(validState(s));   // datos de la versión 15
  assert.ok(validState({ ...s, reminders: {} }));
  assert.ok(validState({ ...s, reminders: times }));
  for (const bad of [null, [], 'x', { cena: '24:00' }, { cena: '9:00' }, { cena: '12:60' }, { cena: 9 }, { merienda: '17:00' }]) {
    assert.ok(!validState({ ...s, reminders: bad }), JSON.stringify(bad));
  }
});

test('Gemini recibe los nombres de los productos', () => {
  const names = ['Uno (U)', 'Dos'];
  assert.match(geminiBody('x', 'm', names).input[1].text, /nombre exactamente así.*Uno \(U\); Dos$/s);
  assert.match(geminiClassicBody('x', names).contents[0].parts[1].text, /Uno \(U\); Dos$/);
  assert.deepEqual(geminiBody('x', 'm', []), geminiBody('x', 'm'));
  assert.deepEqual(geminiClassicBody('x', []), geminiClassicBody('x'));
  assert.ok(!geminiBody('x', 'm').input[1].text.includes('Suelo usar'));
  const known = labelNames(FOODS);
  assert.ok(known.includes('Crutones para ensalada (U)'));
  assert.ok(!known.some(n => n.includes('crud')));
});

test('la etiqueta manda sobre la estimación', () => {
  const label = FOODS.find(f => f.name === 'Crutones para ensalada (U)');
  const other = { name: 'Zanahoria', grams: 40, kcal100: 35, protein100: 1 };
  const [a, b] = withLabels([{ name: 'CRUTONES PARA ENSALADA (u)', grams: 25, kcal100: 1, protein100: 0 }, other], FOODS);
  assert.deepEqual(a, pickItem({ ...label, grams: 25 }));
  assert.equal(b, other);
});

test('los alimentos con etiqueta están marcados', () => {
  const source = JSON.parse(readFileSync(new URL('./scripts/foods_es.json', import.meta.url), 'utf8'));
  assert.deepEqual(FOODS.filter(f => f.label).map(f => f.name), source.filter(f => f.label).map(f => f.name));
});

test('cambios guardados en el plan', () => {
  const goal = { kcal: 2000, protein: 120 };
  const plan = planWeek(IDEAS, goal, FOODS, 7);
  const state = p => ({ ...emptyState(), plan: p });
  const item = { name: 'constructor', grams: 33, kcal100: 100, protein100: 5 };
  const copy = structuredClone(plan);
  const edited = editPlan(plan, 0, 'cena', [{ ...item, label: true }]);
  assert.deepEqual(plan, copy);
  assert.deepEqual(edited[0].edits, { cena: [item] });
  assert.ok(validState(state(plan)) && validState(state(edited)));
  assert.ok(validState(JSON.parse(JSON.stringify(state(edited)))));
  for (const edits of [null, [], { merienda: [item] }, { cena: [] }, { cena: item }, { cena: [{ ...item, grams: -1 }] }]) {
    assert.ok(!validState(state(plan.map((d, i) => i ? d : { ...d, edits }))), JSON.stringify(edits));
  }
  const dish = planMeal(IDEAS, goal, FOODS, edited[0], 'cena');
  assert.deepEqual(dish, { name: plan[0].cena, items: [item], edited: true });
  assert.equal(planMeal(IDEAS, goal, FOODS, plan[0], 'cena').edited, false);
  assert.deepEqual(editPlan(edited, 0, 'cena', null), plan);
  const two = editPlan(edited, 0, 'snack', [item]);
  assert.deepEqual(editPlan(two, 0, 'cena', null)[0].edits, { snack: [item] });
  const frozen = structuredClone(two);
  const swapped = swapMeal(IDEAS, two, 0, 'cena');
  assert.notEqual(swapped[0].cena, two[0].cena);
  assert.deepEqual(swapped[0].edits, { snack: [item] });
  assert.deepEqual(two, frozen);

  const sections = shoppingList(IDEAS, SHOP, edited, goal, FOODS);
  assert.equal(sections.at(-1).section, 'Otros');
  assert.deepEqual(sections.at(-1).items, [{ label: 'constructor', amount: 40, unit: 'g' }]);
});

test('chat: alimentos conocidos y estimados', () => {
  const rice = { name: 'Arroz cocido', grams: 1, kcal100: 130, protein100: 2.7 };
  const guess = { name: 'Guiso', grams: 200, kcal100: 90, protein100: 5 };
  assert.deepEqual(matchFoods([{ ...guess, name: 'arroz cocído' }, guess], [rice, { ...rice, kcal100: 999 }]),
    [{ ...rice, grams: 200 }, { ...guess, estimated: true }]);
});

test('chat: lo que se envía', () => {
  const entry = (date, name) => ({ date, meal: 'cena', name, grams: 100, kcal100: 200, protein100: 300 });
  const prompt = chatPrompt({
    date: '2027-01-03', today: '2027-01-03', now: 'cena', goal: { kcal: 2000, protein: 100 }, message: 'hola',
    entries: [entry('2027-01-03', 'DeHoy'), entry('2027-01-02', 'DeAyer'), entry('2027-01-01', 'DeAnteayer')],
    foods: ['Arroz', 'Pan'], usual: ['Arroz'],
    history: Array.from({ length: 10 }, (_, i) => ({ who: 'app', text: `turno${i}`, items: [{ name: 'Pan', grams: 30 }] })),
  });
  assert.match(prompt, /Queda: 1800 kcal y 0 g/);
  assert.match(prompt, /cena: DeHoy 100 g/);
  assert.match(prompt, /DeAyer/);
  assert.doesNotMatch(prompt, /DeAnteayer|turno1\b/);
  assert.match(prompt, /turno2 \[propuesta sin registrar: Pan 30 g\]/);
  assert.match(prompt, /Arroz; Pan/);
  assert.equal(chatBody(prompt, 'm').store, false);
  assert.deepEqual(chatBody(prompt, 'm').response_format.schema.required, ['respuesta', 'momento', 'alimentos']);
  assert.equal(chatClassicBody(prompt).contents[0].parts[0].text, prompt);
});

test('chat: respuesta', () => {
  const steps = text => ({ steps: [{ type: 'model_output', content: [{ type: 'text', text }] }] });
  const classic = text => ({ candidates: [{ content: { parts: [{ text: 'pienso {', thought: true }, { text }] } }] });
  const food = '{"alimento":"Pan","gramos":50,"kcal":130,"proteina":4}';
  const ok = parseChat(steps(`{"respuesta":" Vale ","momento":"cena","alimentos":[${food}]}`));
  assert.deepEqual([ok.text, ok.meal, ok.items[0].kcal100, ok.bad], ['Vale', 'cena', 260, false]);
  assert.deepEqual(parseChat(classic('```json\n{"respuesta":"Hola","momento":"merienda"}\n```')), { text: 'Hola', meal: null, items: [], bad: false });
  const bad = parseChat(steps('{"respuesta":"Vale","alimentos":[{"alimento":"Pan","gramos":0,"kcal":1,"proteina":0}]}'));
  assert.deepEqual([bad.items, bad.bad], [[], true]);
  for (const text of ['sin json', '{"respuesta":"","alimentos":[]}']) assert.throws(() => parseChat(steps(text)), /incompleta/, text);
});

test('geminiBody no cambia', () => {
  assert.equal(createHash('sha256').update(JSON.stringify(geminiBody('QUJD', 'm', ['A']))).digest('hex'),
    '539d21e9845b0f5a9bb029e1d7b1c406b7bc46c9a7cb4465958c1ad1e210e684');
});

test('el chat distingue lo ya registrado', () => {
  const items = [{ name: 'Huevo frito', grams: 92 }];
  const prompt = saved => chatPrompt({ date: '2027-01-01', today: '2027-01-01', now: 'cena', goal: { kcal: 2000, protein: 130 }, entries: [], foods: [], usual: [], message: 'y una arepa', history: [{ who: 'app', text: 'ok', items, saved }] });
  assert.match(prompt(true), /\[YA REGISTRADO: Huevo frito 92 g\]/);
  assert.match(prompt(undefined), /\[propuesta sin registrar: Huevo frito 92 g\]/);
});

const labelReply = data => ({ steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(data) }] }] });
const LABEL = { nombre: 'Yogur (Marca)', base_gramos: 100, kcal: 60, kj: 251, proteina: 10, carbohidratos: 4, grasa: 0.2, porcion_gramos: 125 };

test('etiqueta: europea, de EE. UU. y solo kJ', () => {
  const eu = parseLabel(labelReply(LABEL));
  assert.deepEqual(eu, { name: 'Yogur (Marca)', per: 100, kcal: 60, protein: 10, carbs: 4, fat: 0.2, portion: 125 });
  assert.deepEqual(makeFood(eu).food, { name: 'Yogur (Marca)', aliases: [], kcal100: 60, protein100: 10, carbs100: 4, fat100: 0.2,
    portions: [{ label: '1 porción', grams: 125 }], label: true });
  const us = parseLabel(labelReply({ ...LABEL, base_gramos: 30, kcal: 120, kj: null, proteina: 3, carbohidratos: 15, grasa: 6, porcion_gramos: 30 }));
  assert.equal(us.per, 30);
  assert.equal(makeFood(us).food.kcal100, 400);
  assert.equal(makeFood(us).food.protein100, 10);
  assert.equal(Math.round(parseLabel(labelReply({ ...LABEL, kcal: null, kj: 418.4 })).kcal), 100);
});

test('etiqueta: cifras ausentes o sin tabla', () => {
  const part = parseLabel(labelReply({ ...LABEL, kcal: null, kj: null, carbohidratos: null, grasa: null, porcion_gramos: null }));
  assert.deepEqual([part.kcal, part.carbs, part.fat, part.portion], [undefined, undefined, undefined, undefined]);
  assert.match(makeFood(part).error, /calorías/i);
  const food = makeFood({ ...part, kcal: 60 }).food;
  assert.deepEqual(food.portions, []);
  assert.ok(!('carbs100' in food) && !('fat100' in food));
  for (const reply of [labelReply({ ...LABEL, base_gramos: 0 }), {}, { steps: [{ type: 'model_output', content: [{ type: 'text', text: '{"nombre":' }] }] }]) {
    assert.throws(() => parseLabel(reply), /No pude leer la tabla nutricional/);
  }
});

test('alimento propio: cifras imposibles', () => {
  const ok = { name: 'X', per: 100, kcal: 100, protein: 10 };
  assert.ok(makeFood(ok).food);
  for (const bad of [{ name: ' ' }, { name: 'a'.repeat(81) }, { per: 0 }, { per: undefined }, { kcal: undefined }, { protein: null },
    { kcal: 903 }, { protein: 101 }, { carbs: 101 }, { fat: NaN }, { protein: 40, carbs: 40, fat: 30 }, { portion: 0 }, { portion: NaN }, { per: 30, kcal: 300 }]) {
    assert.ok(makeFood({ ...ok, ...bad }).error, JSON.stringify(bad));
  }
  assert.ok(!oddFood({ kcal100: 100, protein100: 10 }));
  assert.ok(!oddFood({ kcal100: 60, protein100: 10, carbs100: 4, fat100: 0.2 }));
  assert.ok(oddFood({ kcal100: 300, protein100: 10, carbs100: 4, fat100: 0.2 }));
  assert.ok(!oddFood({ kcal100: 30, protein100: 0, carbs100: 0, fat100: 0 }));
});

test('etiqueta: lo que se envía a Gemini', () => {
  const body = labelBody('QUJD', 'm');
  assert.equal(body.store, false);
  assert.equal(body.input[0].data, 'QUJD');
  assert.deepEqual(body.response_format.schema.required, ['nombre', 'base_gramos', 'kcal', 'kj', 'proteina', 'carbohidratos', 'grasa', 'porcion_gramos']);
  assert.equal(labelClassicBody('QUJD').contents[0].parts[0].inlineData.data, 'QUJD');
});

test('alimentos propios: estado y búsqueda', () => {
  const own = { id: 'a', ...makeFood({ name: 'Arroz blanco cocido', per: 100, kcal: 140, protein: 3 }).food };
  const old = emptyState();
  assert.ok(validState(old) && validState({ ...old, foods: [] }) && validState({ ...old, foods: [own] }));
  for (const foods of [null, {}, [null], [{ ...own, id: 1 }], [{ ...own, name: ' ' }], [{ ...own, kcal100: 903 }], [{ ...own, protein100: 101 }],
    [{ ...own, fat100: -1 }], [{ ...own, aliases: [1] }], [{ ...own, aliases: undefined }], [{ ...own, portions: [{ label: 'x', grams: 0 }] }], [{ ...own, portions: undefined }]]) {
    assert.ok(!validState({ ...old, foods }), JSON.stringify(foods));
  }
  const base = [{ name: 'ARROZ blanco cocído', aliases: [], kcal100: 130, protein100: 2 }, { name: 'Pan', aliases: [], kcal100: 250, protein100: 9 }];
  const all = allFoods([own], base);
  assert.deepEqual(all, [own, base[1]]);
  assert.deepEqual(allFoods(undefined, base), base);
  assert.deepEqual(searchFoods(all, 'arroz'), [own]);
  assert.deepEqual(labelNames(all), ['Arroz blanco cocido']);
  const item = { name: 'arroz blanco cocido', grams: 50, kcal100: 1, protein100: 1 };
  const got = { name: own.name, grams: 50, kcal100: 140, protein100: 3 };
  assert.deepEqual(withLabels([item], all), [got]);
  assert.deepEqual(matchFoods([item], all), [got]);
});

test('labelNames incluye los propios aunque se llamen «crudo»', () => {
  assert.deepEqual(labelNames([{ id: 'a', name: 'Jamón crudo', label: true }, { name: 'Pollo, peso crudo', label: true }]), ['Jamón crudo']);
});

const entry = (date, name, meal = 'cena', grams = 100) => ({ id: `${date}${name}${grams}`, date, meal, name, grams, kcal100: 100, protein100: 10 });

test('recientes: orden, límite, nombres repetidos y fechas', () => {
  const entries = [entry('2026-12-20', 'Plátano'), entry('2026-12-30', 'Arroz'), entry('2026-12-25', 'platano', 'snack', 80),
    entry('2027-01-03', 'Futuro'), entry('2026-11-03', 'Viejo'), entry('2026-11-04', 'Justo'), entry('2026-12-30', 'ARROZ', 'almuerzo', 150)];
  const got = recentItems(entries, '2027-01-02');
  assert.deepEqual(got.map(i => [i.name, i.grams]), [['ARROZ', 150], ['platano', 80], ['Justo', 100]]);
  assert.deepEqual(got[0], pickItem(entries.at(-1)));
  assert.equal(recentItems(entries, '2027-01-02', 2).length, 2);
  assert.equal(recentItems(Array.from({ length: 12 }, (_, i) => entry('2027-01-01', `a${i}`)), '2027-01-02').length, 8);
});

test('última comida: ayer, hace 5 y hace 15 días, sin mezclar comidas', () => {
  const date = '2027-01-02';
  const at = n => [entry(addDays(date, -n), 'Arroz'), entry(addDays(date, -n), 'Pollo')];
  assert.deepEqual(lastMeal([...at(5), ...at(1), entry(date, 'Hoy')], 'cena', date), { date: '2027-01-01', items: at(1).map(pickItem) });
  assert.equal(lastMeal(at(5), 'cena', date).date, '2026-12-28');
  assert.equal(lastMeal(at(14), 'cena', date).date, '2026-12-19');
  assert.equal(lastMeal(at(15), 'cena', date), null);
  assert.equal(lastMeal(at(1), 'desayuno', date), null);
});

test('medidas: estado viejo, dañado y tendencia', () => {
  assert.deepEqual(MEASURES, { cintura: [40, 200], cadera: [50, 200], brazo: [15, 70] });
  const old = emptyState();
  assert.ok(validState(old) && validState({ ...old, measures: [] }) && validState({ ...old, measures: [{ date: '2027-01-02', brazo: 30.5 }] }));
  for (const measures of [null, {}, [null], [{ date: '2027-02-30', cintura: 80 }], [{ date: '2027-01-02' }], [{ date: '2027-01-02', cintura: '80' }],
    [{ date: '2027-01-02', cintura: 80, cadera: 0 }], [{ date: '2027-01-02', brazo: -1 }], [{ date: '2027-01-02', cintura: NaN }]]) {
    assert.ok(!validState({ ...old, measures }), JSON.stringify(measures));
  }
  const today = '2027-01-02';
  assert.equal(measureTrend([], 'cintura', today), null);
  assert.equal(measureTrend(undefined, 'cintura', today), null);
  assert.equal(measureTrend([{ date: today, cintura: 88 }], 'cintura', today), null);
  const measures = [{ date: today, cintura: 88 }, { date: '2026-11-28', cintura: 90 }, { date: '2026-12-10', brazo: 30 },
    { date: '2026-12-15', cintura: 89 }, { date: addDays(today, -90), cintura: 100 }, { date: addDays(today, 1), cintura: 50 }];
  assert.deepEqual(measureTrend(measures, 'cintura', today), { first: 90, last: 88, diff: -2, days: 35 });
  assert.equal(measureTrend(measures, 'brazo', today), null);
});
