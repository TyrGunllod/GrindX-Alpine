"""Utilitários de rede — extração do IP real do cliente."""


def get_client_ip(request) -> str | None:
    """Extrai o IP real do cliente.

    Confia no header X-Forwarded-For apenas quando TRUST_PROXY_HEADERS=True
    (produção atrás do nginx). Em dev/acesso direto, o header é ignorado
    porque pode ser forjado pelo cliente; usa o IP do peer da conexão.

    Args:
        request: Request do Starlette/FastAPI.

    Returns:
        IP do cliente, ou None se não houver informação disponível.
    """
    from app.core.config import settings

    if settings.TRUST_PROXY_HEADERS:
        forwarded = request.headers.get("X-Forwarded-For")
        if forwarded:
            return forwarded.split(",")[0].strip() or None
    return request.client.host if request.client else None
