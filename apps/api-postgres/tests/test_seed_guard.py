"""O seed nunca cria tabelas — quem cria é o Alembic (make migrate).

O MetaData do IamBase é compartilhado com as bases de módulos importados:
um create_all no seed criaria tabelas de módulo fora do rastreio do alembic
(o incidente que motivou os branch labels da issue #14).
"""

import os
import subprocess
import sys
from pathlib import Path

API_DIR = Path(__file__).resolve().parent.parent


def _run_seed(env_extra: dict) -> subprocess.CompletedProcess:
    env = os.environ.copy()
    env.update(env_extra)
    env["PYTHONPATH"] = "../../packages"
    return subprocess.run(
        [sys.executable, "seed.py"],
        cwd=API_DIR,
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
    )


def test_seed_exige_migrate_antes():
    """Banco sem tabelas do sistema → erro claro apontando o make migrate."""
    result = _run_seed({"DATABASE_URL": "sqlite:///:memory:", "DEBUG": "true"})
    assert result.returncode == 1
    assert "make migrate" in result.stdout
