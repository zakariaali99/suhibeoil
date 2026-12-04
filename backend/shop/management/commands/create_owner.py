from getpass import getpass

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError

from shop.models import User


class Command(BaseCommand):
    help = "Create an owner account. The password is asked for, never passed as an argument."

    def add_arguments(self, parser):
        parser.add_argument("username")

    def handle(self, *, username, **options):
        if User.objects.filter(username=username).exists():
            raise CommandError("This username exists.")
        password = getpass("Password: ")
        if not password:
            raise CommandError("The password is empty.")
        if password != getpass("Again: "):
            raise CommandError("The two passwords differ.")
        try:
            validate_password(password, User(username=username))
        except ValidationError as error:
            raise CommandError(" ".join(error.messages)) from error
        User.objects.create_user(username, password=password, role=User.Role.OWNER)
        self.stdout.write("Created.")
