// Types alignés sur content/serializers.py et content/views.py du backend Django.

export type LanguageCode = "mey" | "fuc" | "snk" | "wol";

export interface ExerciseOption {
  id: string;   // master_id
  text: string; // text_native
}

/** GET /api/v1/exercises/random/?language_code=mey */
export interface ExerciseQuestion {
  question_id: string;
  language_code: LanguageCode;
  prompt: string;            // texte arabe
  prompt_language: string;   // "ar"
  level: string;             // word | phrase | sentence
  category: string;
  options: ExerciseOption[];
}

/** POST /api/v1/exercises/check/ */
export interface CheckAnswerRequest {
  question_id: string;
  selected_id: string;
}

export interface CheckAnswerResponse {
  correct: boolean;
  question_id: string;
  selected_id: string;
  correct_answer: { id: string; text: string };
  translations: { arabic: string; french: string; english: string };
}

// ------------------------------------------------------------------
// Nouvelle API avec progression (content/api_courses.py)
// ------------------------------------------------------------------
export type PromptLanguage = "fr" | "ar";
export type StepType = "word" | "phrase" | "sentence";

/** GET /api/v1/courses/ */
export interface Course {
  id: number;
  title: string;
  is_active: boolean;
  prompt_language: string;
  target_language: string;
}

/** GET /api/v1/courses/<id>/path/?completed=... */
export type NodeKind = "study" | "practice" | "review";
export interface PathLesson {
  key: string;      // pratique "1-282-word-1", leçon "1-282-word-1-learn", révision "1-282-review-1"
  kind: NodeKind;
  number: number;
  done: boolean;
  locked: boolean;
}
export interface PathStep {
  step: StepType;
  label: string;    // Mots | Expressions | Phrases
  items: number;
  done: boolean;
  lessons: PathLesson[]; // leçon 1, pratique 1, leçon 2, pratique 2…
}
export interface PathTheme {
  theme_id: number;
  theme: string;
  done: boolean;
  locked: boolean;
  steps: PathStep[];
  review: PathLesson | null; // révision de l'unité (QCM sur tout le thème)
}
export interface PathLevel {
  level: string;    // A1 | A2 | B1 | B2
  difficulty: number;
  locked: boolean;
  lessons_total: number;
  lessons_done: number;
  progress: number;
  themes: PathTheme[];
}
export interface CoursePath {
  course_id: number;
  title: string;
  prompt_language: string;
  target_language: string;
  lesson_size: number;
  unlock_ratio: number;
  levels: PathLevel[];
}

/** GET /api/v1/courses/<id>/lessons/<key>/ */
export type TextDir = "rtl" | "ltr";
export interface LessonItem {
  id: number;
  target: string;   // langue apprise
  prompt: string;   // français ou arabe
  helper: string;   // la troisième langue, en aide
  review: boolean;
}
export interface PracticeQuestion {
  item: number;
  direction: "t2p" | "p2t"; // t2p : reconnaître ; p2t : se rappeler
  review: boolean;
  question: string;
  text: string;
  options: string[];
  answer: string;
}
export interface LessonData {
  key: string;
  mode: "study" | "practice";
  kind: NodeKind;
  level: string;
  theme: string;
  step: string;
  label: string;
  number: number;
  practice_key: string | null; // pour une leçon : la pratique qui la suit
  prompt_language: string;
  prompt_name: string;
  prompt_dir: TextDir;
  target_language: string;
  target_name: string;
  target_dir: TextDir;
  helper_language: string;
  helper_name: string;
  helper_dir: TextDir;
  items: LessonItem[];
  questions?: PracticeQuestion[]; // seulement en mode "practice"
}

/** Ancienne question à jeton (CourseQuestionView), gardée pour /answer/ */
export interface CourseOption {
  id: number;
  text: string;
}
export interface CourseQuestion {
  question_id: string;
  course_id: number;
  prompt: string;
  prompt_language: string;
  target_language: string;
  unit_type: string;
  level: string;
  theme: string;
  options: CourseOption[];
}

/** POST /api/v1/answer/ */
export interface AnswerRequest {
  question_id: string;
  selected_id: number;
}
export interface AnswerResponse {
  correct: boolean;
  correct_answer: { id: number; text: string };
}
