"""API basée sur Course / Item / Translation, avec PROGRESSION.

Fichier : content/api_courses.py
Routes  : voir content/urls.py

  GET  /api/v1/courses/                                   -> liste des cours
  GET  /api/v1/courses/<id>/path/?completed=k1,k2         -> parcours : niveaux > unités > étapes > nœuds
  GET  /api/v1/courses/<id>/lessons/<key>/                -> une leçon (étude) ou une pratique (QCM)
  GET  /api/v1/courses/<id>/question/                     -> une question au hasard
  POST /api/v1/answer/                                    -> {"question_id": "...", "selected_id": 123}

Deux activités SÉPARÉES, enchaînées dans le parcours
  📖 Leçon     (clé « 1-12-word-3-learn ») : 5 cartes de vocabulaire à étudier, sans note.
  ✏️ Pratique  (clé « 1-12-word-3 »)       : l'algorithme de l'application, la traduction
                                             par QCM, dans les deux sens, sur ces 5 mots
                                             + 2 mots déjà vus.
  🏆 Révision  (clé « 1-12-review-1 »)     : QCM sur toute l'unité, à la fin du thème.

Progression
  Niveau (A1 -> B2, Item.difficulty 1 -> 4)
    Unité = thème (ordre Theme.position)
      Mots -> Expressions -> Phrases, puis la révision d'unité.
  - Tout est en chaîne : leçon 1 -> pratique 1 -> leçon 2 -> pratique 2 -> … -> révision.
  - Une unité s'ouvre quand la précédente est terminée.
  - Un niveau s'ouvre quand UNLOCK_RATIO des pratiques du niveau précédent sont réussies.
  - Les paragraphes sont exclus (trop longs pour un QCM).
  La progression est envoyée par le frontend (?completed=...) : tant qu'il n'y a pas
  de comptes, elle reste stockée dans le navigateur. La correction se fait aussi dans
  le navigateur : les bonnes réponses sont envoyées avec la pratique.
"""
import random
import re
import uuid
from math import ceil

from django.db.models import Count, Exists, OuterRef
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import (Attempt, Course, Item, Language, ReviewCard, Theme, Translation,
                     arabic_key, text_digest, translation_key)

NUM_DISTRACTORS = 3
SESSION_KEY = "pending_questions"
MAX_PENDING = 50            # une leçon entière (10 questions) tient largement
POOL = 60                   # candidats tirés avant filtrage des distracteurs
NEW_PER_LESSON = 5          # mots nouveaux par leçon (un débutant n'en retient pas plus)
LESSON_SIZE = NEW_PER_LESSON
REVIEW_PER_LESSON = 2       # mots déjà vus, glissés en fin de pratique
UNIT_REVIEW_SIZE = 8        # mots tirés pour la révision d'unité
UNLOCK_RATIO = 0.8          # part des leçons d'un niveau à finir pour ouvrir le suivant

STEPS = ["word", "phrase", "sentence"]                        # ordre des étapes
STEP_LABELS = {"word": "Mots", "phrase": "Expressions", "sentence": "Phrases"}
LEVELS = {1: "A1", 2: "A2", 3: "B1", 4: "B2"}


# ----------------------------------------------------------------------
# Outils
# ----------------------------------------------------------------------
def _usable(language_id):
    """Sous-requête : l'item a un texte non signalé dans cette langue."""
    return Exists(Translation.objects
                  .filter(item=OuterRef("pk"), language_id=language_id)
                  .exclude(status=Translation.Status.FLAGGED))


def course_items(course):
    """Items utilisables pour un cours : texte dans les deux langues, pas de paragraphe."""
    return (Item.objects
            .filter(_usable(course.prompt_language_id), _usable(course.target_language_id))
            .filter(unit_type__in=STEPS))


def lesson_count(n_items):
    return ceil(n_items / NEW_PER_LESSON) if n_items else 0


def lesson_slice(n_items, number):
    """Découpe équilibrée : 6 items -> 3 + 3 (et non 5 + 1)."""
    count = lesson_count(n_items)
    if not 1 <= number <= count:
        return 0, 0
    base, extra = divmod(n_items, count)
    start = (number - 1) * base + min(number - 1, extra)
    return start, start + base + (1 if number <= extra else 0)


def lesson_key(level, theme_id, step, number, kind="practice"):
    """Clés : pratique « 1-12-word-3 », leçon « 1-12-word-3-learn », révision d'unité « 1-12-review-1 »."""
    if kind == "review":
        return f"{level}-{theme_id}-review-1"
    key = f"{level}-{theme_id}-{step}-{number}"
    return f"{key}-learn" if kind == "study" else key


def parse_lesson_key(key):
    """-> (niveau, thème, étape, numéro, type) ou None. type : study | practice | review."""
    parts = key.split("-")
    kind = "practice"
    if len(parts) == 5 and parts[4] == "learn":
        kind = "study"
        parts = parts[:4]
    if len(parts) != 4:
        return None
    try:
        level, theme_id, number = int(parts[0]), int(parts[1]), int(parts[3])
    except ValueError:
        return None
    step = parts[2]
    if step == "review" and kind == "practice":
        kind = "review"
    elif step not in STEPS:
        return None
    if level not in LEVELS or number < 1:
        return None
    return level, theme_id, step, number, kind


def _first(item, language_id):
    return (item.translations.filter(language_id=language_id)
            .exclude(status=Translation.Status.FLAGGED).order_by("id").first())


def get_course(request, course_id):
    """Renvoie (course, None) ou (None, Response d'erreur)."""
    try:
        course = Course.objects.select_related("prompt_language", "target_language").get(pk=course_id)
    except Course.DoesNotExist:
        return None, Response({"detail": "Cours inconnu."}, status=status.HTTP_404_NOT_FOUND)
    # Pendant le développement, un cours inactif reste testable avec ?dev=1.
    if not course.is_active and request.query_params.get("dev") != "1":
        return None, Response({"detail": "Ce cours n'est pas encore actif."},
                              status=status.HTTP_404_NOT_FOUND)
    return course, None


def build_question(request, course, item):
    """QCM : texte dans la langue de départ, 4 options dans la langue apprise.
    Les mauvaises réponses viennent du même type d'unité, de préférence du même thème."""
    p_id, t_id = course.prompt_language_id, course.target_language_id
    prompt, answer = _first(item, p_id), _first(item, t_id)
    if prompt is None or answer is None:
        return None

    own_keys = {translation_key(t.text) for t in item.translations.filter(language_id=t_id)}
    prompt_key = translation_key(prompt.text)
    tol = max(1, round(answer.word_count * 0.3))
    base = (Translation.objects
            .filter(language_id=t_id, item__unit_type=item.unit_type,
                    word_count__gte=answer.word_count - tol,
                    word_count__lte=answer.word_count + tol)
            .exclude(status=Translation.Status.FLAGGED)
            .exclude(item=item))
    # 1) même thème, 2) sinon n'importe quel thème
    pools = [base.filter(item__theme_id=item.theme_id).order_by("?")[:POOL],
             base.exclude(item__theme_id=item.theme_id).order_by("?")[:POOL]]

    distractors, used = [], set(own_keys)
    for pool in pools:
        for cand in pool:
            key = translation_key(cand.text)
            if key in used:
                continue
            # jamais un item dont le texte de départ est identique à la question
            if any(translation_key(t.text) == prompt_key
                   for t in cand.item.translations.filter(language_id=p_id)):
                continue
            used.add(key)
            distractors.append(cand)
            if len(distractors) == NUM_DISTRACTORS:
                break
        if len(distractors) == NUM_DISTRACTORS:
            break
    if len(distractors) < NUM_DISTRACTORS:
        return None

    options = [answer, *distractors]
    random.shuffle(options)

    token = uuid.uuid4().hex
    pending = request.session.get(SESSION_KEY, {})
    while len(pending) >= MAX_PENDING:
        pending.pop(next(iter(pending)))
    pending[token] = {
        "options": [o.id for o in options],
        "correct": list(item.translations.filter(language_id=t_id).values_list("id", flat=True)),
        "answer_id": answer.id,
    }
    request.session[SESSION_KEY] = pending

    return {
        "question_id": token,
        "course_id": course.id,
        "prompt": prompt.text,
        "prompt_language": course.prompt_language.code,
        "target_language": course.target_language.code,
        "unit_type": item.unit_type,
        "level": LEVELS.get(item.difficulty, ""),
        "theme": item.theme.name if item.theme_id else "",
        "options": [{"id": o.id, "text": o.text} for o in options],
    }


# ----------------------------------------------------------------------
# Vues
# ----------------------------------------------------------------------
class CourseListView(APIView):
    permission_classes = [AllowAny]

    def get(self, request):
        data = [{
            "id": c.id, "title": c.title, "is_active": c.is_active,
            "prompt_language": c.prompt_language.code,
            "target_language": c.target_language.code,
        } for c in Course.objects.select_related("prompt_language", "target_language")]
        return Response(data)


class CoursePathView(APIView):
    """Le parcours complet d'un cours, avec l'état ouvert / fermé de chaque nœud.

    Chaque étape contient une suite de nœuds : leçon (study) puis pratique (practice),
    et chaque unité se termine par une révision (review) si elle a au moins 2 pratiques.
    """
    permission_classes = [AllowAny]

    def get(self, request, course_id):
        course, error = get_course(request, course_id)
        if error:
            return error
        completed = {k for k in request.query_params.get("completed", "").split(",") if k}

        groups = (course_items(course)
                  .values("difficulty", "theme_id", "unit_type")
                  .annotate(n=Count("id")))
        counts = {(g["difficulty"], g["theme_id"], g["unit_type"]): g["n"] for g in groups}
        themes = {t.id: t for t in Theme.objects.filter(id__in={k[1] for k in counts})}

        levels, previous_ratio = [], 1.0
        for level in sorted({k[0] for k in counts}):
            level_open = previous_ratio >= UNLOCK_RATIO
            level_total = level_done = 0
            theme_blocks = []
            theme_ids = sorted({k[1] for k in counts if k[0] == level},
                               key=lambda tid: (themes[tid].position, tid) if tid in themes else (10**6, 0))
            previous_theme_done = True
            for theme_id in theme_ids:
                theme_open = level_open and previous_theme_done
                chain_ok = theme_open          # chaque nœud s'ouvre quand le précédent est fait
                step_blocks, practices = [], 0

                def node(key, kind, number):
                    nonlocal chain_ok
                    done = key in completed
                    n = {"key": key, "kind": kind, "number": number,
                         "done": done, "locked": not chain_ok}
                    chain_ok = done
                    return n

                for step in STEPS:
                    n_items = counts.get((level, theme_id, step), 0)
                    if not n_items:
                        continue
                    nodes = []
                    for number in range(1, lesson_count(n_items) + 1):
                        nodes.append(node(lesson_key(level, theme_id, step, number, "study"), "study", number))
                        nodes.append(node(lesson_key(level, theme_id, step, number), "practice", number))
                    graded = [x for x in nodes if x["kind"] == "practice"]
                    practices += len(graded)
                    level_total += len(graded)
                    level_done += sum(x["done"] for x in graded)
                    step_blocks.append({"step": step, "label": STEP_LABELS[step], "items": n_items,
                                        "done": all(x["done"] for x in graded), "lessons": nodes})

                review = None
                if practices >= 2:
                    review = node(lesson_key(level, theme_id, None, 1, "review"), "review", 1)
                    level_total += 1
                    level_done += review["done"]

                theme = themes.get(theme_id)
                theme_done = all(st["done"] for st in step_blocks) and (review is None or review["done"])
                theme_blocks.append({"theme_id": theme_id,
                                     "theme": theme.name if theme else "Divers",
                                     "done": theme_done,
                                     "locked": not theme_open,
                                     "steps": step_blocks,
                                     "review": review})
                previous_theme_done = theme_done
            ratio = level_done / level_total if level_total else 1.0
            levels.append({"level": LEVELS[level], "difficulty": level, "locked": not level_open,
                           "lessons_total": level_total, "lessons_done": level_done,
                           "progress": round(ratio, 2), "themes": theme_blocks})
            previous_ratio = ratio

        return Response({
            "course_id": course.id,
            "title": course.title,
            "prompt_language": course.prompt_language.code,
            "target_language": course.target_language.code,
            "lesson_size": LESSON_SIZE,
            "unlock_ratio": UNLOCK_RATIO,
            "levels": levels,
        })


# ----------------------------------------------------------------------
# Leçon (étude) et pratique (QCM)
# ----------------------------------------------------------------------
UNIT_WORDS = {"word": "ce mot", "phrase": "cette expression", "sentence": "cette phrase"}


def _key(text, language):
    """Clé de comparaison : l'arabe sans voyelles brèves, le reste sans la casse."""
    if language.script == Language.Script.ARABIC:
        return arabic_key(text)
    return translation_key(text)


def _texts(items, language):
    """{item_id: premier texte non signalé dans cette langue}"""
    out = {}
    if language is None:
        return out
    for item_id, text in (Translation.objects
                          .filter(item__in=items, language=language)
                          .exclude(status=Translation.Status.FLAGGED)
                          .order_by("id").values_list("item_id", "text")):
        out.setdefault(item_id, text)
    return out


def _options(item, answer, question, option_lang, question_lang, preferred, n=NUM_DISTRACTORS):
    """Réponse + jusqu'à 3 mauvaises réponses dans `option_lang`, mélangées.

    - d'abord les mots de la leçon (`preferred`, l'apprenant vient de les étudier),
      puis le même thème, puis n'importe quel thème ;
    - jamais un synonyme de la réponse ;
    - jamais un item dont la traduction est identique à la question
      (sinon deux options seraient justes : « Mère » = Saaxe et Ma).
    """
    bad_items = set(Translation.objects
                    .filter(language=question_lang,
                            text_hash=text_digest(_key(question, question_lang)))
                    .values_list("item_id", flat=True)) | {item.id}
    def parts(text):
        """« Tout, tous » -> {tout, tous} : pour écarter les quasi-synonymes."""
        return {_key(p, option_lang) for p in re.split(r"[,;/]| ou ", text) if p.strip()}

    used = {_key(answer, option_lang)}
    used |= {_key(t, option_lang) for t in item.translations
             .filter(language=option_lang).values_list("text", flat=True)}
    answer_parts = parts(answer)
    picked = []

    def take(item_id, text):
        k = _key(text, option_lang)
        if item_id in bad_items or not k or k in used or parts(text) & answer_parts:
            return False
        used.add(k)
        picked.append(text)
        return len(picked) >= n

    done = False
    for item_id, text in preferred:
        if take(item_id, text):
            done = True
            break
    if not done:
        words = len(answer.split())
        tol = max(1, round(words * 0.3))
        base = (Translation.objects
                .filter(language=option_lang, item__unit_type=item.unit_type,
                        word_count__gte=words - tol, word_count__lte=words + tol)
                .exclude(status=Translation.Status.FLAGGED))
        for qs in (base.filter(item__theme_id=item.theme_id),
                   base.exclude(item__theme_id=item.theme_id)):
            for item_id, text in qs.order_by("?").values_list("item_id", "text")[:POOL]:
                if take(item_id, text):
                    done = True
                    break
            if done:
                break
    if len(picked) < 2:          # trop peu d'options pour un vrai choix
        return None
    options = [answer, *picked]
    random.shuffle(options)
    return options


class CourseLessonView(APIView):
    """Un nœud du parcours.

    mode "study"    : {items: [{id, target, prompt, helper}]}            -> cartes à étudier
    mode "practice" : {items, questions: [{item, direction, question, text, options, answer, review}]}
        direction "t2p" : texte en langue apprise, choix en langue de départ (reconnaître)
        direction "p2t" : texte en langue de départ, choix en langue apprise (se rappeler)
    """
    permission_classes = [AllowAny]

    def get(self, request, course_id, key):
        course, error = get_course(request, course_id)
        if error:
            return error
        parsed = parse_lesson_key(key)
        if parsed is None:
            return Response({"detail": "Clé de leçon invalide."}, status=status.HTTP_400_BAD_REQUEST)
        level, theme_id, step, number, kind = parsed

        same_theme = (course_items(course)
                      .filter(difficulty=level, theme_id=theme_id)
                      .select_related("theme").order_by("id"))

        if kind == "review":
            pool = list(same_theme)
            new, review = [], random.sample(pool, min(UNIT_REVIEW_SIZE, len(pool)))
            label = "Révision de l'unité"
        else:
            step_items = list(same_theme.filter(unit_type=step))
            start, end = lesson_slice(len(step_items), number)
            new = step_items[start:end]
            earlier_steps = STEPS[:STEPS.index(step)]
            seen = step_items[:start] + list(same_theme.filter(unit_type__in=earlier_steps))
            review = [] if kind == "study" else random.sample(seen, min(REVIEW_PER_LESSON, len(seen)))
            label = STEP_LABELS[step]
        if not new and not review:
            return Response({"detail": "Leçon introuvable."}, status=status.HTTP_404_NOT_FOUND)

        p_lang, t_lang = course.prompt_language, course.target_language
        helper_lang = Language.objects.filter(code="ar" if p_lang.code == "fr" else "fr").first()
        everything = new + review
        target, prompt = _texts(everything, t_lang), _texts(everything, p_lang)
        helper = _texts(everything, helper_lang)
        new = [i for i in new if i.id in target and i.id in prompt]
        review = [i for i in review if i.id in target and i.id in prompt]
        if not new and not review:
            return Response({"detail": "Leçon introuvable."}, status=status.HTTP_404_NOT_FOUND)

        first = (new or review)[0]
        data = {
            "key": key,
            "mode": "study" if kind == "study" else "practice",
            "kind": kind,
            "level": LEVELS[level],
            "theme": first.theme.name if first.theme_id else "Divers",
            "step": step if kind != "review" else "review",
            "label": label,
            "number": number,
            "practice_key": lesson_key(level, theme_id, step, number) if kind == "study" else None,
            "prompt_language": p_lang.code, "prompt_name": p_lang.name, "prompt_dir": p_lang.direction,
            "target_language": t_lang.code, "target_name": t_lang.name, "target_dir": t_lang.direction,
            "helper_language": helper_lang.code if helper_lang else "",
            "helper_name": helper_lang.name if helper_lang else "",
            "helper_dir": helper_lang.direction if helper_lang else "ltr",
            "items": [{"id": i.id, "target": target[i.id], "prompt": prompt[i.id],
                       "helper": helper.get(i.id, ""), "review": i not in new} for i in new + review],
        }
        if kind == "study":
            return Response(data)

        lesson_targets = [(i.id, target[i.id]) for i in everything if i.id in target]
        lesson_prompts = [(i.id, prompt[i.id]) for i in everything if i.id in prompt]

        def question(item, direction, is_review):
            unit = UNIT_WORDS.get(item.unit_type, "cela")
            if direction == "t2p":
                opts = _options(item, prompt[item.id], target[item.id], p_lang, t_lang, lesson_prompts)
                q, text, answer = f"Que veut dire {unit} ?", target[item.id], prompt[item.id]
            else:
                opts = _options(item, target[item.id], prompt[item.id], t_lang, p_lang, lesson_targets)
                q, text, answer = (f"Comment dit-on {unit} en {t_lang.name.lower()} ?",
                                   prompt[item.id], target[item.id])
            return opts and {"item": item.id, "direction": direction, "review": is_review,
                             "question": q, "text": text, "options": opts, "answer": answer}

        # 1) reconnaître chaque mot (facile)  2) s'en rappeler, dans un autre ordre (difficile)
        # 3) mots déjà vus, sens au hasard. Pour la révision d'unité : tout est mélangé.
        plan = [(i, "t2p", False) for i in new]
        plan += [(i, "p2t", False) for i in random.sample(new, len(new))]
        plan += [(i, random.choice(["t2p", "p2t"]), True) for i in review]
        questions = [q for q in (question(*p) for p in plan) if q]
        if kind == "review":
            random.shuffle(questions)
        data["questions"] = questions
        return Response(data)


class CourseQuestionView(APIView):
    """Une question au hasard (mode révision). Filtres facultatifs :
    ?unit_type=word|phrase|sentence  ?level=A1..B2  ?theme_id=12"""
    permission_classes = [AllowAny]

    def get(self, request, course_id):
        course, error = get_course(request, course_id)
        if error:
            return error

        unit_type = request.query_params.get("unit_type", "word")
        if unit_type not in STEPS:
            return Response({"detail": f"unit_type invalide. Choisir parmi {STEPS}."},
                            status=status.HTTP_400_BAD_REQUEST)
        items = course_items(course).filter(unit_type=unit_type)
        level = request.query_params.get("level")
        if level:
            difficulty = {v: k for k, v in LEVELS.items()}.get(level.upper())
            if difficulty is None:
                return Response({"detail": "level invalide (A1, A2, B1, B2)."},
                                status=status.HTTP_400_BAD_REQUEST)
            items = items.filter(difficulty=difficulty)
        theme_id = request.query_params.get("theme_id")
        if theme_id:
            items = items.filter(theme_id=theme_id)

        # Jusqu'à 3 essais : un item peut manquer de distracteurs.
        for item in items.select_related("theme").order_by("?")[:3]:
            question = build_question(request, course, item)
            if question:
                return Response(question)
        return Response({"detail": "Aucun contenu pour ce cours."}, status=status.HTTP_404_NOT_FOUND)


class AnswerView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        token = str(request.data.get("question_id", ""))
        try:
            selected_id = int(request.data.get("selected_id"))
        except (TypeError, ValueError):
            return Response({"detail": "selected_id invalide."}, status=status.HTTP_400_BAD_REQUEST)

        pending = request.session.get(SESSION_KEY, {})
        q = pending.pop(token, None)          # une question = une seule réponse
        request.session[SESSION_KEY] = pending
        if q is None:
            return Response({"detail": "Question inconnue ou déjà répondue."},
                            status=status.HTTP_404_NOT_FOUND)
        if selected_id not in q["options"]:
            return Response({"detail": "Cette option n'a pas été proposée."},
                            status=status.HTTP_400_BAD_REQUEST)

        is_correct = selected_id in q["correct"]
        answer = Translation.objects.get(pk=q["answer_id"])
        selected = Translation.objects.get(pk=selected_id)

        if request.user.is_authenticated:
            Attempt.objects.create(user=request.user, translation=answer,
                                   answer=selected.text, is_correct=is_correct)
            card, _ = ReviewCard.objects.get_or_create(user=request.user, translation=answer)
            card.review(is_correct)

        return Response({
            "correct": is_correct,
            "correct_answer": {"id": answer.id, "text": answer.text},
        })
