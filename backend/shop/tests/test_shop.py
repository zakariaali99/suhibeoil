"""Each test guards a rule; names ending in _legacy were real bugs in the old system."""

import io
import sqlite3
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import timedelta
from decimal import Decimal as D
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import skipUnless

from django.core.cache import cache
from django.core.management import call_command
from django.db import connection
from django.test import TestCase, TransactionTestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework.test import APIClient

from shop import reports, services as sv
from shop.models import Document, Party, PartyEntry, Product, StockMovement, User
from shop.services import BusinessError, Kind


class Base(TestCase):
    def setUp(self):
        cache.clear()
        self.owner = User.objects.create_user("owner", password="x", role="owner")
        self.seller = User.objects.create_user("seller", password="x")
        self.ali = Party.objects.create(name="محمد علي", phone="0912345678")
        self.supplier = Party.objects.create(name="شركة الزيوت", is_supplier=True, is_customer=False)
        self.oil = Product.objects.create(
            name="زيت 5W-30", retail_price=150, wholesale_price=130)

    def stock_up(self, qty=10, cost=100, **kw):
        return sv.purchase(user=self.owner, party=self.supplier,
                           lines=[dict(product=self.oil, packs=qty, unit_price=D(cost))], **kw)

    def sell(self, qty=1, user=None, price=None, **kw):
        item = dict(product=self.oil, packs=qty)
        if price is not None:
            item["unit_price"] = D(price)
        return sv.sell(user=user or self.owner, lines=[item], **kw)

    def void(self, document):
        return sv.void(user=self.owner, document=document, reason="خطأ")

    def snapshot(self):
        return (self.oil.stock(), self.ali.balance(), self.supplier.balance(),
                reports.position(), reports.profit())


class ProfitTests(Base):
    def test_buy_1000_sell_1500_is_500_profit_legacy(self):
        self.stock_up(10, 100)
        self.sell(10, paid=1500)
        self.assertEqual(reports.profit()["net_profit"], 500)

    def test_credit_sale_counts_immediately_legacy(self):
        self.stock_up()
        self.sell(10, party=self.ali)
        self.assertEqual(reports.profit()["sales"], 1500)

    def test_buying_is_not_a_cost(self):
        self.stock_up()
        self.assertEqual(reports.profit()["net_profit"], 0)

    def test_rent_is_an_expense_and_drawing_is_not_legacy(self):
        sv.move_cash(kind=Kind.EXPENSE, user=self.owner, amount=300, category="إيجار")
        sv.move_cash(kind=Kind.DRAWING, user=self.owner, amount=200)
        result = reports.profit()
        self.assertEqual((result["net_profit"], result["drawings"]), (-300, 200))
        self.assertEqual(reports.position()["cash"]["cash"], -500)

    def test_average_cost_never_leaks_dirhams(self):
        self.stock_up(3, 10)
        self.stock_up(4, 11)
        for _ in range(7):
            self.sell(1, paid=150)
        self.assertEqual(self.oil.stock(), (0, 0))
        self.assertEqual(reports.profit()["cost"], 74)


class SaleTests(Base):
    def test_not_enough_stock_writes_nothing_legacy(self):
        self.stock_up(5)
        other = Product.objects.create(name="آخر", retail_price=10)
        before, count = self.snapshot(), Document.objects.count()
        with self.assertRaises(BusinessError):
            sv.sell(user=self.owner, party=self.ali, lines=[
                dict(product=self.oil, packs=2), dict(product=other, packs=1)])
        self.assertEqual((self.snapshot(), Document.objects.count()), (before, count))

    def test_same_product_twice_cannot_oversell(self):
        self.stock_up(5)
        with self.assertRaises(BusinessError):
            sv.sell(user=self.owner, party=self.ali, lines=[dict(product=self.oil, packs=3)] * 2)

    def test_missing_tier_price_refused_legacy(self):
        self.stock_up()
        with self.assertRaises(BusinessError):
            self.sell(1, party=self.ali, tier="bulk")

    def test_party_tier_is_default(self):
        self.stock_up()
        self.ali.tier = "wholesale"
        self.ali.save()
        self.assertEqual(self.sell(2, party=self.ali).total, 260)

    def test_carton(self):
        self.stock_up(24)
        carton = self.oil.packs.create(name="كرتونة", size=12)
        sale = sv.sell(user=self.owner, party=self.ali,
                       lines=[dict(product=self.oil, packs=1, pack_id=carton.pk)])
        self.assertEqual((sale.total, self.oil.stock()[0]), (1800, 12))

    def test_other_products_pack_refused(self):
        self.stock_up(24)
        other = Product.objects.create(name="آخر").packs.create(name="كرتونة", size=12)
        with self.assertRaises(BusinessError):
            sv.sell(user=self.owner, party=self.ali,
                    lines=[dict(product=self.oil, packs=1, pack_id=other.pk)])

    def test_debt_needs_a_registered_customer(self):
        self.stock_up()
        with self.assertRaises(BusinessError):
            self.sell(1, paid=100)

    def test_seller_cannot_change_price(self):
        self.stock_up()
        with self.assertRaises(BusinessError):
            self.sell(1, user=self.seller, price=1, paid=1)
        self.assertEqual(self.sell(1, price="140.75", paid="140.75").total, D("140.75"))

    def test_credit_limit_stops_seller_not_owner(self):
        self.stock_up()
        self.ali.credit_limit = 200
        self.ali.save()
        with self.assertRaises(BusinessError):
            self.sell(2, user=self.seller, party=self.ali)
        self.sell(2, party=self.ali)

    def test_double_submit_sells_once(self):
        self.stock_up()
        key = uuid.uuid4()
        first = self.sell(1, party=self.ali, request_id=key)
        self.assertEqual(self.sell(1, party=self.ali, request_id=key), first)
        self.assertEqual(self.oil.stock()[0], 9)

    def test_price_changed_behind_the_buyer_refused(self):
        self.stock_up()
        with self.assertRaises(BusinessError):
            self.sell(1, paid=140, expected_total=D(140))
        self.sell(1, paid=150, expected_total=D(150))

    def test_future_date_refused(self):
        self.stock_up()
        with self.assertRaises(BusinessError):
            self.sell(1, party=self.ali, date=timezone.localdate() + timedelta(days=1))

    def test_supplier_is_not_a_customer(self):
        self.stock_up()
        with self.assertRaises(BusinessError):
            self.sell(1, party=self.supplier)


class VoidTests(Base):
    def test_void_restores_everything_once_legacy(self):
        self.stock_up()
        before = self.snapshot()
        sale = self.sell(3, party=self.ali, paid=100)
        self.void(sale)
        self.assertEqual(self.snapshot(), before)
        with self.assertRaises(BusinessError):
            self.void(sale)
        self.assertEqual(self.snapshot(), before)

    def test_void_walk_in_sale_gives_money_back(self):
        self.stock_up()
        before = self.snapshot()
        sale = self.sell(1, paid=150)
        with self.assertRaises(BusinessError):
            self.void(sale.children.get())
        self.void(sale)
        self.assertEqual(self.snapshot(), before)

    def test_purchase_can_be_corrected_legacy(self):
        before = self.snapshot()
        self.void(self.stock_up(paid=500))
        self.assertEqual(self.snapshot(), before)

    def test_purchase_sold_from_cannot_be_voided(self):
        bought = self.stock_up()
        sale = self.sell(1, paid=150)
        with self.assertRaises(BusinessError):
            self.void(bought)
        self.void(sale)
        self.void(bought)
        self.assertEqual(self.oil.stock(), (0, 0))

    def test_settled_sale_keeps_number(self):
        self.stock_up()
        first = self.sell(1, paid=150)
        self.void(first)
        self.assertEqual(self.sell(1, paid=150).number, first.number + 1)

    def test_entries_are_frozen(self):
        self.stock_up()
        for model in (StockMovement, PartyEntry):
            entry = model.objects.first()
            self.assertRaises(TypeError, entry.save)
            self.assertRaises(TypeError, entry.delete)


class ReturnTests(Base):
    def test_partial_returns_bring_back_exact_cost(self):
        self.stock_up(3, "33.333")
        sale = self.sell(3, party=self.ali)
        line = sale.lines.get()
        for _ in range(3):
            sv.return_sale(user=self.owner, sale=sale, lines=[dict(line=line, packs=1)])
        self.assertEqual(self.oil.stock(), (3, D("99.999")))
        self.assertEqual((self.ali.balance(), reports.profit()["net_profit"]), (0, 0))
        with self.assertRaises(BusinessError):
            sv.return_sale(user=self.owner, sale=sale, lines=[dict(line=line, packs=1)])
        with self.assertRaises(BusinessError):
            self.void(sale)

    def test_walk_in_return_refunds_cash(self):
        self.stock_up()
        sale = self.sell(2, paid=300)
        lines = [dict(line=sale.lines.get(), packs=1)]
        with self.assertRaises(BusinessError):
            sv.return_sale(user=self.owner, sale=sale, lines=lines)
        sv.return_sale(user=self.owner, sale=sale, lines=lines, refund=150)
        self.assertEqual(reports.position()["cash"]["cash"], 150)

    def test_line_of_another_sale_refused(self):
        self.stock_up()
        one, two = self.sell(1, paid=150), self.sell(1, paid=150)
        with self.assertRaises(BusinessError):
            sv.return_sale(user=self.owner, sale=one, refund=150,
                           lines=[dict(line=two.lines.get(), packs=1)])

    def test_purchase_return(self):
        bought = self.stock_up(10, 100)
        self.stock_up(10, 120)
        line = bought.lines.get()
        sv.return_purchase(user=self.owner, source=bought, lines=[dict(line=line, packs=4)])
        self.assertEqual(self.supplier.balance(), -1800)
        self.assertEqual(self.oil.stock(), (16, 1760))
        self.assertEqual(reports.profit()["net_profit"], -40)  # left at 110, credited at 100
        with self.assertRaises(BusinessError):
            sv.return_purchase(user=self.owner, source=bought, lines=[dict(line=line, packs=7)])


class AccountTests(Base):
    def test_same_name_spelled_differently_is_one_customer_legacy(self):
        client = APIClient()
        client.force_authenticate(self.seller)
        for name in ("محمد  على", "مُحمد علي"):
            self.assertEqual(client.post("/api/parties/", {"name": name}).status_code, 400)

    def test_receipt_on_account_and_advance(self):
        self.stock_up()
        self.sell(1, party=self.ali)
        sv.pay_or_receive(kind=Kind.RECEIPT, user=self.seller, party=self.ali, amount=200)
        self.assertEqual(self.ali.balance(), -50)

    def test_negative_payment_refused_legacy(self):
        for amount in (-500, 0):
            with self.assertRaises(BusinessError):
                sv.pay_or_receive(kind=Kind.PAYMENT, user=self.owner, party=self.supplier,
                                  amount=amount)

    def test_one_person_both_ways_nets_off(self):
        self.stock_up(10, 100)
        self.supplier.is_customer = True
        self.supplier.save()
        self.sell(2, party=self.supplier)
        self.assertEqual(self.supplier.balance(), -700)
        self.assertEqual(reports.position()["we_owe"], 700)

    def test_opening_balance_once(self):
        sv.open_balance(user=self.owner, party=self.ali, amount=75)
        with self.assertRaises(BusinessError):
            sv.open_balance(user=self.owner, party=self.ali, amount=75)
        self.assertEqual(self.ali.balance(), 75)

    def test_statement_ends_at_balance(self):
        self.stock_up()
        self.void(self.sell(1, party=self.ali))
        self.sell(2, party=self.ali, paid=100)
        self.assertEqual(reports.statement(self.ali)[-1]["balance"], self.ali.balance())


class StockTests(Base):
    def test_count_difference_hits_profit(self):
        self.stock_up(10, 100)
        sv.adjust_stock(user=self.owner, product=self.oil, counted=8, reason="كسر")
        self.assertEqual((self.oil.stock(), reports.profit()["net_profit"]), ((8, 800), -200))
        sv.adjust_stock(user=self.owner, product=self.oil, counted=10, reason="وجدناها")
        self.assertEqual((self.oil.stock(), reports.profit()["net_profit"]), ((10, 1000), 0))

    def test_opening_stock_is_not_profit(self):
        sv.open_stock(user=self.owner,
                      lines=[dict(product=self.oil, packs=5, unit_price=D(90))])
        self.assertEqual((self.oil.stock(), reports.profit()["net_profit"]), ((5, 450), 0))

    def test_negative_purchase_refused_legacy(self):
        with self.assertRaises(BusinessError):
            self.stock_up(-8)
        self.assertFalse(Document.objects.exists())

    def test_books_balance_after_a_busy_day(self):
        sv.move_cash(kind=Kind.CAPITAL, user=self.owner, amount=5000)
        sv.open_balance(user=self.owner, party=self.ali, amount=40)
        self.stock_up(10, "99.999", paid=300)
        sale = self.sell(4, party=self.ali, paid=50)
        self.void(self.sell(1, paid=150))
        sv.return_sale(user=self.owner, sale=sale, lines=[dict(line=sale.lines.get(), packs=1)])
        sv.adjust_stock(user=self.owner, product=self.oil, counted=6, reason="جرد")
        sv.move_cash(kind=Kind.EXPENSE, user=self.owner, amount=70, category="نقل")
        sv.move_cash(kind=Kind.DRAWING, user=self.owner, amount=30)
        p = reports.position()
        worth = sum(p["cash"].values()) + p["stock_value"] + p["owed_to_us"] - p["we_owe"]
        self.assertEqual(worth, 5000 + 40 + reports.profit()["net_profit"] - 30)


class ApiTests(Base):
    def setUp(self):
        super().setUp()
        self.stock_up()
        self.api = APIClient()

    def post(self, user, path, **data):
        self.api.force_authenticate(user)
        data.setdefault("request_id", str(uuid.uuid4()))
        return self.api.post(f"/api/{path}/", data, format="json")

    def test_seller_is_limited_legacy(self):
        sale = self.sell(1, paid=150)
        bought = Document.objects.get(kind=Kind.PURCHASE)
        for path in ("purchases", "expenses", "payments", "drawings", "adjustments",
                     "sale-returns", "opening-stock", "products", "users",
                     f"documents/{sale.pk}/void"):
            self.assertEqual(self.post(self.seller, path).status_code, 403, path)
        for path in ("reports/profit", "reports/position", "users"):
            self.assertEqual(self.api.get(f"/api/{path}/").status_code, 403, path)
        self.assertEqual(self.api.get(f"/api/documents/{bought.pk}/").status_code, 404)
        self.assertEqual(self.api.get(f"/api/parties/{self.supplier.pk}/").status_code, 404)
        self.assertNotIn("stock_value", self.api.get("/api/products/").data[0])
        self.assertEqual(
            self.api.patch(f"/api/parties/{self.ali.pk}/", {"credit_limit": 9}).status_code, 403)

    def test_seller_can_sell_and_receive(self):
        item = {"product": str(self.oil.pk), "packs": 2}
        response = self.post(self.seller, "sales", party=str(self.ali.pk), lines=[item])
        self.assertEqual((response.status_code, response.data["total"]), (201, "300.000"))
        response = self.post(self.seller, "receipts", party=str(self.ali.pk), amount="100.5")
        self.assertEqual(response.status_code, 201)
        self.assertEqual(self.ali.balance(), D("199.5"))

    def test_bad_input_is_400_never_500_legacy(self):
        item = {"product": str(self.oil.pk), "packs": "abc"}
        for path, data in [
            ("sales", {"lines": [item]}), ("sales", {"lines": []}), ("sales", {}),
            ("sales", {"lines": [{**item, "packs": 99}], "paid": 1}),
            ("receipts", {"party": "x", "amount": "abc"}),
            ("expenses", {"amount": "NaN"}), ("products", {"name": "", "retail_price": "abc"}),
            ("products", {"name": "س", "retail_price": "-1"}),
            ("sales", {"lines": [{"product": str(self.oil.pk), "packs": 1}], "request_id": "x"}),
        ]:
            self.assertEqual(self.post(self.owner, path, **data).status_code, 400, (path, data))
        for path in ("reports/profit/?start=zz", "documents/?start=zz", "documents/?party=1"):
            self.assertEqual(self.api.get(f"/api/{path}").status_code, 400, path)

    def test_stock_cannot_be_typed_over_legacy(self):
        self.api.force_authenticate(self.owner)
        self.api.patch(f"/api/products/{self.oil.pk}/", {"stock": 999}, format="json")
        self.assertEqual(self.oil.stock()[0], 10)

    def test_entries_are_never_erased(self):
        """Documents and users have no delete; a product still in stock is refused."""
        self.api.force_authenticate(self.owner)
        for path in (f"documents/{Document.objects.first().pk}", f"users/{self.seller.pk}"):
            self.assertEqual(self.api.delete(f"/api/{path}/").status_code, 405, path)
        self.assertEqual(self.api.delete(f"/api/products/{self.oil.pk}/").status_code, 400)
        self.assertEqual(self.oil.stock()[0], 10)

    def test_last_owner_stays(self):
        self.api.force_authenticate(self.owner)
        response = self.api.patch(f"/api/users/{self.owner.pk}/", {"role": "seller"})
        self.assertEqual(response.status_code, 400)

    def test_freight_is_part_of_cost_not_of_the_supplier_debt(self):
        other = Product.objects.create(name="فلتر")
        bought = sv.purchase(
            user=self.owner, party=self.supplier, freight=D(100), freight_account="bank",
            lines=[dict(product=self.oil, packs=10, unit_price=D(200)),
                   dict(product=other, packs=3, unit_price=D("333.333"))])
        values = [p.stock()[1] for p in (self.oil, other)]
        self.assertEqual(sum(values), D("2999.999") + 100 + 1000)  # 1000: the stock of setUp
        self.assertEqual(reports.profit()["expenses"], 0)
        self.assertEqual(reports.position()["cash"]["bank"], -100)
        self.assertEqual(self.supplier.balance(), -D("2999.999") - 1000)
        self.api.force_authenticate(self.owner)
        data = self.api.get(f"/api/documents/{bought.pk}/").json()
        self.assertEqual(data["freight"], "100.000")
        with self.assertRaises(BusinessError):
            self.void(bought.children.get())
        self.void(bought)
        self.assertEqual(reports.position()["cash"]["bank"], 0)
        self.assertEqual(other.stock(), (0, 0))

    def test_changing_my_password_keeps_me_and_signs_out_the_rest(self):
        here, there = APIClient(), APIClient()
        for client in (here, there):
            client.post("/api/login/", {"username": "seller", "password": "x"})
        new = "oil-drum-7781"
        self.assertEqual(here.post("/api/me/password/", {"old": "no", "new": new}).status_code, 400)
        self.assertEqual(here.post("/api/me/password/", {"old": "x", "new": ""}).status_code, 400)
        self.assertEqual(here.post("/api/me/password/", {"old": "x", "new": new}).status_code, 200)
        self.assertEqual(here.get("/api/me/").status_code, 200)
        self.assertEqual(there.get("/api/me/").status_code, 403)

    def test_one_letter_password_is_allowed_and_works(self):
        self.api.force_authenticate(self.owner)
        made = self.api.post("/api/users/", {"username": "new", "password": "1", "role": "seller"}, format="json")
        self.assertEqual(made.status_code, 201, made.data)
        self.assertEqual(APIClient().post("/api/login/", {"username": "new", "password": "1"}).status_code, 200)

    def test_password_guessing_stops_even_from_many_addresses(self):
        codes = [APIClient().post("/api/login/", {"username": "owner", "password": "no"},
                                  REMOTE_ADDR=f"10.0.0.{n}").status_code for n in range(31)]
        self.assertEqual((codes[29], codes[30]), (400, 429))

    def test_stopped_staff_are_out_at_once(self):
        client = APIClient()
        client.post("/api/login/", {"username": "seller", "password": "x"})
        User.objects.filter(pk=self.seller.pk).update(is_active=False)
        self.assertEqual(client.get("/api/products/").status_code, 403)

    def test_every_address_needs_a_login_and_is_private(self):
        """The site is for the owner and staff only: a new public view must fail here."""
        from django.urls import get_resolver

        def views(patterns):
            for p in patterns:
                if hasattr(p, "url_patterns"):
                    yield from views(p.url_patterns)
                else:
                    yield p.callback.cls
        open_views = {v.__name__ for v in views(get_resolver().url_patterns)
                      if v.permission_classes == [] or any(p.__name__ == "AllowAny" for p in v.permission_classes)}
        self.assertEqual(open_views, {"Login"})
        response = APIClient().get("/api/products/")
        self.assertEqual(response["Cache-Control"], "no-store")
        self.assertIn("noindex", response["X-Robots-Tag"])

    def test_login_needs_csrf_and_works(self):
        client = APIClient(enforce_csrf_checks=True)
        body = {"username": "owner", "password": "x"}
        self.assertEqual(client.post("/api/login/", body).status_code, 403)
        token = client.get("/api/login/").data["csrf"]
        self.assertEqual(client.post("/api/login/", body, HTTP_X_CSRFTOKEN=token).status_code, 200)
        self.assertEqual(client.get("/api/me/").data["role"], "owner")

    def test_anonymous_sees_nothing(self):
        for path in ("products", "parties", "documents", "me", "reports/profit"):
            self.assertEqual(APIClient().get(f"/api/{path}/").status_code, 403, path)

    def test_document_lists_and_void(self):
        sale = self.sell(1, party=self.ali)
        response = self.post(self.owner, f"documents/{sale.pk}/void")  # deleting needs no reason
        self.assertEqual(response.data["voided_by"], "owner")
        self.assertEqual(self.api.get("/api/documents/?kind=sale").data["count"], 0)
        self.assertEqual(self.api.get("/api/documents/?kind=sale&status=voided").data["count"], 1)
        self.assertEqual(
            len(self.api.get(f"/api/parties/{self.ali.pk}/statement/").data), 2)

    def test_lists_show_true_stock_and_balance(self):
        self.stock_up(10, 100)
        self.sell(3, party=self.ali, paid=50)
        api = APIClient()
        api.force_login(self.owner)
        product = api.get("/api/products/").json()[0]
        self.assertEqual((product["stock"], product["stock_value"]), (17, "1700.000"))
        one = api.get(f"/api/products/{self.oil.pk}/").json()
        self.assertEqual(one["stock"], 17)
        ali = next(p for p in api.get("/api/parties/").json() if p["id"] == str(self.ali.pk))
        self.assertEqual(ali["balance"], "400.000")
        self.assertEqual(ali["last_date"], str(timezone.localdate()))

    def test_lists_do_not_query_per_row(self):
        for n in range(8):
            Product.objects.create(name=f"منتج {n}")
            Party.objects.create(name=f"زبون {n}")
        api = APIClient()
        api.force_login(self.owner)
        for url in ("/api/products/", "/api/parties/"):
            with CaptureQueriesContext(connection) as queries:
                api.get(url)
            self.assertLessEqual(len(queries), 5, url)

    def test_sale_shows_paid_and_returned(self):
        self.stock_up()
        sale = self.sell(4, party=self.ali, paid=200)
        back = sv.return_sale(user=self.owner, sale=sale,
                              lines=[dict(line=sale.lines.get(), packs=1)])
        api = APIClient()
        api.force_login(self.owner)
        data = api.get(f"/api/documents/{sale.pk}/").json()
        self.assertEqual((data["paid"], data["lines"][0]["returned_packs"]), ("200.000", 1))
        self.void(back)
        data = api.get(f"/api/documents/{sale.pk}/").json()
        self.assertEqual(data["lines"][0]["returned_packs"], 0)

    def test_product_notes_are_the_owners(self):
        path = f"/api/products/{self.oil.pk}/"
        self.api.force_authenticate(self.owner)
        created = self.api.post("/api/products/", {"name": "جديد", "notes": "من الرف الثاني"})
        self.assertEqual(created.data["notes"], "من الرف الثاني")
        self.api.patch(path, {"notes": "اسأل المورد"})
        self.assertEqual(self.api.get(path).data["notes"], "اسأل المورد")
        self.api.force_authenticate(self.seller)
        self.assertNotIn("notes", self.api.get(path).data)


class SettlementTests(Base):
    def setUp(self):
        super().setUp()
        self.stock_up(100)
        self.five = self.sell(5, party=self.ali)  # 750
        self.two = self.sell(2, party=self.ali)  # 300

    def receive(self, amount, *invoices, **kw):
        return sv.pay_or_receive(
            kind=Kind.RECEIPT, user=self.owner, party=self.ali, amount=D(amount),
            invoices=[dict(document=d, amount=D(a)) for d, a in invoices], **kw)

    def left(self, document):
        document.refresh_from_db()
        return abs(document.total) - document.settled

    def check(self):
        """What is open always adds up to the balance."""
        for party in Party.objects.all():
            open_sum = sum(row["remaining"] for row in reports.open_documents(party))
            self.assertEqual(open_sum, party.balance())
        owed = reports.position()
        self.assertEqual(sum(r["total"] for r in reports.ageing("us")), owed["owed_to_us"])
        self.assertEqual(sum(r["total"] for r in reports.ageing("them")), owed["we_owe"])

    def test_receipt_completes_the_chosen_invoice(self):
        half = self.receive(150, (self.two, 150))
        self.assertEqual((self.left(self.two), self.left(self.five)), (150, 750))
        self.receive(150, (self.two, 150))
        self.assertEqual((self.left(self.two), self.left(self.five)), (0, 750))
        result = reports.profit()
        self.assertEqual((result["sales"], result["collected"]), (1050, 300))
        self.check()
        self.void(half)
        self.assertEqual(self.left(self.two), 150)
        self.check()

    def test_unchosen_money_goes_to_the_oldest_then_waits(self):
        self.receive(800)
        self.assertEqual((self.left(self.five), self.left(self.two)), (0, 250))
        self.receive(400)
        third = self.sell(1, party=self.ali)  # 150, all of it already paid in advance
        self.assertEqual((self.left(self.two), self.left(third)), (0, 0))
        self.check()

    def test_one_receipt_for_several_invoices(self):
        receipt = self.receive(500, (self.two, 300), (self.five, 200))
        self.assertEqual((self.left(self.two), self.left(self.five)), (0, 550))
        self.assertEqual(self.left(receipt), 0)

    def test_bad_allocations_refused_and_nothing_written(self):
        other = Party.objects.create(name="آخر")
        theirs = self.sell(1, party=other)
        walk_in = self.sell(1, paid=150)
        before, count = self.snapshot(), Document.objects.count()
        for amount, invoices in [(400, [(self.two, 301)]), (100, [(self.two, 200)]),
                                 (150, [(theirs, 150)]), (150, [(walk_in, 150)]),
                                 (300, [(self.two, 100), (self.two, 100)]), (10, [(self.two, 0)])]:
            with self.assertRaises(BusinessError):
                self.receive(amount, *invoices)
        self.assertEqual((self.snapshot(), Document.objects.count()), (before, count))

    def test_partial_at_sale_then_return_then_rest(self):
        sale = self.sell(4, party=self.ali, paid=200)  # 600
        self.assertEqual(self.left(sale), 400)
        line = sale.lines.get()
        sv.return_sale(user=self.owner, sale=sale, lines=[dict(line=line, packs=1)])
        self.assertEqual(self.left(sale), 250)
        self.receive(250, (sale, 250))
        self.assertEqual((self.left(sale), self.left(self.five)), (0, 750))
        sv.return_sale(user=self.owner, sale=sale, lines=[dict(line=line, packs=1)], refund=D(150))
        self.assertEqual((self.left(sale), self.left(self.five)), (0, 750))
        self.assertEqual(reports.profit()["collected"], 300)
        self.check()

    def test_voiding_the_invoice_frees_its_money(self):
        self.receive(300, (self.two, 300))
        self.void(self.two)
        self.assertEqual(self.left(self.five), 450)
        self.check()

    def test_opening_balance_is_an_invoice_too(self):
        opening = sv.open_balance(user=self.owner, party=self.ali, amount=D(90),
                                  date=timezone.localdate() - timedelta(days=40))
        self.receive(100)
        self.assertEqual((self.left(opening), self.left(self.five)), (0, 740))
        self.check()

    def test_supplier_invoice(self):
        bill = self.stock_up(1, 70)
        sv.pay_or_receive(kind=Kind.PAYMENT, user=self.owner, party=self.supplier, amount=D(70),
                          invoices=[dict(document=bill, amount=D(70))])
        self.assertEqual(self.left(bill), 0)
        self.assertEqual(reports.profit()["paid_to_suppliers"], 70)
        self.check()

    def test_one_person_both_ways(self):
        self.ali.is_supplier = True
        self.ali.save()
        sv.purchase(user=self.owner, party=self.ali,
                    lines=[dict(product=self.oil, packs=8, unit_price=D(100))])
        self.assertEqual((self.left(self.five), self.left(self.two)), (0, 250))
        self.check()

    def test_random_days_always_add_up(self):
        import random
        rng = random.Random(7)
        for _ in range(60):
            step = rng.randrange(5)
            opens = [r for r in reports.open_documents(self.ali) if r["remaining"] > 0]
            if step == 0:
                self.sell(1, party=self.ali, paid=rng.choice([0, 50, 150]))
            elif step == 1 and opens:
                row = rng.choice(opens)
                part = D(rng.randint(1, int(row["remaining"])))
                self.receive(part + rng.choice([0, 30]), (Document.objects.get(pk=row["id"]), part))
            elif step == 2:
                self.receive(rng.randint(1, 200))
            elif step == 3:
                sale = rng.choice(list(Document.objects.filter(kind=Kind.SALE, voided_at=None)))
                try:
                    sv.return_sale(user=self.owner, sale=sale, refund=D(rng.choice([0, 100])),
                                   lines=[dict(line=sale.lines.get(), packs=1)])
                except BusinessError:
                    pass
            else:
                target = rng.choice(list(Document.objects.filter(voided_at=None).exclude(kind=Kind.PURCHASE)))
                try:
                    self.void(target)
                except BusinessError:
                    pass
            self.check()
        self.assertFalse(Document.objects.filter(settled__lt=0).exists())


class ClosingTests(Base):
    def test_transfer_moves_without_profit(self):
        sv.move_cash(kind=Kind.CAPITAL, user=self.owner, amount=500)
        move = sv.transfer(user=self.owner, amount=D(200), account="cash", to_account="bank")
        cash = reports.position()["cash"]
        self.assertEqual((cash["cash"], cash["bank"], reports.profit()["net_profit"]), (300, 200, 0))
        with self.assertRaises(BusinessError):
            sv.transfer(user=self.owner, amount=D(1), account="cash", to_account="cash")
        self.void(move)
        self.assertEqual(reports.position()["cash"]["bank"], 0)

    def test_day_close_puts_the_difference_in_profit(self):
        sv.move_cash(kind=Kind.CAPITAL, user=self.owner, amount=500)
        sv.close_day(user=self.owner, counted=D(490), expected=D(500))
        self.assertEqual(reports.position()["cash"]["cash"], 490)
        self.assertEqual(reports.profit()["net_profit"], -10)
        with self.assertRaises(BusinessError):  # something was sold while counting
            sv.close_day(user=self.owner, counted=D(490), expected=D(500))
        self.assertEqual(sv.close_day(user=self.owner, counted=D(490), expected=D(490)).total, 0)

    def test_closed_month_cannot_change(self):
        past = timezone.localdate() - timedelta(days=5)
        old = self.stock_up(5, date=past)
        sv.close_books(user=self.owner, through=past)
        with self.assertRaises(BusinessError):
            self.void(old)
        with self.assertRaises(BusinessError):
            self.stock_up(1, date=past)
        self.stock_up(1)
        sv.close_books(user=self.owner, through=None)
        self.stock_up(1, date=past)
        with self.assertRaises(BusinessError):
            sv.close_books(user=self.owner, through=timezone.localdate())

    def test_only_owner_backdates(self):
        self.stock_up()
        past = timezone.localdate() - timedelta(days=1)
        with self.assertRaises(BusinessError):
            self.sell(1, user=self.seller, paid=150, date=past)
        self.sell(1, user=self.seller, paid=150, date=timezone.localdate())
        self.assertEqual(self.sell(1, paid=150, date=past).date, past)


class CatalogueTests(Base):
    def setUp(self):
        super().setUp()
        self.api = APIClient()
        self.api.force_authenticate(self.owner)

    def post(self, path, **data):
        return self.api.post(f"/api/{path}/", data, format="json")

    def test_one_grade_however_it_is_typed(self):
        self.assertEqual(self.post("grades", name="5w-30").data["name"], "5W-30")
        for name in ("5W30", "5 w 30", "5W–30"):
            self.assertEqual(self.post("grades", name=name).status_code, 400)
        self.assertEqual(self.post("grades", name="--").status_code, 400)
        self.assertEqual(self.post("brands", name="شل").status_code, 201)
        self.assertEqual(self.post("brands", name=" شل ").status_code, 400)

    def test_same_name_in_two_grades(self):
        shell = self.post("brands", name="شل").data["id"]
        a, b = (self.post("grades", name=n).data["id"] for n in ("5W-30", "10W-40"))
        body = {"name": "Helix", "brand_id": shell}
        first = self.post("products", **body, grade_id=a)
        self.assertEqual((first.status_code, first.data["title"], first.data["grade"]),
                         (201, "شل Helix", "5W-30"))
        self.assertEqual(self.post("products", **body, grade_id=b).status_code, 201)
        self.assertEqual(self.post("products", **body, grade_id=a).status_code, 400)
        self.assertEqual(self.post("products", name="فلتر").status_code, 201)
        self.assertEqual(self.post("products", name="فلتر").status_code, 400)

    def test_seller_reads_lists_only(self):
        self.api.force_authenticate(self.seller)
        self.assertEqual(self.api.get("/api/brands/").status_code, 200)
        for path in ("brands", "grades", "closings", "transfers", "cash-counts"):
            self.assertEqual(self.post(path, name="x").status_code, 403)
        for path in ("closings", "reports/ageing", "reports/products"):
            self.assertEqual(self.api.get(f"/api/{path}/").status_code, 403)
        self.assertEqual(self.api.post(f"/api/products/{self.oil.pk}/image/").status_code, 403)

    def test_picture(self):
        import io
        import tempfile
        from django.core.files.uploadedfile import SimpleUploadedFile
        from PIL import Image
        raw = io.BytesIO()
        Image.new("RGB", (2000, 1000), "red").save(raw, "PNG")
        path = f"/api/products/{self.oil.pk}/image/"
        with tempfile.TemporaryDirectory() as folder, self.settings(MEDIA_ROOT=folder):
            good = SimpleUploadedFile("a.png", raw.getvalue(), "image/png")
            url = self.api.post(path, {"image": good}, format="multipart").data["image"]
            shown = self.api.get(url)
            self.assertEqual(Image.open(io.BytesIO(b"".join(shown.streaming_content))).size, (640, 320))
            bad = SimpleUploadedFile("a.png", b"<script>", "image/png")
            self.assertEqual(self.api.post(path, {"image": bad}, format="multipart").status_code, 400)
            self.assertIsNone(self.api.delete(path).data["image"])
            self.assertEqual(self.api.get(path).status_code, 404)
            self.assertEqual(APIClient().get(path).status_code, 403)

    def test_invoice_filters(self):
        self.stock_up(50)
        unpaid = self.sell(1, party=self.ali)
        self.sell(1, party=Party.objects.create(name="خالد"), paid=50)
        self.sell(1, paid=150, account="bank")

        def found(**query):
            data = self.api.get("/api/documents/", {"kind": "sale", **query}).data
            return data["count"], data["totals"]["remaining"]

        self.assertEqual(found(), (3, "250.000"))
        self.assertEqual(found(status="open"), (2, "250.000"))
        self.assertEqual(found(status="partial"), (1, "100.000"))
        self.assertEqual(found(status="unpaid"), (1, "150.000"))
        self.assertEqual(found(status="paid")[0], 1)
        self.assertEqual(found(account="bank")[0], 1)
        self.assertEqual(found(account="cash")[0], 1)
        self.assertEqual(found(q="محمد")[0], 1)
        self.assertEqual(found(q="٠٩١٢٣")[0], 1)
        self.assertEqual(found(q=str(unpaid.number))[0], 1)
        self.assertEqual(found(q="9" * 30)[0], 0)
        self.void(unpaid)
        self.assertEqual(found(status="voided")[0], 1)

    def test_receipt_through_the_api(self):
        self.stock_up(50)
        sale = self.sell(2, party=self.ali)
        self.api.force_authenticate(self.seller)
        rows = self.api.get(f"/api/parties/{self.ali.pk}/open/").data
        self.assertEqual([(r["id"], r["remaining"]) for r in rows], [(sale.pk, 300)])
        done = self.post("receipts", request_id=str(uuid.uuid4()), party=str(self.ali.pk), amount="300",
                         invoices=[{"document": str(sale.pk), "amount": "300"}])
        self.assertEqual(done.status_code, 201, done.data)
        self.assertEqual(done.data["settlements"][0]["number"], sale.number)
        shown = self.api.get(f"/api/documents/{sale.pk}/").data
        self.assertEqual((shown["status"], shown["remaining"]), ("paid", "0.000"))
        self.assertEqual(shown["settlements"][0]["amount"], "300.000")

    def test_best_sellers_less_returns(self):
        self.stock_up(50, 100)
        sale = self.sell(5, paid=750)
        sv.return_sale(user=self.owner, sale=sale, refund=D(150),
                       lines=[dict(line=sale.lines.get(), packs=1)])
        for by in ("product", "brand"):
            row = self.api.get("/api/reports/products/", {"by": by}).data[0]
            self.assertEqual((row["quantity"], row["sales"], row["profit"]), (4, 600, 200))


class OneManShopTests(Base):
    """What the owner asked for after using it: fixing his own typing, discounts, cartons."""

    def assertBooksBalance(self):
        pos, pro = reports.position(), reports.profit()
        cash = sum(pos["cash"].values())
        capital = sum(d.total for d in Document.objects.filter(kind=Kind.CAPITAL, voided_at=None))
        self.assertEqual(cash + pos["owed_to_us"] - pos["we_owe"] + pos["stock_value"],
                         capital - pro["drawings"] + pro["net_profit"])

    def test_wrong_purchase_price_is_fixed_after_some_was_sold(self):
        bought = self.stock_up(10, 10)  # meant 100
        self.sell(4, paid=600)
        line = bought.lines.get()
        sv.fix_purchase_price(user=self.owner, line=line, unit_price=D(100))
        self.assertEqual(self.supplier.balance(), D(-1000))
        self.assertEqual(self.oil.stock(), (6, D(600)))
        self.assertEqual(reports.profit()["net_profit"], D(200))  # 600 - 4 x 100
        self.assertBooksBalance()

    def test_price_fix_lowers_supplier_debt_and_purchase_return_uses_it(self):
        bought = self.stock_up(10, 100)  # meant 90
        line = bought.lines.get()
        fix = sv.fix_purchase_price(user=self.owner, line=line, unit_price=D(90))
        self.assertEqual(self.supplier.balance(), D(-900))
        self.assertEqual(self.oil.stock(), (10, D(900)))
        sv.return_purchase(user=self.owner, source=bought, lines=[dict(line=line, packs=2)])
        self.assertEqual(self.supplier.balance(), D(-720))
        self.assertEqual(self.api_doc(bought)["lines"][0]["returned_packs"], 2)
        self.assertBooksBalance()
        with self.assertRaises(BusinessError):
            sv.fix_purchase_price(user=self.owner, line=line, unit_price=D(90))
        self.void(fix)

    def api_doc(self, document):
        client = APIClient()
        client.force_authenticate(self.owner)
        return client.get(f"/api/documents/{document.pk}/").data

    def test_discount_lowers_total_and_returns_in_proportion(self):
        self.stock_up(10, 100)
        sale = self.sell(2, party=self.ali, discount=D(30))  # 300 - 30
        self.assertEqual(sale.total, D(270))
        self.assertEqual(self.ali.balance(), D(270))
        sv.return_sale(user=self.owner, sale=sale, lines=[dict(line=sale.lines.get(), packs=1)])
        self.assertEqual(self.ali.balance(), D(135))
        self.assertEqual(reports.profit()["net_profit"], D(35))
        with self.assertRaises(BusinessError):
            self.sell(1, user=self.seller, discount=D(5))
        with self.assertRaises(BusinessError):
            self.sell(1, discount=D(150))

    def test_carton_has_its_own_price(self):
        pack = self.oil.packs.create(name="كرتونة", size=6, retail_price=D(800))
        self.stock_up(12, 100)
        sale = sv.sell(user=self.owner, lines=[dict(product=self.oil, packs=1, pack_id=pack.pk)], paid=800)
        self.assertEqual(sale.total, D(800))
        wholesale = sv.sell(user=self.owner, tier="wholesale", paid=780,
                            lines=[dict(product=self.oil, packs=1, pack_id=pack.pk)])
        self.assertEqual(wholesale.total, D(780))  # no own wholesale price: 6 x 130

    def test_free_goods_lower_the_average_cost(self):
        sv.purchase(user=self.owner, party=self.supplier, freight=D(12), lines=[
            dict(product=self.oil, packs=10, unit_price=D(100)),
            dict(product=self.oil, packs=2, unit_price=D(0))])
        self.assertEqual(self.oil.stock(), (12, D(1012)))
        self.assertEqual(self.supplier.balance(), D(-1000))
        gift = sv.purchase(user=self.owner, party=self.supplier, freight=D(6),
                           lines=[dict(product=self.oil, packs=3, unit_price=D(0))])
        self.assertEqual(gift.total, 0)
        self.assertEqual(self.oil.stock(), (15, D(1018)))

    def test_product_card_and_search_and_export(self):
        bought = self.stock_up(10, 100, notes="فاتورة المورد 7781")
        self.sell(3, party=self.ali)
        client = APIClient()
        client.force_authenticate(self.owner)
        moves = client.get(f"/api/products/{self.oil.pk}/moves/").data
        self.assertEqual([m["left"] for m in moves], [7, 10])
        self.assertEqual(moves[0]["party"], "محمد علي")
        found = client.get("/api/documents/?q=7781").data["results"]
        self.assertEqual([d["id"] for d in found], [str(bought.pk)])
        by_product = client.get("/api/documents/?kind=sale&q=" + "زيت").data
        self.assertEqual(by_product["count"], 1)
        sheet = client.get("/api/documents/export/?kind=sale")
        self.assertEqual(sheet.status_code, 200)
        text = sheet.content.decode("utf-8-sig")
        self.assertIn("محمد علي", text)
        self.assertNotIn("7781", text)
        client.force_authenticate(self.seller)
        self.assertEqual(client.get("/api/documents/export/").status_code, 403)
        self.assertEqual(client.get(f"/api/products/{self.oil.pk}/moves/").status_code, 403)


class ConcurrencyTests(TransactionTestCase):
    def race(self, task):
        def run(_):
            try:
                return task()
            except Exception as error:
                return error
            finally:
                connection.close()

        with ThreadPoolExecutor(6) as pool:
            return list(pool.map(run, range(6)))

    def setUp(self):
        self.owner = User.objects.create_user("owner", password="x", role="owner")
        self.oil = Product.objects.create(name="زيت", retail_price=150)
        sv.open_stock(user=self.owner, lines=[dict(product=self.oil, packs=2, unit_price=D(100))])

    def sell(self, **kw):
        return sv.sell(user=self.owner, paid=150, lines=[dict(product=self.oil, packs=1)], **kw)

    def test_two_left_six_buyers_legacy(self):
        results = self.race(self.sell)
        self.assertEqual(sum(isinstance(r, BusinessError) for r in results), 4, results)
        self.assertEqual(self.oil.stock(), (0, 0))

    def test_same_request_at_once_sells_once(self):
        key = uuid.uuid4()
        self.race(lambda: self.sell(request_id=key))
        self.assertEqual(self.oil.stock()[0], 1)

    def test_void_at_once_happens_once(self):
        sale = self.sell()
        self.race(lambda: sv.void(user=self.owner, document=sale, reason="خطأ"))
        self.assertEqual(self.oil.stock(), (2, 200))


class BackupTests(TransactionTestCase):
    @skipUnless(connection.vendor == "sqlite", "SQLite only")
    def test_copy_opens_and_holds_the_data(self):
        Product.objects.create(name="زيت", retail_price=150)
        with TemporaryDirectory() as folder, self.settings(BACKUP_DIR=folder, MEDIA_ROOT=f"{folder}/none"):
            call_command("backup", stdout=io.StringIO())
            [copy] = Path(folder).iterdir()
            with closing(sqlite3.connect(copy)) as db:
                self.assertEqual(db.execute("select name from shop_product").fetchall(), [("زيت",)])
            self.assertEqual(copy.suffix, ".sqlite3")


class DeleteTests(Base):
    """The owner deletes what he no longer wants to see; the books do not move."""

    def setUp(self):
        super().setUp()
        self.client = APIClient()
        self.client.force_authenticate(self.owner)

    def test_product_with_stock_is_refused_then_deleted_after_count(self):
        self.stock_up(4, 100)
        sale = self.sell(1, paid=150)
        before = reports.profit()["net_profit"]
        response = self.client.delete(f"/api/products/{self.oil.pk}/")
        self.assertEqual(response.status_code, 400)
        sv.adjust_stock(user=self.owner, product=self.oil, counted=0, reason="تالف")
        self.assertEqual(self.client.delete(f"/api/products/{self.oil.pk}/").status_code, 204)
        names = [p["name"] for p in self.client.get("/api/products/").data]
        self.assertNotIn(self.oil.name, names)
        self.assertEqual(self.client.get(f"/api/documents/{sale.pk}/").data["lines"][0]["product_name"],
                         self.oil.name)
        self.assertEqual(reports.profit()["net_profit"], before - 300)  # the count, not the delete
        again = Product.objects.create(name=self.oil.name, retail_price=150)  # the name is free
        self.assertNotEqual(again.pk, self.oil.pk)

    def test_customer_with_debt_is_refused(self):
        self.stock_up()
        self.sell(1, party=self.ali)
        self.assertEqual(self.client.delete(f"/api/parties/{self.ali.pk}/").status_code, 400)
        fresh = Party.objects.create(name="زبون جديد", phone="0919999999")
        self.assertEqual(self.client.delete(f"/api/parties/{fresh.pk}/").status_code, 204)
        self.assertNotIn("زبون جديد", [p["name"] for p in self.client.get("/api/parties/").data])
        Party.objects.create(name="زبون جديد", phone="0919999999")  # name and phone are free

    def test_seller_cannot_delete(self):
        client = APIClient()
        client.force_authenticate(self.seller)
        fresh = Party.objects.create(name="زبون")
        self.assertEqual(client.delete(f"/api/parties/{fresh.pk}/").status_code, 403)

    def test_deleted_invoice_leaves_the_list_and_needs_no_reason(self):
        self.stock_up()
        sale = self.sell(1, paid=150)
        sv.void(user=self.owner, document=sale, reason="")
        listed = [d["id"] for d in self.client.get("/api/documents/?kind=sale").data["results"]]
        self.assertNotIn(str(sale.pk), listed)
        deleted = self.client.get("/api/documents/?kind=sale&status=voided").data["results"]
        self.assertEqual([d["id"] for d in deleted], [str(sale.pk)])
        self.assertEqual(self.oil.stock()[0], 10)
