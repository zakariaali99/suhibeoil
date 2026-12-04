import os
import sqlite3
import subprocess
import tarfile
from contextlib import closing
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import connection
from django.utils import timezone

KEEP = 30


class Command(BaseCommand):
    help = "Save the database and product pictures in BACKUP_DIR; keeps the newest 30. Run weekly by cron."

    def handle(self, **options):
        folder = Path(settings.BACKUP_DIR)
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        os.umask(0o077)
        db = connection.settings_dict
        sqlite = connection.vendor == "sqlite"
        base, suffix = (Path(db["NAME"]).stem, "sqlite3") if sqlite else (db["NAME"], "dump")
        name = f"{base}-{timezone.localtime():%Y%m%d-%H%M%S}"
        dump, partial = folder / f"{name}.{suffix}", folder / f"{name}.partial"
        (self.save_sqlite if sqlite else self.save_postgres)(db, partial)
        partial.rename(dump)  # a half-written file never looks like a backup
        media = Path(settings.MEDIA_ROOT)
        if media.exists():
            with tarfile.open(folder / f"{name}-media.tar.gz", "w:gz") as archive:
                archive.add(media, arcname="media")
        for pattern in (f"{base}-*.{suffix}", f"{base}-*-media.tar.gz"):
            for old in sorted(folder.glob(pattern))[:-KEEP]:
                old.unlink()
        self.stdout.write(str(dump))

    def save_sqlite(self, db, partial):
        """SQLite's own copy: safe while people are selling, unlike cp."""
        connection.ensure_connection()
        with closing(sqlite3.connect(partial)) as copy:
            connection.connection.backup(copy)
            result = copy.execute("PRAGMA integrity_check").fetchone()[0]
        if result != "ok":
            partial.unlink(missing_ok=True)
            raise CommandError(result)

    def save_postgres(self, db, partial):
        command = [os.environ.get("PG_DUMP", "pg_dump"), "-Fc", "--no-owner", "-f", str(partial)]
        for flag, key in (("-h", "HOST"), ("-p", "PORT"), ("-U", "USER")):
            if db[key]:
                command += [flag, str(db[key])]
        # The password goes by environment, so it never shows in the process list.
        env = {**os.environ, **({"PGPASSWORD": db["PASSWORD"]} if db["PASSWORD"] else {})}
        try:
            subprocess.run([*command, db["NAME"]], env=env, check=True, capture_output=True, text=True)
        except FileNotFoundError as error:
            raise CommandError("pg_dump not found; set PG_DUMP to its path.") from error
        except subprocess.CalledProcessError as error:
            partial.unlink(missing_ok=True)
            raise CommandError(error.stderr) from error
