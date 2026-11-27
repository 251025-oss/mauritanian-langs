import { useEffect, useRef, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { ApiError, fetchLesson } from "../api/client";
import type { LessonData } from "../api/types";
import { useProgress } from "../state/progress";
import Fenno from "../components/Fenno";
import { IconBook, IconClose } from "../components/LgIcons";
import { sounds } from "../lib/sounds";

// 📖 Leçon : on ÉTUDIE les mots, sans note ni cœurs.
// Chaque carte montre le mot dans la langue apprise ; on la retourne pour voir la traduction.
// À la fin : récapitulatif, puis la pratique (QCM) s'ouvre.

function errorMessage(e: unknown) {
  return e instanceof ApiError ? e.message : "Impossible de charger la leçon.";
}

export default function Study() {
  const { courseId: rawCourseId = "", key = "" } = useParams();
  const courseId = Number(rawCourseId);
  const navigate = useNavigate();
  const { state, markStudied } = useProgress();

  const [lesson, setLesson] = useState<LessonData | null>(null);
  const [error, setError] = useState("");
  const [index, setIndex] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [summary, setSummary] = useState(false);

  useEffect(() => {
    if (!courseId || !key) return;
    fetchLesson(courseId, key)
      .then(setLesson)
      .catch((e) => setError(errorMessage(e)));
  }, [courseId, key]);

  const items = lesson?.items ?? [];
  const item = items[index];

  const reveal = () => {
    sounds.tap();
    setRevealed(true);
  };
  const go = (i: number) => {
    sounds.tap();
    setRevealed(false);
    if (i >= items.length) {
      setSummary(true);
      sounds.good();
    } else setIndex(Math.max(0, i));
  };
  const finish = (toPractice: boolean) => {
    markStudied(courseId, key);
    if (toPractice && lesson?.practice_key) navigate(`/lecon/${courseId}/${lesson.practice_key}`);
    else navigate("/apprendre");
  };

  // Clavier : Espace / Entrée = retourner puis suivant, flèches = naviguer.
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandler.current = (e: KeyboardEvent) => {
    if (!lesson || summary) return;
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (revealed) go(index + 1);
      else reveal();
    } else if (e.key === "ArrowRight" && revealed) go(index + 1);
    else if (e.key === "ArrowLeft" && index > 0) go(index - 1);
  };
  useEffect(() => {
    const fn = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  }, []);

  if (!state.language) return <Navigate to="/" replace />;

  if (error) {
    return (
      <div className="lg-lesson lg-center">
        <Fenno size={110} mood="sad" />
        <p className="lg-alert" role="alert">{error}</p>
        <button type="button" className="lg-btn primary" onClick={() => navigate("/apprendre")}>
          Retour au parcours
        </button>
      </div>
    );
  }
  if (!lesson || !item) {
    return (
      <div className="lg-lesson lg-center lg-loading" aria-label="Chargement">
        <Fenno size={110} />
        <span>Préparation de la leçon…</span>
      </div>
    );
  }

  if (summary) {
    return (
      <div className="lg-lesson lg-result">
        <Fenno size={120} mood="cheer" />
        <h1>Leçon étudiée !</h1>
        <p className="lg-muted">
          Tu as découvert {items.length} {items.length > 1 ? "nouveaux éléments" : "nouvel élément"}. Vérifie-les maintenant dans la pratique.
        </p>
        <div className="lg-card lg-recap lg-recap-3">
          <div className="lg-recap-row head">
            <span>{lesson.target_name}</span>
            <span>{lesson.prompt_name}</span>
            {lesson.helper_name && <span>{lesson.helper_name}</span>}
          </div>
          {items.map((i) => (
            <div key={i.id} className="lg-recap-row">
              <span dir={lesson.target_dir}>{i.target}</span>
              <span dir={lesson.prompt_dir}>{i.prompt}</span>
              {lesson.helper_name && <span dir={lesson.helper_dir}>{i.helper}</span>}
            </div>
          ))}
        </div>
        <div className="lg-result-actions">
          <button
            type="button"
            className="lg-btn"
            onClick={() => {
              setSummary(false);
              setIndex(0);
              setRevealed(false);
            }}
          >
            Revoir
          </button>
          <button type="button" className="lg-btn primary" onClick={() => finish(true)} autoFocus>
            Pratiquer
          </button>
        </div>
        <button type="button" className="lg-link" onClick={() => finish(false)}>
          Retour au parcours
        </button>
      </div>
    );
  }

  const progress = Math.round(((index + (revealed ? 1 : 0)) / items.length) * 100);

  return (
    <div className="lg-lesson lg-study">
      <header className="lg-lesson-top">
        <button type="button" className="lg-icon-btn" onClick={() => navigate("/apprendre")} aria-label="Quitter la leçon">
          <IconClose />
        </button>
        <div className="lg-bar study" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
          <div style={{ width: `${progress}%` }} />
        </div>
        <span className="lg-count">
          {index + 1}/{items.length}
        </span>
      </header>

      <div className="lg-lesson-body" key={index}>
        <span className="lg-ex-kicker new">
          <IconBook size={18} /> Leçon · {lesson.label} {lesson.number}
        </span>
        <h2 className="lg-ex-title">Apprends {lesson.step === "word" ? "ce mot" : lesson.step === "phrase" ? "cette expression" : "cette phrase"}</h2>

        <button
          type="button"
          className={`lg-flashcard ${revealed ? "revealed" : ""}`}
          onClick={() => (revealed ? undefined : reveal())}
          aria-label={revealed ? undefined : "Retourner la carte pour voir la traduction"}
        >
          <span className="lg-lang-label">{lesson.target_name}</span>
          <span className="lg-flash-target" dir={lesson.target_dir} lang={lesson.target_language}>
            {item.target}
          </span>
          {revealed ? (
            <span className="lg-flash-back">
              <span className="lg-lang-label">{lesson.prompt_name}</span>
              <span className="lg-flash-prompt" dir={lesson.prompt_dir} lang={lesson.prompt_language}>
                {item.prompt}
              </span>
              {item.helper && (
                <>
                  <span className="lg-lang-label">{lesson.helper_name}</span>
                  <span className="lg-flash-helper" dir={lesson.helper_dir} lang={lesson.helper_language}>
                    {item.helper}
                  </span>
                </>
              )}
            </span>
          ) : (
            <span className="lg-flash-hint">Touche la carte pour voir la traduction</span>
          )}
        </button>

        <div className="lg-dots" aria-hidden="true">
          {items.map((i, k) => (
            <span key={i.id} className={k < index ? "seen" : k === index ? "on" : ""} />
          ))}
        </div>
      </div>

      <footer className="lg-lesson-foot">
        <button type="button" className="lg-btn" disabled={index === 0} onClick={() => go(index - 1)}>
          Précédent
        </button>
        {revealed ? (
          <button type="button" className="lg-btn primary" onClick={() => go(index + 1)}>
            {index + 1 < items.length ? "Suivant" : "Terminer"}
          </button>
        ) : (
          <button type="button" className="lg-btn study" onClick={reveal}>
            Voir la traduction
          </button>
        )}
      </footer>
    </div>
  );
}
