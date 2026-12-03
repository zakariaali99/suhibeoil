from decimal import Decimal

from django.db import models

MILL = Decimal("0.001")


class Sum(models.Sum):
    """SQLite adds decimals as floats; money is rounded back to the dirham, so zero is zero.

    The rounding is in SQL too, because some sums are compared there (total > 0).
    """

    def _is_money(self):
        return isinstance(self.output_field, models.DecimalField)

    def as_sqlite(self, compiler, connection, **extra):
        if self._is_money():
            # + 0.0 turns -0.0 into 0.0
            extra["template"] = "(ROUND(%(function)s(%(distinct)s%(expressions)s), 3) + 0.0)"
        return super().as_sqlite(compiler, connection, **extra)

    def get_db_converters(self, connection):
        converters = super().get_db_converters(connection)
        if connection.vendor == "sqlite" and self._is_money():
            converters = [*converters, lambda value, *_: value if value is None else value.quantize(MILL)]
        return converters
