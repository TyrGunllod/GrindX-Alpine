"""
Testes unitários do novo layout de migrations de módulos (issue #14).

Cobre: gravação em alembic/modulos/<nome>/versions/ com branch_labels,
numeração global única, atualização com migrations encadeadas aplicadas,
recusa de revision órfã com dica de recuperação e arquivo de legados.
"""

import json
import os
import re
from pathlib import Path

import pytest

from scripts import import_module as im

NATIVE_REVISION = "025b1c2d3e4f"

NATIVE_MIGRATION = '''"""theme_history sobrevive ao delete

Revision ID: 025b1c2d3e4f
"""

revision: str = "025b1c2d3e4f"
down_revision: str | None = "024f0a1b2c3d"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None
'''

SRC_MIGRATION = '''"""criar tabela {table}

Revision ID: {{revision}}
"""

from typing import Sequence

from alembic import op
import sqlalchemy as sa

revision: str = "{revision}"
down_revision: str | None = {down}
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    conn = op.get_bind()
    inspector = sa.inspect(conn)
    if "{table}" in inspector.get_table_names(schema="custo"):
        return
    op.create_table(
        "{table}",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False),
        sa.PrimaryKeyConstraint("id"),
        schema="custo",
    )


def downgrade() -> None:
    op.drop_table("{table}", schema="custo")
'''


@pytest.fixture
def api_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> dict:
    """Monorepo de mentira: core versions com head nativo 025 e zip de custo."""
    root = tmp_path / "repo"
    api_dir = root / "apps" / "api-postgres"
    import_dir = root / "import"
    versions = api_dir / "alembic" / "versions"
    versions.mkdir(parents=True)
    (import_dir / "migration").mkdir(parents=True)
    (versions / "025_theme.py").write_text(NATIVE_MIGRATION, encoding="utf-8")
    (import_dir / "module.json").write_text(
        json.dumps(
            {"module_name": "custo", "entity_name": "Custo", "tables": ["custos"]}
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("MONOREPO_ROOT", str(root))
    monkeypatch.setenv("GRINDX_API_DIR", str(api_dir))
    monkeypatch.setenv("IMPORT_DIR", str(import_dir))
    return {
        "root": root,
        "api_dir": api_dir,
        "versions": versions,
        "import_dir": import_dir,
    }


def _write_source(import_dir: Path, name: str, revision: str = "100") -> None:
    table = "custos" if revision == "100" else "custos_extra"
    (import_dir / "migration" / name).write_text(
        SRC_MIGRATION.format(table=table, revision=revision, down="None"),
        encoding="utf-8",
    )


def _module_versions(api_dir: Path, module_name: str = "custo") -> Path:
    return api_dir / "alembic" / "modulos" / module_name / "versions"


def _module_migration(api_dir: Path, name: str, revision: str) -> None:
    dest = _module_versions(api_dir)
    dest.mkdir(parents=True, exist_ok=True)
    (dest / name).write_text(
        f'revision: str = "{revision}"\ndown_revision: str | None = "025b1c2d3e4f"\n'
        f'branch_labels: str | list[str] = "mod_custo"\n\ncusto\n',
        encoding="utf-8",
    )


def test_copy_migration_grava_em_dir_do_modulo_com_branch_label(api_env, monkeypatch):
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {NATIVE_REVISION})
    _write_source(api_env["import_dir"], "100_criar_tabela_custos.py")

    im.copy_migration(api_env["import_dir"])

    dest = _module_versions(api_env["api_dir"])
    files = sorted(dest.glob("*.py"))
    assert [f.name for f in files] == ["100_criar_tabela_custos.py"]
    content = files[0].read_text(encoding="utf-8")
    assert 'revision: str = "100"' in content
    assert f'down_revision: str | None = "{NATIVE_REVISION}"' in content
    assert 'branch_labels: str | list[str] = "mod_custo"' in content
    assert sorted(p.name for p in api_env["versions"].glob("*.py")) == ["025_theme.py"]


def test_copy_migration_cadeia_multiplas_migrations(api_env, monkeypatch):
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {NATIVE_REVISION})
    _write_source(api_env["import_dir"], "100_criar_tabela_custos.py", "100")
    _write_source(api_env["import_dir"], "101_criar_tabela_custos_extra.py", "101")

    im.copy_migration(api_env["import_dir"])

    dest = _module_versions(api_env["api_dir"])
    first = (dest / "100_criar_tabela_custos.py").read_text(encoding="utf-8")
    second = (dest / "101_criar_tabela_custos_extra.py").read_text(encoding="utf-8")
    assert f'down_revision: str | None = "{NATIVE_REVISION}"' in first
    assert 'down_revision: str | None = "100"' in second


def test_copy_migration_numeracao_global_unica(api_env, monkeypatch):
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {NATIVE_REVISION})
    outro = api_env["api_dir"] / "alembic" / "modulos" / "outro" / "versions"
    outro.mkdir(parents=True)
    (outro / "100_a.py").write_text('revision: str = "100"\n', encoding="utf-8")
    (outro / "101_a.py").write_text('revision: str = "101"\n', encoding="utf-8")
    _write_source(api_env["import_dir"], "100_criar_tabela_custos.py")

    im.copy_migration(api_env["import_dir"])

    content = _module_versions(api_env["api_dir"]) / "102_criar_tabela_custos.py"
    assert 'revision: str = "102"' in content.read_text(encoding="utf-8")


def test_copy_migration_atualizacao_branch_aplicada(api_env, monkeypatch):
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {NATIVE_REVISION, "100"})
    _module_migration(api_env["api_dir"], "100_custo.py", "100")
    _module_migration(api_env["api_dir"], "101_custo.py", "101")
    _write_source(api_env["import_dir"], "100_add_custo_extra.py")
    _write_source(api_env["import_dir"], "101_add_custo_extra2.py")

    im.copy_migration(api_env["import_dir"])

    dest = _module_versions(api_env["api_dir"])
    # migration aplicada permanece intacta
    kept = (dest / "100_custo.py").read_text(encoding="utf-8")
    assert 'revision: str = "100"' in kept
    # não aplicada é arquivada, nunca apagada
    assert not (dest / "101_custo.py").exists()
    backup = api_env["import_dir"] / ".backup" / "unapplied_migrations"
    assert (backup / "101_custo.py").exists()
    # novas encadeiam a partir do head aplicado (só o sufixo do zip além da
    # posição aplicada — o prefixo do zip repete a cadeia já aplicada)
    new1 = (dest / "101_add_custo_extra2.py").read_text(encoding="utf-8")
    assert 'down_revision: str | None = "100"' in new1
    # já está DENTRO da branch rotulada → herda, sem relabelar
    assert 'branch_labels: str | list[str] = "mod_custo"' not in new1
    assert "branch_labels: str | list[str] | None = None" in new1
    assert not (dest / "101_add_custo_extra.py").exists()


def test_copy_migration_recusa_revision_orfa(api_env, monkeypatch):
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {"999orfa"})
    _write_source(api_env["import_dir"], "100_criar_tabela_custos.py")

    with pytest.raises(RuntimeError) as exc:
        im.copy_migration(api_env["import_dir"])

    message = str(exc.value)
    assert "999orfa" in message
    assert "DELETE FROM alembic_version" in message
    # nada foi gravado
    assert not _module_versions(api_env["api_dir"]).exists()


def test_copy_migration_arquiva_legado_em_versions(api_env, monkeypatch):
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {NATIVE_REVISION})
    legacy = api_env["versions"] / "101_custo_old.py"
    legacy.write_text('revision: str = "101"\ncusto\n', encoding="utf-8")
    _write_source(api_env["import_dir"], "100_criar_tabela_custos.py")

    im.copy_migration(api_env["import_dir"])

    assert not legacy.exists()
    backup = api_env["import_dir"] / ".backup" / "unapplied_migrations"
    assert (backup / "101_custo_old.py").exists()


def test_copy_migration_label_so_na_primeira_migration(api_env, monkeypatch):
    """Só a primeira migration da branch leva o label; as demais herdam (None)."""
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {NATIVE_REVISION})
    _write_source(api_env["import_dir"], "100_criar_tabela_custos.py", "100")
    _write_source(api_env["import_dir"], "101_criar_tabela_custos_extra.py", "101")

    im.copy_migration(api_env["import_dir"])

    dest = _module_versions(api_env["api_dir"])
    first = (dest / "100_criar_tabela_custos.py").read_text(encoding="utf-8")
    second = (dest / "101_criar_tabela_custos_extra.py").read_text(encoding="utf-8")
    assert 'branch_labels: str | list[str] = "mod_custo"' in first
    assert "branch_labels: str | list[str] | None = None" in second


def test_copy_migration_label_nenhuma_quando_branch_aplicada(api_env, monkeypatch):
    """Migrations novas encadeadas DENTRO da branch já rotulada não relabelam."""
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {NATIVE_REVISION, "100"})
    _module_migration(api_env["api_dir"], "100_custo.py", "100")
    _write_source(api_env["import_dir"], "100_add_custo_extra.py")
    _write_source(api_env["import_dir"], "101_add_custo_extra2.py")

    im.copy_migration(api_env["import_dir"])

    dest = _module_versions(api_env["api_dir"])
    new1 = (dest / "101_add_custo_extra2.py").read_text(encoding="utf-8")
    assert 'branch_labels: str | list[str] = "mod_custo"' not in new1
    assert 'down_revision: str | None = "100"' in new1


def test_copy_migration_preserva_legado_com_down_union(api_env, monkeypatch):
    """down_revision com anotação Union[...] (estilo interozone) precisa ser lido."""
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {NATIVE_REVISION, "103u"})
    v = api_env["versions"]
    (v / "100_criar_tabela_pop_docs.py").write_text(
        'revision: str = "100"\ndown_revision: str | None = "023a4c5d6e7f"\npop_docs\n',
        encoding="utf-8",
    )
    (v / "101_add_secoes.py").write_text(
        'revision: str = "101"\ndown_revision: str | None = "100"\npop_docs\n',
        encoding="utf-8",
    )
    (v / "102_tema.py").write_text(
        'revision: Union[str, None] = "102t"\n'
        'down_revision: Union[str, None] = "101"\n',
        encoding="utf-8",
    )
    (v / "103_fp.py").write_text(
        'revision: str = "103u"\ndown_revision: str | None = "102t"\nfluxo_producao\n',
        encoding="utf-8",
    )
    # o módulo importado é o pop_docs (dono das legacy 100/101)
    (api_env["import_dir"] / "module.json").write_text(
        '{"module_name": "pop_docs", "tables": ["pop_docs"]}', encoding="utf-8"
    )
    _write_source(api_env["import_dir"], "100_criar_tabela_pop_docs.py")

    im.copy_migration(api_env["import_dir"])

    # a cadeia do 103u depende de 101 e 100 → protegidas, nunca arquivadas
    assert (v / "100_criar_tabela_pop_docs.py").exists()
    assert (v / "101_add_secoes.py").exists()
    assert (
        _module_versions(api_env["api_dir"], "pop_docs")
        / "104_criar_tabela_pop_docs.py"
    ).exists()


def test_revision_of_aceita_anotacao_union(api_env):
    f = api_env["versions"] / "999_union.py"
    f.write_text('revision: Union[str, None] = "999u"\n', encoding="utf-8")
    assert im._revision_of(f) == "999u"


def test_remove_new_migrations_limpa_dir_do_modulo(api_env, monkeypatch):
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {NATIVE_REVISION})
    _write_source(api_env["import_dir"], "100_criar_tabela_custos.py")

    im.copy_migration(api_env["import_dir"])
    im._remove_new_migrations("custo", set())

    assert list(_module_versions(api_env["api_dir"]).glob("*.py")) == []
    assert [p.name for p in api_env["versions"].glob("*.py")] == ["025_theme.py"]


# ------------------------- Task 2: alembic.ini -------------------------

INI_BASE = "[alembic]\nscript_location = alembic\nprepend_sys_path = .\n"


def _write_ini(api_dir: Path, content: str = INI_BASE) -> Path:
    ini = api_dir / "alembic.ini"
    ini.write_text(content, encoding="utf-8")
    return ini


def test_register_version_location_primeiro_modulo(api_env):
    _write_ini(api_env["api_dir"])

    im._register_version_location("custo")

    content = (api_env["api_dir"] / "alembic.ini").read_text(encoding="utf-8")
    assert "version_path_separator = os" in content
    locations = re.search(r"^version_locations = (.+)$", content, re.MULTILINE)
    assert locations
    paths = locations.group(1).split(os.pathsep)
    assert paths == [
        "%(here)s/alembic/versions",
        "%(here)s/alembic/modulos/custo/versions",
    ]


def test_register_version_location_idempotente(api_env):
    ini = _write_ini(api_env["api_dir"])

    im._register_version_location("custo")
    im._register_version_location("custo")

    content = ini.read_text(encoding="utf-8")
    assert content.count("version_locations") == 1
    assert content.count("modulos/custo/versions") == 1


def test_register_version_location_segundo_modulo(api_env):
    ini = _write_ini(api_env["api_dir"])

    im._register_version_location("custo")
    im._register_version_location("projetos")

    content = ini.read_text(encoding="utf-8")
    assert "modulos/custo/versions" in content
    assert "modulos/projetos/versions" in content


def test_unregister_version_location_remove_ultimo_deixa_ini_limpo(api_env):
    ini = _write_ini(api_env["api_dir"])
    im._register_version_location("custo")

    im._unregister_version_location("custo")

    content = ini.read_text(encoding="utf-8")
    assert "version_locations" not in content
    assert "version_path_separator" not in content


def test_unregister_version_location_mantem_outros_modulos(api_env):
    ini = _write_ini(api_env["api_dir"])
    im._register_version_location("custo")
    im._register_version_location("projetos")

    im._unregister_version_location("custo")

    content = ini.read_text(encoding="utf-8")
    assert "modulos/custo/versions" not in content
    assert "modulos/projetos/versions" in content


def test_backup_existing_inclui_alembic_ini(api_env):
    _write_ini(api_env["api_dir"])
    (api_env["api_dir"] / "app" / "main.py").parent.mkdir(parents=True)
    (api_env["api_dir"] / "app" / "main.py").write_text("app = 1\n", encoding="utf-8")

    backup = im.backup_existing({"module_name": "custo"})

    assert backup is not None
    assert (backup / "alembic.ini").exists()


def test_rollback_restaura_alembic_ini(api_env):
    _write_ini(api_env["api_dir"], INI_BASE + "version_path_separator = os\n")
    (api_env["api_dir"] / "app" / "main.py").parent.mkdir(parents=True)
    (api_env["api_dir"] / "app" / "main.py").write_text("app = 1\n", encoding="utf-8")
    backup = im.backup_existing({"module_name": "custo"})
    (api_env["api_dir"] / "alembic.ini").write_text("modificado\n", encoding="utf-8")

    im.rollback(backup, "custo")

    content = (api_env["api_dir"] / "alembic.ini").read_text(encoding="utf-8")
    assert "version_path_separator = os" in content


def test_copy_migration_registra_version_location(api_env, monkeypatch):
    _write_ini(api_env["api_dir"])
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {NATIVE_REVISION})
    _write_source(api_env["import_dir"], "100_criar_tabela_custos.py")

    im.copy_migration(api_env["import_dir"])

    content = (api_env["api_dir"] / "alembic.ini").read_text(encoding="utf-8")
    assert "modulos/custo/versions" in content


# --------------------- Task 3: run_migrations (stamp vs heads) ---------------------


def _setup_backend_module(api_env: dict, tables: list | None = ["custos"]) -> None:
    """module.json no backend + migration da branch no dir do módulo."""
    module_json = {"module_name": "custo", "schema_name": "custo"}
    if tables is not None:
        module_json["tables"] = tables
    backend = api_env["api_dir"] / "app" / "modules" / "custo"
    backend.mkdir(parents=True, exist_ok=True)
    (backend / "module.json").write_text(json.dumps(module_json), encoding="utf-8")
    module_dir = _module_versions(api_env["api_dir"])
    module_dir.mkdir(parents=True, exist_ok=True)
    (module_dir / "100_custo.py").write_text(
        f'revision: str = "100"\ndown_revision: str | None = "{NATIVE_REVISION}"\n'
        f'branch_labels: str | list[str] = "mod_custo"\n',
        encoding="utf-8",
    )


@pytest.fixture
def fake_alembic(monkeypatch: pytest.MonkeyPatch) -> list:
    """Captura o cmd do subprocess do alembic e finge sucesso."""
    captured = []

    def fake_run(cmd, **kwargs):
        captured.append(cmd)
        import subprocess

        return subprocess.CompletedProcess(cmd, 0, stdout="ok", stderr="")

    monkeypatch.setattr(im.subprocess, "run", fake_run)
    return captured


def test_run_migrations_upgrade_heads_quando_branch_aplicada(
    api_env, monkeypatch, fake_alembic
):
    _setup_backend_module(api_env)
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {NATIVE_REVISION, "100"})

    im.run_migrations("custo")

    assert fake_alembic[0][-2:] == ["upgrade", "heads"]


def test_run_migrations_stamp_quando_tabelas_existentes(
    api_env, monkeypatch, fake_alembic
):
    _setup_backend_module(api_env)
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {NATIVE_REVISION})
    monkeypatch.setattr(im, "_module_tables_state", lambda *a, **k: "all")

    im.run_migrations("custo")

    assert fake_alembic[0][-2:] == ["stamp", "mod_custo@head"]


def test_run_migrations_upgrade_heads_quando_tabelas_ausentes(
    api_env, monkeypatch, fake_alembic
):
    _setup_backend_module(api_env)
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {NATIVE_REVISION})
    monkeypatch.setattr(im, "_module_tables_state", lambda *a, **k: "none")

    im.run_migrations("custo")

    assert fake_alembic[0][-2:] == ["upgrade", "heads"]


def test_run_migrations_recusa_tabelas_parciais(api_env, monkeypatch, fake_alembic):
    _setup_backend_module(api_env)
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {NATIVE_REVISION})
    monkeypatch.setattr(im, "_module_tables_state", lambda *a, **k: "partial")

    with pytest.raises(RuntimeError, match="parcialmente"):
        im.run_migrations("custo")

    assert fake_alembic == []


def test_run_migrations_recusa_manifest_sem_tables(api_env, monkeypatch, fake_alembic):
    _setup_backend_module(api_env, tables=None)
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {NATIVE_REVISION})

    with pytest.raises(RuntimeError, match="tables"):
        im.run_migrations("custo")

    assert fake_alembic == []


def test_run_migrations_anexa_dica_quando_revision_orfa(api_env, monkeypatch):
    _setup_backend_module(api_env)
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {NATIVE_REVISION, "100"})
    import subprocess

    monkeypatch.setattr(
        im.subprocess,
        "run",
        lambda cmd, **k: subprocess.CompletedProcess(
            cmd, 1, stdout="", stderr="Can't locate revision identified by '999'"
        ),
    )

    with pytest.raises(RuntimeError) as exc:
        im.run_migrations("custo")

    assert "DELETE FROM alembic_version" in str(exc.value)


def test_module_tables_state_sqlite(tmp_path):
    import sqlite3

    db = tmp_path / "banco.db"
    conn = sqlite3.connect(db)
    conn.execute("CREATE TABLE custos (id INTEGER PRIMARY KEY)")
    conn.commit()
    conn.close()
    url = f"sqlite:///{db}"

    assert im._module_tables_state(url, ["custos", "outras"], "custo") == "partial"

    conn = sqlite3.connect(db)
    conn.execute("CREATE TABLE outras (id INTEGER PRIMARY KEY)")
    conn.commit()
    conn.close()

    assert im._module_tables_state(url, ["custos", "outras"], "custo") == "all"


def test_module_tables_state_nenhuma(tmp_path):
    import sqlite3

    db = tmp_path / "banco2.db"
    sqlite3.connect(db).close()
    url = f"sqlite:///{db}"

    assert im._module_tables_state(url, ["custos"], "custo") == "none"


# --------------------- Task 4: remove_module ---------------------


def _setup_remove_env(api_env: dict, db_url: str | None) -> dict:
    """Banco sqlite com linhas {native, 100}; módulo custo instalado."""
    if db_url:
        import sqlite3

        db = api_env["root"] / "banco.db"
        conn = sqlite3.connect(db)
        conn.execute("CREATE TABLE alembic_version (version_num VARCHAR(32) NOT NULL)")
        conn.execute(
            "INSERT INTO alembic_version (version_num) VALUES (?), (?)",
            (NATIVE_REVISION, "100"),
        )
        conn.commit()
        conn.close()
    _setup_backend_module(api_env)
    ini = _write_ini(api_env["api_dir"])
    im._register_version_location("custo")
    return {"ini": ini, "db": api_env["root"] / "banco.db"}


def _db_rows(db_path: Path) -> list[str]:
    import sqlite3

    conn = sqlite3.connect(db_path)
    rows = [r[0] for r in conn.execute("SELECT version_num FROM alembic_version")]
    conn.close()
    return rows


def test_remove_module_limpa_linha_da_branch(api_env, monkeypatch):
    state = _setup_remove_env(
        api_env, db_url=f"sqlite:///{api_env['root'] / 'banco.db'}"
    )
    monkeypatch.setattr(im, "_get_database_url", lambda: f"sqlite:///{state['db']}")

    result = im.remove_module("custo")

    assert result["success"] is True
    assert _db_rows(state["db"]) == [NATIVE_REVISION]


def test_remove_module_remove_dir_e_ini(api_env, monkeypatch):
    state = _setup_remove_env(
        api_env, db_url=f"sqlite:///{api_env['root'] / 'banco.db'}"
    )
    monkeypatch.setattr(im, "_get_database_url", lambda: f"sqlite:///{state['db']}")

    im.remove_module("custo")

    assert not _module_versions(api_env["api_dir"]).parent.parent.exists()
    content = state["ini"].read_text(encoding="utf-8")
    assert "modulos/custo/versions" not in content
    assert [p.name for p in api_env["versions"].glob("*.py")] == ["025_theme.py"]


def test_remove_module_aborta_quando_banco_inacessivel(api_env, monkeypatch):
    state = _setup_remove_env(api_env, db_url="nao-usado")
    monkeypatch.setattr(
        im, "_get_database_url", lambda: "postgresql+psycopg://invalido:5432/x"
    )

    result = im.remove_module("custo")

    assert result["success"] is False
    # nada foi apagado: nem arquivos, nem ini
    assert _module_versions(api_env["api_dir"]).exists()
    assert "modulos/custo/versions" in state["ini"].read_text(encoding="utf-8")
    assert (api_env["api_dir"] / "app" / "modules" / "custo").exists()


def test_remove_module_sem_database_url_continua_com_aviso(api_env, monkeypatch):
    state = _setup_remove_env(api_env, db_url="nao-usado")
    monkeypatch.setattr(im, "_get_database_url", lambda: None)

    result = im.remove_module("custo")

    assert result["success"] is True
    assert not _module_versions(api_env["api_dir"]).parent.parent.exists()
    assert "modulos/custo/versions" not in state["ini"].read_text(encoding="utf-8")


def test_remove_module_preserva_outro_modulo(api_env, monkeypatch):
    """Desinstalar um módulo NÃO apaga as migrations de outro módulo instalado."""
    state = _setup_remove_env(
        api_env, db_url=f"sqlite:///{api_env['root'] / 'banco.db'}"
    )
    monkeypatch.setattr(im, "_get_database_url", lambda: f"sqlite:///{state['db']}")
    outro = api_env["api_dir"] / "alembic" / "modulos" / "outro" / "versions"
    outro.mkdir(parents=True)
    (outro / "100_a.py").write_text('revision: str = "100"\n', encoding="utf-8")

    im.remove_module("custo")

    assert (outro / "100_a.py").exists()


def test_copy_migration_recusa_zip_menor_que_cadeia_aplicada(api_env, monkeypatch):
    """Zip só com a migration nova (sem repetir a cadeia aplicada) → recusa."""
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {NATIVE_REVISION, "101"})
    _module_migration(api_env["api_dir"], "100_custo.py", "100")
    _module_migration(api_env["api_dir"], "101_custo.py", "101")
    _write_source(api_env["import_dir"], "100_add_custo_extra.py")

    with pytest.raises(RuntimeError, match="cadeia"):
        im.copy_migration(api_env["import_dir"])

    assert (_module_versions(api_env["api_dir"]) / "100_custo.py").exists()


def test_copy_migration_preserva_legado_ancora_de_down_revision(api_env, monkeypatch):
    """Legacy em versions/ referenciado pelo down_revision de migration do core fica."""
    monkeypatch.setattr(im, "_get_db_revisions", lambda: {"026x9y8z7w6v"})
    legacy = api_env["versions"] / "101_custo_old.py"
    legacy.write_text('revision: str = "101"\ncusto\n', encoding="utf-8")
    core_next = api_env["versions"] / "026_add_field.py"
    core_next.write_text(
        'revision: str = "026x9y8z7w6v"\ndown_revision: str | None = "101"\n',
        encoding="utf-8",
    )
    _write_source(api_env["import_dir"], "100_criar_tabela_custos.py")

    im.copy_migration(api_env["import_dir"])

    assert legacy.exists()
    # numeração global: acima do legacy 101 que ficou
    assert (
        _module_versions(api_env["api_dir"]) / "102_criar_tabela_custos.py"
    ).exists()
