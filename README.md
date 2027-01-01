# Calorías

App web instalable para registrar calorías y seguir tu meta de peso, sin cuentas ni suscripción. Los datos se guardan solo en tu dispositivo.

- Instalar en iPhone: abre la página en Safari → Compartir → Añadir a pantalla de inicio.
- Foto directa (opcional): añade en Ajustes tu propia clave de la API de Gemini. Se guarda solo en tu dispositivo; las fotos y los nombres de los productos registrados por su etiqueta se envían a Google.
- Hoy muestra carbohidratos, proteína y grasa, avisa de la leche con lactosa (se puede apagar) y, con un peso meta, Progreso estima cuándo llegarías.
- En Ajustes eliges tu meta: perder grasa, perder grasa y ganar músculo, mantener el peso o ganar músculo.
- En Comidas, Ideas propone desayunos, almuerzos, snacks y cenas según las calorías que te quedan; Plan arma un menú semanal para tu meta, con lista de compra.
- En Comidas, Chat permite contar en tus palabras lo que comiste o pedir ideas (necesita la clave de Gemini); nada se registra hasta que pulsas Guardar.
- En Ajustes, Recordatorios guarda a qué hora sueles comer: Hoy avisa de lo que falta por registrar y la app te da la frase para que Siri cree el aviso del iPhone.
- En la foto, en Ideas y en Plan puedes cambiar, añadir y quitar ingredientes antes de guardar.
- Cada comida puede llevar tu propia foto. Las fotos se guardan solo en el dispositivo y no entran en la copia de seguridad.
- Pruebas: `npm test`. GitHub las ejecuta en cada pull request y en cada cambio a `main`, y solo publica la app si pasan (`.github/workflows/publicar.yml`).
- Regenerar alimentos: `python3 -I scripts/build_foods.py RUTA_AL_ZIP_DE_USDA_SR_LEGACY`

Datos: [USDA FoodData Central](https://fdc.nal.usda.gov/) (dominio público) y [Open Food Facts](https://world.openfoodfacts.org/) (ODbL), más algunas etiquetas de productos. Las imágenes de ejemplo son de [StockSnap](https://stocksnap.io/) (CC0) y [Pexels](https://www.pexels.com/license/). Las cifras son estimaciones y no sustituyen el consejo de un profesional.
