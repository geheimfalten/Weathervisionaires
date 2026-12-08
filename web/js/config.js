// Static configuration: camera presets, layer registry, attribution.
export const CAMERA_PRESETS = {
  europe:  { lon: 9.0,  lat: 28.0, height: 3600000, heading: 0,   pitch: -58 },
  germany: { lon: 10.3, lat: 44.8, height: 900000,  heading: 0,   pitch: -45 },
  alps:    { lon: 9.6,  lat: 44.6, height: 260000,  heading: 8,   pitch: -22 },
  northsea:{ lon: 4.0,  lat: 50.0, height: 700000,  heading: 345, pitch: -38 },
  flyover: { lon: 6.5,  lat: 47.6, height: 60000,   heading: 30,  pitch: -9 },
  top:     { lon: 4.0,  lat: 50.0, height: 5200000, heading: 0,   pitch: -90 },
};

export const BASEMAPS = {
  bluemarble: {
    url: "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief_Bathymetry/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg",
    maximumLevel: 8, credit: "NASA GIBS / Blue Marble",
  },
  s2cloudless: {
    url: "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/g/{z}/{y}/{x}.jpg",
    maximumLevel: 15, credit: "Sentinel-2 cloudless 2024 by EOX IT Services GmbH (CC BY-NC-SA 4.0), contains modified Copernicus Sentinel data",
  },
  osm: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    maximumLevel: 18, credit: "© OpenStreetMap contributors",
  },
};

export const EUMETVIEW_WMS = "https://view.eumetsat.int/geoserver/wms";

// 2D satellite products (EUMETView WMS layers). key = layer name.
export const IMAGERY = [
  { layer: "mtg_fd:rgb_geocolour", key: "geocolour", period: 10 },
  { layer: "mtg_fd:rgb_truecolour", key: "truecolour", period: 10 },
  { layer: "mtg_fd:ir105_hrfi", key: "ir105", period: 10 },
  { layer: "mtg_fd:vis06_hrfi", key: "vis06", period: 10 },
  { layer: "mtg_fd:rgb_cloudtype", key: "cloudtype", period: 10 },
  { layer: "mtg_fd:rgb_cloudphase", key: "cloudphase", period: 10 },
  { layer: "mtg_fd:rgb_dust", key: "dust", period: 10 },
  { layer: "mtg_fd:rgb_fog", key: "fog", period: 10 },
  { layer: "mtg_fd:rgb_snow", key: "snow", period: 10 },
  { layer: "msg_fes:rgb_airmass", key: "airmass", period: 15 },
  { layer: "mtg_fd:h40b", key: "h40b", period: 10 },
];

export const OVERLAYS = {
  coast: "backgrounds:ne_10m_coastline",
  borders: "backgrounds:ne_boundary_lines_land",
};

export const ATTRIBUTION = [
  ["Contains modified EUMETSAT data 2026", "https://www.eumetsat.int"],
  ["Datenbasis: Deutscher Wetterdienst", "https://opendata.dwd.de"],
  ["Weather data by Open-Meteo.com (CC BY 4.0)", "https://open-meteo.com"],
  ["Terrain: Esri World Elevation / AWS Terrain Tiles", null],
  ["Cities: Made with Natural Earth", "https://www.naturalearthdata.com"],
  ["CesiumJS (Apache-2.0)", "https://cesium.com/platform/cesiumjs/"],
];

export const QUALITY = {
  low:    { resScale: 0.35, steps: 48,  lightSteps: 0 },
  medium: { resScale: 0.5,  steps: 96,  lightSteps: 0 },
  high:   { resScale: 0.75, steps: 144, lightSteps: 3 },
};

export const WIND_LEVELS = ["10m", "850hPa", "700hPa", "500hPa", "300hPa", "250hPa"];

// Display profiles. "weather" is the start profile: false-colour zones, readable at any time of day.
export const PROFILES = {
  weather: { zones: true, warnings: true, cloudMode: "volume", cloudColor: "zones", lighting: "day", radar: true, rainShafts: false,
    lightning: true, cells: true, cellLabels: true, cities: true, wind: false, imagery2d: "off", live: true },
  natural: { zones: false, warnings: false, cloudMode: "volume", cloudColor: "lit", lighting: "sun", radar: true, rainShafts: true,
    lightning: true, cells: true, cities: true, wind: false, imagery2d: "off", live: true },
};
