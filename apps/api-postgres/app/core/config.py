"""
Configuração da aplicação via variáveis de ambiente.

Usa pydantic-settings para validação e tipagem segura.
Todas as variáveis são obrigatórias a menos que tenham valor padrão.
"""

import math
from collections import Counter
from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# Constante de modulo para compatibilidade com semantic-release version_variable
APP_VERSION = "1.93.0"


def _env_root_for(config_file: Path) -> Path:
    """Raiz do monorepo; na imagem (/app/app/core/config.py) só há 4 níveis."""
    parents = config_file.resolve().parents
    return parents[4] if len(parents) > 4 else parents[-1]


# config.py -> core -> app -> api-postgres -> apps -> raiz
_ENV_ROOT = _env_root_for(Path(__file__))


class Settings(BaseSettings):
    """Configurações da API PostgreSQL carregadas do .env."""

    # --- Banco de Dados ---
    DATABASE_URL: str

    # --- JWT / Segurança ---
    SECRET_KEY: str
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7

    @field_validator("SECRET_KEY")
    @classmethod
    def validar_secret_key(cls, v: str) -> str:
        if len(v) < 32:
            raise ValueError(
                "SECRET_KEY deve ter pelo menos 32 caracteres. "
                'Gere uma com: python -c "import secrets; print(secrets.token_hex(32))"'
            )
        # Validação de entropia Shannon — rejeita chaves com baixa aleatoriedade
        freq = Counter(v)
        length = len(v)
        entropy = -sum(
            (count / length) * math.log2(count / length) for count in freq.values()
        )
        if entropy < 3.5:
            raise ValueError(
                f"SECRET_KEY tem entropia muito baixa ({entropy:.2f} bits/caractere). "
                'Use uma chave aleatória: python -c "import secrets; print(secrets.token_hex(32))"'
            )
        return v

    # --- CORS ---
    CORS_ORIGINS: str = "http://localhost:3000"

    # --- IP da rede local para acesso externo em dev ---
    DEV_NETWORK_IP: str = ""

    # --- Aplicação ---
    APP_NAME: str = "ERP API Postgres"
    APP_VERSION: str = APP_VERSION
    DEBUG: bool = False
    ENVIRONMENT: str = "development"
    LOG_LEVEL: str = "INFO"

    # --- Proxy ---
    PROXY_MODE: bool = False

    # --- SMTP / Email ---
    SMTP_HOST: str = "127.0.0.1"
    SMTP_PORT: int = 2525
    SMTP_USER: str = ""
    SMTP_PASS: str = ""
    SMTP_USE_TLS: bool = False
    EMAIL_FROM: str = "admin@grindx.local"
    EMAIL_FROM_NAME: str = "GrindX Administrador"

    # --- Import de Módulos ---
    IMPORT_DIR: str = ""
    IMPORT_AUTO_RESTART: bool = False

    # --- Skins Snapshot Directory ---
    SKINS_DIR: str = ""

    @property
    def import_dir_path(self) -> str:
        """Resolved import directory path."""
        if self.IMPORT_DIR:
            return self.IMPORT_DIR
        return str(
            Path(__file__).resolve().parent.parent.parent.parent.parent / "import"
        )

    @property
    def skins_dir_path(self) -> str:
        """Resolved skins snapshot directory path."""
        if self.SKINS_DIR:
            return self.SKINS_DIR
        return str(
            Path(__file__).resolve().parent.parent.parent.parent.parent
            / "apps"
            / "frontend-webapp"
            / "skins"
        )

    # --- Rate Limiting ---
    RATE_LIMIT_REQUESTS: int = 100
    RATE_LIMIT_WINDOW_SECONDS: int = 60
    LOGIN_RATE_LIMIT_REQUESTS: int = 5
    LOGIN_RATE_LIMIT_WINDOW_SECONDS: int = 60
    TRUST_PROXY_HEADERS: bool = False

    @property
    def is_production(self) -> bool:
        """Retorna True se o ambiente é produção.

        Fail-closed: qualquer nome fora da lista dev/teste é tratado como
        produção (prod, staging, homolog e afins herdam o modo strict).
        """
        return self.ENVIRONMENT.strip().lower() not in (
            "development",
            "dev",
            "test",
            "testing",
        )

    @property
    def allowed_origins_list(self) -> list[str]:
        """Retorna lista de origens CORS permitidas."""
        # Em produção, CORS_ORIGINS é obrigatório e não pode ser "*"
        if self.is_production:
            if not self.CORS_ORIGINS.strip():
                raise ValueError(
                    "CORS_ORIGINS obrigatório em produção. "
                    "Defina origins explícitos (ex: https://app.grindx.com)"
                )
            if "*" in self.CORS_ORIGINS:
                raise ValueError("CORS_ORIGINS não pode ser '*' em produção")

        # Parse das origens
        clean_value = (
            self.CORS_ORIGINS.replace("[", "")
            .replace("]", "")
            .replace('"', "")
            .replace("'", "")
        )
        parsed = [origin.strip() for origin in clean_value.split(",") if origin.strip()]

        # Em dev, garante que origins de desenvolvimento estejam sempre presentes
        if not self.is_production:
            dev_origins = [
                "http://localhost:3000",
                "http://localhost:8101",
                "http://127.0.0.1:8101",
                "https://localhost:8443",
                "https://127.0.0.1:8443",
            ]
            if self.DEV_NETWORK_IP:
                dev_origins.append(f"http://{self.DEV_NETWORK_IP}:8101")
                dev_origins.append(f"https://{self.DEV_NETWORK_IP}:8443")
            # Mescla com o que veio do CORS_ORIGINS (evita duplicatas)
            merged = list(dict.fromkeys(parsed + dev_origins))
            return merged

        return parsed

    @property
    def csp_connect_srcs(self) -> list[str]:
        """URLs permitidas no CSP connect-src."""
        if self.PROXY_MODE:
            return ["'self'"]
        srcs = [
            "'self'",
            "http://localhost:8001",
            "http://localhost:8002",
            "https://localhost:8001",
            "https://localhost:8002",
        ]
        if self.DEV_NETWORK_IP:
            srcs.append(f"http://{self.DEV_NETWORK_IP}:8001")
            srcs.append(f"http://{self.DEV_NETWORK_IP}:8002")
            srcs.append(f"https://{self.DEV_NETWORK_IP}:8001")
            srcs.append(f"https://{self.DEV_NETWORK_IP}:8002")
        # Adiciona todos os IPs de CORS_ORIGINS nas portas da API
        if not self.is_production:
            for origin in self.allowed_origins_list:
                host = (
                    origin.split("//")[1].rsplit(":", 1)[0] if "//" in origin else None
                )
                if host and "localhost" not in host and "127.0.0.1" not in host:
                    srcs.append(f"http://{host}:8001")
                    srcs.append(f"http://{host}:8002")
                    srcs.append(f"https://{host}:8001")
                    srcs.append(f"https://{host}:8002")
        return list(dict.fromkeys(srcs))

    model_config = SettingsConfigDict(
        # .env da raiz vence o .env local; no container a raiz resolve para / e é ignorada
        env_file=(".env", _ENV_ROOT / ".env"),
        env_file_encoding="utf-8",
        case_sensitive=True,
        extra="ignore",
    )


# Instância singleton carregada uma única vez
settings = Settings()
