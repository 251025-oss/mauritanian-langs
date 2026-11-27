// Progression de l'apprenant, gardée dans le navigateur (localStorage).
// Quand le backend exposera Profile / PointEvent / UserProgress, il suffira
// de remplacer les fonctions de ce fichier par des appels API.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { LanguageCode, PromptLanguage } from "../api/types";

export const MAX_HEARTS = 5;
export const XP_PER_CORRECT = 10;   // conservé pour les anciennes pages
export const XP_PER_LESSON = 10;
export const PERFECT_BONUS = 5;

export interface ProgressState {
  name: string;
  language: LanguageCode | null;
  xp: number;
  streak: number;
  lastActiveDay: string | null;        // AAAA-MM-JJ
  activeDays: string[];                // 30 derniers jours d'activité
  dailyGoal: number;
  dailyXp: Record<string, number>;     // XP par jour
  completed: Partial<Record<LanguageCode, number>>; // nb de leçons terminées par langue
  promptLanguage: PromptLanguage;      // langue des questions : français ou arabe
  doneLessons: Record<string, string[]>; // id du cours -> clés des leçons réussies
  lessonStars: Record<string, number>;   // "idCours:clé" -> meilleur nombre d'étoiles (1 à 3)
  pathVersion: number;                   // change quand le découpage des leçons change
  answered: number;
  correct: number;
}

const STORAGE_KEY = "maurilingo:progress:v1";
// v2 : leçons de 5 mots (au lieu de 10) -> les anciennes clés de leçon ne veulent plus rien dire.
const PATH_VERSION = 3; // v3 : leçon (étude) et pratique (QCM) séparées

const initialState: ProgressState = {
  name: "Apprenant",
  language: null,
  xp: 0,
  streak: 0,
  lastActiveDay: null,
  activeDays: [],
  dailyGoal: 50,
  dailyXp: {},
  completed: {},
  promptLanguage: "fr",
  doneLessons: {},
  lessonStars: {},
  pathVersion: PATH_VERSION,
  answered: 0,
  correct: 0,
};

export function today(d = new Date()): string {
  const off = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - off).toISOString().slice(0, 10);
}
function dayDiff(a: string, b: string) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}

function load(): ProgressState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return initialState;
    const s = { ...initialState, ...JSON.parse(raw) } as ProgressState;
    // La série est perdue si un jour entier a été manqué.
    if (s.lastActiveDay && dayDiff(s.lastActiveDay, today()) > 1) s.streak = 0;
    // Nouveau découpage des leçons : on garde XP et série, on remet le parcours à zéro.
    if (s.pathVersion !== PATH_VERSION) {
      s.doneLessons = {};
      s.lessonStars = {};
      s.completed = {};
      s.pathVersion = PATH_VERSION;
    }
    return s;
  } catch {
    return initialState;
  }
}

interface LessonResult {
  language: LanguageCode;
  xpEarned: number;
  answered: number;
  correct: number;
  passed: boolean;
  courseId: number;
  lessonKey: string;
  stars: number;
}

interface ProgressApi {
  state: ProgressState;
  todayXp: number;
  setLanguage: (code: LanguageCode) => void;
  setName: (name: string) => void;
  setDailyGoal: (goal: number) => void;
  setPromptLanguage: (code: PromptLanguage) => void;
  recordLesson: (r: LessonResult) => void;
  markStudied: (courseId: number, key: string) => void;
  reset: () => void;
}

const Ctx = createContext<ProgressApi | null>(null);

export function ProgressProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<ProgressState>(load);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* stockage indisponible (navigation privée) : on reste en mémoire */
    }
  }, [state]);

  const setLanguage = useCallback((code: LanguageCode) => setState((s) => ({ ...s, language: code })), []);
  const setName = useCallback((name: string) => setState((s) => ({ ...s, name })), []);
  const setDailyGoal = useCallback((dailyGoal: number) => setState((s) => ({ ...s, dailyGoal })), []);
  const setPromptLanguage = useCallback(
    (promptLanguage: PromptLanguage) => setState((s) => ({ ...s, promptLanguage })),
    [],
  );
  const reset = useCallback(() => setState(initialState), []);

  const recordLesson = useCallback((r: LessonResult) => {
    setState((s) => {
      const d = today();
      let streak = s.streak;
      if (s.lastActiveDay !== d) {
        streak = s.lastActiveDay && dayDiff(s.lastActiveDay, d) === 1 ? s.streak + 1 : 1;
      }
      const course = String(r.courseId);
      const already = s.doneLessons[course] ?? [];
      // Une leçon compte comme terminée seulement si elle est réussie (il reste des cœurs).
      const isNew = r.passed && !already.includes(r.lessonKey);
      return {
        ...s,
        xp: s.xp + r.xpEarned,
        streak,
        lastActiveDay: d,
        activeDays: Array.from(new Set([...s.activeDays, d])).slice(-30),
        dailyXp: { ...s.dailyXp, [d]: (s.dailyXp[d] ?? 0) + r.xpEarned },
        doneLessons: isNew ? { ...s.doneLessons, [course]: [...already, r.lessonKey] } : s.doneLessons,
        lessonStars: r.passed
          ? {
              ...s.lessonStars,
              [`${course}:${r.lessonKey}`]: Math.max(r.stars, s.lessonStars[`${course}:${r.lessonKey}`] ?? 0),
            }
          : s.lessonStars,
        completed: isNew
          ? { ...s.completed, [r.language]: (s.completed[r.language] ?? 0) + 1 }
          : s.completed,
        answered: s.answered + r.answered,
        correct: s.correct + r.correct,
      };
    });
  }, []);

  // Une leçon d'étude est « faite » dès qu'elle a été parcourue : pas de note, pas d'XP.
  const markStudied = useCallback((courseId: number, key: string) => {
    setState((s) => {
      const course = String(courseId);
      const already = s.doneLessons[course] ?? [];
      if (already.includes(key)) return s;
      return { ...s, doneLessons: { ...s.doneLessons, [course]: [...already, key] } };
    });
  }, []);

  const value = useMemo<ProgressApi>(
    () => ({
      state,
      todayXp: state.dailyXp[today()] ?? 0,
      setLanguage,
      setName,
      setDailyGoal,
      setPromptLanguage,
      recordLesson,
      markStudied,
      reset,
    }),
    [state, setLanguage, setName, setDailyGoal, setPromptLanguage, recordLesson, markStudied, reset],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useProgress() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useProgress doit être utilisé dans <ProgressProvider>");
  return ctx;
}
