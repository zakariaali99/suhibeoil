import csv
import hashlib
import io
import uuid

from django.contrib.auth import authenticate, login, logout, update_session_auth_hash
from django.core.files.base import ContentFile
from django.db import IntegrityError, transaction
from django.db.models import F, Max, Q
from django.db.models.functions import Abs
from django.http import FileResponse, Http404, HttpResponse
from django.middleware.csrf import get_token
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_protect
from PIL import Image, ImageOps
from rest_framework import mixins, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import SAFE_METHODS, AllowAny, BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle, SimpleRateThrottle
from rest_framework.views import APIView
from rest_framework.views import exception_handler as drf_exception_handler

from . import reports, services
from . import serializers as sz
from .models import (
    Brand,
    Closing,
    Document,
    Grade,
    Party,
    Product,
    StockMovement,
    User,
    latin_digits,
    normalize_name,
)
from .sums import Sum

Kind = Document.Kind
SELLER_SEES = (Kind.SALE, Kind.RECEIPT)


def exception_handler(error, context):
    if isinstance(error, services.BusinessError):
        return Response({"detail": str(error)}, status=400)
    if isinstance(error, IntegrityError):
        return Response({"detail": "العملية مكررة أو تتعارض مع بيانات موجودة."}, status=409)
    return drf_exception_handler(error, context)


class IsOwner(BasePermission):
    message = "هذه العملية للمالك فقط."

    def has_permission(self, request, view):
        return request.user.is_authenticated and request.user.is_owner


class OwnerWrites(IsOwner):
    def has_permission(self, request, view):
        if request.method in SAFE_METHODS:
            return request.user.is_authenticated
        return super().has_permission(request, view)


# --- session ---------------------------------------------------------------


def me(request):
    user = request.user
    return Response({"id": user.pk, "username": user.username, "role": user.role,
                     "csrf": get_token(request)})


class AccountThrottle(SimpleRateThrottle):
    """Guessing one account's password is slow even from many addresses."""

    scope = "account"

    def get_cache_key(self, request, view):
        if request.method != "POST":
            return None
        name = request.user.username if request.user.is_authenticated else request.data.get("username", "")
        digest = hashlib.sha256(str(name).strip().casefold().encode()).hexdigest()
        return self.cache_format % {"scope": self.scope, "ident": digest}


# DRF only checks CSRF for signed-in users, so login must ask for it itself.
@method_decorator(csrf_protect, name="dispatch")
class Login(APIView):
    permission_classes = [AllowAny]
    throttle_classes = [ScopedRateThrottle, AccountThrottle]
    throttle_scope = "login"

    def get(self, request):
        return Response({"csrf": get_token(request)})

    def post(self, request):
        user = authenticate(request, username=str(request.data.get("username", "")),
                            password=str(request.data.get("password", "")))
        if not user:
            return Response({"detail": "اسم المستخدم أو كلمة المرور غير صحيحة."}, status=400)
        login(request, user)
        return me(request)


class Logout(APIView):
    def post(self, request):
        logout(request)
        return Response(status=204)


class Me(APIView):
    def get(self, request):
        return me(request)


class Password(APIView):
    throttle_classes = [AccountThrottle]

    def post(self, request):
        data = sz.PasswordInput(data=request.data, context={"user": request.user})
        data.is_valid(raise_exception=True)
        request.user.set_password(data.validated_data["new"])
        request.user.save(update_fields=["password"])
        update_session_auth_hash(request, request.user)  # other devices are signed out, this one stays
        return me(request)


# --- records: deactivated, never deleted -----------------------------------


class RecordViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
                    mixins.UpdateModelMixin, viewsets.GenericViewSet):
    def get_queryset(self):
        queryset = super().get_queryset()
        if self.action == "list":
            queryset = queryset.filter(deleted_at=None)
        if search := self.request.query_params.get("q"):
            queryset = queryset.filter(search_name__contains=normalize_name(search))
        return queryset

    def destroy(self, request, pk=None):
        """Deleted for the owner; kept underneath so old invoices still read right."""
        if not request.user.is_owner:
            raise PermissionDenied(IsOwner.message)
        services.delete_record(self.get_object())
        return Response(status=204)


class BrandViewSet(RecordViewSet):
    pagination_class = None
    queryset = Brand.objects.all()
    serializer_class = sz.BrandSerializer
    permission_classes = [OwnerWrites]


class GradeViewSet(BrandViewSet):
    queryset = Grade.objects.all()
    serializer_class = sz.GradeSerializer


class ProductViewSet(RecordViewSet):
    # One shop's shelves: the sale screen needs them all at once.
    pagination_class = None
    queryset = Product.objects.select_related("brand", "grade").prefetch_related("packs").annotate(
        listed_quantity=Sum("movements__quantity"), listed_value=Sum("movements__value")
    )
    serializer_class = sz.ProductSerializer
    permission_classes = [OwnerWrites]

    @action(detail=True, methods=["get", "post", "delete"], parser_classes=[MultiPartParser])
    def image(self, request, pk=None):
        product = self.get_object()
        if request.method == "GET":
            if not product.image or not product.image.storage.exists(product.image.name):
                raise Http404
            response = FileResponse(product.image.open(), content_type="image/webp")
            response["Cache-Control"] = "private, max-age=31536000, immutable"
            return response
        old, storage, new = product.image.name, product.image.storage, None
        if request.method == "POST":
            data = sz.ImageInput(data=request.data)
            data.is_valid(raise_exception=True)
            new = ContentFile(small_picture(data.validated_data["image"]), f"{uuid.uuid4()}.webp")
        product.image = new or ""
        product.save()
        if old:
            transaction.on_commit(lambda: storage.delete(old))
        return Response(self.get_serializer(self.get_object()).data)

    @action(detail=True, permission_classes=[IsOwner])
    def moves(self, request, pk=None):
        """Everything that came in or went out, oldest first, with what was left after each."""
        product = self.get_object()
        moves = (StockMovement.objects.filter(product=product, document__voided_at=None)
                 .select_related("document__party", "line").order_by("id"))
        rows, left = [], 0
        for move in moves:
            left += move.quantity
            document, line = move.document, move.line
            rows.append({
                "document": document.pk, "kind": document.kind,
                "kind_name": document.get_kind_display(), "number": document.number,
                "date": document.date, "party": document.party and document.party.name,
                "quantity": move.quantity, "packs": line.packs, "pack_name": line.pack_name,
                "unit_price": f"{line.unit_price:.3f}", "value": f"{move.value:.3f}",
                "left": left,
            })
        return Response(rows[::-1])


def small_picture(file):
    """Re-encoding shrinks a phone photo and drops where it was taken."""
    try:
        file.seek(0)
        picture = ImageOps.exif_transpose(Image.open(file)).convert("RGB")
    except (OSError, ValueError, Image.DecompressionBombError) as error:
        raise services.BusinessError("لم نتمكن من قراءة الصورة.") from error
    picture.thumbnail((640, 640))
    out = io.BytesIO()
    picture.save(out, "WEBP", quality=82)
    return out.getvalue()


class PartyViewSet(RecordViewSet):
    pagination_class = None
    queryset = Party.objects.annotate(
        listed_balance=Sum("entries__amount"), last_date=Max("entries__document__date")
    )
    serializer_class = sz.PartySerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        return queryset if self.request.user.is_owner else queryset.filter(is_customer=True)

    def update(self, request, *args, **kwargs):
        if not request.user.is_owner:
            raise PermissionDenied(IsOwner.message)
        return super().update(request, *args, **kwargs)

    @action(detail=True)
    def statement(self, request, pk=None):
        return Response(reports.statement(self.get_object()))

    @action(detail=True)
    def open(self, request, pk=None):
        """The invoices a receipt (they owe) or a payment (we owe) can be written for."""
        return Response(reports.open_documents(self.get_object()))


class UserViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, mixins.CreateModelMixin,
                  mixins.UpdateModelMixin, viewsets.GenericViewSet):
    queryset = User.objects.order_by("username")
    serializer_class = sz.UserSerializer
    permission_classes = [IsOwner]

    def perform_update(self, serializer):
        user = serializer.save()
        if user == self.request.user and "password" in self.request.data:
            update_session_auth_hash(self.request, user)


# --- documents -------------------------------------------------------------


class DocumentViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = Document.objects.select_related(
        "party", "created_by", "voided_by"
    ).prefetch_related("children", "cashentry_set", "lines__product__brand", "lines__product__grade",
                       "lines__returns__document")

    def get_serializer_class(self):
        return sz.DocumentSerializer if self.action == "list" else sz.FullDocumentSerializer

    def get_queryset(self):
        queryset = super().get_queryset()
        if not self.request.user.is_owner:
            queryset = queryset.filter(kind__in=SELLER_SEES)
        if self.action not in ("list", "export"):
            return queryset
        query = sz.DocumentFilter(data=self.request.query_params)
        query.is_valid(raise_exception=True)
        names = {"kind": "kind", "party": "party_id", "start": "date__gte", "end": "date__lte"}
        given = query.validated_data
        queryset = queryset.filter(**{names[k]: v for k, v in given.items() if k in names})
        if text := latin_digits(given.get("q", "")).strip():
            # A name, a phone, a number, a product, or what was noted (the supplier's bill number).
            match = (Q(party__search_name__contains=normalize_name(text)) | Q(notes__icontains=text)
                     | Q(lines__product__search_name__contains=normalize_name(text))
                     | Q(lines__product__brand__search_name__contains=normalize_name(text)))
            if text.isdigit():
                match |= Q(party__phone__contains=text)
                if len(text) < 10:
                    match |= Q(number=int(text))
            queryset = queryset.filter(pk__in=Document.objects.filter(match).values("pk"))
        if product := given.get("product"):
            queryset = queryset.filter(pk__in=Document.objects.filter(lines__product=product).values("pk"))
        if account := given.get("account"):
            queryset = queryset.filter(
                Q(cashentry_set__account=account) | Q(children__cashentry_set__account=account)
                | Q(allocated__document__cashentry_set__account=account)
            ).distinct()
        return self._with_status(queryset, given.get("status"))

    @staticmethod
    def _with_status(queryset, status):
        if not status:
            return queryset.filter(voided_at=None)  # deleted ones only when asked for
        if status == "voided":
            return queryset.exclude(voided_at=None)
        queryset = queryset.filter(kind__in=sz.OWED, voided_at=None).annotate(size=Abs("total"))
        return queryset.filter({
            "open": Q(settled__lt=F("size")), "unpaid": Q(settled=0, size__gt=0),
            "partial": Q(settled__gt=0, settled__lt=F("size")), "paid": Q(settled__gte=F("size")),
        }[status])

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        chosen = Document.objects.filter(
            pk__in=self.get_queryset().order_by().values("pk"), voided_at=None, kind__in=sz.OWED
        )
        sums = chosen.aggregate(remaining=Sum(Abs("total") - F("settled")), total=Sum("total"))
        response.data["totals"] = {key: f"{value or 0:.3f}" for key, value in sums.items()}
        return response

    @action(detail=False, permission_classes=[IsOwner])
    def export(self, request):
        """The same list as the screen, as a file Excel opens (UTF-8 with its mark)."""
        rows = sz.DocumentSerializer(self.get_queryset(), many=True).data
        response = HttpResponse(content_type="text/csv; charset=utf-8")
        response["Content-Disposition"] = 'attachment; filename="invoices.csv"'
        response.write("\ufeff")
        out = csv.writer(response)
        out.writerow(["النوع", "الرقم", "التاريخ", "الاسم", "الأصناف", "الخصم", "المجموع",
                      "المدفوع", "الباقي", "الحالة", "ملاحظة"])
        states = {"paid": "خالصة", "partial": "جزئية", "unpaid": "غير مدفوعة", "voided": "محذوفة"}
        for row in rows:
            items = "، ".join(f"{line['packs']} {line['pack_name']} {line['product_name']} "
                             f"{line['product_grade']}".strip() for line in row["lines"])
            out.writerow([row["kind_name"], row["number"], row["date"], row["party_name"] or "",
                          items, row["discount"], row["total"], row["paid"], row["remaining"],
                          states.get(row["status"], "محذوفة" if row["voided_at"] else ""), row["notes"]])
        return response

    @action(detail=True, methods=["post"], permission_classes=[IsOwner])
    def void(self, request, pk=None):
        data = sz.VoidInput(data=request.data)
        data.is_valid(raise_exception=True)
        document = services.void(user=request.user, document=self.get_object(),
                                 **data.validated_data)
        return Response(self.get_serializer(document).data)


class OperationView(APIView):
    """POST an input, run one service, return the document it wrote."""

    input = None
    service = None
    fixed = {}

    def post(self, request):
        data = self.input(data=request.data)
        data.is_valid(raise_exception=True)
        document = self.service(user=request.user, **self.fixed, **data.validated_data)
        return Response(sz.FullDocumentSerializer(document).data, status=201)


def operation(service, input_class, permission=IsOwner, **fixed):
    return OperationView.as_view(service=staticmethod(service), input=input_class, fixed=fixed,
                                 permission_classes=[permission])


SELLER = IsAuthenticated
OPERATIONS = {
    "sales": operation(services.sell, sz.SaleInput, SELLER),
    "receipts": operation(services.pay_or_receive, sz.PartyMoneyInput, SELLER, kind=Kind.RECEIPT),
    "sale-returns": operation(services.return_sale, sz.SaleReturnInput),
    "purchases": operation(services.purchase, sz.PurchaseInput),
    "purchase-returns": operation(services.return_purchase, sz.PurchaseReturnInput),
    "price-fixes": operation(services.fix_purchase_price, sz.PriceFixInput),
    "payments": operation(services.pay_or_receive, sz.PartyMoneyInput, kind=Kind.PAYMENT),
    "expenses": operation(services.move_cash, sz.CashMoveInput, kind=Kind.EXPENSE),
    "drawings": operation(services.move_cash, sz.CashMoveInput, kind=Kind.DRAWING),
    "capital": operation(services.move_cash, sz.CashMoveInput, kind=Kind.CAPITAL),
    "transfers": operation(services.transfer, sz.TransferInput),
    "cash-counts": operation(services.close_day, sz.CloseDayInput),
    "opening-balances": operation(services.open_balance, sz.OpeningBalanceInput),
    "opening-stock": operation(services.open_stock, sz.OpeningStockInput),
    "adjustments": operation(services.adjust_stock, sz.AdjustmentInput),
}


# --- reports ---------------------------------------------------------------


class ProfitReport(APIView):
    permission_classes = [IsOwner]

    def get(self, request):
        period = sz.PeriodInput(data=request.query_params)
        period.is_valid(raise_exception=True)
        return Response(reports.profit(**period.validated_data))


class PositionReport(APIView):
    permission_classes = [IsOwner]

    def get(self, request):
        return Response(reports.position())


class ProductReport(APIView):
    permission_classes = [IsOwner]

    def get(self, request):
        query = sz.ProductReportInput(data=request.query_params)
        query.is_valid(raise_exception=True)
        return Response(reports.best(**query.validated_data))


class AgeingReport(APIView):
    permission_classes = [IsOwner]

    def get(self, request):
        query = sz.AgeingInput(data=request.query_params)
        query.is_valid(raise_exception=True)
        return Response(reports.ageing(**query.validated_data))


class Closings(APIView):
    permission_classes = [IsOwner]

    def get(self, request):
        rows = Closing.objects.select_related("created_by").order_by("-created_at")[:12]
        return Response({"through": Closing.date(), "history": sz.ClosingSerializer(rows, many=True).data})

    def post(self, request):
        data = sz.ClosingSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        services.close_books(user=request.user, **data.validated_data)
        return self.get(request)
