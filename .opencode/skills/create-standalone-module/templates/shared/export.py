"""
export.py — Empacota o módulo standalone em zip para import no GrindX.

Uso:
    python -m app.modules.{module_name}.export [--dry-run]

A instalação no GrindX é manual: copie o zip para a pasta `import/` do
monorepo e importe por Gestão → Importar Módulos (ou `POST /v1/import/{module_name}`).
NÃO existe caminho de instalação direta: é o import do GrindX (import_module.py)
que grava backend, frontend e migrations — com branch_labels no Alembic.
"""

import argparse
import zipfile
from pathlib import Path

import structlog

logger = structlog.get_logger(__name__)

MODULE_NAME = "PopModelo"
EXCLUDE_DIRS = {"shared"}
MODULE_SRC = Path(__file__).parent
STANDALONE_ROOT = MODULE_SRC.parent.parent.parent
FRONTEND_SRC = STANDALONE_ROOT / "frontend"
MIGRATION_SRC = STANDALONE_ROOT / "migration"


def _zip_filename(version: str | None) -> str:
    if version:
        return f"modulo-pop_modelos-v{version}.zip"
    return "modulo-pop_modelos.zip"


def package(dry_run: bool = False):
    dist_dir = STANDALONE_ROOT / "dist"
    manifest = STANDALONE_ROOT / "module.json"

    version = None
    if manifest.exists():
        import json
        with open(manifest, encoding="utf-8") as f:
            version = json.load(f).get("version")

    zip_path = dist_dir / _zip_filename(version)
    if dry_run:
        logger.info("[DRY-RUN] Criaria %s com:", zip_path)
        logger.info("  - module.json")
        logger.info("  - database.sql")
        logger.info("  - app/modules/pop_modelos/")
        logger.info("  - frontend/")
        logger.info("  - migration/")
        return
    dist_dir.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        manifest = STANDALONE_ROOT / "module.json"
        if manifest.exists():
            zf.write(manifest, "module.json")
        # Preparo do banco no standalone; dentro do GrindX vale a migration.
        script_sql = STANDALONE_ROOT / "database.sql"
        if script_sql.exists():
            zf.write(script_sql, "database.sql")
        for f in MODULE_SRC.rglob("*"):
            if f.is_file() and "__pycache__" not in f.parts and not f.name.endswith(".pyc"):
                if any(part in EXCLUDE_DIRS for part in f.parts):
                    continue
                arcname = str(f.relative_to(STANDALONE_ROOT))
                zf.write(f, arcname)
        for f in FRONTEND_SRC.rglob("*"):
            if f.is_file():
                if any(part in EXCLUDE_DIRS for part in f.parts):
                    continue
                arcname = str(f.relative_to(STANDALONE_ROOT))
                zf.write(f, arcname)
        for f in MIGRATION_SRC.glob("*.py"):
            zf.write(f, "migration/" + f.name)
    logger.info("Zip gerado: %s", zip_path)


def main():
    parser = argparse.ArgumentParser(
        description="Empacota o módulo standalone em zip para import no GrindX"
    )
    parser.add_argument("--dry-run", action="store_true", help="Apenas exibe o que seria feito")
    parser.add_argument("action", nargs="?", default="package", choices=["package"], help="Acao a executar")
    args = parser.parse_args()
    package(args.dry_run)


if __name__ == "__main__":
    main()
