"""Copie MasterPhrase (table brute) vers Item + Translation (tables normalisées).

Fichier : content/management/commands/import_items.py

    python manage.py import_items --dry-run          # simulation : rien n'est écrit
    python manage.py import_items --reset            # remplace TOUT le contenu normalisé
    python manage.py import_items --language wol     # une seule langue (ajoute, sans reset)

Les données de MasterPhrase viennent des fichiers maîtres (mots_maitre.csv,
phrases_maitre.csv), déjà nettoyés : on ne repasse PAS par content.cleaning.
- difficulty  <- cefr_level (A1=1, A2=2, B1=3, B2=4)
- theme       <- category (thème des fichiers maîtres)
- unit_type   <- level (word / phrase / sentence / paragraph)
- needs_review<- french_origin == "automatique"
MasterPhrase n'est JAMAIS modifiée ni supprimée.
"""
from django.core.management.base import BaseCommand
from django.db import transaction

from content.models import (
    Attempt, Course, DataSource, Exercise, Item, Language, Lesson, MasterPhrase,
    Report, ReviewCard, Theme, Translation, UserProgress,
    arabic_key, normalize_text, text_digest, translation_key,
)

# code Django : (nom, écriture, sens de lecture)
LANGS = {
    "ar": ("Arabe", Language.Script.ARABIC, Language.Direction.RTL),
    "fr": ("Français", Language.Script.LATIN, Language.Direction.LTR),
    "mey": ("Hassaniya", Language.Script.ARABIC, Language.Direction.RTL),
    "fuc": ("Pulaar", Language.Script.LATIN, Language.Direction.LTR),
    "snk": ("Soninké", Language.Script.LATIN, Language.Direction.LTR),
    "wol": ("Wolof", Language.Script.LATIN, Language.Direction.LTR),
}
TARGETS = ("mey", "fuc", "snk", "wol")
PROMPTS = ("fr", "ar")
CEFR_TO_DIFFICULTY = {"A1": 1, "A2": 2, "B1": 3, "B2": 4}


class Command(BaseCommand):
    help = "Copie MasterPhrase vers Item/Translation pour les 4 langues (fichiers maîtres)."

    def add_arguments(self, parser):
        parser.add_argument("--language", choices=[*TARGETS, "all"], default="all")
        parser.add_argument("--reset", action="store_true",
                            help="Supprime d'abord leçons, exercices, tentatives, items et traductions.")
        parser.add_argument("--dry-run", action="store_true", help="Simule puis annule tout.")
        parser.add_argument("--batch-size", type=int, default=1000)

    def handle(self, *args, **opts):
        with transaction.atomic():
            if opts["reset"]:
                self._reset()
            langs = self._ensure_languages_and_courses()
            codes = TARGETS if opts["language"] == "all" else (opts["language"],)
            for code in codes:
                self._import_language(code, langs, opts["batch_size"])
            if opts["dry_run"]:
                transaction.set_rollback(True)
                self.stdout.write(self.style.WARNING("SIMULATION : rien n'a été écrit."))

    # ------------------------------------------------------------------
    def _reset(self):
        """Ordre imposé par les on_delete=PROTECT du modèle."""
        counts = {}
        for label, qs in (
            ("tentatives", Attempt.objects.all()),
            ("signalements", Report.objects.all()),
            ("cartes de révision", ReviewCard.objects.all()),
            ("exercices", Exercise.objects.all()),
            ("progressions", UserProgress.objects.all()),
            ("leçons", Lesson.objects.all()),
            ("traductions", Translation.objects.all()),
            ("items", Item.objects.all()),
            ("thèmes", Theme.objects.all()),
        ):
            counts[label] = qs.delete()[0]
        self.stdout.write(self.style.WARNING(f"Reset : {counts}"))

    def _ensure_languages_and_courses(self):
        langs = {}
        for code, (name, script, direction) in LANGS.items():
            langs[code], _ = Language.objects.get_or_create(
                code=code, defaults={"name": name, "script": script, "direction": direction})
        for target in TARGETS:
            for prompt in PROMPTS:
                Course.objects.get_or_create(
                    prompt_language=langs[prompt], target_language=langs[target],
                    defaults={"title": f"{langs[target].name} depuis {langs[prompt].name}",
                              "is_active": False})
        return langs

    @staticmethod
    def _translation(item, lang, raw, status, source):
        """Calcule ici ce que Translation.save() calcule, pour pouvoir utiliser bulk_create."""
        text = normalize_text(raw)
        if not text:
            return None
        key = arabic_key(text) if lang.script == Language.Script.ARABIC else translation_key(text)
        return Translation(item=item, language=lang, text=text, text_hash=text_digest(key),
                           word_count=len(text.split()), status=status, data_source=source)

    def _import_language(self, code, langs, batch):
        rows = list(MasterPhrase.objects.filter(language_code=code).order_by("id"))
        done = set(Item.objects.filter(master_ref__in=[m.master_id for m in rows])
                   .values_list("master_ref", flat=True))
        themes = {t.name: t for t in Theme.objects.all()}
        sources = {}

        todo, items = [], []
        for m in rows:
            if m.master_id in done:
                continue
            name = normalize_text(m.category) or "Divers"
            if name not in themes:
                themes[name] = Theme.objects.create(name=name[:100], position=len(themes))
            if m.source_name and m.source_name not in sources:
                sources[m.source_name], _ = DataSource.objects.get_or_create(
                    name=m.source_name[:255], url=m.source_url)
            items.append(Item(
                master_ref=m.master_id,
                theme=themes[name],
                unit_type=m.level,
                difficulty=CEFR_TO_DIFFICULTY.get(m.cefr_level, 1),
                needs_review=(m.french_origin == "automatique"),
            ))
            todo.append(m)

        Item.objects.bulk_create(items, batch_size=batch)   # PostgreSQL renvoie les id

        translations = []
        V, R = Translation.Status.VALIDATED, Translation.Status.RAW
        for m, item in zip(todo, items):
            source = sources.get(m.source_name)
            fr_status = R if m.french_origin == "automatique" else V
            for lang_code, text, status in ((code, m.text_native, V),
                                            ("ar", m.text_arabic, V),
                                            ("fr", m.text_french, fr_status)):
                t = self._translation(item, langs[lang_code], text, status, source)
                if t:
                    translations.append(t)
        Translation.objects.bulk_create(translations, batch_size=batch, ignore_conflicts=True)

        review = sum(i.needs_review for i in items)
        self.stdout.write(self.style.SUCCESS(
            f"[{code}] items créés : {len(items)} | traductions : {len(translations)} | "
            f"à relire (français automatique) : {review} | déjà présents : {len(done)}"))