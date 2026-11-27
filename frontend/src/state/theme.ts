// Thème clair / sombre de l'application.
// - Le choix est gardé dans le navigateur (localStorage).
// - "auto" suit le réglage du téléphone ou de l'ordinateur.
// - Le thème est appliqué dès l'import de ce fichier (dans main.tsx), avant le premier
//   affichage : pas de flash blanc au chargement en mode sombre.
import { useSyncExternalStore } from "react";

export type ThemeChoice = "light" | "dark" | "auto";
export type ResolvedTheme = "light" | "dark";

const KEY = "linguini:theme";
const DEFAULT: ThemeChoice = "dark"; // « Nuit saharienne » est l'identité de l'app
const BAR_COLORS: Record<ResolvedTheme, string> = { light: "#FFFFFF", dark: "#121A33" };

const media = typeof window !== "undefined" && window.matchMedia
  ? window.matchMedia("(prefers-color-scheme: dark)")
  : null;

function readChoice(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "light" || v === "dark" || v === "auto") return v;
  } catch {
    /* stockage indisponible */
  }
  return DEFAULT;
}

let choice: ThemeChoice = readChoice();
const listeners = new Set<() => void>();

export function resolve(c: ThemeChoice = choice): ResolvedTheme {
  if (c === "auto") return media?.matches ? "dark" : "light";
  return c;
}

function apply() {
  if (typeof document === "undefined") return;
  const t = resolve();
  document.documentElement.dataset.theme = t;
  document.documentElement.style.colorScheme = t;
  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!meta) {
    meta = document.createElement("meta");
    meta.name = "theme-color";
    document.head.appendChild(meta);
  }
  meta.content = BAR_COLORS[t];
}

function emit() {
  apply();
  listeners.forEach((fn) => fn());
}

export function setTheme(c: ThemeChoice) {
  choice = c;
  try {
    localStorage.setItem(KEY, c);
  } catch {
    /* rien */
  }
  emit();
}

/** Bascule rapide clair <-> sombre (pour un bouton simple). */
export function toggleTheme() {
  setTheme(resolve() === "dark" ? "light" : "dark");
}

media?.addEventListener?.("change", () => {
  if (choice === "auto") emit();
});

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Dans un composant : const { choice, theme, setTheme, toggleTheme } = useTheme(); */
export function useTheme() {
  const c = useSyncExternalStore(subscribe, () => choice, () => DEFAULT);
  return { choice: c, theme: resolve(c), setTheme, toggleTheme };
}

apply();
