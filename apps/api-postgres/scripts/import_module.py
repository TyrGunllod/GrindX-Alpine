"""
import_module.py — Importa um módulo empacotado em .zip para o GrindX.

Uso:
    python scripts/import_module.py projetos --import-dir=C:/tmp/extracted --force
    python scripts/import_module.py custo --import-dir=C:/tmp/extracted --force --target-api=sqlserver
    python scripts/import_module.py custo --remove

Processo:
    1. Valida module.json no diretório extraído
    2. Faz backup dos arquivos que serão modificados
    3. Copia backend → app/modules/{module_name}/
    4. Copia frontend → packages/frontend-webapp/modules/{module_name}/
    6. Copia migração → alembic/modulos/{module_name}/versions/ (branch label)
    6. Edita main.py (import + include_router)
    7. Edita alembic/env.py (import do model)
    8. Roda alembic upgrade heads
    9. Registra em portal_modulos

Args:
    module_name: Nome do módulo (snake_case) — corresponde ao diretório no zip
    --import-dir: Caminho do diretório extraído contendo module.json
    --force: Sobrescrever módulo existente sem perguntar
    --dry-run: Apenas simular
    --target-api: API alvo: postgres (default) ou sqlserver
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

import structlog

logger = structlog.get_logger(__name__)

BACKUP_DIRNAME = ".backup"

MODULOS_SISTEMA = {"iam", "org", "portal"}


def _snake_to_pascal(name: str) -> str:
    return name.replace("_", " ").title().replace(" ", "")


def _get_class_names(filepath: Path) -> list[str]:
    """Retorna nomes das classes definidas no arquivo Python."""
    if not filepath.exists():
        return []
    text = filepath.read_text(encoding="utf-8")
    return re.findall(r"^class (\w+)", text, re.MULTILINE)


def _get_monorepo_root() -> Path:
    env_root = os.environ.get("MONOREPO_ROOT")
    if env_root:
        return Path(env_root).resolve()
    return Path(__file__).resolve().parent.parent.parent.parent


def _get_api_dir() -> Path:
    env = os.environ.get("GRINDX_API_DIR")
    if env:
        return Path(env).resolve()
    return _get_monorepo_root() / "apps" / "api-postgres"


def _get_frontend_dir() -> Path:
    env = os.environ.get("GRINDX_FRONTEND_DIR")
    if env:
        return Path(env).resolve()
    return _get_monorepo_root() / "apps" / "frontend-webapp"


def _get_import_dir() -> Path:
    env = os.environ.get("IMPORT_DIR")
    if env:
        return Path(env).resolve()
    return _get_monorepo_root() / "import"


def _get_sqlserver_api_dir() -> Path:
    env = os.environ.get("GRINDX_SQLSERVER_API_DIR")
    if env:
        return Path(env).resolve()
    return _get_monorepo_root() / "apps" / "api-sqlserver"


def validate_manifest(import_dir: Path) -> dict:
    manifest_path = import_dir / "module.json"
    if not manifest_path.exists():
        raise FileNotFoundError(f"module.json não encontrado em {import_dir}")

    with open(manifest_path, encoding="utf-8") as f:
        manifest = json.load(f)

    required = ["module_name", "entity_name", "menu_label"]
    if not manifest.get("frontend_only"):
        required += ["schema_name", "route_prefix"]
    missing = [k for k in required if k not in manifest]
    if missing:
        raise ValueError(f"Campos obrigatórios ausentes no module.json: {missing}")

    if "frontend_url" not in manifest and "frontend_tabs" not in manifest:
        raise ValueError(
            "Campo obrigatório ausente no module.json: frontend_url ou frontend_tabs"
        )

    return manifest


def backup_existing(manifest: dict, target_api: str = "postgres") -> Path | None:
    api_dir = _get_api_dir() if target_api == "postgres" else _get_sqlserver_api_dir()
    backup_root = _get_import_dir() / BACKUP_DIRNAME
    timestamp = time.strftime("%Y%m%d_%H%M%S")
    backup_dir = backup_root / f"{manifest['module_name']}_{timestamp}"
    try:
        backup_dir.mkdir(parents=True, exist_ok=True)
    except PermissionError:
        logger.warning(
            "Sem permissão para criar backup em %s — continuando", backup_root
        )
        return None

    files_to_backup = [
        api_dir / "app" / "main.py",
        api_dir / "app" / "auth" / "dependencies.py",
        api_dir / "alembic" / "env.py",
        api_dir / "alembic.ini",
    ]
    for f in files_to_backup:
        if f.exists():
            try:
                shutil.copy2(f, backup_dir / f.name)
                logger.info("Backup criado: %s -> %s", f, backup_dir / f.name)
            except PermissionError:
                logger.warning("Sem permissão para copiar %s — continuando", f)

    # Backup do módulo e do frontend para o rollback devolver o estado anterior
    module_dir = api_dir / "app" / "modules" / manifest["module_name"]
    if module_dir.exists():
        try:
            shutil.copytree(
                module_dir,
                backup_dir / "backend",
                ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
            )
        except PermissionError:
            logger.warning("Sem permissão para copiar %s — continuando", module_dir)

    urls = [tab.get("url", "") for tab in manifest.get("frontend_tabs", [])]
    if manifest.get("frontend_url"):
        urls.append(manifest["frontend_url"])
    frontend_base = _get_frontend_dir() / "modules"
    for url in urls:
        parts = url.split("/")
        if len(parts) < 2:
            continue
        frontend_dir = frontend_base / parts[1]
        if frontend_dir.exists():
            try:
                shutil.copytree(
                    frontend_dir,
                    backup_dir / "frontend" / parts[1],
                    ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
                )
            except PermissionError:
                logger.warning(
                    "Sem permissão para copiar %s — continuando", frontend_dir
                )

    return backup_dir


def copy_backend(
    import_dir: Path, module_name: str, force: bool, target_api: str = "postgres"
) -> None:
    import tempfile

    src = import_dir / "app" / "modules" / module_name
    api_dir = _get_api_dir() if target_api == "postgres" else _get_sqlserver_api_dir()
    dest = api_dir / "app" / "modules" / module_name

    if not src.exists():
        logger.warning("Diretório backend não encontrado: %s", src)
        return

    if dest.exists():
        if not force:
            raise FileExistsError(
                f"Backend já existe em {dest}. Use --force para sobrescrever."
            )
        import uuid

        tmp_dest = (
            Path(tempfile.gettempdir()) / f"grindx_backend_{uuid.uuid4().hex[:8]}"
        )
        try:
            shutil.copytree(
                src, tmp_dest, ignore=shutil.ignore_patterns("__pycache__", "*.pyc")
            )
            shutil.rmtree(dest)
            shutil.move(str(tmp_dest), str(dest))
        except Exception:
            if tmp_dest.exists():
                shutil.rmtree(tmp_dest, ignore_errors=True)
            raise
        logger.info("Backend copiado: %s -> %s", src, dest)
    else:
        shutil.copytree(
            src, dest, ignore=shutil.ignore_patterns("__pycache__", "*.pyc")
        )
        logger.info("Backend copiado: %s -> %s", src, dest)


def copy_frontend(import_dir: Path, module_name: str, force: bool) -> None:
    src = import_dir / "frontend"
    frontend_dir = _get_frontend_dir()
    dest_base = frontend_dir / "modules"

    if not src.exists():
        logger.warning("Diretório frontend não encontrado: %s", src)
        return

    for item in src.iterdir():
        if item.name == "shared":
            # Módulos antigos ainda podem trazer frontend/shared/ (fallback).
            # Módulos novos movem o fallback para shared/ na raiz (excluído no zip
            # pelo export.py), então este caso só ocorre por compatibilidade.
            logger.info(
                "Ignorando frontend/shared/ (compatibilidade) — já existe no monorepo"
            )
            continue
        if item.is_dir():
            dest = dest_base / item.name
            if dest.exists():
                if not force:
                    logger.warning(
                        "Frontend já existe: %s. Use --force para sobrescrever.", dest
                    )
                    continue
                shutil.rmtree(dest)
            try:
                shutil.copytree(item, dest)
                logger.info("Frontend copiado: %s -> %s", item.name, dest)
            except PermissionError:
                logger.error(
                    "Sem permissão para copiar frontend %s para %s. "
                    "Execute: chmod -R 777 apps/frontend-webapp/modules (rootless podman)",
                    item.name,
                    dest,
                )
                raise
        elif item.is_file():
            dest = dest_base / item.name
            try:
                shutil.copy2(item, dest)
                logger.info("Arquivo copiado: %s", item.name)
            except PermissionError:
                logger.error(
                    "Sem permissão para copiar %s para %s. "
                    "Execute: chmod -R 777 apps/frontend-webapp/modules (rootless podman)",
                    item.name,
                    dest,
                )
                raise


def merge_requirements(import_dir: Path, skip_install: bool = False) -> None:
    """Merge requirements do módulo no requirements.txt da API e instala."""
    req_src = import_dir / "requirements.txt"
    if not req_src.exists():
        logger.info("Nenhum requirements.txt no módulo — ignorando")
        return

    api_dir = _get_api_dir()
    req_dest = api_dir / "requirements.txt"
    dest_content = req_dest.read_text(encoding="utf-8")
    added = []
    for line in req_src.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        pkg = line.split("==")[0].split(">=")[0].split("<=")[0].split("~=")[0].strip()
        if pkg not in dest_content:
            dest_content += f"\n# === Módulo {import_dir.name} ===\n{line}\n"
            added.append(pkg)

    if not added:
        logger.info("Nenhuma nova dependência para adicionar")
        return

    req_dest.write_text(dest_content, encoding="utf-8")
    logger.info("Dependências mescladas em requirements.txt: %s", added)

    if skip_install:
        logger.info(
            "Instalação automática pulada. Execute: pip install -r requirements.txt"
        )
        return

    python_exe = _get_venv_python()
    logger.info("Instalando novas dependências...")
    result = subprocess.run(
        [python_exe, "-m", "pip", "install", *added],
        capture_output=True,
        text=True,
        check=False,
        timeout=300,
    )
    if result.returncode == 0:
        logger.info("Dependências instaladas: %s", added)
    else:
        logger.warning(
            "Instalação falhou: %s", result.stderr[-200:] if result.stderr else "?"
        )


def _module_in_file_content(filepath: Path, module_name: str) -> bool:
    """Verifica se o módulo é mencionado no conteúdo do arquivo."""
    try:
        return module_name.lower() in filepath.read_text(encoding="utf-8").lower()
    except Exception:
        return False


def _get_last_native_revision(dest_dir: Path) -> str | None:
    """Retorna o revision ID da última migration nativa (prefixo < 100)."""
    last_rev = None
    last_num = 0
    for f in dest_dir.glob("*.py"):
        m = re.match(r"^(\d+)_", f.name)
        if not m:
            continue
        num = int(m.group(1))
        if num >= 100:
            continue
        if num > last_num:
            content = f.read_text(encoding="utf-8")
            rev_match = re.search(
                r"revision\s*[=:]\s*(?:str\s*=\s*)?\"([^\"]+)\"", content
            )
            if rev_match:
                last_rev = rev_match.group(1)
                last_num = num
    return last_rev


def _alembic_env() -> dict[str, str]:
    """Ambiente para o subprocess do alembic, com o PYTHONPATH do monorepo.

    Sem isso, o CLI do alembic não encontra `shared`/`packages` e falha com
    ``ModuleNotFoundError`` quando chamado fora do processo do servidor.
    """
    env = os.environ.copy()
    packages_dir = str(_get_monorepo_root() / "packages")
    current = [p for p in env.get("PYTHONPATH", "").split(os.pathsep) if p]
    if packages_dir not in current:
        current.insert(0, packages_dir)
    env["PYTHONPATH"] = os.pathsep.join(current)
    return env


def _get_database_url() -> str | None:
    """Resolve a URL do banco sem depender de importar o pacote ``app``.

    O importador também roda via CLI (fora do processo do servidor), onde
    ``app`` não está no ``sys.path``. Lemos ``DATABASE_URL`` do ambiente ou do
    ``.env`` da API (dentro do container) ou do ``.env`` da raiz (dev/CLI).
    """
    url = os.environ.get("DATABASE_URL")
    if url:
        return url

    for env_file in (_get_api_dir() / ".env", _get_monorepo_root() / ".env"):
        if not env_file.is_file():
            continue
        for line in env_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            if key.strip() == "DATABASE_URL":
                # a raiz vence: continua o laço para o próximo arquivo
                url = value.strip().strip('"').strip("'")
    return url if url else None


def _get_db_revisions() -> set[str]:
    """Lê todas as revisões do banco direto de ``alembic_version``.

    Com múltiplos heads (branches de módulo), a tabela guarda uma linha por
    head — lemos todas. Não usa o CLI do alembic de propósito: quando o banco
    aponta para uma revisão que não existe mais nos arquivos, o CLI aborta
    antes de permitir qualquer reconciliação.
    """
    from sqlalchemy import create_engine, text
    from sqlalchemy.exc import ProgrammingError

    database_url = _get_database_url()
    if not database_url:
        logger.warning("DATABASE_URL não encontrada; assumindo banco sem revisão")
        return set()

    engine = create_engine(database_url)
    try:
        with engine.connect() as conn:
            try:
                rows = conn.execute(
                    text("SELECT version_num FROM alembic_version")
                ).fetchall()
            except ProgrammingError:
                # Banco novo, ainda sem tabela alembic_version.
                return set()
    finally:
        engine.dispose()
    return {row[0] for row in rows}


def _module_versions_dir(module_name: str) -> Path:
    """Diretório de migrations do módulo (fora do versions/ do sistema)."""
    return _get_api_dir() / "alembic" / "modulos" / module_name / "versions"


def _branch_label(module_name: str) -> str:
    """Branch label Alembic do módulo."""
    return f"mod_{module_name}"


def _version_locations_dirs() -> list[Path]:
    """Todos os diretórios de migrations conhecidos (core + módulos)."""
    api_dir = _get_api_dir()
    dirs = [api_dir / "alembic" / "versions"]
    modulos_base = api_dir / "alembic" / "modulos"
    if modulos_base.exists():
        dirs.extend(
            d / "versions" for d in sorted(modulos_base.iterdir()) if d.is_dir()
        )
    return dirs


def _all_revisions() -> set[str]:
    """Todas as revisões conhecidas nos arquivos (core + todos os módulos)."""
    revisions = set()
    for dest_dir in _version_locations_dirs():
        for filepath in dest_dir.glob("*.py"):
            revision = _revision_of(filepath)
            if revision:
                revisions.add(revision)
    return revisions


def _archive_legacy_files(
    legacy_files: list[Path],
    core_versions: Path,
    module_files: list[Path],
    db_revs: set[str],
) -> list[Path]:
    """Arquiva migrations legadas do módulo em ``versions/``, de cima para baixo.

    Mantém (com aviso) as que o banco referencia ou que são âncora
    ``down_revision`` de um arquivo que sobrevive — sem elas o head do core
    fica sem pai e todo comando alembic quebra. Retorna as mantidas.
    """
    pattern = r'^down_revision(?:\s*:\s*\w+(?:\s*\|\s*None)?)?\s*=\s*"([^"]+)"'

    def refs_of(paths: list[Path]) -> set[str]:
        refs = set()
        for fp in paths:
            try:
                content = fp.read_text(encoding="utf-8")
            except OSError:
                continue
            match = re.search(pattern, content, re.MULTILINE)
            if match:
                refs.add(match.group(1))
        return refs

    def num(filepath: Path) -> int:
        match = re.match(r"^(\d+)_", filepath.name)
        return int(match.group(1)) if match else 0

    kept: list[Path] = []
    archived: set[Path] = set()
    for filepath in sorted(legacy_files, key=num, reverse=True):
        survivors = [fp for fp in core_versions.glob("*.py") if fp not in archived] + [
            fp for fp in module_files if fp not in archived
        ]
        revision = _revision_of(filepath)
        if revision in db_revs or revision in refs_of(survivors):
            logger.warning(
                "Migration legada %s ainda referenciada pelo banco ou pela "
                "cadeia do core — mantida; limpe com o procedimento de "
                "emergência (docs/DATABASE.md)",
                filepath.name,
            )
            kept.append(filepath)
            continue
        dest = _archive_unapplied_migration(filepath)
        logger.info("Migration legada arquivada em: %s", dest)
        archived.add(filepath)
    return kept


def _highest_module_number() -> int:
    """Maior número de prefixo de migration de módulo em qualquer diretório.

    Numeração global única: dois módulos com o mesmo ``migration_start_number``
    produziriam revision IDs duplicados, que o Alembic sobrescreve em silêncio.
    """
    highest = 99
    for dest_dir in _version_locations_dirs():
        for filepath in dest_dir.glob("*.py"):
            match = re.match(r"^(\d{3,})_", filepath.name)
            if match:
                number = int(match.group(1))
                if number > highest:
                    highest = number
    return highest


def _archive_unapplied_migration(filepath: Path) -> Path:
    """Move uma migration não aplicada para o backup do import.

    Deixá-la em ``alembic/versions`` criaria múltiplos heads e quebraria
    ``upgrade heads``; apagá-la perderia o histórico.
    """
    dest_dir = _get_import_dir() / BACKUP_DIRNAME / "unapplied_migrations"
    dest = dest_dir / filepath.name
    try:
        dest_dir.mkdir(parents=True, exist_ok=True)
        shutil.move(str(filepath), str(dest))
    except PermissionError as exc:
        raise RuntimeError(
            f"Não foi possível arquivar a migration não aplicada {filepath}: {exc}. "
            "Resolva manualmente antes de atualizar."
        ) from exc
    return dest


def _revision_of(filepath: Path) -> str | None:
    """Extrai o ``revision`` de um arquivo de migration."""
    try:
        content = filepath.read_text(encoding="utf-8")
    except OSError:
        return None
    match = re.search(
        r'^revision(?:\s*:\s*\w+(?:\s*\|\s*None)?)?\s*=\s*"([^"]+)"',
        content,
        re.MULTILINE,
    )
    return match.group(1) if match else None


def _module_migration_files(dest_dir: Path, module_name: str) -> list[Path]:
    """Migrations do módulo (numeradas >= 100), ordenadas pela numeração."""
    needle = module_name.lower()
    found = []
    for filepath in dest_dir.glob("*.py"):
        match = re.match(r"^(\d{3,})_", filepath.name)
        if not match:
            continue
        try:
            content = filepath.read_text(encoding="utf-8").lower()
        except OSError:
            continue
        if needle in content or needle in filepath.name.lower():
            found.append((int(match.group(1)), filepath))
    return [filepath for _, filepath in sorted(found)]


def _rewrite_migration(
    content: str, revision: str, down_revision: str, branch_label: str | None
) -> str:
    """Reescreve revision/down_revision/branch_labels mantendo o restante.

    ``branch_label`` só na primeira migration da branch (ponto de fork) —
    as demais herdam a branch pela cadeia de ``down_revision``; o Alembic
    rejeita o mesmo label em duas revisions.
    """
    content = re.sub(
        r'^revision(?:\s*:\s*\w+(?:\s*\|\s*None)?)?\s*=\s*"[^"]*"',
        f'revision: str = "{revision}"',
        content,
        count=1,
        flags=re.MULTILINE,
    )
    content = re.sub(
        r"^down_revision(?:\s*:\s*\w+(?:\s*\|\s*None)?)?\s*=\s*[^#\n]+",
        f'down_revision: str | None = "{down_revision}"',
        content,
        count=1,
        flags=re.MULTILINE,
    )
    if branch_label:
        labels_line = f'branch_labels: str | list[str] = "{branch_label}"'
    else:
        labels_line = "branch_labels: str | list[str] | None = None"
    labels_pattern = r"^branch_labels(?:\s*:\s*[^=]+)?\s*=\s*[^#\n]+"
    if re.search(labels_pattern, content, flags=re.MULTILINE):
        content = re.sub(
            labels_pattern, labels_line, content, count=1, flags=re.MULTILINE
        )
    else:
        content = re.sub(
            r"^(down_revision[^\n]+\n)",
            r"\1" + labels_line + "\n",
            content,
            count=1,
            flags=re.MULTILINE,
        )
    return content


def _remove_new_migrations(module_name: str, before: set[Path]) -> None:
    """Remove migrations copiadas por esta execução (rollback de atualização).

    ``before`` cobre core ``versions/`` **e** o dir do módulo.
    """
    dirs = [_get_api_dir() / "alembic" / "versions", _module_versions_dir(module_name)]
    for versions_dir in dirs:
        if not versions_dir.exists():
            continue
        for filepath in versions_dir.glob("*.py"):
            if filepath in before:
                continue
            content = filepath.read_text(encoding="utf-8", errors="ignore")
            if module_name in filepath.name or module_name in content:
                filepath.unlink(missing_ok=True)
                logger.info("Migration nova removida no rollback: %s", filepath.name)


_ORPHAN_RECOVERY_HINT = (
    "Recuperação de emergência: compare `SELECT version_num FROM alembic_version` "
    "com `alembic heads`, remova as linhas órfãs e reaplique:\n"
    "    DELETE FROM alembic_version WHERE version_num IN ('<revision órfã>');\n"
    "    make migrate\n"
    "Detalhes em docs/DATABASE.md (Migrations de módulos)."
)


def copy_migration(import_dir: Path) -> None:
    """Copia as migrations do módulo para o dir próprio com branch label.

    Regras (branch independente ``mod_<nome>``, forking no head nativo):
    - Branch do módulo aplicada (alguma revision do módulo em ``alembic_version``):
      mantém as migrations aplicadas, arquiva as não aplicadas e encadeia as
      novas a partir do head aplicado. Migrations aplicadas nunca são apagadas.
    - Branch não aplicada: arquiva as antigas (dir do módulo + legados em
      ``versions/``) e encadeia a nova cadeia no head nativo do sistema.
    - Banco em revisão órfã (não existe em nenhum dir conhecido): recusa com
      instrução de recuperação — nunca carimbar por cima de estado perdido.
    - Migrations legadas em ``versions/`` cuja revision está no banco ficam
      (senão o alembic ficaria sem resolver); as demais são arquivadas.
    """
    src_dir = import_dir / "migration"
    api_dir = _get_api_dir()
    core_versions = api_dir / "alembic" / "versions"

    if not src_dir.exists():
        logger.warning("Diretório migration não encontrado: %s", src_dir)
        return

    migration_files = sorted(
        [f for f in src_dir.glob("*.py") if f.name != "__init__.py"]
    )
    if not migration_files:
        logger.warning("Nenhum arquivo de migration em %s", src_dir)
        return

    manifest = json.loads((import_dir / "module.json").read_text(encoding="utf-8"))
    module_name = manifest["module_name"]
    start_num = int(manifest.get("migration_start_number", 100))
    label = _branch_label(module_name)
    module_dir = _module_versions_dir(module_name)

    native_rev = _get_last_native_revision(core_versions)
    if not native_rev:
        logger.error("Nenhuma migration nativa encontrada para encadear")
        return

    db_revs = _get_db_revisions()
    module_files = (
        _module_migration_files(module_dir, module_name) if module_dir.exists() else []
    )
    legacy_files = _module_migration_files(core_versions, module_name)
    known_revisions = _all_revisions()

    applied_in_db = [
        i + 1
        for i, filepath in enumerate(module_files)
        if _revision_of(filepath) in db_revs
    ]

    if applied_in_db:
        # Branch aplicada: mantém até o head aplicado, arquiva o resto.
        applied_count = applied_in_db[-1]
        applied_head = _revision_of(module_files[applied_count - 1])
        if len(migration_files) < applied_count:
            raise RuntimeError(
                f"O zip traz {len(migration_files)} migration(s) mas a branch "
                f"'{label}' já tem {applied_count} aplicada(s) no banco. O zip "
                "precisa repetir a cadeia já aplicada (migrations antigas) "
                "seguidas das novas — reexporte o módulo completo com o "
                "`make release` do projeto standalone."
            )
        logger.info(
            "Banco em %s (branch %s): %d migration(s) aplicada(s) mantida(s)",
            applied_head,
            label,
            applied_count,
        )
        for stale in module_files[applied_count:]:
            dest = _archive_unapplied_migration(stale)
            logger.info("Migration não aplicada arquivada em: %s", dest)
        _archive_legacy_files(
            legacy_files, core_versions, module_files[:applied_count], db_revs
        )
        module_files = module_files[:applied_count]
        chain_rev = applied_head
        applied_count_for_numbering = applied_count
    elif db_revs - known_revisions:
        orphan = sorted(db_revs - known_revisions)[0]
        raise RuntimeError(
            f"O banco referencia a revision '{orphan}', que não existe mais nos "
            f"arquivos de migração. {_ORPHAN_RECOVERY_HINT}"
        )
    else:
        # Branch não aplicada: arquiva antigas (dir do módulo + legados).
        for filepath in module_files:
            dest = _archive_unapplied_migration(filepath)
            logger.info("Migration não aplicada arquivada em: %s", dest)
        _archive_legacy_files(legacy_files, core_versions, [], db_revs)
        module_files = []
        chain_rev = native_rev
        applied_count_for_numbering = 0

    next_num = max(
        start_num + applied_count_for_numbering,
        _highest_module_number() + 1,
    )
    module_dir.mkdir(parents=True, exist_ok=True)

    # Revisions já dentro da branch do módulo: as que ficaram aplicadas
    # (ou recém-escritas nesta execução) herdam o label — rotular de novo
    # faz o Alembic rejeitar a branch inteira.
    module_chain = {_revision_of(fp) for fp in module_files} - {None}

    for offset, source in enumerate(migration_files[applied_count_for_numbering:]):
        rev_num = next_num + offset
        rev = str(rev_num).zfill(max(3, len(str(rev_num))))

        content = source.read_text(encoding="utf-8")
        content = _rewrite_migration(
            content, rev, chain_rev, label if chain_rev not in module_chain else None
        )
        module_chain.add(rev)

        name = re.sub(r"^\d+_", "", source.name)
        new_name = f"{rev}_{name}"
        dest_path = module_dir / new_name
        dest_path.write_text(content, encoding="utf-8")
        logger.info(
            "Migration copiada: %s -> alembic/modulos/%s/versions/%s "
            "(revision %s, down_revision %s, branch %s)",
            source.name,
            module_name,
            new_name,
            rev,
            chain_rev,
            label,
        )
        chain_rev = rev

    _register_version_location(module_name)


def register_router(manifest: dict, force: bool, main_py: Path | None = None) -> None:
    module_name = manifest["module_name"]
    api_dir = _get_api_dir()
    if main_py is None:
        main_py = api_dir / "app" / "main.py"

    content = main_py.read_text(encoding="utf-8")

    routers_dir = api_dir / "app" / "modules" / module_name / "routers"
    if not routers_dir.exists():
        logger.warning("Diretório de routers não encontrado: %s", routers_dir)
        return

    router_files = [
        f.stem for f in routers_dir.glob("*_router.py") if f.stem != "__init__"
    ]
    if not router_files:
        logger.warning("Nenhum router encontrado em %s", routers_dir)
        return

    new_imports = []
    new_includes = []
    for router_file in sorted(router_files):
        # Prefixa com module_name para evitar colisao entre modulos
        base_var = (
            router_file if router_file.endswith("_router") else f"{router_file}_router"
        )
        var_name = f"{module_name}_{base_var}"
        import_line = f"from app.modules.{module_name}.routers.{router_file} import router as {var_name}"
        include_line = f"app.include_router({var_name})"
        if import_line not in content:
            new_imports.append(import_line)
        if include_line not in content:
            new_includes.append(include_line)

    if not new_imports and not new_includes:
        logger.info("Routers já registrados em main.py")
        return

    lines = content.splitlines(keepends=True)
    last_import_idx = None
    last_include_idx = None

    for i, line in enumerate(lines):
        if "from app." in line and "import router as" in line:
            last_import_idx = i
        if "app.include_router(" in line:
            last_include_idx = i

    if last_import_idx is not None and new_imports:
        for imp in reversed(new_imports):
            lines.insert(last_import_idx + 1, imp + "\n")
            if last_include_idx is not None and last_include_idx >= last_import_idx:
                last_include_idx += 1

    if last_include_idx is not None and new_includes:
        for inc in reversed(new_includes):
            lines.insert(last_include_idx + 1, inc + "\n")

    main_py.write_text("".join(lines), encoding="utf-8")
    logger.info("Routers registrados em main.py: %s", router_files)


def register_router_sqlserver(
    manifest: dict, force: bool, main_py: Path | None = None
) -> None:
    module_name = manifest["module_name"]
    api_dir = _get_sqlserver_api_dir()
    if main_py is None:
        main_py = api_dir / "app" / "main.py"
        router_base = api_dir
    else:
        router_base = main_py.parent

    content = main_py.read_text(encoding="utf-8")

    routers_dir = router_base / "app" / "modules" / module_name / "routers"
    if not routers_dir.exists():
        logger.warning("Diretório de routers não encontrado: %s", routers_dir)
        return

    router_files = [
        f.stem for f in routers_dir.glob("*_router.py") if f.stem != "__init__"
    ]
    if not router_files:
        logger.warning("Nenhum router encontrado em %s", routers_dir)
        return

    new_imports = []
    new_includes = []
    for router_file in sorted(router_files):
        base_var = (
            router_file if router_file.endswith("_router") else f"{router_file}_router"
        )
        var_name = f"{module_name}_{base_var}"
        import_line = f"from app.modules.{module_name}.routers.{router_file} import router as {var_name}"
        include_line = f"app.include_router({var_name})"
        if import_line not in content:
            new_imports.append(import_line)
        if include_line not in content:
            new_includes.append(include_line)

    if not new_imports and not new_includes:
        logger.info("Routers ja registrados em sqlserver main.py")
        return

    lines = content.splitlines(keepends=True)
    last_import_idx = None
    last_include_idx = None

    for i, line in enumerate(lines):
        if "from app." in line and "import router as" in line:
            last_import_idx = i
        if "app.include_router(" in line:
            last_include_idx = i

    if last_import_idx is not None and new_imports:
        for imp in reversed(new_imports):
            lines.insert(last_import_idx + 1, imp + "\n")
            if last_include_idx is not None and last_include_idx >= last_import_idx:
                last_include_idx += 1

    if last_include_idx is not None and new_includes:
        for inc in reversed(new_includes):
            lines.insert(last_include_idx + 1, inc + "\n")

    main_py.write_text("".join(lines), encoding="utf-8")
    logger.info("Routers registrados em sqlserver main.py: %s", router_files)


def register_dependency(
    manifest: dict, force: bool, deps_py: Path | None = None
) -> None:
    module_name = manifest["module_name"]
    api_dir = _get_api_dir()
    if deps_py is None:
        deps_py = api_dir / "app" / "auth" / "dependencies.py"

    content = deps_py.read_text(encoding="utf-8")

    repos_dir = api_dir / "app" / "modules" / module_name / "repositories"
    svcs_dir = api_dir / "app" / "modules" / module_name / "services"
    if not repos_dir.exists() or not svcs_dir.exists():
        logger.warning("Diretório de repositories/services não encontrado")
        return

    repo_files = [
        f.stem for f in repos_dir.glob("*_repository.py") if f.stem != "__init__"
    ]
    svc_files = [f.stem for f in svcs_dir.glob("*_service.py") if f.stem != "__init__"]

    marker = "# --- Versões vinculadas das permissões ---"
    if marker not in content:
        logger.warning("Marker não encontrado em dependencies.py")
        return

    # Coleta classes reais de todos os arquivos do módulo
    repo_classes: dict[str, str] = {}  # class_name -> file_stem
    svc_classes: dict[str, str] = {}
    for repo_file in sorted(repo_files):
        for cls in _get_class_names(repos_dir / f"{repo_file}.py"):
            repo_classes[cls] = repo_file
    for svc_file in sorted(svc_files):
        for cls in _get_class_names(svcs_dir / f"{svc_file}.py"):
            svc_classes[cls] = svc_file

    new_imports = []
    new_factories = []

    # Gera imports para cada classe encontrada
    for cls, stem in {**repo_classes, **svc_classes}.items():
        pkg = "repositories" if cls in repo_classes else "services"
        import_line = f"from app.modules.{module_name}.{pkg}.{stem} import {cls}"
        if import_line not in content:
            new_imports.append(import_line)

    # Gera factory: para cada Service, busca Repository correspondente
    for svc_cls, svc_file in sorted(svc_classes.items()):
        repo_cls = svc_cls.removesuffix("Service") + "Repository"
        if repo_cls not in repo_classes:
            logger.warning(
                "Repository %s não encontrado para Service %s", repo_cls, svc_cls
            )
            continue
        entity = svc_file.removesuffix("_service")
        factory_name = (
            f"get_{module_name}_{entity}_service"
            if entity != module_name
            else f"get_{module_name}_service"
        )
        factory_sig = f"def {factory_name}(db: Session = Depends(get_db)) -> {svc_cls}:"
        if factory_sig not in content:
            new_factories.append(
                f"{factory_sig}\n"
                f'    """Factory para o {svc_cls}."""\n'
                f"    repository = {repo_cls}(db)\n"
                f"    return {svc_cls}(repository)\n"
            )

    if not new_imports and not new_factories:
        logger.info("Dependencies já registrados em dependencies.py")
        return

    block = "\n".join(new_imports) + "\n\n" + "\n\n".join(new_factories) + "\n\n"
    content = content.replace(marker, block + marker)
    deps_py.write_text(content, encoding="utf-8")
    logger.info("Dependencies registrados em dependencies.py")


def register_alembic_import(
    manifest: dict, force: bool, env_py: Path | None = None
) -> None:
    module_name = manifest["module_name"]
    api_dir = _get_api_dir()
    if env_py is None:
        env_py = api_dir / "alembic" / "env.py"

    content = env_py.read_text(encoding="utf-8")

    models_dir = api_dir / "app" / "modules" / module_name / "models"
    if not models_dir.exists():
        logger.warning("Diretório de models não encontrado: %s", models_dir)
        return

    model_files = [f.stem for f in models_dir.glob("*.py") if f.stem != "__init__"]

    marker = "from app.modules.portal.models.portal import Aba, Modulo  # noqa: F401"
    if marker not in content:
        logger.warning("Marker não encontrado em alembic/env.py")
        return

    new_imports = []
    for model_file in sorted(model_files):
        entity = _snake_to_pascal(model_file)
        import_line = f"from app.modules.{module_name}.models.{model_file} import {entity}  # noqa: F401"
        if import_line not in content:
            new_imports.append(import_line)

    if not new_imports:
        logger.info("Imports já registrados em alembic/env.py")
        return

    content = content.replace(marker, marker + "\n" + "\n".join(new_imports))
    env_py.write_text(content, encoding="utf-8")
    logger.info("Imports registrados em alembic/env.py: %s", model_files)


def _register_version_location(module_name: str) -> None:
    """Adiciona o dir de migrations do módulo ao ``version_locations`` do ini.

    Manipulação por linha (não configparser) para preservar comentários.
    Idempotente: token já presente → no-op.
    """
    ini_path = _get_api_dir() / "alembic.ini"
    if not ini_path.exists():
        logger.warning("alembic.ini não encontrado em %s", ini_path)
        return
    token = f"%(here)s/alembic/modulos/{module_name}/versions"
    core = "%(here)s/alembic/versions"
    lines = ini_path.read_text(encoding="utf-8").splitlines(keepends=True)

    for index, line in enumerate(lines):
        if line.strip().startswith("version_locations"):
            if token in line:
                return
            paths = line.rstrip("\r\n").split("=", 1)[1].strip()
            lines[index] = (
                f"version_locations = {os.pathsep.join([paths, token])}\r\n"
                if "\r\n" in line
                else f"version_locations = {os.pathsep.join([paths, token])}\n"
            )
            ini_path.write_text("".join(lines), encoding="utf-8")
            return

    # Primeiro módulo: cria as duas linhas após prepend_sys_path (seção [alembic]).
    insert_at = None
    for index, line in enumerate(lines):
        if line.strip().startswith("prepend_sys_path"):
            insert_at = index + 1
            break
    if insert_at is None:
        for index, line in enumerate(lines):
            if line.strip().startswith("[alembic]"):
                insert_at = index + 1
                break
    block = [
        "version_path_separator = os\n",
        f"version_locations = {os.pathsep.join([core, token])}\n",
    ]
    lines[insert_at:insert_at] = block
    ini_path.write_text("".join(lines), encoding="utf-8")
    logger.info("version_locations atualizado no alembic.ini: %s", token)


def _unregister_version_location(module_name: str) -> None:
    """Remove o dir do módulo do ``version_locations``; sem módulos, limpa as linhas."""
    ini_path = _get_api_dir() / "alembic.ini"
    if not ini_path.exists():
        return
    token = f"%(here)s/alembic/modulos/{module_name}/versions"
    core = "%(here)s/alembic/versions"
    lines = ini_path.read_text(encoding="utf-8").splitlines(keepends=True)

    for index, line in enumerate(lines):
        if line.strip().startswith("version_locations") and token in line:
            paths = line.rstrip("\r\n").split("=", 1)[1].strip()
            remaining = [p for p in paths.split(os.pathsep) if p != token]
            if remaining == [core]:
                # Só o core sobra: remove as duas linhas do ini.
                remaining_lines = [
                    kept
                    for kept in lines
                    if not kept.strip().startswith("version_locations")
                    and not kept.strip().startswith("version_path_separator")
                ]
                lines = remaining_lines
            else:
                eol = "\r\n" if "\r\n" in line else "\n"
                lines[index] = f"version_locations = {os.pathsep.join(remaining)}{eol}"
            ini_path.write_text("".join(lines), encoding="utf-8")
            return


def _get_venv_python() -> str:
    """Retorna o caminho do Python do venv único da raiz, se existir."""
    venv_python = _get_monorepo_root() / ".venv" / "Scripts" / "python.exe"
    if venv_python.exists():
        return str(venv_python)
    venv_python = _get_monorepo_root() / ".venv" / "bin" / "python"
    if venv_python.exists():
        return str(venv_python)
    return sys.executable


def _module_tables_state(db_url: str, tables: list, schema: str | None) -> str:
    """Estado das tabelas do módulo no banco: 'all' | 'none' | 'partial'.

    Usa o inspector (funciona em PostgreSQL e SQLite nos testes; para SQLite
    o schema é ignorado, pois não há schemas qualificados).
    """
    from sqlalchemy import create_engine, inspect

    engine = create_engine(db_url)
    try:
        inspector = inspect(engine)
        if engine.dialect.name == "sqlite":
            existing = set(inspector.get_table_names())
        elif schema:
            existing = set(inspector.get_table_names(schema=schema))
        else:
            existing = set(inspector.get_table_names())
    finally:
        engine.dispose()
    present = [t for t in tables if t in existing]
    if not present:
        return "none"
    if len(present) == len(tables):
        return "all"
    return "partial"


def run_migrations(module_name: str) -> None:
    """Executa as migrations do sistema + módulos (ou adota via stamp).

    A decisão vive aqui — o CLI do import e o runner em background do router
    chamam o mesmo caminho:
    - Branch do módulo aplicada (ou tabelas ausentes) → ``alembic upgrade heads``.
    - Branch não aplicada e TODAS as tabelas do manifest existem (módulo re-
      importado sobre tables órfãs de chain, ex. pós-recuperação do incidente)
      → ``alembic stamp mod_<nome>@head``, com aviso de que mudanças de schema
      novas ficam pendentes de revisão manual.
    - Tabelas parcialmente existentes ou manifest sem ``tables`` → recusa.
    """
    api_dir = _get_api_dir()
    python_exe = _get_venv_python()
    cmd = [python_exe, "-m", "alembic", "upgrade", "heads"]

    manifest_path = api_dir / "app" / "modules" / module_name / "module.json"
    manifest = None
    if manifest_path.exists():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            logger.warning("module.json do backend ilegível: %s", exc)

    db_revs = _get_db_revisions()
    module_revs = {
        rev
        for filepath in _module_versions_dir(module_name).glob("*.py")
        if (rev := _revision_of(filepath))
    }
    if manifest and not (db_revs & module_revs):
        tables = manifest.get("tables") or []
        if not tables:
            raise RuntimeError(
                f"module.json de '{module_name}' sem 'tables'. Adicione a lista "
                "de tabelas do módulo ao manifesto — sem ela não há como decidir "
                "com segurança entre stamp e create."
            )
        state = _module_tables_state(
            _get_database_url(), tables, manifest.get("schema_name")
        )
        if state == "all":
            logger.warning(
                "Tabelas de '%s' já existem no banco sem rastreio da branch — "
                "adotando via stamp. Mudanças de schema da nova versão além das "
                "já aplicadas ficam pendentes: revise antes de depender delas.",
                module_name,
            )
            cmd = [
                python_exe,
                "-m",
                "alembic",
                "stamp",
                f"{_branch_label(module_name)}@head",
            ]
        elif state == "partial":
            raise RuntimeError(
                f"Tabelas de '{module_name}' parcialmente existentes no banco — "
                "estado inconsistente: nem stamp nem create é seguro. Resolva "
                "manualmente (dropar as tabelas do módulo ou stampar a branch) "
                "antes de importar."
            )

    logger.info("Usando Python: %s", python_exe)
    try:
        result = subprocess.run(
            cmd,
            cwd=api_dir,
            capture_output=True,
            text=True,
            check=False,
            timeout=120,
            env=_alembic_env(),
        )
    except subprocess.TimeoutExpired:
        raise RuntimeError(
            "Migration excedeu timeout de 120s. Verifique o banco de dados."
        )
    except KeyboardInterrupt:
        raise RuntimeError("Migration interrompida pelo usuário.")
    if result.returncode != 0:
        hint = ""
        if "Can't locate revision" in (
            result.stderr or ""
        ) or "Can't locate revision" in (result.stdout or ""):
            hint = f"\n{_ORPHAN_RECOVERY_HINT}"
        raise RuntimeError(
            f"Migration falhou:\nSTDOUT: {result.stdout}\nSTDERR: {result.stderr}{hint}"
        )
    logger.info("Migrations executadas com sucesso")


def register_menu(manifest: dict) -> None:
    module_name = manifest["module_name"]
    label = manifest.get("menu_label", module_name)
    frontend_tabs = manifest.get("frontend_tabs", [])

    logger.info(
        "Módulo importado: %s (%d abas disponíveis). "
        "Associe as abas manualmente no Portal → Estrutura.",
        label,
        len(frontend_tabs),
    )
    for tab in frontend_tabs:
        tab_name = tab.get("name", module_name)
        tab_url = tab.get("url", "")
        logger.info("  - %s: %s", tab_name, tab_url)


def rollback(
    backup_dir: Path | None, module_name: str, target_api: str = "postgres"
) -> None:
    if not backup_dir or not backup_dir.exists():
        logger.warning("Nada para restaurar")
        return

    api_dir = _get_api_dir() if target_api == "postgres" else _get_sqlserver_api_dir()
    restored = 0
    for f in backup_dir.iterdir():
        if f.name == "main.py":
            dest = api_dir / "app" / "main.py"
        elif f.name == "dependencies.py":
            dest = api_dir / "app" / "auth" / "dependencies.py"
        elif f.name == "env.py":
            dest = api_dir / "alembic" / "env.py"
        elif f.name == "alembic.ini":
            dest = api_dir / "alembic.ini"
        else:
            continue
        shutil.copy2(f, dest)
        restored += 1
        logger.info("Restaurado: %s -> %s", f, dest)

    backend_backup = backup_dir / "backend"
    if backend_backup.exists():
        dest = api_dir / "app" / "modules" / module_name
        shutil.rmtree(dest, ignore_errors=True)
        shutil.copytree(backend_backup, dest)
        restored += 1
        logger.info("Backend restaurado: %s", dest)

    frontend_backup = backup_dir / "frontend"
    if frontend_backup.exists():
        frontend_base = _get_frontend_dir() / "modules"
        for item in frontend_backup.iterdir():
            dest = frontend_base / item.name
            shutil.rmtree(dest, ignore_errors=True)
            shutil.copytree(item, dest)
            restored += 1
            logger.info("Frontend restaurado: %s", dest)

    logger.info("Rollback concluído: %d arquivos restaurados", restored)


def _log_step(step_name: str, start: float) -> float:
    """Loga duração de um passo e retorna o novo timestamp."""
    elapsed = time.time() - start
    print(f"[TIMING] Passo '{step_name}' completado em {elapsed:.2f}s", flush=True)
    return time.time()


def import_module(
    module_name: str,
    import_dir: Path,
    force: bool = False,
    dry_run: bool = False,
    skip_migrations: bool = False,
    skip_install: bool = False,
    target_api: str = "postgres",
) -> dict:
    steps = []
    backup_path = None
    migrations_before: set[Path] | None = None
    versions_dir = _get_api_dir() / "alembic" / "versions"

    _tick = time.time()
    try:
        manifest = validate_manifest(import_dir)
        if manifest["module_name"] != module_name:
            raise ValueError(
                f"Zip pertence ao módulo '{manifest['module_name']}', não '{module_name}'"
            )
        if target_api == "postgres":
            manifest_target = manifest.get("target_api", "postgres")
            if manifest_target != "postgres":
                logger.info(
                    "Usando target_api='%s' do module.json (CLI não especificou)",
                    manifest_target,
                )
            target_api = manifest_target
        is_frontend_only = manifest.get("frontend_only", False)
        api_dir = (
            _get_api_dir() if target_api == "postgres" else _get_sqlserver_api_dir()
        )
        is_update = (api_dir / "app" / "modules" / module_name).exists()
        steps.append("Manifesto validado")
        _tick = _log_step("validate_manifest", _tick)

        if not dry_run:
            try:
                backup_path = backup_existing(manifest, target_api=target_api)
            except Exception as exc:
                logger.warning("Backup ignorado: %s — continuando", exc)
                backup_path = None
        steps.append("Backup concluído")
        _tick = _log_step("backup_existing", _tick)

        if not dry_run:
            copy_backend(import_dir, module_name, force, target_api=target_api)
            # Copia module.json para o backend (para scan/remover)
            manifest_src = import_dir / "module.json"
            if manifest_src.exists():
                manifest_dest = (
                    api_dir / "app" / "modules" / module_name / "module.json"
                )
                manifest_dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(manifest_src, manifest_dest)
        steps.append("Backend copiado")
        _tick = _log_step("copy_backend", _tick)

        if not dry_run and is_update:
            _clean_main_py(api_dir / "app" / "main.py", module_name, steps)
            if target_api != "sqlserver":
                _clean_registrations(module_name, steps)
            steps.append("Registros antigos do módulo limpos")

        if not dry_run:
            merge_requirements(import_dir, skip_install=skip_install)
        steps.append("Requirements mesclados")
        _tick = _log_step("merge_requirements", _tick)

        if not dry_run:
            copy_frontend(import_dir, module_name, force)
        steps.append("Frontend copiado")
        _tick = _log_step("copy_frontend", _tick)

        if not dry_run:
            if target_api != "sqlserver":
                module_dir = _module_versions_dir(module_name)
                migrations_before = set(versions_dir.glob("*.py"))
                if module_dir.exists():
                    migrations_before |= set(module_dir.glob("*.py"))
                copy_migration(import_dir)
        steps.append("Migration copiada")
        _tick = _log_step("copy_migration", _tick)

        if not dry_run and not is_frontend_only:
            if target_api == "sqlserver":
                register_router_sqlserver(manifest, force)
            else:
                register_router(manifest, force)
        steps.append("Router registrado")
        _tick = _log_step("register_router", _tick)

        if not dry_run and not is_frontend_only:
            if target_api != "sqlserver":
                register_dependency(manifest, force)
        steps.append("Dependency registrado em dependencies.py")
        _tick = _log_step("register_dependency", _tick)

        if not dry_run and not is_frontend_only:
            if target_api != "sqlserver":
                register_alembic_import(manifest, force)
        steps.append("Import do model registrado no alembic/env.py")
        _tick = _log_step("register_alembic_import", _tick)

        if not dry_run:
            register_menu(manifest)
        steps.append("Menu registrado")
        _tick = _log_step("register_menu", _tick)

        if target_api != "sqlserver" and not is_frontend_only:
            if skip_migrations:
                steps.append("Migração adiada (executada em segundo plano)")
            else:
                if not dry_run:
                    run_migrations(module_name)
                    revs = sorted(_get_db_revisions())
                    steps.append(
                        f"Schema nas revisões: {', '.join(revs) or 'desconhecidas'}"
                    )
                steps.append("Migrations executadas")
        elif is_frontend_only:
            steps.append("Módulo frontend-only — sem migrações")
        else:
            steps.append("Módulo sqlserver — sem migrações necessárias")

        if is_update:
            steps.append(
                "Atualização concluída — reinicie a API para carregar o novo código"
            )

        return {"success": True, "steps": steps, "updated": is_update}

    except Exception as e:
        logger.error("Erro na importação: %s", str(e))
        if not dry_run and backup_path:
            rollback(backup_path, module_name, target_api)
        if migrations_before is not None:
            _remove_new_migrations(module_name, migrations_before)
        return {"success": False, "steps": steps, "error": str(e)}


def _clean_main_py(main_py: Path, module_name: str, steps: list) -> None:
    """Remove imports e include_router de um main.py."""
    if not main_py.exists():
        return
    content = main_py.read_text(encoding="utf-8")
    lines = content.splitlines(keepends=True)
    router_vars = []
    new_lines = []
    for line in lines:
        stripped = line.strip()
        if stripped.startswith(f"from app.modules.{module_name}.routers."):
            var_name = None
            if "import router as " in stripped:
                var_name = stripped.split("import router as ")[-1].rstrip(",")
            if var_name:
                router_vars.append(var_name)
            continue
        new_lines.append(line)

    final_lines = []
    for line in new_lines:
        stripped = line.strip()
        if any(stripped == f"app.include_router({var})" for var in router_vars):
            continue
        final_lines.append(line)

    if router_vars:
        main_py.write_text("".join(final_lines), encoding="utf-8")
        steps.append(
            f"Rotas removidas de {main_py.name}: {router_vars} (restart necessário)"
        )


def _clean_requirements_txt(module_name: str, api_dir: Path) -> bool:
    """Remove entradas do módulo no requirements.txt."""
    req_file = api_dir / "requirements.txt"
    if not req_file.exists():
        return False

    content = req_file.read_text(encoding="utf-8")
    marker = f"# === Módulo {module_name} ==="
    if marker not in content:
        return False

    lines = content.splitlines(keepends=True)
    cleaned = []
    skip = False
    for line in lines:
        if line.strip() == marker:
            skip = True
            continue
        if skip:
            if line.strip().startswith("#") or not line.strip():
                skip = False
                continue
            skip = False
            continue
        cleaned.append(line)

    req_file.write_text("".join(cleaned), encoding="utf-8")
    return True


def _clean_registrations(module_name: str, steps: list[str]) -> None:
    """Remove registros gerados pelo import em dependencies.py, env.py e requirements."""
    monorepo_root = _get_monorepo_root()

    deps_py = (
        monorepo_root / "apps" / "api-postgres" / "app" / "auth" / "dependencies.py"
    )
    if deps_py.exists():
        content = deps_py.read_text(encoding="utf-8")
        orig_len = len(content)
        # Remove imports do modulo
        content_clean = re.sub(
            rf"^from app\.modules\.{re.escape(module_name)}\..*\n?",
            "",
            content,
            flags=re.MULTILINE,
        )
        # Remove factories geradas pelo register_dependency (prefixo get_{module_name}_)
        content_clean = re.sub(
            rf"^def get_{re.escape(module_name)}_.*(?:\n[ \t]+.*)*\n?",
            "",
            content_clean,
            flags=re.MULTILINE,
        )
        # Fallback: remove qualquer linha restante que referencie o modulo
        lines = content_clean.splitlines(keepends=True)
        before_fallback = len(lines)
        module_path_prefix = f"app.modules.{module_name}."
        lines = [line for line in lines if module_path_prefix not in line]
        if len(lines) != before_fallback:
            content_clean = "".join(lines)
        content_clean = re.sub(r"\n{3,}", "\n\n", content_clean)
        if len(content_clean) != orig_len:
            deps_py.write_text(content_clean, encoding="utf-8")
            steps.append("Dependencies limpas em auth/dependencies.py")

    env_py = monorepo_root / "apps" / "api-postgres" / "alembic" / "env.py"
    if env_py.exists():
        content = env_py.read_text(encoding="utf-8")
        lines = [
            line
            for line in content.splitlines(keepends=True)
            if not line.strip().startswith(f"from app.modules.{module_name}.")
        ]
        if len(lines) != len(content.splitlines(keepends=True)):
            env_py.write_text("".join(lines), encoding="utf-8")
            steps.append("Imports removidos de alembic/env.py")

    api_postgres_dir = monorepo_root / "apps" / "api-postgres"
    if _clean_requirements_txt(module_name, api_postgres_dir):
        steps.append("Dependencias removidas do requirements.txt")


def _delete_module_db_rows(revisions: list, database_url: str) -> None:
    """Remove as linhas da branch do módulo de ``alembic_version``.

    Seguro: branches de módulo são independentes — nenhuma outra branch
    depende delas. Tabela inexistente (banco novo) é ignorada.
    """
    from sqlalchemy import bindparam, create_engine, text
    from sqlalchemy.exc import ProgrammingError

    engine = create_engine(database_url)
    try:
        with engine.begin() as conn:
            conn.execute(
                text(
                    "DELETE FROM alembic_version WHERE version_num IN :revs"
                ).bindparams(bindparam("revs", expanding=True)),
                {"revs": revisions},
            )
    except ProgrammingError:
        logger.info("alembic_version não existe no banco — nada a remover")
    finally:
        engine.dispose()


def remove_module(module_name: str) -> dict:
    """Remove um módulo importado, limpando todos os registros."""
    if module_name in MODULOS_SISTEMA:
        return {
            "success": False,
            "steps": [],
            "error": f"Módulo de sistema '{module_name}' não pode ser removido",
        }

    monorepo_root = _get_monorepo_root()
    steps = []

    frontend_dirs = []
    has_migrations = False

    versions_dirs = [
        api_dir / "alembic" / "versions"
        for sub_api in ["api-postgres", "api-sqlserver"]
        if (api_dir := monorepo_root / "apps" / sub_api).exists()
    ]

    # Revisões do módulo (dir novo + legados) ANTES de apagar QUALQUER arquivo —
    # desinstalar deixando a linha em alembic_version recriaria o incidente
    # ("Can't locate revision").
    module_revisions = []
    module_versions = _module_versions_dir(module_name)
    if module_versions.exists():
        module_revisions.extend(
            rev for f in module_versions.glob("*.py") if (rev := _revision_of(f))
        )
    for versions_dir in versions_dirs:
        if not versions_dir.exists():
            continue
        for f in versions_dir.glob("*.py"):
            if module_name in f.name or _module_in_file_content(f, module_name):
                rev = _revision_of(f)
                if rev:
                    module_revisions.append(rev)

    # Ordem segura: primeiro o registro do banco, depois os arquivos.
    database_url = _get_database_url()
    if module_revisions and database_url:
        try:
            _delete_module_db_rows(module_revisions, database_url)
            steps.append(
                f"Branch removida do alembic_version: {sorted(set(module_revisions))}"
            )
        except Exception as exc:
            logger.error("Banco inacessível ao remover '%s': %s", module_name, exc)
            return {
                "success": False,
                "steps": steps,
                "error": (
                    "Banco inacessível — remoção abortada para não deixar "
                    f"revision órfã ({sorted(set(module_revisions))}). "
                    "Verifique a conexão e tente de novo."
                ),
            }
    elif module_revisions:
        logger.warning(
            "DATABASE_URL não configurada: a linha da branch não foi removida do "
            "banco. Se as migrations foram aplicadas, execute: "
            "DELETE FROM alembic_version WHERE version_num IN (%s);",
            ", ".join(f"'{r}'" for r in sorted(set(module_revisions))),
        )

    # Tenta backend em api-postgres e api-sqlserver
    for sub_api in ["api-postgres", "api-sqlserver"]:
        api_dir = monorepo_root / "apps" / sub_api
        if not api_dir.exists():
            continue

        backend_dir = api_dir / "app" / "modules" / module_name
        if backend_dir.exists():
            # Lê module.json antes de deletar
            manifest_path = backend_dir / "module.json"
            if manifest_path.exists():
                try:
                    m = json.loads(manifest_path.read_text(encoding="utf-8"))
                    for tab in m.get("frontend_tabs", []):
                        url = tab.get("url", "")
                        parts = url.split("/")
                        if len(parts) >= 2:
                            frontend_dirs.append(parts[1])
                    if m.get("tables", []):
                        has_migrations = True
                except Exception:
                    pass

            shutil.rmtree(backend_dir)
            steps.append(f"Backend removido: apps/{sub_api}/app/modules/{module_name}/")

        # Clean main.py (roda mesmo se backend nao existir, pra limpar residuos)
        _clean_main_py(api_dir / "app" / "main.py", module_name, steps)

    # Scan migrations independente de module.json (cobre migracoes orfas)
    if not has_migrations:
        has_migrations = any(
            _module_in_file_content(f, module_name)
            for versions_dir in versions_dirs
            if versions_dir.exists()
            for f in versions_dir.glob("*.py")
        )

    # Frontend dirs (independente do backend)
    frontend_base = _get_frontend_dir() / "modules"
    if frontend_base.exists():
        for fd in sorted(set(frontend_dirs)):
            fd_path = frontend_base / fd
            if fd_path.exists():
                shutil.rmtree(fd_path)
                steps.append(f"Frontend removido: modules/{fd}/")
        # Fallback: remove diretorios que comecam com module_name
        for item in frontend_base.iterdir():
            if item.is_dir() and item.name.startswith(module_name):
                if item.name not in frontend_dirs:
                    shutil.rmtree(item, ignore_errors=True)
                    steps.append(f"Frontend removido (fallback): modules/{item.name}/")

    # Migration
    if has_migrations:
        for versions_dir in versions_dirs:
            if not versions_dir.exists():
                continue
            for f in sorted(versions_dir.glob("*"), reverse=True):
                if module_name in f.name or _module_in_file_content(f, module_name):
                    f.unlink()
                    steps.append(f"Migration removida: {f.name}")

    # Dir próprio do módulo (layout branch_labels) — NUNCA o modulos/ inteiro:
    # outros módulos instalados dependem dos próprios arquivos.
    if module_versions.exists():
        shutil.rmtree(module_versions.parent)
        modulos_base = module_versions.parent.parent
        try:
            modulos_base.rmdir()  # remove modulos/ se ficou vazio
        except OSError:
            pass
        steps.append(f"Migrations removidas: alembic/modulos/{module_name}/")
        _unregister_version_location(module_name)
        steps.append("version_locations removido do alembic.ini")

    _clean_registrations(module_name, steps)

    if not steps:
        logger.warning("Nada encontrado para remover: %s", module_name)
        return {
            "success": False,
            "steps": [],
            "error": f"Módulo '{module_name}' não encontrado",
        }

    logger.info("Módulo '%s' removido com sucesso", module_name)
    return {"success": True, "steps": steps}


def main():
    import logging

    logging.basicConfig(stream=sys.stderr, level=logging.INFO, format="%(message)s")
    structlog.configure(
        processors=[structlog.dev.ConsoleRenderer()],
        logger_factory=structlog.PrintLoggerFactory(sys.stderr),
        cache_logger_on_first_use=True,
    )

    parser = argparse.ArgumentParser(description="Importa ou remove módulo do GrindX")
    parser.add_argument("module_name", help="Nome do módulo (snake_case)")
    parser.add_argument(
        "--import-dir",
        help="Diretório com o conteúdo extraído do .zip (obrigatório na importação)",
    )
    parser.add_argument(
        "--force", action="store_true", help="Sobrescrever módulo existente"
    )
    parser.add_argument("--dry-run", action="store_true", help="Apenas simular")
    parser.add_argument(
        "--skip-migrations",
        action="store_true",
        help="Pular migrações (executar em background depois)",
    )
    parser.add_argument(
        "--target-api",
        default="postgres",
        choices=["postgres", "sqlserver"],
        help="API alvo: postgres (default) ou sqlserver",
    )
    parser.add_argument(
        "--remove",
        action="store_true",
        help="Remove módulo (dispensa --import-dir)",
    )
    parser.add_argument(
        "--skip-install",
        action="store_true",
        help="Pular pip install das dependências",
    )
    args = parser.parse_args()

    if args.remove:
        if not args.dry_run:
            result = remove_module(args.module_name)
        else:
            print(f"[DRY-RUN] Removeria módulo: {args.module_name}")
            result = {"success": True, "steps": ["DRY-RUN"]}
        print(json.dumps(result, indent=2, ensure_ascii=False))
        sys.exit(0 if result["success"] else 1)

    if not args.import_dir:
        print("ERRO: --import-dir é obrigatório para importar um módulo")
        sys.exit(1)

    import_dir = Path(args.import_dir)
    if not import_dir.exists():
        print(f"ERRO: Diretório não encontrado: {import_dir}")
        sys.exit(1)

    result = import_module(
        args.module_name,
        import_dir,
        force=args.force,
        dry_run=args.dry_run,
        skip_migrations=args.skip_migrations,
        skip_install=args.skip_install,
        target_api=args.target_api,
    )
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    print(json.dumps(result, indent=2, ensure_ascii=False), flush=True)
    sys.exit(0 if result["success"] else 1)


if __name__ == "__main__":
    main()
