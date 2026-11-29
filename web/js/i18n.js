// Tiny i18n: strings live in /i18n/<lang>.json; elements with data-i18n are updated on language change.
import { settings } from "./state.js";

const dicts = {};
const listeners = [];

export async function loadLanguages() {
  for (const lang of ["de", "en"]) {
    const r = await fetch(`i18n/${lang}.json`);
    dicts[lang] = await r.json();
  }
}

export function t(key, vars) {
  const lang = settings.get("lang");
  let s = key.split(".").reduce((o, k) => (o ? o[k] : undefined), dicts[lang]);
  if (s === undefined) s = key.split(".").reduce((o, k) => (o ? o[k] : undefined), dicts.en);
  if (s === undefined) return key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, v);
  return s;
}

export function applyDom(root = document) {
  document.documentElement.lang = settings.get("lang");
  root.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll("[data-i18n-title]").forEach((el) => { el.title = t(el.dataset.i18nTitle); });
}

export function onLanguage(fn) { listeners.push(fn); }

settings.on("lang", () => {
  applyDom();
  for (const fn of listeners) fn();
});

export function locale() { return settings.get("lang") === "de" ? "de-DE" : "en-GB"; }
