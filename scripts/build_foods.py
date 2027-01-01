"""Genera foods.js desde USDA SR Legacy y las etiquetas de foods_es.json (por 100 g; en líquidos, 1 ml = 1 g). Uso: python3 -I scripts/build_foods.py ZIP"""
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def main(zip_path):
    with zipfile.ZipFile(zip_path) as z:
        data = json.load(z.open(z.namelist()[0]))
    usda = {f['fdcId']: f for f in data['SRLegacyFoods']}
    foods, names, errors = [], set(), []
    for item in json.loads((ROOT / 'scripts/foods_es.json').read_text(encoding='utf-8')):
        name, src = item['name'], usda.get(item.get('fdcId'))
        if name in names:
            errors.append(f'nombre repetido: {name}')
        names.add(name)
        if 'label' in item:
            v = item['label']
            foods.append({'name': name, 'aliases': item['aliases'], 'kcal100': v['kcal'], 'protein100': v['protein'],
                          'carbs100': v['carbs'], 'fat100': v['fat'],
                          'portions': [{'label': label, 'grams': grams} for label, grams in item['portions']], 'label': True})
            continue
        if src is None:
            errors.append(f'{name}: no existe el fdcId {item["fdcId"]}')
            continue
        if src['description'] != item['usda']:
            errors.append(f'{name}: la descripción no coincide: {src["description"]!r}')
        nutrients = {n['nutrient']['id']: n.get('amount') for n in src['foodNutrients']}
        kcal, protein = nutrients.get(1008), nutrients.get(1003)
        if kcal is None or protein is None:
            errors.append(f'{name}: faltan calorías o proteína')
            continue
        portions = []
        for label, modifier in item['portions']:
            match = next((p for p in src['foodPortions'] if p.get('modifier') == modifier), None)
            if match is None:
                errors.append(f'{name}: no existe la porción {modifier!r}')
                continue
            portions.append({'label': label, 'grams': round(match['gramWeight'] / match.get('amount', 1), 1)})
        macros = {key: nutrients[n] for key, n in (('carbs100', 1005), ('fat100', 1004)) if nutrients.get(n) is not None}
        foods.append({'name': name, 'aliases': item['aliases'], 'kcal100': kcal,
                      'protein100': protein, **macros, 'portions': portions})
    if errors:
        sys.exit('\n'.join(errors))
    lines = ',\n'.join(json.dumps(f, ensure_ascii=False, separators=(',', ':')) for f in foods)
    (ROOT / 'foods.js').write_text(
        '// Generado por scripts/build_foods.py desde USDA FoodData Central, SR Legacy (dominio público), y etiquetas de productos. No editar.\n'
        f'export const FOODS = [\n{lines}\n];\n', encoding='utf-8')
    print(f'{len(foods)} alimentos')


if __name__ == '__main__':
    main(sys.argv[1])
