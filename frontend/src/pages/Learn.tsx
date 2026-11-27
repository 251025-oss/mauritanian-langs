import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { ApiError, fetchCoursePath, fetchCourses } from "../api/client";
import type { Course, CoursePath, PathLesson, PromptLanguage } from "../api/types";
import { useProgress } from "../state/progress";
import { getLanguage } from "../state/languages";
import ThemeToggle from "../components/ThemeToggle";
import Fenno from "../components/Fenno";
import { IconBolt, IconBook, IconCheck, IconChest, IconLock, IconStar, IconTrophy } from "../components/LgIcons";
import { sounds } from "../lib/sounds";

// Parcours linéaire : Niveau (A1 → B2) > Unité = thème > Mots → Expressions → Phrases.
// Dans chaque étape : 📖 leçon (étudier 5 mots) → ✏️ pratique (QCM de traduction), puis
// 🏆 révision de l'unité. Chaque nœud s'ouvre quand le précédent est fait.
// Le backend calcule ce qui est ouvert : un thème s'ouvre quand le précédent est fini,
// un niveau quand 80 % du précédent est fait.

const LEVEL_TITLES: Record<string, string> = {
  A1: "Débutant",
  A2: "Élémentaire",
  B1: "Intermédiaire",
  B2: "Avancé",
};
const PROMPTS: { code: PromptLanguage; label: string }[] = [
  { code: "fr", label: "Depuis le français" },
  { code: "ar", label: "Depuis l'arabe" },
];
// Décalages horizontaux (px) qui dessinent le chemin en zigzag.
const OFFSETS = [0, 44, 70, 44, 0, -44, -70, -44];

function errorMessage(e: unknown) {
  return e instanceof ApiError ? e.message : "Impossible de charger le parcours.";
}

function Stars({ n }: { n: number }) {
  return (
    <span className="lg-node-stars" aria-label={`${n} étoile${n > 1 ? "s" : ""} sur 3`}>
      {[0, 1, 2].map((i) => (
        <span key={i} className={i < n ? "on" : ""}>
          <IconStar size={14} />
        </span>
      ))}
    </span>
  );
}

export default function Learn() {
  const { state, todayXp, setPromptLanguage } = useProgress();
  const navigate = useNavigate();
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [path, setPath] = useState<CoursePath | null>(null);
  const [error, setError] = useState("");
  const [openLevel, setOpenLevel] = useState<string | null>(null);
  const currentRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    fetchCourses().then(setCourses).catch((e) => setError(errorMessage(e)));
  }, []);

  const course = useMemo(
    () =>
      courses?.find(
        (c) => c.target_language === state.language && c.prompt_language === state.promptLanguage,
      ) ?? null,
    [courses, state.language, state.promptLanguage],
  );
  const doneKeys = (course && state.doneLessons[String(course.id)]) || [];
  const doneSignature = doneKeys.join(",");

  useEffect(() => {
    if (!course) return;
    setPath(null);
    setError("");
    fetchCoursePath(course.id, doneSignature ? doneSignature.split(",") : [])
      .then(setPath)
      .catch((e) => setError(errorMessage(e)));
  }, [course, doneSignature]);

  // La leçon « en cours » : la première ouverte et pas encore réussie.
  const currentKey = useMemo(() => {
    for (const lv of path?.levels ?? [])
      for (const th of lv.themes)
        for (const st of th.steps)
          for (const ls of st.lessons) if (!ls.done && !ls.locked) return ls.key;
    for (const lv of path?.levels ?? [])
      for (const th of lv.themes) if (th.review && !th.review.done && !th.review.locked) return th.review.key;
    return null;
  }, [path]);

  const defaultLevel = useMemo(() => {
    const open = (path?.levels ?? []).filter((lv) => !lv.locked);
    return open.length ? open[open.length - 1].level : null;
  }, [path]);

  // Au chargement, on fait défiler jusqu'à la leçon en cours.
  useEffect(() => {
    if (currentKey) currentRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [currentKey]);

  if (!state.language) return <Navigate to="/" replace />;
  const lang = getLanguage(state.language);
  const goalPct = Math.min(100, Math.round((todayXp / state.dailyGoal) * 100));
  const shownLevel = openLevel ?? defaultLevel;

  const renderNode = (ls: PathLesson, label: string, offset: number) => {
    const status = ls.done ? "done" : ls.locked ? "locked" : "open";
    const isCurrent = ls.key === currentKey;
    const stars = course && ls.kind !== "study" ? state.lessonStars[`${course.id}:${ls.key}`] ?? 0 : 0;
    const what =
      ls.kind === "study" ? `Leçon ${label} ${ls.number}` : ls.kind === "review" ? "Révision de l'unité" : `Pratique ${label} ${ls.number}`;
    const icon = ls.locked ? (
      <IconLock />
    ) : ls.kind === "study" ? (
      <IconBook />
    ) : ls.kind === "review" ? (
      <IconTrophy />
    ) : ls.done ? (
      <IconCheck />
    ) : (
      <IconStar />
    );
    return (
      <div
        key={ls.key}
        className="lg-node-wrap"
        style={{ transform: `translateX(${offset}px)` }}
        ref={isCurrent ? currentRef : undefined}
      >
        {isCurrent && <span className="lg-start">{ls.kind === "study" ? "APPRENDRE" : "PRATIQUER"}</span>}
        <div className={isCurrent ? "lg-node-ring" : undefined}>
          <button
            type="button"
            className={`lg-node ${status} ${ls.kind}`}
            disabled={ls.locked}
            onClick={() => {
              if (!course) return;
              sounds.tap();
              navigate(`/${ls.kind === "study" ? "etude" : "lecon"}/${course.id}/${ls.key}`);
            }}
            aria-label={`${what}${ls.locked ? ", verrouillée" : ls.done ? ", terminée" : ""}`}
          >
            {icon}
          </button>
        </div>
        {ls.done && stars > 0 && <Stars n={stars} />}
        {isCurrent && (
          <span className={`lg-node-mascot ${offset > 0 ? "left" : "right"}`} aria-hidden="true">
            <Fenno size={84} />
          </span>
        )}
      </div>
    );
  };

  return (
    <main className="page lg-learn">
      {error && (
        <div className="lg-alert" role="alert">
          {error}
        </div>
      )}

      <div className="lg-toolbar">
        <div className="lg-segment" role="radiogroup" aria-label="Langue des questions">
          {PROMPTS.map((p) => (
            <button
              key={p.code}
              type="button"
              role="radio"
              aria-checked={state.promptLanguage === p.code}
              className={state.promptLanguage === p.code ? "on" : ""}
              onClick={() => {
                setOpenLevel(null);
                setPromptLanguage(p.code);
              }}
            >
              {p.label}
            </button>
          ))}
        </div>
        <ThemeToggle />
      </div>

      <div className="lg-card lg-goal">
        <IconBolt size={30} />
        <div style={{ flex: 1 }}>
          <div className="lg-goal-row">
            <b>Objectif du jour</b>
            <span>
              {Math.min(todayXp, state.dailyGoal)} / {state.dailyGoal} XP
            </span>
          </div>
          <div className="lg-bar gold">
            <div style={{ width: `${goalPct}%` }} />
          </div>
        </div>
      </div>

      {courses && !course && (
        <div className="lg-alert" role="status">
          Aucun cours de {lang.name} n'est disponible depuis cette langue.
        </div>
      )}
      {course && !path && !error && (
        <div className="lg-loading" aria-label="Chargement">
          <Fenno size={90} />
          <span>Chargement du parcours…</span>
        </div>
      )}

      {path?.levels.map((lv) => {
        const isOpen = shownLevel === lv.level;
        return (
          <section key={lv.level} aria-label={`Niveau ${lv.level}`} className="lg-level-block">
            <button
              type="button"
              className={`lg-level ${lv.locked ? "locked" : ""}`}
              onClick={() => setOpenLevel(lv.level)}
              aria-expanded={isOpen}
            >
              <span className="lg-kicker">
                Niveau {lv.level} · {lang.name}
              </span>
              <span className="lg-level-title">
                {LEVEL_TITLES[lv.level] ?? lv.level}
                {lv.locked && <IconLock size={22} />}
              </span>
              <span className="lg-level-sub">
                {lv.lessons_done} / {lv.lessons_total} leçons
                {lv.locked ? ` · s'ouvre à ${Math.round(path.unlock_ratio * 100)} % du niveau précédent` : ""}
              </span>
              <span className="lg-bar light">
                <span style={{ width: `${Math.round(lv.progress * 100)}%` }} />
              </span>
            </button>

            {isOpen &&
              !lv.locked &&
              lv.themes.map((th, ti) => {
                const total = th.steps.reduce((n, st) => n + st.lessons.length, 0);
                const done = th.steps.reduce((n, st) => n + st.lessons.filter((l) => l.done).length, 0);
                let n = 0; // position du nœud dans le zigzag
                return (
                  <section key={th.theme_id} className="lg-unit" aria-label={`Unité ${ti + 1} : ${th.theme}`}>
                    <div className={`lg-unit-banner ${th.locked ? "locked" : ""} ${th.done ? "done" : ""}`}>
                      <div style={{ flex: 1 }}>
                        <span className="lg-kicker">
                          Unité {ti + 1} · {lv.level}
                        </span>
                        <h3>{th.theme}</h3>
                        <span className="lg-bar dark">
                          <span style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }} />
                        </span>
                      </div>
                      {th.locked ? <IconLock size={26} /> : th.done ? <IconCheck size={28} /> : null}
                    </div>

                    {!th.locked && (
                      <div className="lg-path">
                        {th.steps.map((st) => (
                          <Fragment key={st.step}>
                            <div className="lg-step-label">{st.label}</div>
                            {st.lessons.map((ls) => renderNode(ls, st.label, OFFSETS[n++ % OFFSETS.length]))}
                            <div
                              className={`lg-chest ${st.done ? "open" : ""}`}
                              style={{ transform: `translateX(${OFFSETS[n++ % OFFSETS.length]}px)` }}
                              aria-label={st.done ? `Coffre ${st.label} ouvert` : `Coffre ${st.label}`}
                              role="img"
                            >
                              <IconChest open={st.done} />
                            </div>
                          </Fragment>
                        ))}
                        {th.review && renderNode(th.review, "Unité", 0)}
                      </div>
                    )}
                  </section>
                );
              })}
          </section>
        );
      })}
    </main>
  );
}
