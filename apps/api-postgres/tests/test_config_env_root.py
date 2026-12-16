"""Garante que o .env único da raiz é encontrado a partir de config.py."""

from pathlib import Path

from app.core.config import _ENV_ROOT, Settings, _env_root_for


def test_env_root_resolves_to_monorepo():
    assert (_ENV_ROOT / "compose.yaml").is_file()
    assert (_ENV_ROOT / "packages").is_dir()


def test_env_file_order_puts_root_last():
    assert Settings.model_config["env_file"][-1] == _ENV_ROOT / ".env"


def test_container_layout_falls_back_to_filesystem_root():
    # Na imagem a árvore é /app/app/core/config.py: só 4 níveis, não 5.
    container_config = Path("/app/app/core/config.py")

    assert _env_root_for(container_config) == Path(container_config.resolve().anchor)
