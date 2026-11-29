// Web worker: traces streamlines through a regular lat/lon wind grid (u, v in m/s).
function sampler(d) {
  const { lats, lons, u, v } = d;
  const ny = lats.length, nx = lons.length;
  const lat0 = lats[0], dlat = lats[1] - lats[0], lon0 = lons[0], dlon = lons[1] - lons[0];
  return (lat, lon) => {
    const fy = (lat - lat0) / dlat, fx = (lon - lon0) / dlon;
    if (fy < 0 || fx < 0 || fy > ny - 1 || fx > nx - 1) return null;
    const y0 = Math.floor(fy), x0 = Math.floor(fx), y1 = Math.min(y0 + 1, ny - 1), x1 = Math.min(x0 + 1, nx - 1);
    const ty = fy - y0, tx = fx - x0;
    const bl = (a) => (a[y0][x0] * (1 - tx) + a[y0][x1] * tx) * (1 - ty) + (a[y1][x0] * (1 - tx) + a[y1][x1] * tx) * ty;
    return [bl(u), bl(v)];
  };
}

// deterministic PRNG so the same field gives the same lines
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

self.onmessage = (e) => {
  const { field, count, steps = 40, stepKm = 22, id } = e.data;
  const at = sampler(field);
  const lats = field.lats, lons = field.lons;
  const latMin = Math.min(lats[0], lats[lats.length - 1]), latMax = Math.max(lats[0], lats[lats.length - 1]);
  const lonMin = lons[0], lonMax = lons[lons.length - 1];
  const rand = rng(12345);
  const lines = [];
  for (let n = 0; n < count; n++) {
    let lat = latMin + rand() * (latMax - latMin), lon = lonMin + rand() * (lonMax - lonMin);
    const pts = [lon, lat];
    let speedSum = 0, k = 0;
    for (let i = 0; i < steps; i++) {
      const w = at(lat, lon);
      if (!w) break;
      const sp = Math.hypot(w[0], w[1]);
      if (sp < 0.3) break;
      speedSum += sp; k++;
      // RK2 step of fixed length along the flow
      const s = stepKm / sp;
      const mlat = lat + (w[1] * s * 0.5) / 111.32, mlon = lon + (w[0] * s * 0.5) / (111.32 * Math.cos((lat * Math.PI) / 180));
      const w2 = at(mlat, mlon) || w;
      const sp2 = Math.max(Math.hypot(w2[0], w2[1]), 0.3);
      lat += (w2[1] / sp2) * stepKm / 111.32;
      lon += (w2[0] / sp2) * stepKm / (111.32 * Math.cos((lat * Math.PI) / 180));
      pts.push(lon, lat);
    }
    if (k >= 6) lines.push({ pts, speed: speedSum / k });
  }
  self.postMessage({ id, lines });
};
