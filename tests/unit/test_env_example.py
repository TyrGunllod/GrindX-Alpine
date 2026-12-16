"""O .env.example da raiz precisa cobrir todas as chaves exigidas pelos apps."""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

REQUIRED = {
    # api-postgres
    "DATABASE_URL", "SECRET_KEY", "ACCESS_TOKEN_EXPIRE_MINUTES",
    "REFRESH_TOKEN_EXPIRE_DAYS", "CORS_ORIGINS", "DEV_NETWORK_IP",
    "RATE_LIMIT_REQUESTS", "RATE_LIMIT_WINDOW_SECONDS",
    "SMTP_HOST", "SMTP_PORT", "EMAIL_FROM",
    # api-sqlserver
    "DB_SERVER", "DB_DATABASE", "DB_USERNAME", "DB_PASSWORD", "DB_DRIVER",
    # agente-ia
    "LLM_API_KEY", "LLM_BASE_URL", "LLM_MODEL", "EMBEDDING_MODEL",
    "EMBEDDINGS_ENABLED", "SIMILARITY_THRESHOLD", "TOP_K",
}

FORBIDDEN = {"APP_NAME", "APP_VERSION"}  # colidem entre apps (ver spec)


def _keys() -> set[str]:
    lines = (ROOT / ".env.example").read_text(encoding="utf-8").splitlines()
    return {
        line.split("=", 1)[0].strip()
        for line in lines
        if "=" in line and not line.strip().startswith("#")
    }


def test_env_example_covers_required_keys():
    assert REQUIRED <= _keys()


def test_env_example_omits_per_app_keys():
    assert not (FORBIDDEN & _keys())
