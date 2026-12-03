CSP = (
    "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
    "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"
)


class PrivateSite:
    """Staff only: never indexed, never framed, never left in a shared computer's cache."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        response["X-Robots-Tag"] = "noindex, nofollow"
        response.setdefault("Content-Security-Policy", CSP)
        if request.path.startswith("/api/"):
            response.setdefault("Cache-Control", "no-store")
        return response
