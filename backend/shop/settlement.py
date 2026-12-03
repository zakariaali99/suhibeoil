"""Which payment covered which invoice.

An account is a list of debits (they owe us) and credits. Explicit links are honoured first: the
money taken with a sale, the return of a sale, the invoice a receipt was written for. Whatever is
left is matched oldest first, so what stays open always adds up to the account's balance.

Nothing here is a source of truth: Document.settled is recomputed from the entries whenever they
change, so a void reopens invoices by itself.
"""

from collections import defaultdict
from decimal import Decimal

from .models import Allocation, Document, PartyEntry

ZERO = Decimal("0")


def matches(party):
    """(amounts by document, [(debit document, credit document, amount)])"""
    entries = (
        PartyEntry.objects.filter(party=party, document__voided_at=None)
        .select_related("document").order_by("document__date", "id")
    )
    amounts, sources = {}, {}
    for entry in entries:
        amounts[entry.document_id] = amounts.get(entry.document_id, ZERO) + entry.amount
        sources[entry.document_id] = entry.document.source_id
    left = {pk: abs(amount) for pk, amount in amounts.items()}
    found = defaultdict(lambda: ZERO)

    def match(a, b, limit=None):
        if a not in left or b not in left or (amounts[a] > 0) == (amounts[b] > 0):
            return
        part = min(left[a], left[b]) if limit is None else min(left[a], left[b], limit)
        if part > 0:
            left[a] -= part
            left[b] -= part
            found[(a, b) if amounts[a] > 0 else (b, a)] += part

    # The refund of a return belongs to the return before the return lowers its invoice.
    children = [pk for pk, source in sources.items() if source]
    for pk in sorted(children, key=lambda pk: sources.get(sources[pk]) is None):
        match(pk, sources[pk])
    for link in Allocation.objects.filter(document__in=list(amounts)).order_by("id"):
        match(link.document_id, link.target_id, link.amount)
    debits = [pk for pk in amounts if amounts[pk] > 0 and left[pk] > 0]
    credits = [pk for pk in amounts if amounts[pk] < 0 and left[pk] > 0]
    i = j = 0
    while i < len(debits) and j < len(credits):
        match(debits[i], credits[j])
        i += left[debits[i]] == 0
        j += j < len(credits) and left[credits[j]] == 0
    return amounts, [(debit, credit, part) for (debit, credit), part in found.items()]


def refresh(party):
    """Call after writing entries, while the party is locked."""
    amounts, pairs = matches(party)
    settled = {pk: ZERO for pk in amounts}
    for debit, credit, part in pairs:
        settled[debit] += part
        settled[credit] += part
    changed = []
    for document in Document.objects.filter(party=party).only("id", "settled"):
        new = settled.get(document.pk, ZERO)
        if document.settled != new:
            document.settled = new
            changed.append(document)
    Document.objects.bulk_update(changed, ["settled"])


def of(document):
    """The other side of this document: what paid it, or what it paid."""
    if not document.party_id or document.voided_at:
        return []
    _, pairs = matches(document.party)
    parts = {credit if debit == document.pk else debit: part
             for debit, credit, part in pairs if document.pk in (debit, credit)}
    others = Document.objects.filter(pk__in=parts).select_related("created_by").order_by("date", "created_at")
    return [(other, parts[other.pk]) for other in others]
