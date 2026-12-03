import os
import subprocess
import tarfile
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import connection
from django.utils import timezone

KEEP = 30


class Command(BaseCommand):
    help = "Save the database and product pictures in BACKUP_DIR; keeps the newest 30. Run daily by cron."

    def handle(self, **options):
        folder = Path(settings.BACKUP_DIR)
        folder.mkdir(mode=0o700, parents=True, exist_ok=True)
        os.umask(0o077)
        db = connection.settings_dict
        name = f"{db['NAME']}-{timezone.localtime():%Y%m%d-%H%M%S}"
        dump, partial = folder / f"{name}.dump", folder / f"{name}.partial"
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
        partial.rename(dump)  # a half-written file never looks like a backup
        media = Path(settings.MEDIA_ROOT)
        if media.exists():
            with tarfile.open(folder / f"{name}-media.tar.gz", "w:gz") as archive:
                archive.add(media, arcname="media")
        for pattern in (f"{db['NAME']}-*.dump", f"{db['NAME']}-*-media.tar.gz"):
            for old in sorted(folder.glob(pattern))[:-KEEP]:
                old.unlink()
        self.stdout.write(str(dump))
