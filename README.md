# Calorías

App web instalable para registrar calorías y seguir un déficit calórico, sin cuentas ni suscripción. Los datos se guardan solo en tu dispositivo.

- Instalar en iPhone: abre la página en Safari → Compartir → Añadir a pantalla de inicio.
- Foto directa (opcional): añade en Ajustes tu propia clave de la API de Gemini. Se guarda solo en tu dispositivo; las fotos se envían a Google.
- Hoy muestra carbohidratos, proteína y grasa, avisa de la leche con lactosa (se puede apagar) y, con un peso meta, Progreso estima cuándo llegarías.
- En Comidas, Ideas propone desayunos, almuerzos y cenas según las calorías que te quedan.
- Cada comida puede llevar tu propia foto. Las fotos se guardan solo en el dispositivo y no entran en la copia de seguridad.
- Pruebas: `npm test`
- Regenerar alimentos: `python3 -I scripts/build_foods.py RUTA_AL_ZIP_DE_USDA_SR_LEGACY`

Datos: [USDA FoodData Central](https://fdc.nal.usda.gov/) (dominio público) y [Open Food Facts](https://world.openfoodfacts.org/) (ODbL), más algunas etiquetas de productos. Las imágenes de ejemplo son de [StockSnap](https://stocksnap.io/) (CC0) y [Pexels](https://www.pexels.com/license/). Las cifras son estimaciones y no sustituyen el consejo de un profesional.
