"""O importador resolve DATABASE_URL tanto do /app/.env quanto do .env da raiz.

Precedência igual à dos `config.py`: o `.env` da raiz vence o da API.
"""

import pytest

from scripts import import_module


@pytest.fixture
def dirs(tmp_path, monkeypatch):
    api_dir = tmp_path / "api"
    root_dir = tmp_path / "root"
    api_dir.mkdir()
    root_dir.mkdir()
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setattr(import_module, "_get_api_dir", lambda: api_dir)
    monkeypatch.setattr(import_module, "_get_monorepo_root", lambda: root_dir)
    return api_dir, root_dir


def test_root_env_wins_when_both_exist(dirs):
    api_dir, root_dir = dirs
    (api_dir / ".env").write_text(
        "DATABASE_URL=postgresql://from-api\n", encoding="utf-8"
    )
    (root_dir / ".env").write_text(
        "DATABASE_URL=postgresql://from-root\n", encoding="utf-8"
    )

    assert import_module._get_database_url() == "postgresql://from-root"


def test_uses_api_dir_env_when_root_missing(dirs):
    api_dir, _ = dirs
    (api_dir / ".env").write_text(
        "DATABASE_URL=postgresql://from-api\n", encoding="utf-8"
    )

    assert import_module._get_database_url() == "postgresql://from-api"


def test_falls_back_to_root_env(dirs):
    _, root_dir = dirs
    (root_dir / ".env").write_text(
        '# comentário\nDATABASE_URL="postgresql://from-root"\n', encoding="utf-8"
    )

    assert import_module._get_database_url() == "postgresql://from-root"


def test_returns_none_without_any_env(dirs):
    assert import_module._get_database_url() is None


def test_venv_python_uses_root_venv(tmp_path, monkeypatch):
    root = tmp_path / "root"
    venv_python = root / ".venv" / "bin" / "python"
    venv_python.parent.mkdir(parents=True)
    venv_python.write_text("", encoding="utf-8")
    monkeypatch.setattr(import_module, "_get_monorepo_root", lambda: root)

    assert import_module._get_venv_python() == str(venv_python)


def test_venv_python_falls_back_to_current_interpreter(tmp_path, monkeypatch):
    monkeypatch.setattr(import_module, "_get_monorepo_root", lambda: tmp_path)

    assert import_module._get_venv_python() == import_module.sys.executable
