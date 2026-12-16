"""
Testes de segurança para autenticação com senhas temporárias.

Valida geração via secrets module, expiração de 15 minutos,
e limpeza de campos temporários após uso.
"""

import re
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.security import HTTPAuthorizationCredentials
from fastapi.testclient import TestClient
from shared.exceptions.base import CredenciaisInvalidasError, TokenInvalidoError
from shared.security.jwt import (
    criar_jwt,
    gerar_hash_senha,
    verificar_jwt,
    verificar_senha,
)

from app.audit.service import AuditService
from app.auth.service import AuthService
from app.core.config import settings
from app.modules.iam.models.usuario import Usuario


class TestTempPasswordGeneration:
    """Testa geração segura de senhas temporárias."""

    def test_temp_password_generated_with_secrets(self, db_session):
        """Senha temporária deve ter 16 caracteres alfanuméricos."""
        # Create user
        usuario = Usuario(
            username="testuser",
            email="test@example.com",
            nome_completo="Test User",
            senha_hash=gerar_hash_senha("oldpassword"),
            role="leitura",
        )
        db_session.add(usuario)
        db_session.commit()

        # Generate temp password
        service = AuthService(db_session)
        email, nome, temp_password = service.forgot_password("testuser")

        # Assert: 16 alphanumeric characters
        assert len(temp_password) == 16
        assert re.match(r"^[A-Za-z0-9]{16}$", temp_password) is not None

    def test_temp_password_stored_with_expiry(self, db_session):
        """Hash da senha temporária e expiração devem ser persistidos no banco."""
        # Create user
        usuario = Usuario(
            username="testuser",
            email="test@example.com",
            nome_completo="Test User",
            senha_hash=gerar_hash_senha("oldpassword"),
            role="leitura",
        )
        db_session.add(usuario)
        db_session.commit()

        # Generate temp password
        service = AuthService(db_session)
        service.forgot_password("testuser")

        # Refresh from DB
        db_session.refresh(usuario)

        # Assert: temp_password_hash is set
        assert usuario.temp_password_hash is not None

        # Assert: expires_at is ~15min from now
        assert usuario.expires_at is not None
        now = datetime.now(timezone.utc)
        expected_expiry = now + timedelta(minutes=15)
        # Handle SQLite naive datetimes
        expires_at = usuario.expires_at
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        # Allow 1 minute tolerance
        assert abs((expires_at - expected_expiry).total_seconds()) < 60


class TestTempPasswordExpiry:
    """Testa rejeição de senhas temporárias expiradas."""

    def test_expired_temp_password_rejected(self, db_session):
        """Senha temporária expirada deve ser rejeitada no login."""
        # Create user with expired temp password
        usuario = Usuario(
            username="testuser",
            email="test@example.com",
            nome_completo="Test User",
            senha_hash=gerar_hash_senha("oldpassword"),
            role="leitura",
        )
        db_session.add(usuario)
        db_session.commit()

        # Set temp password manually with past expiry
        temp_password = "TempPass12345678"
        usuario.temp_password_hash = gerar_hash_senha(temp_password)
        usuario.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db_session.commit()

        # Attempt login with expired temp password
        service = AuthService(db_session)
        with pytest.raises(CredenciaisInvalidasError) as exc_info:
            service.autenticar("testuser", temp_password)

        assert "expirada" in str(exc_info.value).lower()

    def test_valid_temp_password_accepted(self, db_session):
        """Senha temporária válida deve permitir login."""
        # Create user with valid temp password
        usuario = Usuario(
            username="testuser",
            email="test@example.com",
            nome_completo="Test User",
            senha_hash=gerar_hash_senha("oldpassword"),
            role="leitura",
        )
        db_session.add(usuario)
        db_session.commit()

        # Generate temp password via service
        service = AuthService(db_session)
        _, _, temp_password = service.forgot_password("testuser")

        # Attempt login with valid temp password
        tokens = service.autenticar("testuser", temp_password)
        assert tokens.access_token is not None

        # Verify temp fields cleared
        db_session.refresh(usuario)
        assert usuario.temp_password_hash is None
        assert usuario.expires_at is None

    def test_temp_password_rejected_when_expires_at_is_none(self, db_session):
        """Senha temporária sem expiração deve ser rejeitada no login (fail-closed)."""
        # Create user with temp password but no expiry
        usuario = Usuario(
            username="testuser",
            email="test@example.com",
            nome_completo="Test User",
            senha_hash=gerar_hash_senha("oldpassword"),
            role="leitura",
        )
        db_session.add(usuario)
        db_session.commit()

        # Set temp password manually WITHOUT setting expires_at (None)
        temp_password = "TempPass12345678"
        usuario.temp_password_hash = gerar_hash_senha(temp_password)
        # expires_at is left as None (fail-closed must reject)
        db_session.commit()

        # Attempt login with temp password — should be rejected
        service = AuthService(db_session)
        with pytest.raises(CredenciaisInvalidasError) as exc_info:
            service.autenticar("testuser", temp_password)

        assert "expirada" in str(exc_info.value).lower()


class TestApplyTempPassword:
    """Testa aplicação de senha temporária."""

    def test_apply_temp_password_clears_fields(self, db_session):
        """Após aplicar senha temporária, campos temp devem ser limpos."""
        # Create user
        usuario = Usuario(
            username="testuser",
            email="test@example.com",
            nome_completo="Test User",
            senha_hash=gerar_hash_senha("oldpassword"),
            role="leitura",
        )
        db_session.add(usuario)
        db_session.commit()

        # Generate temp password
        service = AuthService(db_session)
        _, _, temp_password = service.forgot_password("testuser")

        # Apply temp password
        service.apply_temp_password("testuser", temp_password)

        # Verify temp fields cleared
        db_session.refresh(usuario)
        assert usuario.temp_password_hash is None
        assert usuario.expires_at is None

        # Verify new password works
        assert verificar_senha(temp_password, usuario.senha_hash)

    def test_apply_temp_password_rejected_when_expires_at_is_none(self, db_session):
        """Aplicar senha temporária sem expiração deve ser rejeitado (fail-closed)."""
        # Create user with temp password but no expiry
        usuario = Usuario(
            username="testuser",
            email="test@example.com",
            nome_completo="Test User",
            senha_hash=gerar_hash_senha("oldpassword"),
            role="leitura",
        )
        db_session.add(usuario)
        db_session.commit()

        # Set temp password manually WITHOUT setting expires_at (None)
        temp_password = "TempPass12345678"
        usuario.temp_password_hash = gerar_hash_senha(temp_password)
        # expires_at is left as None (fail-closed must reject)
        db_session.commit()

        # Attempt to apply temp password — should be rejected
        service = AuthService(db_session)
        with pytest.raises(CredenciaisInvalidasError) as exc_info:
            service.apply_temp_password("testuser", temp_password)

        assert "expirada" in str(exc_info.value).lower()

    def test_apply_expired_temp_password_rejected(self, db_session):
        """Senha temporária expirada deve ser rejeitada ao aplicar."""
        # Create user with expired temp password
        usuario = Usuario(
            username="testuser",
            email="test@example.com",
            nome_completo="Test User",
            senha_hash=gerar_hash_senha("oldpassword"),
            role="leitura",
        )
        db_session.add(usuario)
        db_session.commit()

        # Set temp password manually with past expiry
        temp_password = "TempPass12345678"
        usuario.temp_password_hash = gerar_hash_senha(temp_password)
        usuario.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db_session.commit()

        # Attempt to apply expired temp password
        service = AuthService(db_session)
        with pytest.raises(CredenciaisInvalidasError) as exc_info:
            service.apply_temp_password("testuser", temp_password)

        assert "expirada" in str(exc_info.value).lower()


class TestTokenTypeClaim:
    """Access e refresh token devem ter claims de tipo distintos e verificados."""

    def _criar_usuario(self, db_session) -> Usuario:
        usuario = Usuario(
            username="testuser",
            email="test@example.com",
            nome_completo="Test User",
            senha_hash=gerar_hash_senha("oldpassword"),
            role="leitura",
        )
        db_session.add(usuario)
        db_session.commit()
        return usuario

    def test_access_and_refresh_have_distinct_type(self, db_session):
        self._criar_usuario(db_session)
        service = AuthService(db_session)
        tokens = service.autenticar("testuser", "oldpassword")
        access = verificar_jwt(tokens.access_token, settings.SECRET_KEY)
        refresh = verificar_jwt(tokens.refresh_token, settings.SECRET_KEY)
        assert access.type == "access"
        assert refresh.type == "refresh"

    def test_refresh_rejects_access_token(self, db_session):
        self._criar_usuario(db_session)
        service = AuthService(db_session)
        tokens = service.autenticar("testuser", "oldpassword")
        with pytest.raises(TokenInvalidoError):
            service.refresh_token(tokens.access_token)

    def test_token_without_type_rejected_everywhere(self, db_session):
        usuario = self._criar_usuario(db_session)
        legacy = criar_jwt(
            payload={
                "sub": str(usuario.id),
                "role": usuario.role,
                "company_id": None,
            },
            secret_key=settings.SECRET_KEY,
            expira_em=timedelta(minutes=30),
        )
        service = AuthService(db_session)
        with pytest.raises(TokenInvalidoError):
            service.refresh_token(legacy)
        # E no get_current_user (caminho do access token)

        from app.auth.dependencies import get_current_user

        with pytest.raises(TokenInvalidoError):
            get_current_user(
                credentials=HTTPAuthorizationCredentials(
                    scheme="Bearer", credentials=legacy
                )
            )


class TestServerSideRevocation:
    """Refresh token exige sessão aberta; logout/troca de senha revogam."""

    def _criar_usuario(self, db_session) -> Usuario:
        usuario = Usuario(
            username="testuser",
            email="test@example.com",
            nome_completo="Test User",
            senha_hash=gerar_hash_senha("oldpassword"),
            role="leitura",
        )
        db_session.add(usuario)
        db_session.commit()
        return usuario

    def _login(self, db_session, usuario):
        service = AuthService(db_session)
        result = service.autenticar(usuario.username, "oldpassword")
        AuditService(db_session).abrir_sessao(
            usuario.id, ip="127.0.0.1", token_jti=result.refresh_jti
        )
        db_session.commit()
        return result

    def test_refresh_rejected_after_logout(self, db_session):
        usuario = self._criar_usuario(db_session)
        result = self._login(db_session, usuario)
        AuditService(db_session).fechar_sessao(usuario.id)
        db_session.commit()
        service = AuthService(db_session)
        with pytest.raises(TokenInvalidoError):
            service.refresh_token(result.refresh_token)

    def test_refresh_rejected_after_password_change(self, db_session):
        usuario = self._criar_usuario(db_session)
        result = self._login(db_session, usuario)
        service = AuthService(db_session)
        service.change_password(usuario.id, "oldpassword", "newpassword123")
        with pytest.raises(TokenInvalidoError):
            service.refresh_token(result.refresh_token)

    def test_refresh_rotates_jti(self, db_session):
        usuario = self._criar_usuario(db_session)
        result = self._login(db_session, usuario)
        service = AuthService(db_session)
        novos = service.refresh_token(result.refresh_token)
        with pytest.raises(TokenInvalidoError):
            service.refresh_token(result.refresh_token)
        assert service.refresh_token(novos.refresh_token) is not None

    def test_route_refresh_commits_rotation(self, client: TestClient, db_session):
        """O ciclo real: a rota comita a rotação — replay do token antigo morre
        mesmo com a sessão da request fechada (verificado via rota)."""
        usuario = self._criar_usuario(db_session)
        login = client.post(
            "/v1/auth/token",
            json={"username": usuario.username, "password": "oldpassword"},
        )
        assert login.status_code == 200
        refresh_token_inicial = login.json()["refresh_token"]

        primeiro = client.post(
            "/v1/auth/refresh", json={"refresh_token": refresh_token_inicial}
        )
        assert primeiro.status_code == 200

        # Replay do token antigo: a rotação foi comitada, não vale mais
        replay = client.post(
            "/v1/auth/refresh", json={"refresh_token": refresh_token_inicial}
        )
        assert replay.status_code == 401

    def test_route_change_password_revokes_refresh(
        self, client: TestClient, db_session
    ):
        """Troca de senha via rota fecha TODAS as sessões: refresh morre."""
        usuario = self._criar_usuario(db_session)
        login = client.post(
            "/v1/auth/token",
            json={"username": usuario.username, "password": "oldpassword"},
        )
        refresh_token = login.json()["refresh_token"]
        access_token = login.json()["access_token"]

        troca = client.post(
            "/v1/auth/change-password",
            headers={"Authorization": f"Bearer {access_token}"},
            json={"current_password": "oldpassword", "new_password": "newpassword123"},
        )
        assert troca.status_code == 200

        renovacao = client.post(
            "/v1/auth/refresh", json={"refresh_token": refresh_token}
        )
        assert renovacao.status_code == 401

    def test_two_logins_refresh_independently(self, db_session):
        usuario = self._criar_usuario(db_session)
        r1 = self._login(db_session, usuario)
        r2 = self._login(db_session, usuario)
        AuditService(db_session).fechar_sessao(usuario.id)
        db_session.commit()
        service = AuthService(db_session)
        # shortcut: logout manual fecha só a sessão mais recente; o outro login expira naturalmente
        assert service.refresh_token(r1.refresh_token) is not None
        with pytest.raises(TokenInvalidoError):
            service.refresh_token(r2.refresh_token)
