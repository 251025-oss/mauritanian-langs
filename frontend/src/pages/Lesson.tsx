import { useCallback, useEffect, useRef, useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { ApiError, fetchLesson } from "../api/client";
import type { LessonData, PracticeQuestion, TextDir } from "../api/types";
import { MAX_HEARTS, PERFECT_BONUS, useProgress, XP_PER_LESSON } from "../state/progress";
import Fenno from "../components/Fenno";
import { IconClose, IconHeart, IconStar } from "../components/LgIcons";
import { sounds } from "../lib/sounds";

// ✏️ Pratique : l'algorithme de l'application, la traduction par QCM.
//   1. reconnaître chaque mot de la leçon (langue apprise -> langue de départ)
//   2. s'en rappeler (langue de départ -> langue apprise)
//   3. quelques mots déjà vus
// Correction dans le navigateur. Une question ratée revient une fois à la fin.

type Status = "idle" | "correct" | "wrong";

const PRAISE = ["Excellent !", "Bravo !", "Parfait !", "Très bien !", "Super !"];

/** Comparaison tolérante : sans ponctuation, sans majuscules, espaces normalisés. */
const norm = (s: string) =>
  s
    .normalize("NFC")
    .replace(/[.,!?؟،;:«»"'…()\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

function errorMessage(e: unknown) {
  return e instanceof ApiError ? e.message : "Impossible de charger la pratique.";
}

function Question({
  q,
  lesson,
  sel,
  onPick,
  status,
}: {
  q: PracticeQuestion;
  lesson: LessonData;
  sel: string | null;
  onPick: (s: string) => void;
  status: Status;
}) {
  const recognise = q.direction === "t2p";
  const textDir: TextDir = recognise ? lesson.target_dir : lesson.prompt_dir;
  const optDir: TextDir = recognise ? lesson.prompt_dir : lesson.target_dir;
  const textLang = recognise ? lesson.target_name : lesson.prompt_name;
  const optLang = recognise ? lesson.prompt_name : lesson.target_name;
  return (
    <div className="lg-ex">
      <span className="lg-ex-kicker">
        {q.review ? "Révision" : recognise ? "Reconnais" : "Rappelle-toi"}
      </span>
      <h2 className="lg-ex-title">{q.question}</h2>
      <div className="lg-card lg-prompt">
        <span className="lg-lang-label">{textLang}</span>
        <span dir={textDir}>{q.text}</span>
      </div>
      <span className="lg-lang-label options">Réponds en {optLang.toLowerCase()}</span>
      <div className="lg-options">
        {q.options.map((o, i) => {
          let cls = "lg-option";
          if (sel === o) cls += status === "idle" ? " selected" : status === "correct" ? " good" : " bad";
          else if (status === "wrong" && norm(o) === norm(q.answer)) cls += " reveal";
          return (
            <button key={o} type="button" className={cls} dir={optDir} disabled={status !== "idle"} onClick={() => onPick(o)}>
              <span className="lg-option-num">{i + 1}</span>
              <span>{o}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function Lesson() {
  const { courseId: rawCourseId = "", key = "" } = useParams();
  const courseId = Number(rawCourseId);
  const navigate = useNavigate();
  const { state, recordLesson } = useProgress();
  const language = state.language;

  const [lesson, setLesson] = useState<LessonData | null>(null);
  const [error, setError] = useState("");
  const [queue, setQueue] = useState<PracticeQuestion[]>([]);
  const [index, setIndex] = useState(0);
  const [hearts, setHearts] = useState(MAX_HEARTS);
  const [mistakes, setMistakes] = useState(0);
  const [answered, setAnswered] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [status, setStatus] = useState<Status>("idle");
  const [feedback, setFeedback] = useState({ title: "", detail: "" });
  const [sel, setSel] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  const requeued = useRef(new Set<PracticeQuestion>());
  const recorded = useRef(false);

  useEffect(() => {
    if (!courseId || !key) return;
    fetchLesson(courseId, key)
      .then((d) => {
        // Une clé de leçon (étude) ouverte ici par erreur : on renvoie vers la bonne page.
        if (d.mode === "study") {
          navigate(`/etude/${courseId}/${key}`, { replace: true });
          return;
        }
        setLesson(d);
        setQueue(d.questions ?? []);
      })
      .catch((e) => setError(errorMessage(e)));
  }, [courseId, key, navigate]);

  const q: PracticeQuestion | undefined = queue[index];

  const check = useCallback(() => {
    if (!q || sel === null) return;
    const ok = norm(sel) === norm(q.answer);
    const detail = q.direction === "t2p" ? `${q.text} = ${q.answer}` : `${q.answer} = ${q.text}`;
    setAnswered((n) => n + 1);
    if (ok) {
      setCorrect((n) => n + 1);
      sounds.good();
      setFeedback({ title: PRAISE[Math.floor(Math.random() * PRAISE.length)], detail });
      setStatus("correct");
      return;
    }
    setMistakes((n) => n + 1);
    setHearts((h) => Math.max(0, h - 1));
    sounds.bad();
    if (!requeued.current.has(q)) {
      requeued.current.add(q);
      setQueue((xs) => [...xs, q]);
    }
    setFeedback({ title: "Bonne réponse :", detail });
    setStatus("wrong");
  }, [q, sel]);

  /** « Je ne sais pas » : on montre la réponse, sans perdre de cœur. */
  const skip = useCallback(() => {
    if (!q) return;
    setAnswered((n) => n + 1);
    setMistakes((n) => n + 1);
    sounds.bad();
    if (!requeued.current.has(q)) {
      requeued.current.add(q);
      setQueue((xs) => [...xs, q]);
    }
    setFeedback({
      title: "La réponse était :",
      detail: q.direction === "t2p" ? `${q.text} = ${q.answer}` : `${q.answer} = ${q.text}`,
    });
    setStatus("wrong");
  }, [q]);

  const next = useCallback(() => {
    setSel(null);
    setStatus("idle");
    if (hearts <= 0 || index + 1 >= queue.length) setFinished(true);
    else setIndex((i) => i + 1);
  }, [hearts, index, queue.length]);

  // Clavier : 1-4 pour choisir, Entrée pour vérifier / continuer.
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandler.current = (e: KeyboardEvent) => {
    if (finished || !q) return;
    if (e.key === "Enter") {
      e.preventDefault();
      if (status !== "idle") next();
      else if (sel !== null) check();
    } else if (status === "idle" && /^[1-9]$/.test(e.key)) {
      const o = q.options[Number(e.key) - 1];
      if (o) {
        sounds.tap();
        setSel(o);
      }
    }
  };
  useEffect(() => {
    const fn = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener("keydown", fn);
    return () => window.removeEventListener("keydown", fn);
  }, []);

  const passed = hearts > 0;
  const stars = mistakes === 0 ? 3 : mistakes <= 2 ? 2 : 1;
  const xpEarned = passed ? XP_PER_LESSON + (mistakes === 0 ? PERFECT_BONUS : 0) : 0;

  useEffect(() => {
    if (!finished || recorded.current || !language) return;
    recorded.current = true;
    if (passed) sounds.finish();
    else sounds.fail();
    recordLesson({ language, xpEarned, answered, correct, passed, courseId, lessonKey: key, stars });
  }, [finished, passed, language, xpEarned, answered, correct, courseId, key, stars, recordLesson]);

  if (!language) return <Navigate to="/" replace />;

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

  if (!lesson || !q) {
    return (
      <div className="lg-lesson lg-center lg-loading" aria-label="Chargement">
        <Fenno size={110} />
        <span>Préparation de la pratique…</span>
      </div>
    );
  }

  if (finished) {
    const accuracy = answered ? Math.round((correct / answered) * 100) : 100;
    return (
      <div className="lg-lesson lg-result">
        {passed && (
          <div className="lg-result-stars" aria-label={`${stars} étoile${stars > 1 ? "s" : ""} sur 3`}>
            {[0, 1, 2].map((i) => (
              <span key={i} className={`${i < stars ? "on" : ""} ${i === 1 ? "big" : ""}`}>
                <IconStar size={i === 1 ? 64 : 48} />
              </span>
            ))}
          </div>
        )}
        <Fenno size={140} mood={passed ? "cheer" : "sad"} />
        <h1>{passed ? (lesson.kind === "review" ? "Unité révisée !" : "Pratique réussie !") : "Plus de cœurs…"}</h1>
        {!passed && <p className="lg-muted">Pas grave : relis la leçon, puis recommence.</p>}
        <div className="lg-result-stats">
          <div className="lg-stat gold">
            <span>Total XP</span>
            <b>+{xpEarned}</b>
          </div>
          <div className="lg-stat green">
            <span>Précision</span>
            <b>{accuracy} %</b>
          </div>
        </div>
        <div className="lg-result-actions">
          {!passed && (
            <button type="button" className="lg-btn" onClick={() => navigate(0)}>
              Réessayer
            </button>
          )}
          <button type="button" className="lg-btn primary" onClick={() => navigate("/apprendre")} autoFocus>
            Continuer
          </button>
        </div>
      </div>
    );
  }

  const progress = Math.round((index / queue.length) * 100);

  return (
    <div className="lg-lesson">
      <header className="lg-lesson-top">
        <button type="button" className="lg-icon-btn" onClick={() => navigate("/apprendre")} aria-label="Quitter la pratique">
          <IconClose />
        </button>
        <div className="lg-bar primary" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
          <div style={{ width: `${progress}%` }} />
        </div>
        <span className="lg-hearts" aria-label={`${hearts} cœurs`}>
          <IconHeart /> {hearts}
        </span>
      </header>

      <div className="lg-lesson-body" key={index}>
        <Question
          q={q}
          lesson={lesson}
          sel={sel}
          status={status}
          onPick={(o) => {
            sounds.tap();
            setSel(o);
          }}
        />
      </div>

      {status === "idle" ? (
        <footer className="lg-lesson-foot">
          <button type="button" className="lg-btn" onClick={skip}>
            Je ne sais pas
          </button>
          <button type="button" className="lg-btn primary" disabled={sel === null} onClick={check}>
            Vérifier
          </button>
        </footer>
      ) : (
        <footer className={`lg-feedback ${status}`} role="status">
          <div>
            <b>{feedback.title}</b>
            <span>{feedback.detail}</span>
          </div>
          <button type="button" className={`lg-btn ${status === "correct" ? "primary" : "danger"}`} onClick={next} autoFocus>
            Continuer
          </button>
        </footer>
      )}
    </div>
  );
}
