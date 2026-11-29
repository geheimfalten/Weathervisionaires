// Backend API access and a small decoded-image cache.
const imgCache = new Map();
const MAX_IMAGES = 48;

export async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

export const api = {
  catalog: () => getJSON("api/catalog"),
  health: () => getJSON("api/health"),
  probe: (lat, lon, time, plx) => getJSON(`api/probe?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&time=${encodeURIComponent(time)}&plx=${plx ? 1 : 0}`),
  wind: (fid, level, index) => getJSON(`api/wind/${fid}/${level}/${index}`),
  asset: (product, fid, asset) => `api/frames/${product}/${fid}/${asset}`,
  json: (product, fid, asset) => getJSON(`api/frames/${product}/${fid}/${asset}`),
};

export function loadImage(url) {
  if (imgCache.has(url)) {
    const p = imgCache.get(url);
    imgCache.delete(url);
    imgCache.set(url, p);
    return p;
  }
  const p = new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.decoding = "async";
    img.onload = () => img.decode().then(() => resolve(img), () => resolve(img));
    img.onerror = () => reject(new Error(`image failed: ${url}`));
    img.src = url;
  });
  p.catch(() => imgCache.delete(url));
  imgCache.set(url, p);
  while (imgCache.size > MAX_IMAGES) imgCache.delete(imgCache.keys().next().value);
  return p;
}
