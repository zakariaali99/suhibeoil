"""What the business is made of.

Balances, stock and cash are never stored: each is the sum of its entries.
Entries are written only by shop.services and are never edited or deleted.
"""

import re
import uuid

from django.contrib.auth.models import AbstractUser
from django.db import models
from django.db.models import F, Q, Value
from django.db.models.functions import Coalesce
from django.utils import timezone

from .sums import Sum

MONEY = {"max_digits": 14, "decimal_places": 3}  # 1 dinar = 1000 dirhams


def money(**kwargs):
    return models.DecimalField(**MONEY, **kwargs)


def latin_digits(text):
    return text.translate(str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789"))


def normalize_name(name):
    """Two spellings of one Arabic name must collide: hamza, ya, ta marbuta, marks, spaces."""
    name = re.sub("[ً-ْـ]", "", name)
    name = re.sub("[أإآ]", "ا", name).replace("ى", "ي").replace("ة", "ه")
    return " ".join(name.split()).casefold()


class User(AbstractUser):
    class Role(models.TextChoices):
        OWNER = "owner", "مالك"
        SELLER = "seller", "بائع"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    role = models.CharField(max_length=10, choices=Role.choices, default=Role.SELLER)

    @property
    def is_owner(self):
        return self.role == self.Role.OWNER


class Record(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        abstract = True


class Named(Record):
    name = models.CharField(max_length=200)
    search_name = models.CharField(max_length=200, unique=True, editable=False)
    is_active = models.BooleanField(default=True)
    # Deleted by the owner: gone from every list, kept so old invoices still read right.
    deleted_at = models.DateTimeField(null=True, blank=True, editable=False)

    class Meta:
        abstract = True
        ordering = ["name"]

    @staticmethod
    def key(name):
        return normalize_name(name)

    def save(self, *args, **kwargs):
        self.name = " ".join(self.name.split())
        self.search_name = self.key(self.name)
        if self.deleted_at:  # frees the name for a new record
            self.search_name = f"{self.search_name}~{self.pk}"[:200]
        super().save(*args, **kwargs)

    def __str__(self):
        return self.name


class Tier(models.TextChoices):
    RETAIL = "retail", "تجزئة"
    WHOLESALE = "wholesale", "جملة"
    BULK = "bulk", "جملة الجملة"


class Brand(Named):
    """Who makes it. Not the supplier: one supplier brings several brands."""


class Grade(Named):
    """Viscosity: 5W-30, ATF... Written once, so 5W30 and 5w-30 cannot become two."""

    @staticmethod
    def key(name):
        return re.sub(r"[\W_]", "", normalize_name(name))

    def save(self, *args, **kwargs):
        self.name = self.name.upper()
        super().save(*args, **kwargs)


NOTHING = Value(uuid.UUID(int=0))


class Product(Named):
    """Priced and counted in its smallest sold unit; larger packs are ProductPack."""

    search_name = models.CharField(max_length=200, editable=False)  # unique per brand and grade
    brand = models.ForeignKey(Brand, models.PROTECT, null=True, blank=True, related_name="products")
    grade = models.ForeignKey(Grade, models.PROTECT, null=True, blank=True, related_name="products")
    image = models.ImageField(upload_to="products/", blank=True)
    unit = models.CharField(max_length=30, default="عبوة")
    retail_price = money(null=True, blank=True)
    wholesale_price = money(null=True, blank=True)
    bulk_price = money(null=True, blank=True)
    low_stock_at = models.PositiveIntegerField(default=0)
    notes = models.TextField(blank=True)  # the owner's own; never shown to sellers or printed

    class Meta(Named.Meta):
        constraints = [
            models.CheckConstraint(
                condition=Q(**{f"{field}__isnull": True}) | Q(**{f"{field}__gt": 0}),
                name=f"product_{field}_positive",
            )
            for field in ("retail_price", "wholesale_price", "bulk_price")
        ] + [
            models.UniqueConstraint(
                F("search_name"), Coalesce(F("brand"), NOTHING), Coalesce(F("grade"), NOTHING),
                name="product_unique",
            )
        ]

    @property
    def title(self):
        return f"{self.brand} {self.name}" if self.brand else self.name

    def __str__(self):
        return f"{self.title} {self.grade}" if self.grade else self.title

    def price_for(self, tier):
        return getattr(self, f"{tier}_price")

    def stock(self):
        """(quantity, value). Lists read the same sums as annotations in the API."""
        totals = self.movements.aggregate(qty=Sum("quantity"), value=Sum("value"))
        return totals["qty"] or 0, totals["value"] or 0


class ProductPack(Record):
    """A carton, a drum... `size` smallest units. Priced on its own or as size x unit price."""

    product = models.ForeignKey(Product, models.CASCADE, related_name="packs")
    name = models.CharField(max_length=30)
    size = models.PositiveIntegerField()
    retail_price = money(null=True, blank=True)
    wholesale_price = money(null=True, blank=True)
    bulk_price = money(null=True, blank=True)

    def price_for(self, tier):
        """Its own price, or the unit price times its size."""
        own = getattr(self, f"{tier}_price")
        if own:
            return own
        unit = self.product.price_for(tier)
        return unit and unit * self.size

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["product", "name"], name="pack_name_unique"),
            models.CheckConstraint(condition=Q(size__gt=1), name="pack_size_gt_1"),
        ] + [
            models.CheckConstraint(
                condition=Q(**{f"{field}__isnull": True}) | Q(**{f"{field}__gt": 0}),
                name=f"pack_{field}_positive",
            )
            for field in ("retail_price", "wholesale_price", "bulk_price")
        ]


class Party(Named):
    """Someone we deal with. One person may both buy from us and sell to us."""

    phone = models.CharField(max_length=20, unique=True, null=True, blank=True)
    is_customer = models.BooleanField(default=True)
    is_supplier = models.BooleanField(default=False)
    tier = models.CharField(max_length=10, choices=Tier.choices, default=Tier.RETAIL)
    credit_limit = money(null=True, blank=True)
    notes = models.TextField(blank=True)

    class Meta(Named.Meta):
        constraints = [
            models.CheckConstraint(
                condition=Q(credit_limit__isnull=True) | Q(credit_limit__gte=0),
                name="party_credit_limit_not_negative",
            )
        ]

    def balance(self):
        """Positive: they owe us. Negative: we owe them."""
        return self.entries.aggregate(total=Sum("amount"))["total"] or 0


class Document(Record):
    class Kind(models.TextChoices):
        SALE = "sale", "بيع"
        SALE_RETURN = "sale_return", "مرتجع بيع"
        PURCHASE = "purchase", "شراء"
        PURCHASE_RETURN = "purchase_return", "مرتجع شراء"
        RECEIPT = "receipt", "قبض"
        PAYMENT = "payment", "دفع"
        EXPENSE = "expense", "مصروف"
        DRAWING = "drawing", "سحب شخصي"
        CAPITAL = "capital", "إيداع"
        OPENING_BALANCE = "opening_balance", "رصيد افتتاحي"
        OPENING_STOCK = "opening_stock", "مخزون افتتاحي"
        ADJUSTMENT = "adjustment", "تسوية جرد"
        TRANSFER = "transfer", "نقل مال"
        CASH_COUNT = "cash_count", "عدّ الدرج"
        FREIGHT = "freight", "مصاريف شحنة"
        PRICE_FIX = "price_fix", "تصحيح سعر شراء"

    kind = models.CharField(max_length=20, choices=Kind.choices)
    number = models.PositiveIntegerField()
    date = models.DateField(default=timezone.localdate)
    party = models.ForeignKey(Party, models.PROTECT, null=True, related_name="documents")
    # The sale a receipt or a return belongs to, the purchase a payment belongs to.
    source = models.ForeignKey("self", models.PROTECT, null=True, related_name="children")
    total = money(default=0)
    discount = money(default=0)  # a sale's total is its lines less this
    # How much of it is covered. Derived: only shop.settlement writes it.
    settled = money(default=0)
    counted = money(null=True)  # the drawer, when a day is closed
    category = models.CharField(max_length=60, blank=True)
    notes = models.TextField(blank=True)
    # Chosen by the client: sending the same form twice must not sell twice.
    request_id = models.UUIDField(unique=True, null=True)
    created_by = models.ForeignKey(User, models.PROTECT, related_name="+")
    voided_at = models.DateTimeField(null=True)
    voided_by = models.ForeignKey(User, models.PROTECT, null=True, related_name="+")
    void_reason = models.CharField(max_length=300, blank=True)

    class Meta:
        ordering = ["-date", "-created_at"]
        constraints = [
            models.UniqueConstraint(fields=["kind", "number"], name="document_number_unique"),
            models.CheckConstraint(
                condition=Q(total__gte=0) | Q(kind="opening_balance"),
                name="document_total_not_negative",
            ),
        ]
        indexes = [models.Index(fields=["kind", "date"])]


class Allocation(models.Model):
    """This receipt (or payment) was written for that invoice."""

    document = models.ForeignKey(Document, models.PROTECT, related_name="allocations")
    target = models.ForeignKey(Document, models.PROTECT, related_name="allocated")
    amount = money()


class Closing(Record):
    """Nothing dated up to `through` may be added or voided. The newest row counts; null reopens."""

    through = models.DateField(null=True)
    created_by = models.ForeignKey(User, models.PROTECT, related_name="+")

    @classmethod
    def date(cls):
        return cls.objects.order_by("-created_at").values_list("through", flat=True).first()


class Counter(models.Model):
    kind = models.CharField(primary_key=True, max_length=20)
    last = models.PositiveIntegerField(default=0)


class Line(Record):
    document = models.ForeignKey(Document, models.PROTECT, related_name="lines")
    product = models.ForeignKey(Product, models.PROTECT, related_name="lines")
    source_line = models.ForeignKey("self", models.PROTECT, null=True, related_name="returns")
    position = models.PositiveIntegerField()
    pack_name = models.CharField(max_length=30)
    pack_size = models.PositiveIntegerField(default=1)
    packs = models.IntegerField()
    quantity = models.IntegerField()  # smallest units
    unit_price = money()  # per pack
    total = money()

    class Meta:
        ordering = ["position"]


class Entry(models.Model):
    """Append-only. Auto-increment id gives the true order of events."""

    document = models.ForeignKey(Document, models.PROTECT, related_name="%(class)s_set")
    is_reversal = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        abstract = True
        ordering = ["id"]

    def save(self, *args, **kwargs):
        if self.pk:
            raise TypeError("Entries are never edited; void the document instead.")
        super().save(*args, **kwargs)

    def delete(self, *args, **kwargs):
        raise TypeError("Entries are never deleted; void the document instead.")


class StockMovement(Entry):
    product = models.ForeignKey(Product, models.PROTECT, related_name="movements")
    line = models.ForeignKey(Line, models.PROTECT, related_name="movements")
    quantity = models.IntegerField()
    value = money()


class PartyEntry(Entry):
    party = models.ForeignKey(Party, models.PROTECT, related_name="entries")
    amount = money()


class CashEntry(Entry):
    class Account(models.TextChoices):
        CASH = "cash", "نقد"
        CARD = "card", "بطاقة"
        BANK = "bank", "مصرف"

    account = models.CharField(max_length=10, choices=Account.choices)
    amount = money()
