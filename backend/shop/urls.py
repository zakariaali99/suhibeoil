from django.urls import include, path
from rest_framework.routers import SimpleRouter

from . import api

router = SimpleRouter()
router.register("products", api.ProductViewSet)
router.register("brands", api.BrandViewSet)
router.register("grades", api.GradeViewSet)
router.register("parties", api.PartyViewSet)
router.register("users", api.UserViewSet)
router.register("documents", api.DocumentViewSet)

urlpatterns = [
    path("login/", api.Login.as_view()),
    path("logout/", api.Logout.as_view()),
    path("me/", api.Me.as_view()),
    path("me/password/", api.Password.as_view()),
    path("reports/profit/", api.ProfitReport.as_view()),
    path("reports/position/", api.PositionReport.as_view()),
    path("reports/products/", api.ProductReport.as_view()),
    path("reports/ageing/", api.AgeingReport.as_view()),
    path("closings/", api.Closings.as_view()),
    *[path(f"{name}/", view) for name, view in api.OPERATIONS.items()],
    path("", include(router.urls)),
]
