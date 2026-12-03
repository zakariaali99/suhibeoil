import os
from decimal import Decimal as D

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction

from shop import services as sv
from shop.models import Brand, Grade, Party, Product, User
from shop.services import Kind


class Command(BaseCommand):
    help = "Example data, only for an empty development database whose name ends in _demo."

    @transaction.atomic
    def handle(self, **options):
        if not settings.DEBUG or not connection.settings_dict["NAME"].endswith("_demo"):
            raise CommandError("Refused: not a demo database.")
        if User.objects.exists():
            raise CommandError("Refused: the database is not empty.")
        password = os.environ.get("DEMO_PASSWORD")
        if not password:
            raise CommandError("Set DEMO_PASSWORD.")
        owner = User.objects.create_user("demo", password=password, role=User.Role.OWNER)
        User.objects.create_user("bayea", password=password)
        rows = [
            ("كاسترول", "Magnatec", "5W-30", 150, 130, 110, 95, 34, 8, 6),
            ("كاسترول", "Edge", "10W-40", 180, 160, 140, 120, 22, 6, 6),
            ("شل", "Helix Ultra", "5W-30", 160, 140, 120, 105, 5, 8, 6),
            ("شل", "Rimula", "20W-50", 220, 195, 175, 150, 17, 4, 4),
            ("موبيل", "Super 3000", "5W-30", 145, 125, 110, 90, 41, 8, 6),
            ("توتال", "Quartz 9000", "0W-20", 175, 155, 135, 115, 18, 6, 6),
            ("", "زيت فتيس", "ATF", 60, 52, 46, 38, 15, 8, 12),
            ("", "هيدروليك", "AW 46", 1450, 1380, 1320, 1210, 4, 1, 0),
        ]
        products = []
        for brand, name, grade, retail, wholesale, bulk, _cost, _stock, low, pack in rows:
            product = Product.objects.create(
                name=name, retail_price=retail, wholesale_price=wholesale,
                bulk_price=bulk,
                brand=Brand.objects.get_or_create(name=brand)[0] if brand else None,
                grade=Grade.objects.get_or_create(name=grade)[0], low_stock_at=low, unit="عبوة" if pack else "برميل")
            if pack:
                product.packs.create(name="كرتونة", size=pack)
            products.append(product)
        products[0].notes = "الأكثر طلباً في الشتاء."
        products[0].save()
        supplier = Party.objects.create(name="شركة التوريد", is_customer=False, is_supplier=True)
        workshop = Party.objects.create(name="ورشة النور", phone="0910000001", tier="wholesale")
        station = Party.objects.create(name="محطة الوادي", phone="0920000002", tier="bulk")
        Party.objects.create(name="خالد السائق", phone="0910000003")
        sv.move_cash(kind=Kind.CAPITAL, user=owner, amount=20000, category="بداية")
        sv.purchase(user=owner, party=supplier, paid=D(15000), lines=[
            {"product": p, "packs": row[7] + 6, "unit_price": D(row[6])}
            for p, row in zip(products, rows)])
        carton = products[0].packs.get()
        sv.sell(user=owner, party=workshop, paid=D(300), lines=[
            {"product": products[0], "pack_id": carton.pk, "packs": 1},
            {"product": products[1], "packs": 2}])
        sv.sell(user=owner, party=station, lines=[{"product": products[7], "packs": 6}])
        sv.pay_or_receive(kind=Kind.RECEIPT, user=owner, party=station, amount=5000)
        sv.sell(user=owner, paid=D(320), lines=[{"product": products[2], "packs": 2}])
        sv.sell(user=owner, paid=D(780), lines=[{"product": products[6], "packs": 13}])
        sv.move_cash(kind=Kind.EXPENSE, user=owner, amount=45, category="كهرباء")
        self.stdout.write("Done.")
