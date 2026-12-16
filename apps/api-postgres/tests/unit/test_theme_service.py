"""Testes unitários para ThemeService."""

import pytest
from shared.exceptions.base import ConflictError, NotFoundError
from sqlalchemy.orm import Session

from app.models.empresa import Empresa
from app.models.theme import CompanyTheme
from app.models.theme_history import ThemeHistory
from app.repositories.theme_repository import ThemeRepository
from app.services.theme_service import ThemeService


@pytest.fixture
def theme_service(db_session: Session) -> ThemeService:
    repo = ThemeRepository(db_session)
    return ThemeService(repo)


@pytest.fixture
def empresa(db_session: Session) -> Empresa:
    emp = Empresa(nome="Test Corp", dominio="test.com")
    db_session.add(emp)
    db_session.commit()
    return emp


def test_get_active_theme_returns_none_if_no_theme(
    theme_service: ThemeService, empresa: Empresa
):
    """Testa que retorna None quando não há tema ativo."""
    result = theme_service.get_active_theme(empresa.id)
    assert result is None


def test_get_active_theme(theme_service: ThemeService, empresa: Empresa):
    """Testa busca do tema ativo."""
    theme = CompanyTheme(
        company_id=empresa.id,
        name="Test Theme",
        is_active=True,
        colors={"--skin-primary": "#00ff00"},
        icon_library="fontawesome",
    )
    theme_service.repo.db.add(theme)
    theme_service.repo.db.commit()

    result = theme_service.get_active_theme(empresa.id)
    assert result is not None
    assert result["name"] == "Test Theme"
    assert result["colors"]["--skin-primary"] == "#00ff00"


class TestDeleteThemeCompanyScope:
    """Delete de tema deve ser limitado à empresa do chamador."""

    def test_delete_theme_from_other_company_raises_404(
        self, theme_service: ThemeService, db_session: Session
    ):
        emp_a = Empresa(nome="Empresa A", dominio="a.com")
        emp_b = Empresa(nome="Empresa B", dominio="b.com")
        db_session.add_all([emp_a, emp_b])
        db_session.commit()

        tema_b = CompanyTheme(
            company_id=emp_b.id,
            name="Tema B",
            is_active=False,
            colors={"--skin-primary": "#0000ff"},
            icon_library="fontawesome",
        )
        db_session.add(tema_b)
        db_session.commit()

        with pytest.raises(NotFoundError):
            theme_service.delete_theme(tema_b.id, company_id=emp_a.id)

    def test_delete_own_theme_works(
        self, theme_service: ThemeService, empresa: Empresa, db_session: Session
    ):
        tema = CompanyTheme(
            company_id=empresa.id,
            name="Tema A",
            is_active=False,
            colors={"--skin-primary": "#00ff00"},
            icon_library="fontawesome",
        )
        db_session.add(tema)
        db_session.commit()

        theme_service.delete_theme(tema.id, company_id=empresa.id)
        assert db_session.query(CompanyTheme).filter_by(id=tema.id).count() == 0


def test_create_theme(theme_service: ThemeService, empresa: Empresa):
    """Testa criação de tema."""
    result = theme_service.create_theme(
        company_id=empresa.id,
        name="New Theme",
        colors={"--skin-primary": "#123456"},
    )
    assert result["name"] == "New Theme"
    assert result["company_id"] == empresa.id
    assert result["is_active"] is False


def test_update_theme(theme_service: ThemeService, empresa: Empresa):
    """Testa atualização de tema."""
    created = theme_service.create_theme(
        company_id=empresa.id, name="Old Name", icon_library="fontawesome"
    )
    updated = theme_service.update_theme(
        created["id"], company_id=empresa.id, name="New Name"
    )
    assert updated["name"] == "New Name"


def test_activate_theme(theme_service: ThemeService, empresa: Empresa):
    """Testa ativação de tema."""
    t1 = theme_service.create_theme(
        company_id=empresa.id, name="T1", icon_library="fontawesome"
    )
    t2 = theme_service.create_theme(
        company_id=empresa.id, name="T2", icon_library="fontawesome"
    )

    # Ativar t1
    theme_service.activate_theme(t1["id"], empresa.id)
    t1_check = theme_service.get_theme_by_id(t1["id"])
    assert t1_check["is_active"] is True

    # Ativar t2 deve desativar t1
    theme_service.activate_theme(t2["id"], empresa.id)
    t1_check = theme_service.get_theme_by_id(t1["id"])
    t2_check = theme_service.get_theme_by_id(t2["id"])
    assert t1_check["is_active"] is False
    assert t2_check["is_active"] is True


def test_delete_active_theme_raises(theme_service: ThemeService, empresa: Empresa):
    """Testa que não pode deletar tema ativo."""
    created = theme_service.create_theme(
        company_id=empresa.id, name="Active", icon_library="fontawesome"
    )
    theme_service.activate_theme(created["id"], empresa.id)

    with pytest.raises(ConflictError):
        theme_service.delete_theme(created["id"], company_id=empresa.id)


def test_list_themes(theme_service: ThemeService, empresa: Empresa):
    """Testa listagem de temas."""
    theme_service.create_theme(
        company_id=empresa.id, name="T1", icon_library="fontawesome"
    )
    theme_service.create_theme(
        company_id=empresa.id, name="T2", icon_library="fontawesome"
    )

    results = theme_service.list_themes(empresa.id)
    assert len(results) == 2


def test_create_theme_logs_history(
    theme_service: ThemeService, empresa: Empresa, db_session: Session
):
    """Testa que criar tema registra histórico."""
    theme_service.create_theme(
        company_id=empresa.id, name="History Test", icon_library="fontawesome"
    )

    from app.models.theme_history import ThemeHistory

    history = db_session.query(ThemeHistory).filter_by(action="created").first()
    assert history is not None
    assert history.action == "created"
    assert history.theme_snapshot is not None


def test_update_theme_logs_history(
    theme_service: ThemeService, empresa: Empresa, db_session: Session
):
    """Testa que atualizar tema registra histórico com snapshot anterior."""
    from app.models.theme_history import ThemeHistory

    created = theme_service.create_theme(
        company_id=empresa.id, name="Old", icon_library="fontawesome"
    )
    theme_service.update_theme(created["id"], company_id=empresa.id, name="New")

    history = db_session.query(ThemeHistory).filter_by(action="updated").first()
    assert history is not None
    assert history.action == "updated"
    assert history.theme_snapshot["name"] == "New"
    assert history.changes is not None
    assert "name" in history.changes
    assert history.changes["name"]["from"] == "Old"
    assert history.changes["name"]["to"] == "New"


def test_activate_theme_logs_history(
    theme_service: ThemeService, empresa: Empresa, db_session: Session
):
    """Testa que ativar tema registra histórico."""
    from app.models.theme_history import ThemeHistory

    created = theme_service.create_theme(
        company_id=empresa.id, name="Activate Test", icon_library="fontawesome"
    )
    theme_service.activate_theme(created["id"], empresa.id)

    history = db_session.query(ThemeHistory).filter_by(action="activated").first()
    assert history is not None
    assert history.action == "activated"


def test_delete_theme_logs_history(
    theme_service: ThemeService, empresa: Empresa, db_session: Session
):
    """Testa que deletar tema registra histórico com snapshot completo."""
    created = theme_service.create_theme(
        company_id=empresa.id, name="Delete Test", icon_library="fontawesome"
    )

    theme_service.delete_theme(created["id"], company_id=empresa.id)

    from app.models.theme_history import ThemeHistory

    history = (
        db_session.query(ThemeHistory)
        .filter_by(company_id=empresa.id, action="deleted")
        .first()
    )
    assert history is not None
    assert history.theme_id is None  # FK SET NULL: sobrevive ao tema deletado
    assert history.theme_snapshot is not None
    assert history.theme_snapshot["name"] == "Delete Test"


def test_create_theme_with_layout_mode(theme_service: ThemeService, empresa: Empresa):
    """Testa criação de tema com layout_mode."""
    result = theme_service.create_theme(
        company_id=empresa.id,
        name="Layout Test",
        icon_library="fontawesome",
        layout_mode="topbar",
    )
    assert result["layout_mode"] == "topbar"


def test_create_theme_default_layout_mode(
    theme_service: ThemeService, empresa: Empresa
):
    """Testa que layout_mode padrão é 'topbar'."""
    result = theme_service.create_theme(
        company_id=empresa.id,
        name="Default Layout",
        icon_library="fontawesome",
    )
    assert result["layout_mode"] == "topbar"


def test_update_theme_layout_mode(theme_service: ThemeService, empresa: Empresa):
    """Testa atualização de layout_mode."""
    created = theme_service.create_theme(
        company_id=empresa.id,
        name="Update Layout",
        icon_library="fontawesome",
        layout_mode="topbar",
    )
    updated = theme_service.update_theme(
        created["id"], company_id=empresa.id, layout_mode="sidebar"
    )
    assert updated["layout_mode"] == "sidebar"


class TestAtomicThemeHistory:
    """Histórico de tema na mesma transação do write (sem sessão ad-hoc)."""

    def test_history_uses_request_session(
        self,
        theme_service: ThemeService,
        empresa: Empresa,
        db_session: Session,
        monkeypatch,
    ):
        # Não escreve arquivo de skin no repo durante o teste
        monkeypatch.setattr(theme_service, "_save_snapshot_file", lambda theme: None)
        theme_service.create_theme(
            company_id=empresa.id, name="Atomic", icon_library="fontawesome"
        )
        rows = db_session.query(ThemeHistory).all()
        assert len(rows) == 1
        assert rows[0].action == "created"

    def test_history_logged_after_delete(
        self,
        theme_service: ThemeService,
        empresa: Empresa,
        db_session: Session,
        monkeypatch,
    ):
        tema = CompanyTheme(
            company_id=empresa.id,
            name="Ordem Delete",
            is_active=False,
            colors={"--skin-primary": "#00ff00"},
            icon_library="fontawesome",
        )
        db_session.add(tema)
        db_session.commit()

        order: list[str] = []
        monkeypatch.setattr(
            theme_service.repo, "delete", lambda tid: order.append("delete")
        )
        monkeypatch.setattr(
            theme_service, "_log_history", lambda **kw: order.append("log")
        )
        theme_service.delete_theme(tema.id, company_id=empresa.id)
        assert order == ["delete", "log"]

    def test_delete_failure_leaves_no_history(
        self,
        theme_service: ThemeService,
        empresa: Empresa,
        db_session: Session,
        monkeypatch,
    ):
        tema = CompanyTheme(
            company_id=empresa.id,
            name="Falha Delete",
            is_active=False,
            colors={"--skin-primary": "#00ff00"},
            icon_library="fontawesome",
        )
        db_session.add(tema)
        db_session.commit()

        def broken_delete(tid):
            raise RuntimeError("boom")

        monkeypatch.setattr(theme_service.repo, "delete", broken_delete)
        with pytest.raises(RuntimeError):
            theme_service.delete_theme(tema.id, company_id=empresa.id)

        # Nada de histórico na sessão da request (e o erro não foi engolido)
        assert db_session.query(ThemeHistory).count() == 0
