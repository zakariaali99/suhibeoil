"""One definition of each number, used everywhere."""

from collections import defaultdict
from decimal import Decimal

from django.db.models import Q
from django.utils import timezone

from .models import CashEntry, Document, Line, Party, PartyEntry, StockMovement
from .sums import Sum

Kind = Document.Kind
ZERO = Decimal("0")


def _between(prefix, start, end):
    condition = Q()
    if start:
        condition &= Q(**{f"{prefix}date__gte": start})
    if end:
        condition &= Q(**{f"{prefix}date__lte": end})
    return condition


def profit(start=None, end=None):
    """Sales - cost of what was sold - business expenses +/- stock differences.

    Purchases are not a cost until sold, drawings are not an expense, and whether the
    customer has paid yet makes no difference.
    """
    documents = Document.objects.filter(_between("", start, end), voided_at=None)
    moves = StockMovement.objects.filter(
        _between("document__", start, end), document__voided_at=None
    )

    def total(kind):
        return documents.filter(kind=kind).aggregate(t=Sum("total"))["t"] or ZERO

    def stock_value(*kinds):
        return moves.filter(document__kind__in=kinds).aggregate(t=Sum("value"))["t"] or ZERO

    sales = total(Kind.SALE) - total(Kind.SALE_RETURN)
    cost = -stock_value(Kind.SALE, Kind.SALE_RETURN)
    # A corrected purchase price: what the supplier is owed changed by more than the stock
    # still on hand did; the rest was the cost of goods already sold.
    price_fixes = PartyEntry.objects.filter(
        _between("document__", start, end), document__voided_at=None,
        document__kind=Kind.PRICE_FIX,
    ).aggregate(t=Sum("amount"))["t"] or ZERO
    differences = (
        stock_value(Kind.ADJUSTMENT)
        + total(Kind.PURCHASE_RETURN)
        + stock_value(Kind.PURCHASE_RETURN)
        + stock_value(Kind.PRICE_FIX)
        + price_fixes
    )
    expenses = total(Kind.EXPENSE)
    cash = CashEntry.objects.filter(
        _between("document__", start, end), document__voided_at=None
    ).order_by()

    def money(condition):
        return cash.filter(condition).aggregate(t=Sum("amount"))["t"] or ZERO

    # Money in from customers, less what was handed back for returns. Not the same as sales:
    # an invoice is a sale the day it is written and money the day it is paid.
    from_customers = Q(document__kind=Kind.RECEIPT) | Q(document__source__kind=Kind.SALE_RETURN)
    collected = dict(cash.filter(from_customers).values_list("account").annotate(Sum("amount")))
    to_suppliers = -money(Q(document__kind=Kind.PAYMENT) & ~from_customers)
    drawer = money(Q(document__kind=Kind.CASH_COUNT))
    return {
        "sales": sales,
        "cost": cost,
        "gross_profit": sales - cost,
        "stock_differences": differences,
        "expenses": expenses,
        "cash_differences": drawer,
        "net_profit": sales - cost + differences + drawer - expenses,
        "collected": sum(collected.values(), ZERO),
        "collected_by": {account: collected.get(account, ZERO) for account in CashEntry.Account.values},
        "paid_to_suppliers": to_suppliers,
        "expenses_by": list(
            documents.filter(kind=Kind.EXPENSE).order_by().values("category")
            .annotate(total=Sum("total")).order_by("-total")
        ),
        "drawings": total(Kind.DRAWING),
    }


def best(start=None, end=None, by="product"):
    """What was sold and what it earned, less returns, by product or by brand."""
    rows = defaultdict(lambda: {"name": "", "quantity": 0, "sales": ZERO, "cost": ZERO})
    lines = Line.objects.filter(
        _between("document__", start, end), document__voided_at=None,
        document__kind__in=(Kind.SALE, Kind.SALE_RETURN),
    ).select_related("product__brand", "product__grade", "document")
    costs = dict(
        StockMovement.objects.filter(line__in=lines, is_reversal=False).order_by()
        .values_list("line").annotate(Sum("value"))
    )
    for line in lines:
        product, sign = line.product, 1 if line.document.kind == Kind.SALE else -1
        key = product.pk if by == "product" else product.brand_id
        row = rows[key]
        row["name"] = str(product) if by == "product" else str(product.brand or "بلا شركة")
        row["quantity"] += sign * line.quantity
        row["sales"] += sign * line.total
        row["cost"] -= costs.get(line.pk, ZERO)
    for row in rows.values():
        row["profit"] = row["sales"] - row.pop("cost")
    return sorted(rows.values(), key=lambda row: -row["sales"])


def _open(**filters):
    """[(document, what is left)]: positive left is owed to us, negative is owed by us."""
    entries = PartyEntry.objects.filter(
        document__voided_at=None, is_reversal=False, **filters
    ).select_related("document", "party").order_by("document__date", "id")
    for entry in entries:
        left = abs(entry.amount) - entry.document.settled
        if left > 0:
            yield entry, left if entry.amount > 0 else -left


def open_documents(party):
    return [
        {"id": entry.document_id, "kind": entry.document.kind,
         "kind_name": entry.document.get_kind_display(), "number": entry.document.number,
         "date": entry.document.date, "total": abs(entry.amount), "remaining": left}
        for entry, left in _open(party=party)
    ]


def ageing(side="us"):
    """Every open debt by how old it is. Adds up to owed_to_us (or we_owe) exactly."""
    sign, today = (1 if side == "us" else -1), timezone.localdate()
    rows = {}
    for entry, left in _open():
        if left * sign <= 0:
            continue
        row = rows.setdefault(entry.party_id, {
            "party": entry.party_id, "name": entry.party.name, "phone": entry.party.phone,
            "oldest": entry.document.date, "total": ZERO, "buckets": [ZERO] * 4})
        days = (today - entry.document.date).days
        row["buckets"][0 if days <= 30 else 1 if days <= 60 else 2 if days <= 90 else 3] += abs(left)
        row["total"] += abs(left)
    return sorted(rows.values(), key=lambda row: row["oldest"])


def position():
    """What we have, what we are owed, and what we owe, right now."""
    balances = Party.objects.annotate(total=Sum("entries__amount"))
    cash = dict(CashEntry.objects.order_by().values_list("account").annotate(Sum("amount")))
    return {
        "owed_to_us": balances.filter(total__gt=0).aggregate(t=Sum("total"))["t"] or ZERO,
        "we_owe": -(balances.filter(total__lt=0).aggregate(t=Sum("total"))["t"] or ZERO),
        "stock_value": StockMovement.objects.aggregate(t=Sum("value"))["t"] or ZERO,
        "cash": {account: cash.get(account, ZERO) for account in CashEntry.Account.values},
    }


def statement(party):
    balance = ZERO
    rows = []
    for entry in party.entries.select_related("document"):
        balance += entry.amount
        rows.append(
            {
                "document": entry.document_id,
                "kind": entry.document.kind,
                "number": entry.document.number,
                "date": entry.document.date,
                "note": entry.document.notes,
                "source": entry.document.source_id,
                "voided": entry.document.voided_at is not None,
                "remaining": abs(entry.document.total) - entry.document.settled,
                "amount": entry.amount,
                "is_reversal": entry.is_reversal,
                "balance": balance,
            }
        )
    return rows
