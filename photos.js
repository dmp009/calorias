// Fotos propias de cada comida: solo en este teléfono, aparte del estado y de las copias.
const STORE = 'fotos';
let db;

const open = () => db ??= new Promise((resolve, reject) => {
  const req = indexedDB.open('calorias-fotos', 1);
  req.onupgradeneeded = () => req.result.createObjectStore(STORE);
  req.onsuccess = () => {
    req.result.onclose = () => { db = undefined; };   // iOS puede cerrar la base en segundo plano
    resolve(req.result);
  };
  req.onerror = () => reject(req.error);
}).catch(e => { db = undefined; throw e; });

async function run(mode, action) {
  const base = await open();
  return new Promise((resolve, reject) => {
    const tx = base.transaction(STORE, mode);
    const req = action(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req.result);
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}

export const getPhoto = key => run('readonly', s => s.get(key)).catch(() => undefined);
export const putPhoto = (key, value) => run('readwrite', s => s.put(value, key));
export const deletePhoto = key => run('readwrite', s => s.delete(key));

export async function makePhoto(file) {
  const image = await createImageBitmap(file);
  const jpeg = (side, quality) => new Promise((resolve, reject) => {
    const scale = Math.min(1, side / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('foto')), 'image/jpeg', quality);
  });
  try {
    return { full: await jpeg(1100, 0.8), mini: await jpeg(260, 0.75) };
  } finally {
    image.close();
  }
}
