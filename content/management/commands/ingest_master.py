import csv
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from content.models import LanguageCode, Level, MasterPhrase

# Colonnes communes aux deux fichiers maîtres (séparateur « ; »)
REQUIRED_COLUMNS = {
    "row_id", "language_code", "niveau", "theme_fr", "type",
    "text_native", "text_arabic", "text_french", "french_origin", "source_file",
}
CEFR_LEVELS = {"A1", "A2", "B1", "B2"}

# Le « type » des fichiers maîtres -> le champ `level` (unité) de MasterPhrase
TYPE_TO_LEVEL = {
    "mot": Level.WORD,
    "verbe": Level.WORD,
    "expression": Level.PHRASE,
    "phrase": Level.SENTENCE,
    "réplique": Level.SENTENCE,
    "paragraphe": Level.PARAGRAPH,
}


class Command(BaseCommand):
    help = (
        "Remplace toutes les lignes MasterPhrase par le contenu des deux fichiers maîtres "
        "(mots_maitre.csv et phrases_maitre.csv). Tout se fait dans une seule transaction."
    )

    def add_arguments(self, parser):
        folder = Path(settings.BASE_DIR) / "data" / "processed"
        parser.add_argument("--mots", default=str(folder / "mots_maitre.csv"),
                            help="Chemin de mots_maitre.csv")
        parser.add_argument("--phrases", default=str(folder / "phrases_maitre.csv"),
                            help="Chemin de phrases_maitre.csv")
        parser.add_argument("--batch-size", type=int, default=1000)
        parser.add_argument("--dry-run", action="store_true",
                            help="Tout exécuter puis annuler la transaction")

    @staticmethod
    def _clean(value):
        return (value or "").strip()

    def _read_file(self, path: Path, seen: set, stats: dict) -> list:
        if not path.exists():
            raise CommandError(f"Fichier introuvable : {path}")
        valid_languages = set(LanguageCode.values)
        rows = []

        with path.open(encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f, delimiter=";")
            missing = REQUIRED_COLUMNS - set(reader.fieldnames or [])
            if missing:
                raise CommandError(f"Colonnes manquantes dans {path.name} : {sorted(missing)}")

            for row in reader:
                master_id = self._clean(row["row_id"])
                language = self._clean(row["language_code"])
                native = self._clean(row["text_native"])
                cefr = self._clean(row["niveau"]).upper()
                unit = TYPE_TO_LEVEL.get(self._clean(row["type"]).lower())

                if not master_id or not native:
                    stats["skipped_empty"] += 1
                    continue
                if language not in valid_languages:
                    stats["skipped_language"] += 1
                    continue
                if unit is None:
                    stats["skipped_type"] += 1
                    continue
                if cefr not in CEFR_LEVELS:
                    stats["skipped_level"] += 1
                    continue
                if master_id in seen:
                    stats["skipped_duplicate"] += 1
                    continue
                seen.add(master_id)

                rows.append(MasterPhrase(
                    master_id=master_id,
                    language_code=language,
                    text_native=native,
                    text_arabic=self._clean(row["text_arabic"]),
                    text_french=self._clean(row["text_french"]),
                    text_english="",
                    category=self._clean(row["theme_fr"]),       # thème
                    level=unit,                                    # unité : mot / phrase / ...
                    cefr_level=cefr,                               # niveau : A1 à B2
                    french_origin=self._clean(row["french_origin"]),
                    source_name=self._clean(row["source_file"]),
                    source_url="",
                    is_lesson_ready=True,                          # fichiers déjà nettoyés
                ))
        return rows

    def handle(self, *args, **opts):
        stats = {"skipped_empty": 0, "skipped_language": 0, "skipped_type": 0,
                 "skipped_level": 0, "skipped_duplicate": 0}
        seen = set()

        # Lecture et validation AVANT de toucher la base.
        mots = self._read_file(Path(opts["mots"]), seen, stats)
        phrases = self._read_file(Path(opts["phrases"]), seen, stats)
        rows = mots + phrases
        if not rows:
            raise CommandError("Aucune ligne valide : arrêt, les données existantes sont conservées.")

        # Remplacement atomique : en cas d'erreur, les anciennes données restent intactes.
        with transaction.atomic():
            deleted, _ = MasterPhrase.objects.all().delete()
            MasterPhrase.objects.bulk_create(rows, batch_size=opts["batch_size"])
            if opts["dry_run"]:
                transaction.set_rollback(True)

        prefix = "[DRY RUN – annulé] " if opts["dry_run"] else ""
        self.stdout.write(self.style.SUCCESS(
            f"{prefix}{deleted} anciennes lignes supprimées, {len(rows)} insérées "
            f"({len(mots)} mots, {len(phrases)} phrases)."
        ))
        for key, value in stats.items():
            if value:
                self.stdout.write(self.style.WARNING(f"{key} : {value}"))