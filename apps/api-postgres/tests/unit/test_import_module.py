"""Tests for register_router(), register_alembic_import(), and register_dependency() in import_module.py."""

import json
import textwrap
from unittest.mock import patch

import pytest

import scripts.import_module as import_module
from scripts.import_module import (
    _snake_to_pascal,
    copy_migration,
    register_alembic_import,
    register_dependency,
    register_router,
)

MAIN_PY_CONTENT = """\
from app.routers.health_router import router as health_router
from app.routers.usuario_router import router as usuario_router

app.include_router(health_router)
app.include_router(usuario_router)
"""

ALEMBIC_ENV_CONTENT = """\
from app.modules.iam.models.usuario import Usuario  # noqa: F401
from app.modules.org.models.empresa import Empresa  # noqa: F401
from app.modules.portal.models.portal import Aba, Modulo  # noqa: F401
"""

DEPENDENCIES_CONTENT = """\
from fastapi import Depends
from sqlalchemy.orm import Session

from app.auth.service import AuthService
from app.database import get_db


def get_auth_service(db: Session = Depends(get_db)) -> AuthService:
    \"\"\"Factory para o AuthService.\"\"\"
    return AuthService(db)


# --- Versões vinculadas das permissões ---


def require_role(*roles_permitidas: str):
    pass
"""


@pytest.fixture
def main_py(tmp_path):
    f = tmp_path / "main.py"
    f.write_text(MAIN_PY_CONTENT, encoding="utf-8")
    return f


@pytest.fixture
def env_py(tmp_path):
    f = tmp_path / "env.py"
    f.write_text(ALEMBIC_ENV_CONTENT, encoding="utf-8")
    return f


@pytest.fixture
def deps_py(tmp_path):
    f = tmp_path / "dependencies.py"
    f.write_text(DEPENDENCIES_CONTENT, encoding="utf-8")
    return f


@pytest.fixture
def import_mod():
    return import_module


def _mock_api_dir(
    tmp_path,
    module_name,
    router_files=None,
    repo_files=None,
    svc_files=None,
    model_files=None,
):
    """Create mock directory structure for a module."""
    api_dir = tmp_path / "apps" / "api-postgres"
    module_dir = api_dir / "app" / "modules" / module_name

    if router_files:
        routers_dir = module_dir / "routers"
        routers_dir.mkdir(parents=True)
        for name in router_files:
            (routers_dir / f"{name}.py").write_text(
                f"router = None  # {name}", encoding="utf-8"
            )

    if repo_files:
        repos_dir = module_dir / "repositories"
        repos_dir.mkdir(parents=True)
        for name in repo_files:
            entity = name.replace("_repository", "")
            (repos_dir / f"{name}.py").write_text(
                f"class {_snake_to_pascal(entity)}Repository: pass", encoding="utf-8"
            )

    if svc_files:
        svcs_dir = module_dir / "services"
        svcs_dir.mkdir(parents=True)
        for name in svc_files:
            entity = name.replace("_service", "")
            (svcs_dir / f"{name}.py").write_text(
                f"class {_snake_to_pascal(entity)}Service: pass", encoding="utf-8"
            )

    if model_files:
        models_dir = module_dir / "models"
        models_dir.mkdir(parents=True)
        for name in model_files:
            (models_dir / f"{name}.py").write_text(
                f"class {_snake_to_pascal(name)}: pass", encoding="utf-8"
            )

    return api_dir


class TestRegisterRouter:
    def test_generates_correct_import_path(self, main_py, tmp_path):
        _mock_api_dir(tmp_path, "projetos", router_files=["projetos_router"])
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_router(manifest, force=False, main_py=main_py)

        content = main_py.read_text(encoding="utf-8")
        assert (
            "from app.modules.projetos.routers.projetos_router import router as projetos_projetos_router"
            in content
        )
        assert "app.include_router(projetos_projetos_router)" in content

    def test_generates_correct_import_path_different_module(self, main_py, tmp_path):
        _mock_api_dir(tmp_path, "financeiro", router_files=["financeiro_router"])
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "financeiro"}
            register_router(manifest, force=False, main_py=main_py)

        content = main_py.read_text(encoding="utf-8")
        assert (
            "from app.modules.financeiro.routers.financeiro_router import router as financeiro_financeiro_router"
            in content
        )
        assert "app.include_router(financeiro_financeiro_router)" in content

    def test_multiple_routers(self, main_py, tmp_path):
        _mock_api_dir(
            tmp_path, "projetos", router_files=["projeto_router", "tarefa_router"]
        )
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_router(manifest, force=False, main_py=main_py)

        content = main_py.read_text(encoding="utf-8")
        assert (
            "from app.modules.projetos.routers.projeto_router import router as projetos_projeto_router"
            in content
        )
        assert (
            "from app.modules.projetos.routers.tarefa_router import router as projetos_tarefa_router"
            in content
        )
        assert "app.include_router(projetos_projeto_router)" in content
        assert "app.include_router(projetos_tarefa_router)" in content

    def test_no_routers_dir_returns_early(self, main_py, tmp_path):
        _mock_api_dir(tmp_path, "projetos")
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_router(manifest, force=False, main_py=main_py)

        content = main_py.read_text(encoding="utf-8")
        assert content == MAIN_PY_CONTENT

    def test_inserts_after_last_router_import(self, main_py, tmp_path):
        _mock_api_dir(tmp_path, "projetos", router_files=["projetos_router"])
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_router(manifest, force=False, main_py=main_py)

        lines = main_py.read_text(encoding="utf-8").splitlines()
        import_lines = [
            i
            for i, line in enumerate(lines)
            if "from app." in line and "import router as" in line
        ]
        assert import_lines[-1] == 2
        assert "from app.modules.projetos" in lines[2]

    def test_inserts_include_router_after_last_one(self, main_py, tmp_path):
        _mock_api_dir(tmp_path, "projetos", router_files=["projetos_router"])
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_router(manifest, force=False, main_py=main_py)

        lines = main_py.read_text(encoding="utf-8").splitlines()
        include_lines = [
            i for i, line in enumerate(lines) if "app.include_router(" in line
        ]
        assert (
            "app.include_router(projetos_projetos_router)" in lines[include_lines[-1]]
        )

    def test_idempotent_when_already_registered(self, main_py, tmp_path):
        _mock_api_dir(tmp_path, "projetos", router_files=["projetos_router"])
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_router(manifest, force=False, main_py=main_py)
            register_router(manifest, force=False, main_py=main_py)

        content = main_py.read_text(encoding="utf-8")
        assert (
            content.count(
                "from app.modules.projetos.routers.projetos_router import router as projetos_projetos_router"
            )
            == 1
        )
        assert content.count("app.include_router(projetos_projetos_router)") == 1

    def test_matches_new_style_imports_for_position(self, tmp_path):
        """When main.py already has a new-style module import, find the last one."""
        content = (
            "from app.routers.health_router import router as health_router\n"
            "from app.modules.iam.routers.iam_router import router as iam_router\n"
            "from app.modules.org.routers.org_router import router as org_router\n"
            "\n"
            "app.include_router(health_router)\n"
            "app.include_router(iam_router)\n"
            "app.include_router(org_router)\n"
        )
        main_py = tmp_path / "main.py"
        main_py.write_text(content, encoding="utf-8")

        _mock_api_dir(tmp_path, "projetos", router_files=["projetos_router"])
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_router(manifest, force=False, main_py=main_py)

        result = main_py.read_text(encoding="utf-8")
        lines = result.splitlines()
        import_lines = [
            i
            for i, line in enumerate(lines)
            if "from app." in line and "import router as" in line
        ]
        assert "from app.modules.projetos.routers" in lines[import_lines[-1]]


class TestRegisterAlembicImport:
    def test_adds_import_after_portal_marker(self, env_py, tmp_path):
        _mock_api_dir(tmp_path, "projetos", model_files=["projetos"])
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_alembic_import(manifest, force=False, env_py=env_py)

        content = env_py.read_text(encoding="utf-8")
        assert "from app.modules.projetos.models.projetos import" in content

    def test_import_after_portal_line(self, env_py, tmp_path):
        _mock_api_dir(tmp_path, "projetos", model_files=["projetos"])
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_alembic_import(manifest, force=False, env_py=env_py)

        lines = env_py.read_text(encoding="utf-8").splitlines()
        portal_idx = None
        projetos_idx = None
        for i, line in enumerate(lines):
            if "from app.modules.portal" in line:
                portal_idx = i
            if "from app.modules.projetos" in line:
                projetos_idx = i
        assert portal_idx is not None
        assert projetos_idx is not None
        assert projetos_idx == portal_idx + 1

    def test_idempotent_when_already_registered(self, env_py, tmp_path):
        _mock_api_dir(tmp_path, "projetos", model_files=["projetos"])
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_alembic_import(manifest, force=False, env_py=env_py)
            register_alembic_import(manifest, force=False, env_py=env_py)

        content = env_py.read_text(encoding="utf-8")
        assert content.count("from app.modules.projetos.models.projetos") == 1

    def test_correct_import_for_different_module(self, env_py, tmp_path):
        _mock_api_dir(tmp_path, "financeiro", model_files=["lancamento"])
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "financeiro"}
            register_alembic_import(manifest, force=False, env_py=env_py)

        content = env_py.read_text(encoding="utf-8")
        assert "from app.modules.financeiro.models.lancamento import" in content

    def test_multiple_models(self, env_py, tmp_path):
        _mock_api_dir(
            tmp_path, "projetos", model_files=["projeto", "tarefa", "recurso"]
        )
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_alembic_import(manifest, force=False, env_py=env_py)

        content = env_py.read_text(encoding="utf-8")
        assert "from app.modules.projetos.models.projeto import" in content
        assert "from app.modules.projetos.models.tarefa import" in content
        assert "from app.modules.projetos.models.recurso import" in content

    def test_no_models_dir_returns_early(self, env_py, tmp_path):
        _mock_api_dir(tmp_path, "projetos")
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_alembic_import(manifest, force=False, env_py=env_py)

        content = env_py.read_text(encoding="utf-8")
        assert content == ALEMBIC_ENV_CONTENT


class TestRegisterDependency:
    def test_adds_factory_before_marker(self, deps_py, tmp_path):
        _mock_api_dir(
            tmp_path,
            "projetos",
            repo_files=["projetos_repository"],
            svc_files=["projetos_service"],
        )
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_dependency(manifest, force=False, deps_py=deps_py)

        content = deps_py.read_text(encoding="utf-8")
        # When module_name == entity, factory is get_{module}_service (not get_{module}_{entity}_service)
        assert "def get_projetos_service" in content
        assert "# --- Versões vinculadas das permissões ---" in content

        marker_idx = content.index("# --- Versões vinculadas das permissões ---")
        factory_idx = content.index("def get_projetos_service")
        assert factory_idx < marker_idx

    def test_generates_correct_imports(self, deps_py, tmp_path):
        _mock_api_dir(
            tmp_path,
            "projetos",
            repo_files=["projetos_repository"],
            svc_files=["projetos_service"],
        )
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_dependency(manifest, force=False, deps_py=deps_py)

        content = deps_py.read_text(encoding="utf-8")
        assert (
            "from app.modules.projetos.repositories.projetos_repository import ProjetosRepository"
            in content
        )
        assert (
            "from app.modules.projetos.services.projetos_service import ProjetosService"
            in content
        )

    def test_generates_correct_factory_body(self, deps_py, tmp_path):
        _mock_api_dir(
            tmp_path,
            "projetos",
            repo_files=["projetos_repository"],
            svc_files=["projetos_service"],
        )
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_dependency(manifest, force=False, deps_py=deps_py)

        content = deps_py.read_text(encoding="utf-8")
        assert "repository = ProjetosRepository(db)" in content
        assert "return ProjetosService(repository)" in content

    def test_idempotent_when_already_registered(self, deps_py, tmp_path):
        _mock_api_dir(
            tmp_path,
            "projetos",
            repo_files=["projetos_repository"],
            svc_files=["projetos_service"],
        )
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_dependency(manifest, force=False, deps_py=deps_py)
            register_dependency(manifest, force=False, deps_py=deps_py)

        content = deps_py.read_text(encoding="utf-8")
        # When module_name == entity, factory is get_{module}_service
        assert content.count("def get_projetos_service") == 1

    def test_different_module(self, deps_py, tmp_path):
        _mock_api_dir(
            tmp_path,
            "financeiro",
            repo_files=["lancamento_repository"],
            svc_files=["lancamento_service"],
        )
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "financeiro"}
            register_dependency(manifest, force=False, deps_py=deps_py)

        content = deps_py.read_text(encoding="utf-8")
        assert (
            "from app.modules.financeiro.repositories.lancamento_repository import LancamentoRepository"
            in content
        )
        assert (
            "from app.modules.financeiro.services.lancamento_service import LancamentoService"
            in content
        )

    def test_no_repos_dir_returns_early(self, deps_py, tmp_path):
        _mock_api_dir(tmp_path, "projetos")
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_dependency(manifest, force=False, deps_py=deps_py)

        content = deps_py.read_text(encoding="utf-8")
        assert content == DEPENDENCIES_CONTENT

    def test_raises_when_no_marker(self, tmp_path):
        deps_py = tmp_path / "dependencies.py"
        deps_py.write_text("# empty\n", encoding="utf-8")

        _mock_api_dir(
            tmp_path,
            "projetos",
            repo_files=["projetos_repository"],
            svc_files=["projetos_service"],
        )
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_dependency(manifest, force=False, deps_py=deps_py)

        content = deps_py.read_text(encoding="utf-8")
        assert content == "# empty\n"

    def test_factory_inserted_before_marker_in_real_file(self, deps_py, tmp_path):
        """Verify the factory is positioned correctly relative to marker."""
        _mock_api_dir(
            tmp_path,
            "projetos",
            repo_files=["projetos_repository"],
            svc_files=["projetos_service"],
        )
        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {"module_name": "projetos"}
            register_dependency(manifest, force=False, deps_py=deps_py)

        lines = deps_py.read_text(encoding="utf-8").splitlines()
        marker_idx = None
        factory_idx = None
        for i, line in enumerate(lines):
            if "# --- Versões vinculadas das permissões ---" in line:
                marker_idx = i
            if "def get_projetos_" in line:
                factory_idx = i

        assert marker_idx is not None
        assert factory_idx is not None
        assert factory_idx < marker_idx


class TestImportFlow:
    def test_fluxo_completo_register_router_e_dependency(self, import_mod, tmp_path):
        """Simula o fluxo: register_router + register_dependency + register_alembic_import."""
        main_py = tmp_path / "main.py"
        main_py.write_text(
            textwrap.dedent("""\
            from app.routers.health_router import router as health_router
            app.include_router(health_router)
        """),
            encoding="utf-8",
        )

        deps_py = tmp_path / "dependencies.py"
        deps_py.write_text(
            textwrap.dedent("""\
            # --- Versões vinculadas das permissões ---
        """),
            encoding="utf-8",
        )

        env_py = tmp_path / "env.py"
        env_py.write_text(
            textwrap.dedent("""\
            from app.modules.portal.models.portal import Aba, Modulo  # noqa: F401
        """),
            encoding="utf-8",
        )

        _mock_api_dir(
            tmp_path,
            "projeto",
            router_files=["projeto_router"],
            repo_files=["projeto_repository"],
            svc_files=["projeto_service"],
            model_files=["projeto"],
        )

        with patch("scripts.import_module._get_monorepo_root", return_value=tmp_path):
            manifest = {
                "module_name": "projeto",
                "entity_name": "Projeto",
            }

            # 1. Register router
            import_mod.register_router(manifest, main_py=main_py, force=False)
            content_main = main_py.read_text()
            assert (
                "from app.modules.projeto.routers.projeto_router import router as projeto_projeto_router"
                in content_main
            )
            assert "app.include_router(projeto_projeto_router)" in content_main

            # 2. Register dependency
            import_mod.register_dependency(manifest, force=False, deps_py=deps_py)
            content_deps = deps_py.read_text()
            # When module_name == entity, factory is get_{module}_service
            assert "def get_projeto_service(" in content_deps

            # 3. Register alembic import
            import_mod.register_alembic_import(manifest, force=False, env_py=env_py)
            content_env = env_py.read_text()
            assert "from app.modules.projeto.models.projeto import" in content_env


def _write_migration(path, revision, down_revision, marker="native"):
    path.write_text(
        f'revision: str = "{revision}"\n'
        f'down_revision: str | None = "{down_revision}"\n'
        f"# {marker}\n"
        f"def upgrade():\n    pass\n",
        encoding="utf-8",
    )


def _write_source_migration(import_dir, filename, marker="pop_docs"):
    path = import_dir / "migration" / filename
    path.write_text(
        'revision: str = "src"\n'
        'down_revision: str | None = "prev"\n'
        f"# {marker}\n"
        "def upgrade():\n    pass\n",
        encoding="utf-8",
    )
    return path


@pytest.fixture
def migration_env(tmp_path):
    api_dir = tmp_path / "apps" / "api-postgres"
    versions = api_dir / "alembic" / "versions"
    versions.mkdir(parents=True)
    _write_migration(versions / "023_native.py", "023a4c5d6e7f", "f49af6b8a8d4")
    import_dir = tmp_path / "import"
    (import_dir / "migration").mkdir(parents=True)
    (import_dir / "module.json").write_text(
        json.dumps({"module_name": "pop_docs", "migration_start_number": "100"}),
        encoding="utf-8",
    )
    return api_dir, versions, import_dir


def _run_copy_migration(api_dir, import_dir, db_revs):
    with (
        patch("scripts.import_module._get_api_dir", return_value=api_dir),
        patch("scripts.import_module._get_import_dir", return_value=import_dir),
        patch(
            "scripts.import_module._get_db_revisions",
            return_value=db_revs,
        ),
    ):
        copy_migration(import_dir)


def _module_versions_dir(api_dir, module_name="pop_docs"):
    dest = api_dir / "alembic" / "modulos" / module_name / "versions"
    dest.mkdir(parents=True, exist_ok=True)
    return dest


class TestCopyMigration:
    def test_primeira_importacao_encadeia_no_head_nativo(self, migration_env):
        api_dir, versions, import_dir = migration_env
        _write_source_migration(import_dir, "100_create.py")
        _write_source_migration(import_dir, "106_add.py")

        _run_copy_migration(api_dir, import_dir, {"023a4c5d6e7f"})

        module_dir = api_dir / "alembic" / "modulos" / "pop_docs" / "versions"
        files = sorted(p.name for p in module_dir.glob("1*.py"))
        assert files == ["100_create.py", "101_add.py"]
        first = (module_dir / "100_create.py").read_text(encoding="utf-8")
        second = (module_dir / "101_add.py").read_text(encoding="utf-8")
        assert 'revision: str = "100"' in first
        assert 'down_revision: str | None = "023a4c5d6e7f"' in first
        assert 'branch_labels: str | list[str] = "mod_pop_docs"' in first
        assert 'revision: str = "101"' in second
        assert 'down_revision: str | None = "100"' in second

    def test_reimport_nao_renumera_migrations_aplicadas(self, migration_env):
        api_dir, versions, import_dir = migration_env
        module_dir = _module_versions_dir(api_dir)
        _write_migration(
            module_dir / "100_create.py", "100", "023a4c5d6e7f", marker="pop_docs"
        )
        _write_migration(module_dir / "101_add.py", "101", "100", marker="pop_docs")
        _write_source_migration(import_dir, "100_create.py")
        _write_source_migration(import_dir, "106_add.py")

        _run_copy_migration(api_dir, import_dir, {"101"})

        assert sorted(p.name for p in module_dir.glob("1*.py")) == [
            "100_create.py",
            "101_add.py",
        ]
        assert 'revision: str = "100"' in (module_dir / "100_create.py").read_text(
            encoding="utf-8"
        )
        assert 'revision: str = "101"' in (module_dir / "101_add.py").read_text(
            encoding="utf-8"
        )

    def test_reimport_acrescenta_apenas_migration_nova(self, migration_env):
        api_dir, versions, import_dir = migration_env
        module_dir = _module_versions_dir(api_dir)
        _write_migration(
            module_dir / "100_create.py", "100", "023a4c5d6e7f", marker="pop_docs"
        )
        _write_migration(module_dir / "101_add.py", "101", "100", marker="pop_docs")
        _write_source_migration(import_dir, "100_create.py")
        _write_source_migration(import_dir, "106_add.py")
        _write_source_migration(import_dir, "107_nova.py")

        _run_copy_migration(api_dir, import_dir, {"101"})

        files = sorted(p.name for p in module_dir.glob("1*.py"))
        assert files == ["100_create.py", "101_add.py", "102_nova.py"]
        new = (module_dir / "102_nova.py").read_text(encoding="utf-8")
        assert 'revision: str = "102"' in new
        assert 'down_revision: str | None = "101"' in new

    def test_banco_em_revisao_orfa_levanta_erro(self, migration_env):
        api_dir, versions, import_dir = migration_env
        module_dir = _module_versions_dir(api_dir)
        _write_migration(
            module_dir / "100_create.py", "100", "023a4c5d6e7f", marker="pop_docs"
        )
        _write_source_migration(import_dir, "100_create.py")

        with (
            patch("scripts.import_module._get_api_dir", return_value=api_dir),
            patch("scripts.import_module._get_db_revisions", return_value={"999"}),
        ):
            with pytest.raises(RuntimeError, match="999"):
                copy_migration(import_dir)

    def test_reimport_arquiva_migration_nao_aplicada(self, migration_env):
        api_dir, versions, import_dir = migration_env
        module_dir = _module_versions_dir(api_dir)
        _write_migration(
            module_dir / "100_create.py", "100", "023a4c5d6e7f", marker="pop_docs"
        )
        _write_migration(module_dir / "101_add.py", "101", "100", marker="pop_docs")
        _write_source_migration(import_dir, "100_create.py")
        _write_source_migration(import_dir, "106_add.py")

        _run_copy_migration(api_dir, import_dir, {"100"})

        assert sorted(p.name for p in module_dir.glob("1*.py")) == [
            "100_create.py",
            "101_add.py",
        ]
        archived = list((import_dir / ".backup" / "unapplied_migrations").glob("*.py"))
        assert [p.name for p in archived] == ["101_add.py"]

    def test_banco_no_head_nativo_reinstala_migrations_antigas(self, migration_env):
        api_dir, versions, import_dir = migration_env
        _write_migration(
            versions / "100_old.py", "100", "023a4c5d6e7f", marker="pop_docs"
        )
        _write_migration(versions / "101_old.py", "101", "100", marker="pop_docs")
        _write_source_migration(import_dir, "100_create.py")
        _write_source_migration(import_dir, "106_add.py")

        _run_copy_migration(api_dir, import_dir, {"023a4c5d6e7f"})

        module_dir = api_dir / "alembic" / "modulos" / "pop_docs" / "versions"
        files = sorted(p.name for p in module_dir.glob("1*.py"))
        assert files == ["100_create.py", "101_add.py"]
        assert 'down_revision: str | None = "023a4c5d6e7f"' in (
            module_dir / "100_create.py"
        ).read_text(encoding="utf-8")
        # legados em versions/ foram arquivados, não deixados para trás
        assert sorted(p.name for p in versions.glob("*.py")) == ["023_native.py"]

    def test_novo_modulo_encadeia_no_head_nativo(self, migration_env):
        api_dir, versions, import_dir = migration_env
        _write_migration(
            versions / "100_outro.py", "100", "023a4c5d6e7f", marker="outro_mod"
        )
        _write_source_migration(import_dir, "100_create.py")

        _run_copy_migration(api_dir, import_dir, {"100"})

        module_dir = api_dir / "alembic" / "modulos" / "pop_docs" / "versions"
        first = (module_dir / "101_create.py").read_text(encoding="utf-8")
        assert 'revision: str = "101"' in first
        # branch independente: forka do head nativo, nunca do head de outro módulo
        assert 'down_revision: str | None = "023a4c5d6e7f"' in first


class TestSlugValidation:
    def test_zip_de_outro_modulo_falha_antes_da_copia(self, tmp_path):
        import_dir = tmp_path / "zip"
        import_dir.mkdir()
        (import_dir / "module.json").write_text(
            json.dumps(
                {
                    "module_name": "custos",
                    "entity_name": "Custo",
                    "menu_label": "Custos",
                    "schema_name": "org",
                    "route_prefix": "/v1/custos",
                    "frontend_url": "modules/custos/index.html",
                }
            ),
            encoding="utf-8",
        )

        result = import_module.import_module("custo", import_dir, dry_run=True)

        assert result["success"] is False
        assert "custos" in result["error"]


class TestCleanRegistrations:
    def test_limpa_dependencies_env_e_requirements(self, tmp_path, monkeypatch):
        api = tmp_path / "apps" / "api-postgres"
        (api / "app" / "auth").mkdir(parents=True)
        (api / "app" / "auth" / "dependencies.py").write_text(
            "from app.modules.mod_x.services.x_service import XService\n"
            "def get_mod_x_service(db=Depends(get_db)) -> XService:\n"
            '    """Factory."""\n'
            "    return XService(db)\n",
            encoding="utf-8",
        )
        (api / "alembic").mkdir(parents=True)
        (api / "alembic" / "env.py").write_text(
            "from app.modules.mod_x.models.x import X  # noqa: F401\n",
            encoding="utf-8",
        )
        (api / "requirements.txt").write_text(
            "# === Módulo mod_x ===\nfoo==1.0\n", encoding="utf-8"
        )
        monkeypatch.setattr(import_module, "_get_monorepo_root", lambda: tmp_path)

        steps = []
        import_module._clean_registrations("mod_x", steps)

        assert "mod_x" not in (api / "app" / "auth" / "dependencies.py").read_text(
            encoding="utf-8"
        )
        assert "mod_x" not in (api / "alembic" / "env.py").read_text(encoding="utf-8")
        assert "mod_x" not in (api / "requirements.txt").read_text(encoding="utf-8")
        assert steps


class TestUpdateDetection:
    def test_atualizacao_limpa_registros_antes_de_registrar(self, tmp_path):
        api = tmp_path / "api"
        (api / "app" / "modules" / "mod_x").mkdir(parents=True)
        (api / "app" / "main.py").write_text("", encoding="utf-8")
        import_dir = tmp_path / "zip"
        import_dir.mkdir()

        with (
            patch("scripts.import_module._get_api_dir", return_value=api),
            patch("scripts.import_module.validate_manifest") as mock_validate,
            patch("scripts.import_module.backup_existing", return_value=None),
            patch("scripts.import_module.copy_backend"),
            patch("scripts.import_module.merge_requirements"),
            patch("scripts.import_module.copy_frontend"),
            patch("scripts.import_module.copy_migration"),
            patch("scripts.import_module._clean_registrations") as mock_clean,
            patch("scripts.import_module.register_router"),
            patch("scripts.import_module.register_dependency"),
            patch("scripts.import_module.register_alembic_import"),
            patch("scripts.import_module.run_migrations"),
            patch("scripts.import_module._get_db_revisions", return_value=set()),
            patch("scripts.import_module.register_menu"),
        ):
            mock_validate.return_value = {"module_name": "mod_x", "frontend_url": "x"}
            result = import_module.import_module("mod_x", import_dir, force=True)

        mock_clean.assert_called_once()
        assert result["updated"] is True


class TestMigrationFailure:
    def test_falha_de_migration_retorna_erro(self, tmp_path):
        import_dir = tmp_path / "zip"
        import_dir.mkdir()

        with (
            patch("scripts.import_module._get_api_dir", return_value=tmp_path),
            patch("scripts.import_module.validate_manifest") as mock_validate,
            patch("scripts.import_module.backup_existing", return_value=None),
            patch("scripts.import_module.copy_backend"),
            patch("scripts.import_module.merge_requirements"),
            patch("scripts.import_module.copy_frontend"),
            patch("scripts.import_module.copy_migration"),
            patch("scripts.import_module.register_router"),
            patch("scripts.import_module.register_dependency"),
            patch("scripts.import_module.register_alembic_import"),
            patch("scripts.import_module.register_menu"),
            patch("scripts.import_module.run_migrations") as mock_run_migrations,
        ):
            mock_validate.return_value = {"module_name": "mod_x", "frontend_url": "x"}
            mock_run_migrations.side_effect = RuntimeError("migration boom")
            result = import_module.import_module("mod_x", import_dir, force=True)

        assert result["success"] is False
        assert "migration boom" in result["error"]


class TestCleanRegistrationsPrefixo:
    def test_nao_remove_modulo_com_prefixo_semelhante(self, tmp_path, monkeypatch):
        api = tmp_path / "apps" / "api-postgres"
        (api / "app" / "auth").mkdir(parents=True)
        deps = api / "app" / "auth" / "dependencies.py"
        deps.write_text(
            "from app.modules.custo.services.custo_service import CustoService\n"
            "from app.modules.custos.services.custos_service import CustosService\n"
            "def get_custo_service(db=Depends(get_db)) -> CustoService:\n"
            '    """Factory."""\n'
            "    return CustoService(db)\n"
            "def get_custos_service(db=Depends(get_db)) -> CustosService:\n"
            '    """Factory."""\n'
            "    return CustosService(db)\n",
            encoding="utf-8",
        )
        (api / "alembic").mkdir(parents=True)
        (api / "alembic" / "env.py").write_text("", encoding="utf-8")
        (api / "requirements.txt").write_text(
            "# === Módulo custo ===\ncusto-dep==1.0\n# === Módulo custos ===\ncustos-dep==1.0\n",
            encoding="utf-8",
        )
        monkeypatch.setattr(import_module, "_get_monorepo_root", lambda: tmp_path)

        import_module._clean_registrations("custo", [])

        content = deps.read_text(encoding="utf-8")
        assert "from app.modules.custo.services" not in content
        assert "from app.modules.custos.services.custos_service" in content
        assert "get_custos_service" in content
        assert "custos-dep==1.0" in (api / "requirements.txt").read_text(
            encoding="utf-8"
        )


class TestUpdateRegeneration:
    def test_atualizacao_troca_import_e_factory_do_service(self, tmp_path):
        api = tmp_path / "apps" / "api-postgres"
        modules = api / "app" / "modules" / "mod_x"
        (modules / "services").mkdir(parents=True)
        (modules / "repositories").mkdir()
        (modules / "routers").mkdir()
        (modules / "services" / "foo_service.py").write_text(
            "class FooService:\n    def __init__(self, repo):\n        self.repo = repo\n",
            encoding="utf-8",
        )
        (modules / "repositories" / "foo_repository.py").write_text(
            "class FooRepository:\n    def __init__(self, db):\n        self.db = db\n",
            encoding="utf-8",
        )
        (modules / "routers" / "foo_router.py").write_text(
            "router = None\n", encoding="utf-8"
        )
        (api / "app" / "auth").mkdir(parents=True)
        deps = api / "app" / "auth" / "dependencies.py"
        deps.write_text(
            "from fastapi import Depends\n"
            "from sqlalchemy.orm import Session\n"
            "from app.database import get_db\n\n\n"
            "# --- Versões vinculadas das permissões ---\n",
            encoding="utf-8",
        )
        main = api / "app" / "main.py"
        main.write_text(
            "from app.routers.health_router import router as health_router\n"
            "from app.modules.mod_x.routers.foo_router import router as mod_x_foo_router\n"
            "app.include_router(health_router)\n"
            "app.include_router(mod_x_foo_router)\n",
            encoding="utf-8",
        )
        (api / "alembic").mkdir()
        (api / "alembic" / "env.py").write_text(
            "from app.modules.portal.models.portal import Aba, Modulo  # noqa: F401\n",
            encoding="utf-8",
        )
        (api / "requirements.txt").write_text("", encoding="utf-8")
        frontend = tmp_path / "apps" / "frontend-webapp" / "modules" / "mod_x"
        frontend.mkdir(parents=True)
        (frontend / "index.html").write_text("old", encoding="utf-8")

        import_dir = tmp_path / "zip"
        import_dir.mkdir()
        (import_dir / "module.json").write_text(
            json.dumps(
                {
                    "module_name": "mod_x",
                    "entity_name": "ModX",
                    "menu_label": "Mod X",
                    "schema_name": "org",
                    "route_prefix": "/v1/mod_x",
                    "frontend_tabs": [{"url": "modules/mod_x/index.html"}],
                }
            ),
            encoding="utf-8",
        )

        def fake_copy_backend(import_dir, module_name, force, target_api="postgres"):
            (modules / "services" / "foo_service.py").unlink()
            (modules / "routers" / "foo_router.py").unlink()
            (modules / "services" / "bar_service.py").write_text(
                "class BarService:\n    def __init__(self, repo):\n        self.repo = repo\n",
                encoding="utf-8",
            )
            (modules / "repositories" / "bar_repository.py").write_text(
                "class BarRepository:\n    def __init__(self, db):\n        self.db = db\n",
                encoding="utf-8",
            )
            (modules / "routers" / "bar_router.py").write_text(
                "router = None\n", encoding="utf-8"
            )

        with (
            patch("scripts.import_module._get_api_dir", return_value=api),
            patch("scripts.import_module._get_monorepo_root", return_value=tmp_path),
            patch(
                "scripts.import_module._get_frontend_dir",
                return_value=tmp_path / "apps" / "frontend-webapp",
            ),
            patch(
                "scripts.import_module._get_import_dir",
                return_value=tmp_path / "import",
            ),
            patch("scripts.import_module.copy_backend", side_effect=fake_copy_backend),
            patch("scripts.import_module.merge_requirements"),
            patch("scripts.import_module.copy_frontend"),
            patch("scripts.import_module.copy_migration"),
            patch("scripts.import_module.run_migrations"),
            patch("scripts.import_module._get_db_revisions", return_value={"100"}),
            patch("scripts.import_module.register_menu"),
        ):
            result = import_module.import_module("mod_x", import_dir, force=True)

        assert result["success"] is True
        content = deps.read_text(encoding="utf-8")
        assert "FooService" not in content
        assert "BarService" in content
        assert "get_mod_x_bar_service" in content
        main_content = main.read_text(encoding="utf-8")
        assert "bar_router" in main_content
        assert "foo_router" not in main_content


class TestRollback:
    def test_falha_de_migration_restaura_backend_e_frontend(self, tmp_path):
        api = tmp_path / "apps" / "api-postgres"
        modules = api / "app" / "modules" / "mod_x"
        (modules / "routers").mkdir(parents=True)
        (modules / "routers" / "old_router.py").write_text("# old", encoding="utf-8")
        main = api / "app" / "main.py"
        main.write_text(
            "from app.modules.mod_x.routers.old_router import router as mod_x_old_router\n"
            "app.include_router(mod_x_old_router)\n",
            encoding="utf-8",
        )
        (api / "app" / "auth").mkdir()
        (api / "app" / "auth" / "dependencies.py").write_text("", encoding="utf-8")
        (api / "alembic" / "versions").mkdir(parents=True)
        (api / "requirements.txt").write_text("", encoding="utf-8")
        frontend = tmp_path / "apps" / "frontend-webapp" / "modules" / "mod_x"
        frontend.mkdir(parents=True)
        (frontend / "index.html").write_text("old", encoding="utf-8")

        import_dir = tmp_path / "zip"
        import_dir.mkdir()
        (import_dir / "module.json").write_text(
            json.dumps(
                {
                    "module_name": "mod_x",
                    "entity_name": "ModX",
                    "menu_label": "Mod X",
                    "schema_name": "org",
                    "route_prefix": "/v1/mod_x",
                    "frontend_tabs": [{"url": "modules/mod_x/index.html"}],
                }
            ),
            encoding="utf-8",
        )

        def fake_copy_backend(import_dir, module_name, force, target_api="postgres"):
            (modules / "routers" / "old_router.py").unlink()
            (modules / "routers" / "new_router.py").write_text(
                "# new", encoding="utf-8"
            )

        def fake_copy_frontend(import_dir, module_name, force):
            (frontend / "index.html").write_text("new", encoding="utf-8")

        with (
            patch("scripts.import_module._get_api_dir", return_value=api),
            patch("scripts.import_module._get_monorepo_root", return_value=tmp_path),
            patch(
                "scripts.import_module._get_frontend_dir",
                return_value=tmp_path / "apps" / "frontend-webapp",
            ),
            patch(
                "scripts.import_module._get_import_dir",
                return_value=tmp_path / "import",
            ),
            patch("scripts.import_module.copy_backend", side_effect=fake_copy_backend),
            patch("scripts.import_module.merge_requirements"),
            patch(
                "scripts.import_module.copy_frontend", side_effect=fake_copy_frontend
            ),
            patch("scripts.import_module.copy_migration"),
            patch(
                "scripts.import_module.run_migrations", side_effect=RuntimeError("boom")
            ),
            patch("scripts.import_module.register_menu"),
        ):
            result = import_module.import_module("mod_x", import_dir, force=True)

        assert result["success"] is False
        assert (modules / "routers" / "old_router.py").exists()
        assert not (modules / "routers" / "new_router.py").exists()
        assert "old_router" in main.read_text(encoding="utf-8")
        assert (frontend / "index.html").read_text(encoding="utf-8") == "old"


class TestRemoveNewMigrations:
    def test_remove_apenas_migrations_novas_do_modulo(self, tmp_path):
        api_dir = tmp_path / "apps" / "api-postgres"
        versions = api_dir / "alembic" / "versions"
        versions.mkdir(parents=True)
        antiga = versions / "100_old.py"
        antiga.write_text('revision: str = "100"\n# mod_x\n', encoding="utf-8")
        outra = versions / "200_outro.py"
        outra.write_text('revision: str = "200"\n# outro_mod\n', encoding="utf-8")
        before = {antiga, outra}

        nova = versions / "101_new.py"
        nova.write_text('revision: str = "101"\n# mod_x\n', encoding="utf-8")

        with patch("scripts.import_module._get_api_dir", return_value=api_dir):
            import_module._remove_new_migrations("mod_x", before)

        assert nova.exists() is False
        assert antiga.exists()
        assert outra.exists()


class TestArchiveFailure:
    def test_permission_error_levanta_runtime_error(self, tmp_path, monkeypatch):
        origem = tmp_path / "101_add.py"
        origem.write_text('revision: str = "101"\n', encoding="utf-8")
        monkeypatch.setattr(
            import_module, "_get_import_dir", lambda: tmp_path / "import"
        )

        with patch("scripts.import_module.shutil.move", side_effect=PermissionError):
            with pytest.raises(RuntimeError, match="101_add.py"):
                import_module._archive_unapplied_migration(origem)
