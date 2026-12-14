"""The only code that writes documents and entries.

Every public function is one transaction: all of it happens, or none of it.
Locks are taken in one order (party, then products by id) to avoid deadlocks.
"""

from decimal import ROUND_HALF_UP, Decimal

from django.db import transaction
from django.db.models import F
from django.utils import timezone

from . import settlement
from .models import (
    Allocation,
    Brand,
    CashEntry,
    Closing,
    Counter,
    Document,
    Grade,
    Line,
    Party,
    PartyEntry,
    Product,
    ProductPack,
    StockMovement,
)
from .sums import Sum

Kind = Document.Kind
ZERO = Decimal("0")
MILL = Decimal("0.001")


class BusinessError(Exception):
    """A rule of the business was broken. The message is shown to the user."""


def to_mill(value):
    return Decimal(value).quantize(MILL, rounding=ROUND_HALF_UP)


# --- building blocks -------------------------------------------------------


def _next_number(kind):
    Counter.objects.get_or_create(kind=kind)
    Counter.objects.filter(kind=kind).update(last=F("last") + 1)
    return Counter.objects.get(kind=kind).last


def _already_done(kind, request_id):
    document = request_id and Document.objects.filter(request_id=request_id).first()
    if document and document.kind != kind:
        raise BusinessError("رقم الطلب مستعمل في عملية أخرى.")
    return document


def _new_document(kind, user, **fields):
    date = fields.get("date")
    if date is None:
        fields.pop("date", None)
    elif date > timezone.localdate():
        raise BusinessError("لا يمكن تسجيل عملية بتاريخ قادم.")
    elif date != timezone.localdate() and not user.is_owner:
        raise BusinessError("التسجيل بتاريخ سابق للمالك فقط.")
    _refuse_closed(date or timezone.localdate())
    return Document.objects.create(kind=kind, number=_next_number(kind), created_by=user, **fields)


def _refuse_closed(date):
    closed = Closing.date()
    if closed and date <= closed:
        raise BusinessError(f"الحسابات مقفلة حتى {closed}. سجّل بتاريخ بعدها، أو افتحها من التقارير.")


def _settle_account(party, document=None):
    """The last step of every operation on an account, while the party is locked."""
    if party:
        settlement.refresh(party)
        if document:
            document.refresh_from_db(fields=["settled"])


def _set_total(document, total):
    document.total = total
    document.save(update_fields=["total"])


def _positive(amount, message="المبلغ يجب أن يكون أكبر من صفر."):
    amount = to_mill(amount)
    if amount <= 0:
        raise BusinessError(message)
    return amount


def _lock_party(party, *, role=None):
    party = Party.objects.select_for_update().get(pk=party.pk)
    if not party.is_active:
        raise BusinessError(f"حساب «{party}» موقوف.")
    if role and not getattr(party, f"is_{role}"):
        raise BusinessError(f"«{party}» ليس مسجلاً كـ{'زبون' if role == 'customer' else 'مورد'}.")
    return party


def _lock_products(ids):
    found = Product.objects.select_for_update().filter(pk__in=set(ids)).order_by("pk")
    return {product.pk: product for product in found}


def _pack(product, pack_id):
    """Returns (pack name, pack size) and refuses another product's pack."""
    if not pack_id:
        return product.unit, 1
    pack = ProductPack.objects.filter(pk=pack_id, product=product).first()
    if not pack:
        raise BusinessError(f"هذه العبوة لا تخص «{product}».")
    return pack.name, pack.size


def _add_line(document, position, product, packs, unit_price, *, pack_id=None, source_line=None):
    if packs <= 0:
        raise BusinessError(f"كمية «{product}» يجب أن تكون أكبر من صفر.")
    if source_line:
        name, size = source_line.pack_name, source_line.pack_size
    else:
        name, size = _pack(product, pack_id)
    return Line.objects.create(
        document=document,
        product=product,
        source_line=source_line,
        position=position,
        pack_name=name,
        pack_size=size,
        packs=packs,
        quantity=packs * size,
        unit_price=unit_price,
        total=to_mill(unit_price * packs),
    )


def _move_in(line, quantity, value):
    StockMovement.objects.create(
        document=line.document, line=line, product=line.product, quantity=quantity, value=value
    )


def _move_out(line, quantity):
    """Takes stock at average cost. The last unit takes whatever value remains."""
    on_hand, value = line.product.stock()
    if quantity > on_hand:
        raise BusinessError(f"المتوفر من «{line.product}» هو {on_hand} فقط، والمطلوب {quantity}.")
    cost = value if quantity == on_hand else to_mill(value * quantity / on_hand)
    StockMovement.objects.create(
        document=line.document, line=line, product=line.product, quantity=-quantity, value=-cost
    )


def _charge(document, party, amount):
    PartyEntry.objects.create(document=document, party=party, amount=amount)


def _cash(document, account, amount):
    if account not in CashEntry.Account.values:
        raise BusinessError("طريقة الدفع غير معروفة.")
    CashEntry.objects.create(document=document, account=account, amount=amount)


def _require_lines(lines):
    if not lines:
        raise BusinessError("أضف منتجاً واحداً على الأقل.")


def _products_for(lines):
    products = _lock_products(line["product"].pk for line in lines)
    for product in products.values():
        if not product.is_active:
            raise BusinessError(f"المنتج «{product}» موقوف.")
    return products


def _settle(document, kind, party, user, amount, account):
    """Money changing hands together with a sale or purchase."""
    child = _new_document(
        kind, user, party=party, source=document, date=document.date, total=amount
    )
    sign = 1 if kind == Kind.RECEIPT else -1
    _cash(child, account, sign * amount)
    if party:
        _charge(child, party, -sign * amount)


# --- selling ---------------------------------------------------------------


@transaction.atomic
def sell(*, user, lines, party=None, tier=None, paid=ZERO, account="cash", date=None, notes="",
         discount=ZERO, expected_total=None, request_id=None):
    """lines: [{product, packs, pack_id?, unit_price?}]. Only the owner may set unit_price or
    take a discount off the whole invoice."""
    if done := _already_done(Kind.SALE, request_id):
        return done
    _require_lines(lines)
    if party:
        party = _lock_party(party, role="customer")
    tier = tier or (party.tier if party else "retail")
    products = _products_for(lines)
    document = _new_document(
        Kind.SALE, user, party=party, date=date, notes=notes, request_id=request_id
    )
    for position, item in enumerate(lines):
        product = products[item["product"].pk]
        price = _sale_price(user, product, tier, item)
        line = _add_line(
            document, position, product, item["packs"], price, pack_id=item.get("pack_id")
        )
        _move_out(line, line.quantity)

    total = document.lines.aggregate(total=Sum("total"))["total"]
    discount = to_mill(discount)
    if discount:
        if not user.is_owner:
            raise BusinessError("الخصم للمالك فقط.")
        if not 0 < discount < total:
            raise BusinessError("الخصم أكبر من صفر وأقل من قيمة الفاتورة.")
        total -= discount
        document.discount = discount
        document.save(update_fields=["discount"])
    _set_total(document, total)
    if expected_total is not None and total != expected_total:
        raise BusinessError("تغيّر سعر أحد المنتجات. حدّث الصفحة وراجع الفاتورة.")
    paid = to_mill(paid)
    if not 0 <= paid <= total:
        raise BusinessError("المدفوع يجب أن يكون بين صفر وقيمة الفاتورة.")
    if not party and paid != total:
        raise BusinessError("البيع بالدَّين يحتاج زبوناً مسجلاً.")
    if party:
        _charge(document, party, total)
    if paid:
        _settle(document, Kind.RECEIPT, party, user, paid, account)
    if party and paid < total and party.credit_limit is not None and not user.is_owner:
        if party.balance() > party.credit_limit:
            raise BusinessError(f"هذا البيع يتجاوز سقف الدَّين لـ«{party}» ({party.credit_limit:f}).")
    _settle_account(party, document)
    if not party:
        document.settled = total
        document.save(update_fields=["settled"])
    return document


def _sale_price(user, product, tier, item):
    if item.get("unit_price") is not None:
        if not user.is_owner:
            raise BusinessError("تغيير السعر للمالك فقط.")
        return _positive(item["unit_price"], f"سعر «{product}» يجب أن يكون أكبر من صفر.")
    if item.get("pack_id"):
        pack = ProductPack.objects.filter(pk=item["pack_id"], product=product).first()
        if not pack:
            raise BusinessError(f"هذه العبوة لا تخص «{product}».")
        pack.product = product
        base = pack.price_for(tier)
    else:
        base = product.price_for(tier)
    if not base:
        raise BusinessError(f"لا يوجد سعر لهذا النوع من البيع للمنتج «{product}».")
    return base


@transaction.atomic
def return_sale(*, user, sale, lines, refund=ZERO, account="cash", date=None, notes="",
                request_id=None):
    """lines: [{line, packs}] of the original sale. Price and cost are the original ones."""
    if done := _already_done(Kind.SALE_RETURN, request_id):
        return done
    _require_lines(lines)
    sale = _lock_open_document(sale, Kind.SALE)
    party = _lock_party(sale.party) if sale.party else None
    products = _lock_products(item["line"].product_id for item in lines)
    document = _new_document(Kind.SALE_RETURN, user, party=party, source=sale, date=date,
                             notes=notes, request_id=request_id)
    if document.date < sale.date:
        raise BusinessError("تاريخ المرتجع قبل تاريخ البيع.")
    lines_total = sale.total + sale.discount
    for position, item in enumerate(lines):
        source = item["line"]
        if source.document_id != sale.pk:
            raise BusinessError("البند لا يخص هذه الفاتورة.")
        back = _returned(source)
        # A discount on the invoice lowered every line in proportion; so does the return.
        price = (to_mill(source.unit_price * sale.total / lines_total) if sale.discount
                 else source.unit_price)
        line = _add_line(document, position, products[source.product_id], item["packs"],
                         price, source_line=source)
        left = source.quantity - back["quantity"]
        if line.quantity > left:
            raise BusinessError(f"المتبقي القابل للإرجاع من «{source.product}» هو {left}.")
        cost = -source.movements.get(is_reversal=False).value
        value = (cost - back["value"] if line.quantity == left
                 else to_mill(cost * line.quantity / source.quantity))
        _move_in(line, line.quantity, value)

    total = document.lines.aggregate(total=Sum("total"))["total"]
    _set_total(document, total)
    refund = to_mill(refund)
    if not 0 <= refund <= total:
        raise BusinessError("المردود يجب أن يكون بين صفر وقيمة المرتجع.")
    if not party and refund != total:
        raise BusinessError("مرتجع الزبون غير المسجل يُردّ ثمنه كاملاً.")
    if party:
        _charge(document, party, -total)
    if refund:
        _settle(document, Kind.PAYMENT, party, user, refund, account)
    _settle_account(party, document)
    return document


def _returned(source_line):
    totals = StockMovement.objects.filter(
        line__source_line=source_line, document__voided_at=None
    ).aggregate(quantity=Sum("quantity"), value=Sum("value"))
    return {key: value or 0 for key, value in totals.items()}


# --- buying ----------------------------------------------------------------


@transaction.atomic
def purchase(*, user, party, lines, paid=ZERO, account="cash", freight=ZERO,
             freight_account="cash", date=None, notes="", request_id=None):
    """lines: [{product, packs, pack_id?, unit_price}]. Freight, customs and unloading are part of
    what the goods cost: they enter the stock value, not the expenses and not the supplier's debt."""
    if done := _already_done(Kind.PURCHASE, request_id):
        return done
    _require_lines(lines)
    party = _lock_party(party, role="supplier")
    products = _products_for(lines)
    document = _new_document(Kind.PURCHASE, user, party=party, date=date, notes=notes,
                             request_id=request_id)
    freight = to_mill(freight)
    if freight < 0:
        raise BusinessError("مصاريف الشحنة لا تكون سالبة.")
    total = _receive(document, products, lines, freight)
    paid = to_mill(paid)
    if not 0 <= paid <= total:
        raise BusinessError("المدفوع يجب أن يكون بين صفر وقيمة الشراء.")
    if freight:
        child = _new_document(Kind.FREIGHT, user, source=document, date=document.date, total=freight)
        _cash(child, freight_account, -freight)
    _charge(document, party, -total)
    if paid:
        _settle(document, Kind.PAYMENT, party, user, paid, account)
    _settle_account(party, document)
    return document


def _receive(document, products, lines, freight=ZERO):
    """Each line carries its share of the freight, by value (by quantity when all of it came
    free); the last takes what rounding left. A zero price is a gift from the supplier."""
    received = []
    for position, item in enumerate(lines):
        product = products[item["product"].pk]
        price = to_mill(item["unit_price"])
        if price < 0:
            raise BusinessError(f"تكلفة «{product}» لا تكون سالبة.")
        line = _add_line(document, position, product, item["packs"], price,
                         pack_id=item.get("pack_id"))
        received.append(line)
    total = sum(line.total for line in received)
    weight = (lambda line: line.total / total) if total else (
        lambda line: Decimal(line.quantity) / sum(x.quantity for x in received))
    left = freight
    for line in received:
        share = left if line is received[-1] else to_mill(freight * weight(line))
        left -= share
        _move_in(line, line.quantity, line.total + share)
    _set_total(document, total)
    return total


@transaction.atomic
def return_purchase(*, user, source, lines, date=None, notes="", request_id=None):
    """lines: [{line, packs}]. Credited at the purchase price; stock leaves at average cost."""
    if done := _already_done(Kind.PURCHASE_RETURN, request_id):
        return done
    _require_lines(lines)
    source = _lock_open_document(source, Kind.PURCHASE)
    party = _lock_party(source.party)
    products = _lock_products(item["line"].product_id for item in lines)
    document = _new_document(Kind.PURCHASE_RETURN, user, party=party, source=source, date=date,
                             notes=notes, request_id=request_id)
    if document.date < source.date:
        raise BusinessError("تاريخ المرتجع قبل تاريخ الشراء.")
    for position, item in enumerate(lines):
        original = item["line"]
        if original.document_id != source.pk:
            raise BusinessError("البند لا يخص هذا الشراء.")
        left = original.quantity + _returned(original)["quantity"]  # returns are negative
        line = _add_line(document, position, products[original.product_id], item["packs"],
                         current_price(original), source_line=original)
        if line.quantity > left:
            raise BusinessError(f"المتبقي القابل للإرجاع من «{original.product}» هو {left}.")
        _move_out(line, line.quantity)
    total = document.lines.aggregate(total=Sum("total"))["total"]
    _set_total(document, total)
    _charge(document, party, total)
    _settle_account(party, document)
    return document


def current_price(line):
    """What a purchase line costs now: its price, or the latest correction of it."""
    fix = Line.objects.filter(
        source_line=line, document__kind=Kind.PRICE_FIX, document__voided_at=None
    ).order_by("-created_at").first()
    return fix.unit_price if fix else line.unit_price


@transaction.atomic
def fix_purchase_price(*, user, line, unit_price, date=None, notes="", request_id=None):
    """A purchase line was written at the wrong price. The supplier's account takes the whole
    difference. The goods still on hand take their share into stock value; the goods already
    sold take the rest into profit, as a cost they had and nobody counted."""
    if done := _already_done(Kind.PRICE_FIX, request_id):
        return done
    source = _lock_open_document(line.document, Kind.PURCHASE)
    party = _lock_party(source.party)
    product = _lock_products([line.product_id])[line.product_id]
    line = Line.objects.get(pk=line.pk)
    unit_price = to_mill(unit_price)
    if unit_price < 0:
        raise BusinessError("السعر لا يكون سالباً.")
    kept = line.quantity + _returned(line)["quantity"]  # returns are negative
    if kept <= 0:
        raise BusinessError("كل هذه الكمية أُرجعت للمورد.")
    old = current_price(line)
    if unit_price == old:
        raise BusinessError("هذا هو السعر المسجل.")
    packs = kept // line.pack_size
    difference = to_mill((unit_price - old) * packs)
    document = _new_document(Kind.PRICE_FIX, user, party=party, source=source,
                             total=abs(difference), date=date, notes=notes, request_id=request_id)
    if document.date < source.date:
        raise BusinessError("تاريخ التصحيح قبل تاريخ الشراء.")
    fix = Line.objects.create(
        document=document, product=product, source_line=line, position=0,
        pack_name=line.pack_name, pack_size=line.pack_size, packs=packs, quantity=0,
        unit_price=unit_price, total=difference,
    )
    on_hand, value = product.stock()
    here = min(kept, max(on_hand, 0))
    in_stock = difference if here == kept else to_mill(difference * here / kept)
    in_stock = max(in_stock, -value)  # stock is never worth less than nothing
    if in_stock:
        StockMovement.objects.create(document=document, line=fix, product=product, quantity=0,
                                     value=in_stock)
    _charge(document, party, -difference)
    _settle_account(party, document)
    return document


# --- deleting records -------------------------------------------------------


@transaction.atomic
def delete_record(record):
    """Hide a product, customer, supplier, company or viscosity for good. Nothing it touched
    is rewritten: its invoices keep its name, and the books stay as they were."""
    record = type(record).objects.select_for_update().get(pk=record.pk)
    if record.deleted_at:
        return record
    if isinstance(record, Product):
        left, _ = record.stock()
        if left:
            raise BusinessError(f"باقي منه {left} في المخزن. اعمل له جرد للصفر أولاً، ثم احذفه.")
    elif isinstance(record, Party):
        balance = record.balance()
        if balance:
            side = "عليه" if balance > 0 else "له"
            raise BusinessError(f"{side} {abs(balance).normalize():f} د.ل في حسابه. سوِّ الحساب أولاً، ثم احذفه.")
    else:
        field = "brand" if isinstance(record, Brand) else "grade"
        used = Product.objects.filter(**{field: record}, deleted_at=None).count()
        if used:
            raise BusinessError(f"فيها {used} منتج. احذفها أو غيّر شركتها ولزوجتها أولاً.")
    record.deleted_at = timezone.now()
    record.is_active = False
    if isinstance(record, Party):
        record.phone = None  # frees the number for someone new
    record.save()
    return record


# --- money -----------------------------------------------------------------


@transaction.atomic
def pay_or_receive(*, kind, user, party, amount, invoices=(), account="cash", date=None, notes="",
                   request_id=None):
    """invoices: [{document, amount}] this money is for. What is left goes to the oldest open
    invoices, and beyond them stays on the account as an advance."""
    if kind not in (Kind.RECEIPT, Kind.PAYMENT):
        raise ValueError(kind)
    if done := _already_done(kind, request_id):
        return done
    amount = _positive(amount)
    party = _lock_party(party)
    document = _new_document(kind, user, party=party, total=amount, date=date, notes=notes,
                             request_id=request_id)
    sign = 1 if kind == Kind.RECEIPT else -1
    _allocate(document, party, sign, invoices)
    _cash(document, account, sign * amount)
    _charge(document, party, -sign * amount)
    _settle_account(party, document)
    return document


def _allocate(document, party, sign, invoices):
    chosen = [item["document"].pk for item in invoices]
    if len(chosen) != len(set(chosen)):
        raise BusinessError("الفاتورة مكررة في الإيصال.")
    if sum(item["amount"] for item in invoices) > document.total:
        raise BusinessError("مجموع الفواتير أكبر من مبلغ الإيصال.")
    owed = dict(
        PartyEntry.objects.filter(party=party, is_reversal=False, document__voided_at=None)
        .values_list("document_id", "amount")
    )
    for item in invoices:
        target = Document.objects.get(pk=item["document"].pk)
        if target.pk not in owed or owed[target.pk] * sign <= 0:
            raise BusinessError("هذه الفاتورة ليست على هذا الحساب.")
        amount = _positive(item["amount"])
        left = abs(owed[target.pk]) - target.settled
        if amount > left:
            raise BusinessError(f"الباقي من {target.get_kind_display()} {target.number} هو {left:f} فقط.")
        Allocation.objects.create(document=document, target=target, amount=amount)


@transaction.atomic
def transfer(*, user, amount, account, to_account, date=None, notes="", request_id=None):
    """Drawer to bank, card terminal to bank... Our own money changing place."""
    if done := _already_done(Kind.TRANSFER, request_id):
        return done
    amount = _positive(amount)
    if account == to_account:
        raise BusinessError("اختر مكانين مختلفين.")
    document = _new_document(Kind.TRANSFER, user, total=amount, date=date, notes=notes,
                             request_id=request_id)
    _cash(document, account, -amount)
    _cash(document, to_account, amount)
    return document


@transaction.atomic
def close_day(*, user, counted, expected, notes="", request_id=None):
    """Set the drawer to what was counted. The difference goes to profit and loss."""
    if done := _already_done(Kind.CASH_COUNT, request_id):
        return done
    counted = to_mill(counted)
    if counted < 0:
        raise BusinessError("المبلغ لا يكون سالباً.")
    in_drawer = CashEntry.objects.filter(account="cash").aggregate(t=Sum("amount"))["t"] or ZERO
    if in_drawer != expected:
        raise BusinessError("دخل أو خرج مال أثناء العدّ. راجع المبلغ المتوقع وأعد المحاولة.")
    difference = counted - in_drawer
    document = _new_document(Kind.CASH_COUNT, user, total=abs(difference), counted=counted,
                             notes=notes, request_id=request_id)
    if difference:
        _cash(document, "cash", difference)
    return document


@transaction.atomic
def move_cash(*, kind, user, amount, account="cash", category="", date=None, notes="",
              request_id=None):
    """Business expense, owner's personal drawing, or money the owner puts in."""
    if kind not in (Kind.EXPENSE, Kind.DRAWING, Kind.CAPITAL):
        raise ValueError(kind)
    if done := _already_done(kind, request_id):
        return done
    amount = _positive(amount)
    category = category.strip()
    if kind == Kind.EXPENSE and not category:
        raise BusinessError("اكتب نوع المصروف.")
    document = _new_document(kind, user, total=amount, category=category, date=date, notes=notes,
                             request_id=request_id)
    _cash(document, account, amount if kind == Kind.CAPITAL else -amount)
    return document


# --- starting point and corrections ----------------------------------------


@transaction.atomic
def open_balance(*, user, party, amount, date=None, notes="", request_id=None):
    """Positive: they owed us before the system. Negative: we owed them."""
    if done := _already_done(Kind.OPENING_BALANCE, request_id):
        return done
    amount = to_mill(amount)
    if not amount:
        raise BusinessError("الرصيد الافتتاحي لا يكون صفراً.")
    party = _lock_party(party)
    if party.documents.filter(kind=Kind.OPENING_BALANCE, voided_at=None).exists():
        raise BusinessError(f"لـ«{party}» رصيد افتتاحي مسجل. ألغِه أولاً.")
    document = _new_document(Kind.OPENING_BALANCE, user, party=party, total=amount, date=date,
                             notes=notes, request_id=request_id)
    _charge(document, party, amount)
    _settle_account(party, document)
    return document


@transaction.atomic
def open_stock(*, user, lines, date=None, notes="", request_id=None):
    if done := _already_done(Kind.OPENING_STOCK, request_id):
        return done
    _require_lines(lines)
    products = _products_for(lines)
    document = _new_document(Kind.OPENING_STOCK, user, date=date, notes=notes,
                             request_id=request_id)
    _receive(document, products, lines)
    return document


@transaction.atomic
def adjust_stock(*, user, product, counted, reason, date=None, request_id=None):
    """Set stock to what was physically counted. The difference goes to profit and loss."""
    if done := _already_done(Kind.ADJUSTMENT, request_id):
        return done
    if not reason.strip():
        raise BusinessError("اكتب سبب التسوية.")
    if counted < 0:
        raise BusinessError("العدد لا يكون سالباً.")
    product = _lock_products([product.pk])[product.pk]
    on_hand, value = product.stock()
    difference = counted - on_hand
    if not difference:
        raise BusinessError("العدد مطابق للمخزون، لا حاجة للتسوية.")
    if difference > 0 and not on_hand:
        raise BusinessError("لا تكلفة معروفة لهذا المنتج. سجّله كشراء أو مخزون افتتاحي.")
    document = _new_document(Kind.ADJUSTMENT, user, notes=reason.strip(), date=date,
                             request_id=request_id)
    line = Line.objects.create(
        document=document, product=product, position=0, pack_name=product.unit,
        packs=difference, quantity=difference, unit_price=0, total=0,
    )
    if difference > 0:
        _move_in(line, difference, to_mill(value * difference / on_hand))
    else:
        _move_out(line, -difference)
    return document


# --- voiding ---------------------------------------------------------------


def _lock_open_document(document, kind=None):
    document = Document.objects.select_for_update().get(pk=document.pk)
    if kind and document.kind != kind:
        raise BusinessError("نوع المستند غير صحيح.")
    if document.voided_at:
        raise BusinessError("هذا المستند محذوف.")
    return document


@transaction.atomic
def void(*, user, document, reason):
    """Cancel by writing opposite entries. The document and its number stay."""
    reason = reason.strip() or "حُذفت"
    document = _lock_open_document(document)
    _refuse_closed(document.date)
    _refuse_void_of_settlement(document)
    children = list(document.children.filter(voided_at=None))
    if any(child.kind in (Kind.SALE_RETURN, Kind.PURCHASE_RETURN) for child in children):
        raise BusinessError("احذف المرتجعات المرتبطة أولاً.")
    party = None
    if document.party_id:
        party = Party.objects.select_for_update().get(pk=document.party_id)
    _lock_products(document.lines.values_list("product_id", flat=True))
    for target in [document, *children]:
        _reverse(target, user, reason)
    _settle_account(party, document)
    return document


def _refuse_void_of_settlement(document):
    if document.kind == Kind.FREIGHT:
        raise BusinessError("هذه المصاريف دخلت في تكلفة البضاعة؛ احذف فاتورة الشراء نفسها.")
    _refuse_void_of_walk_in(document)


def _refuse_void_of_walk_in(document):
    """A walk-in sale has no account to carry the debt its payment leaves behind."""
    if document.source_id and not document.party_id and document.kind in (
        Kind.RECEIPT, Kind.PAYMENT
    ):
        raise BusinessError("هذه دفعة زبون غير مسجل؛ احذف الفاتورة نفسها.")


def _reverse(document, user, reason):
    for move in document.stockmovement_set.all():
        if move.quantity > 0:
            _refuse_if_used_since(move)
    # Read before writing so the reversals themselves are not reversed.
    for move in list(document.stockmovement_set.all()):
        StockMovement.objects.create(
            document=document, line=move.line, product=move.product, quantity=-move.quantity,
            value=-move.value, is_reversal=True,
        )
    for entry in list(document.partyentry_set.all()):
        PartyEntry.objects.create(document=document, party=entry.party, amount=-entry.amount,
                                  is_reversal=True)
    for entry in list(document.cashentry_set.all()):
        CashEntry.objects.create(document=document, account=entry.account, amount=-entry.amount,
                                 is_reversal=True)
    document.voided_at = timezone.now()
    document.voided_by = user
    document.void_reason = reason
    document.save(update_fields=["voided_at", "voided_by", "void_reason"])


def _refuse_if_used_since(move):
    """Goods that came in have been averaged into later movements; pulling them out would
    falsify the cost of everything after."""
    later = StockMovement.objects.filter(
        product=move.product, id__gt=move.id, document__voided_at=None
    ).exclude(document=move.document)
    if later.exists():
        raise BusinessError(
            f"«{move.product}» عليه حركات بعد هذا المستند. استعمل المرتجع أو تسوية الجرد."
        )


# --- closing a month -------------------------------------------------------


def close_books(*, user, through):
    """Profit up to `through` can no longer change. None opens everything again."""
    if through and through >= timezone.localdate():
        raise BusinessError("أقفل حتى يوم مضى، لا اليوم.")
    return Closing.objects.create(through=through, created_by=user)
