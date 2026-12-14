from decimal import Decimal

from django.contrib.auth.password_validation import validate_password
from django.db import transaction
from rest_framework import serializers as s

from . import settlement
from .models import (
    MONEY,
    Brand,
    CashEntry,
    Closing,
    Document,
    Grade,
    Line,
    Party,
    Product,
    ProductPack,
    Tier,
    User,
)


def money(**kwargs):
    return s.DecimalField(**MONEY, **kwargs)


def record(model, **kwargs):
    return s.PrimaryKeyRelatedField(queryset=model.objects.all(), **kwargs)


class UniqueNameMixin:
    def validate_name(self, name):
        same = self.Meta.model.objects.filter(search_name=self.Meta.model.key(name))
        if self.instance:
            same = same.exclude(pk=self.instance.pk)
        if existing := same.first():
            raise s.ValidationError(f"مسجل من قبل باسم «{existing}».")
        return name


class BrandSerializer(UniqueNameMixin, s.ModelSerializer):
    class Meta:
        model = Brand
        fields = ["id", "name", "is_active"]


class GradeSerializer(UniqueNameMixin, s.ModelSerializer):
    name = s.CharField(max_length=20)

    class Meta:
        model = Grade
        fields = ["id", "name", "is_active"]

    def validate_name(self, name):
        if not Grade.key(name):
            raise s.ValidationError("اكتب اللزوجة بحروف أو أرقام.")
        return super().validate_name(name)


class PackSerializer(s.ModelSerializer):
    class Meta:
        model = ProductPack
        fields = ["id", "name", "size", "retail_price", "wholesale_price", "bulk_price"]
        extra_kwargs = {"size": {"min_value": 2}, **{
            f"{tier}_price": {"min_value": Decimal("0.001"), "required": False}
            for tier in Tier.values
        }}


class ProductSerializer(s.ModelSerializer):
    """Stock is read-only: it changes only through documents. Cost and notes are the owner's."""

    packs = PackSerializer(many=True, required=False)
    brand = s.CharField(source="brand.name", default="", read_only=True)
    brand_id = record(Brand, source="brand", required=False, allow_null=True)
    grade = s.CharField(source="grade.name", default="", read_only=True)
    grade_id = record(Grade, source="grade", required=False, allow_null=True)
    title = s.CharField(read_only=True)
    image = s.SerializerMethodField()
    stock = s.SerializerMethodField()
    stock_value = s.SerializerMethodField()

    class Meta:
        model = Product
        fields = ["id", "name", "title", "brand", "brand_id", "grade", "grade_id", "image",
                  "unit", "retail_price", "wholesale_price", "bulk_price",
                  "low_stock_at", "notes", "is_active", "packs", "stock", "stock_value"]
        extra_kwargs = {
            f"{tier}_price": {"min_value": Decimal("0.001")} for tier in Tier.values
        }

    def get_fields(self):
        fields = super().get_fields()
        if not self.context["request"].user.is_owner:
            fields.pop("stock_value")
            fields.pop("notes")
        return fields

    def validate(self, data):
        def new(field):
            return data.get(field, getattr(self.instance, field, None))

        same = Product.objects.filter(search_name=Product.key(new("name")), brand=new("brand"),
                                      grade=new("grade"))
        if self.instance:
            same = same.exclude(pk=self.instance.pk)
        if existing := same.first():
            raise s.ValidationError({"name": f"مسجل من قبل باسم «{existing}»."})
        return data

    def get_image(self, product):
        """The file name changes with every upload, so a browser may keep the picture forever."""
        if not product.image:
            return None
        return f"/api/products/{product.pk}/image/?f={product.image.name.rsplit('/')[-1]}"

    def get_stock(self, product):
        return self._stock(product)[0]

    def get_stock_value(self, product):
        return f"{self._stock(product)[1]:.3f}"

    def _stock(self, product):
        if hasattr(product, "listed_quantity"):
            return product.listed_quantity or 0, product.listed_value or 0
        return product.stock()

    def validate_packs(self, packs):
        names = [pack["name"] for pack in packs]
        if len(names) != len(set(names)):
            raise s.ValidationError("اسم العبوة مكرر.")
        return packs

    @transaction.atomic
    def create(self, data):
        packs = data.pop("packs", [])
        product = super().create(data)
        self._set_packs(product, packs)
        return product

    @transaction.atomic
    def update(self, product, data):
        packs = data.pop("packs", None)
        product = super().update(product, data)
        if packs is not None:
            self._set_packs(product, packs)
        return product

    def _set_packs(self, product, packs):
        # Past lines keep their own copy of the pack name and size.
        product.packs.exclude(name__in=[pack["name"] for pack in packs]).delete()
        for pack in packs:
            prices = {f"{tier}_price": pack.get(f"{tier}_price") for tier in Tier.values}
            product.packs.update_or_create(name=pack["name"], defaults={"size": pack["size"], **prices})


class PartySerializer(UniqueNameMixin, s.ModelSerializer):
    phone = s.RegexField(r"^09\d{8}$", required=False, allow_null=True, allow_blank=True,
                         error_messages={"invalid": "الهاتف يبدأ بـ09 ويتكون من 10 أرقام."})
    balance = s.SerializerMethodField()
    last_date = s.DateField(read_only=True, default=None)

    class Meta:
        model = Party
        fields = ["id", "name", "phone", "is_customer", "is_supplier", "tier", "credit_limit",
                  "notes", "is_active", "balance", "last_date"]

    def get_balance(self, party):
        if hasattr(party, "listed_balance"):
            return f"{party.listed_balance or 0:.3f}"
        return f"{party.balance():.3f}"

    def validate_phone(self, phone):
        if not phone:
            return None
        same = Party.objects.filter(phone=phone)
        if self.instance:
            same = same.exclude(pk=self.instance.pk)
        if existing := same.first():
            raise s.ValidationError(f"الرقم مسجل لـ«{existing}».")
        return phone

    def validate(self, data):
        if not self.context["request"].user.is_owner:
            for field in ("credit_limit", "tier", "is_supplier", "is_active"):
                data.pop(field, None)  # sellers register plain retail customers only
        return data


class UserSerializer(s.ModelSerializer):
    password = s.CharField(write_only=True, required=False)

    class Meta:
        model = User
        fields = ["id", "username", "first_name", "role", "is_active", "password"]

    def validate_password(self, password):
        validate_password(password, self.instance)
        return password

    def validate(self, data):
        if not self.instance and "password" not in data:
            raise s.ValidationError({"password": "كلمة المرور مطلوبة."})
        demoted = data.get("role", User.Role.OWNER) != User.Role.OWNER
        disabled = data.get("is_active", True) is False
        if self.instance and self.instance.is_owner and (demoted or disabled):
            others = User.objects.filter(role=User.Role.OWNER, is_active=True)
            if not others.exclude(pk=self.instance.pk).exists():
                raise s.ValidationError("يجب أن يبقى مالك واحد على الأقل.")
        return data

    def create(self, data):
        return User.objects.create_user(**data)

    def update(self, user, data):
        if password := data.pop("password", None):
            user.set_password(password)
        return super().update(user, data)


class PasswordInput(s.Serializer):
    old = s.CharField(max_length=200)
    new = s.CharField(max_length=200)

    def validate_old(self, old):
        if not self.context["user"].check_password(old):
            raise s.ValidationError("كلمة المرور الحالية غير صحيحة.")
        return old

    def validate_new(self, new):
        validate_password(new, self.context["user"])
        return new


# --- reading documents -----------------------------------------------------


OWED = (Document.Kind.SALE, Document.Kind.PURCHASE, Document.Kind.OPENING_BALANCE)


class LineSerializer(s.ModelSerializer):
    product_name = s.CharField(source="product.title")
    product_grade = s.CharField(source="product.grade.name", default="")
    returned_packs = s.SerializerMethodField()

    class Meta:
        model = Line
        fields = ["id", "product", "product_name", "product_grade", "pack_name", "pack_size", "packs", "quantity",
                  "unit_price", "total", "source_line", "returned_packs"]

    def get_returned_packs(self, line):
        return sum(back.packs for back in line.returns.all()
                   if not back.document.voided_at and back.document.kind != Document.Kind.PRICE_FIX)


class DocumentSerializer(s.ModelSerializer):
    kind_name = s.CharField(source="get_kind_display")
    party_name = s.CharField(source="party.name", default=None)
    created_by = s.CharField(source="created_by.username")
    voided_by = s.CharField(source="voided_by.username", default=None)
    lines = LineSerializer(many=True)
    paid = s.SerializerMethodField()
    freight = s.SerializerMethodField()
    remaining = s.SerializerMethodField()
    status = s.SerializerMethodField()
    account = s.SerializerMethodField()

    class Meta:
        model = Document
        fields = ["id", "kind", "kind_name", "number", "date", "party", "party_name", "source",
                  "total", "discount", "paid", "freight", "remaining", "status", "account", "counted", "category", "notes", "created_by", "created_at", "voided_at",
                  "voided_by", "void_reason", "lines"]

    def get_paid(self, document):
        """Money that changed hands with this sale or purchase. A void keeps what was paid."""
        kinds = (Document.Kind.RECEIPT, Document.Kind.PAYMENT)
        paid = sum(child.total for child in document.children.all()
                   if child.kind in kinds and (document.voided_at or not child.voided_at))
        return f"{paid:.3f}"

    def get_freight(self, document):
        total = sum(child.total for child in document.children.all()
                    if child.kind == Document.Kind.FREIGHT)
        return f"{total:.3f}"

    def get_remaining(self, document):
        return f"{abs(document.total) - document.settled:.3f}"

    def get_status(self, document):
        if document.kind not in OWED:
            return None
        if document.voided_at:
            return "voided"
        if document.settled >= abs(document.total):
            return "paid"
        return "partial" if document.settled else "unpaid"

    def get_account(self, document):
        entry = next((e for e in document.cashentry_set.all() if not e.is_reversal), None)
        return entry and entry.account


class FullDocumentSerializer(DocumentSerializer):
    """One document, with what paid it or what it paid."""

    settlements = s.SerializerMethodField()

    class Meta(DocumentSerializer.Meta):
        fields = DocumentSerializer.Meta.fields + ["settlements"]

    def get_settlements(self, document):
        return [{"document": other.pk, "kind": other.kind, "kind_name": other.get_kind_display(),
                 "number": other.number, "date": other.date, "amount": f"{amount:.3f}",
                 "created_by": other.created_by.username}
                for other, amount in settlement.of(document)]


# --- writing documents: one input shape per service ------------------------


class Operation(s.Serializer):
    request_id = s.UUIDField()
    date = s.DateField(required=False)
    notes = s.CharField(required=False, allow_blank=True, max_length=2000)


class CashOperation(Operation):
    account = s.ChoiceField(CashEntry.Account.choices, default="cash")


class ItemInput(s.Serializer):
    product = record(Product)
    pack_id = s.UUIDField(required=False, allow_null=True)
    packs = s.IntegerField(min_value=1, max_value=1_000_000)


class SaleItemInput(ItemInput):
    unit_price = money(required=False, allow_null=True)


class CostedItemInput(ItemInput):
    unit_price = money(min_value=0)  # zero: free goods from the supplier


class ReturnItemInput(s.Serializer):
    line = record(Line)
    packs = s.IntegerField(min_value=1, max_value=1_000_000)


class SaleInput(CashOperation):
    party = record(Party, required=False, allow_null=True)
    tier = s.ChoiceField(Tier.choices, required=False)
    paid = money(default=0, min_value=0)
    discount = money(default=0, min_value=0)
    expected_total = money(required=False, min_value=0)
    lines = SaleItemInput(many=True)


class SaleReturnInput(CashOperation):
    sale = record(Document)
    refund = money(default=0, min_value=0)
    lines = ReturnItemInput(many=True)


class PurchaseInput(CashOperation):
    party = record(Party)
    freight = money(default=0, min_value=0)
    freight_account = s.ChoiceField(CashEntry.Account.choices, default="cash")
    paid = money(default=0, min_value=0)
    lines = CostedItemInput(many=True)


class PriceFixInput(Operation):
    line = record(Line)
    unit_price = money(min_value=0)


class PurchaseReturnInput(Operation):
    source = record(Document)
    lines = ReturnItemInput(many=True)


class InvoiceInput(s.Serializer):
    document = record(Document)
    amount = money()


class PartyMoneyInput(CashOperation):
    party = record(Party)
    amount = money()
    invoices = InvoiceInput(many=True, required=False)


class TransferInput(CashOperation):
    to_account = s.ChoiceField(CashEntry.Account.choices)
    amount = money()


class CloseDayInput(s.Serializer):
    request_id = s.UUIDField()
    counted = money(min_value=0)
    expected = money()
    notes = s.CharField(required=False, allow_blank=True, max_length=2000)


class ClosingSerializer(s.ModelSerializer):
    created_by = s.CharField(source="created_by.username", read_only=True)

    class Meta:
        model = Closing
        fields = ["id", "through", "created_by", "created_at"]
        extra_kwargs = {"through": {"required": True, "allow_null": True}}


class CashMoveInput(CashOperation):
    amount = money()
    category = s.CharField(required=False, allow_blank=True, max_length=60)


class OpeningBalanceInput(Operation):
    party = record(Party)
    amount = money()


class OpeningStockInput(Operation):
    lines = CostedItemInput(many=True)


class AdjustmentInput(s.Serializer):
    request_id = s.UUIDField()
    date = s.DateField(required=False)
    product = record(Product)
    counted = s.IntegerField(min_value=0, max_value=100_000_000)
    reason = s.CharField(max_length=300)


class VoidInput(s.Serializer):
    reason = s.CharField(max_length=300, required=False, allow_blank=True, default="")


class PeriodInput(s.Serializer):
    start = s.DateField(required=False)
    end = s.DateField(required=False)


class DocumentFilter(PeriodInput):
    kind = s.ChoiceField(Document.Kind.choices, required=False)
    party = s.UUIDField(required=False)
    status = s.ChoiceField(["open", "unpaid", "partial", "paid", "voided"], required=False)
    account = s.ChoiceField(CashEntry.Account.choices, required=False)
    q = s.CharField(required=False, max_length=100)
    product = s.UUIDField(required=False)


class ProductReportInput(PeriodInput):
    by = s.ChoiceField(["product", "brand"], default="product")


class AgeingInput(s.Serializer):
    side = s.ChoiceField(["us", "them"], default="us")


class ImageInput(s.Serializer):
    image = s.ImageField(max_length=200)

    def validate_image(self, image):
        if image.size > 10 * 1024 * 1024:
            raise s.ValidationError("الصورة أكبر من 10 ميغابايت.")
        return image
