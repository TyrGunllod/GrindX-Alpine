"""Testes de gating de PII: CPF/RG/salário/endereço/telefone só para admin."""

import pytest
from fastapi.testclient import TestClient
from shared.security.jwt import gerar_hash_senha
from sqlalchemy.orm import Session

from app.models.usuario import Usuario

PII_FIELDS = (
    "cpf",
    "rg",
    "salario",
    "endereco",
    "numero",
    "cep",
    "bairro",
    "cidade",
    "uf",
    "telefone",
    "celular",
)


@pytest.fixture
def usuario_pii(db_session: Session) -> Usuario:
    usuario = Usuario(
        username="carlos",
        email="carlos@example.com",
        nome_completo="Carlos Santos",
        senha_hash=gerar_hash_senha("senha123"),
        role="leitura",
        cpf="111.222.333-44",
        rg="12.345.678-9",
        salario="5000.00",
        telefone="11999990000",
    )
    db_session.add(usuario)
    db_session.commit()
    return usuario


def _token(client: TestClient, username: str, password: str) -> dict[str, str]:
    resp = client.post(
        "/v1/auth/token", json={"username": username, "password": password}
    )
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


@pytest.fixture
def admin_headers(client: TestClient, db_session: Session) -> dict:
    if db_session.query(Usuario).filter(Usuario.username == "adminpii").first() is None:
        db_session.add(
            Usuario(
                username="adminpii",
                email="admin@pii.com",
                nome_completo="Admin PII",
                senha_hash=gerar_hash_senha("senha123"),
                role="admin",
            )
        )
        db_session.commit()
    return _token(client, "adminpii", "senha123")


@pytest.fixture
def operador_headers(client: TestClient, db_session: Session) -> dict:
    if db_session.query(Usuario).filter(Usuario.username == "operpii").first() is None:
        db_session.add(
            Usuario(
                username="operpii",
                email="oper@pii.com",
                nome_completo="Oper PII",
                senha_hash=gerar_hash_senha("senha123"),
                role="operador",
            )
        )
        db_session.commit()
    return _token(client, "operpii", "senha123")


def test_operador_list_has_no_pii(
    client: TestClient, operador_headers: dict, usuario_pii: Usuario
):
    r = client.get("/v1/usuarios", headers=operador_headers)
    assert r.status_code == 200
    for item in r.json()["items"]:
        for campo in PII_FIELDS:
            assert campo not in item, f"PII '{campo}' vazou na listagem"


def test_operador_detail_has_no_pii(
    client: TestClient, operador_headers: dict, usuario_pii: Usuario
):
    r = client.get(f"/v1/usuarios/{usuario_pii.id}", headers=operador_headers)
    assert r.status_code == 200
    for campo in PII_FIELDS:
        assert campo not in r.json()


def test_admin_list_has_no_pii(
    client: TestClient, admin_headers: dict, usuario_pii: Usuario
):
    r = client.get("/v1/usuarios", headers=admin_headers)
    assert r.status_code == 200
    for item in r.json()["items"]:
        for campo in PII_FIELDS:
            assert campo not in item


def test_admin_completo_has_pii(
    client: TestClient, admin_headers: dict, usuario_pii: Usuario
):
    r = client.get(f"/v1/usuarios/{usuario_pii.id}/completo", headers=admin_headers)
    assert r.status_code == 200
    assert r.json()["cpf"] == "111.222.333-44"
    assert r.json()["salario"] == "5000.00"


def test_operador_completo_forbidden(
    client: TestClient, operador_headers: dict, usuario_pii: Usuario
):
    r = client.get(f"/v1/usuarios/{usuario_pii.id}/completo", headers=operador_headers)
    assert r.status_code == 403


def test_put_non_admin_cannot_change_pii(
    client: TestClient,
    db_session: Session,
    admin_headers: dict,
    operador_headers: dict,
    usuario_pii: Usuario,
):
    r = client.put(
        f"/v1/usuarios/{usuario_pii.id}",
        headers=operador_headers,
        json={"nome_completo": "Carlos Atualizado", "cpf": "", "salario": "0"},
    )
    assert r.status_code == 200
    db_session.refresh(usuario_pii)
    assert usuario_pii.nome_completo == "Carlos Atualizado"
    assert usuario_pii.cpf == "111.222.333-44"
    assert usuario_pii.salario == "5000.00"


def test_put_admin_can_change_pii(
    client: TestClient,
    db_session: Session,
    admin_headers: dict,
    usuario_pii: Usuario,
):
    r = client.put(
        f"/v1/usuarios/{usuario_pii.id}",
        headers=admin_headers,
        json={"cpf": "999.888.777-66"},
    )
    assert r.status_code == 200
    db_session.refresh(usuario_pii)
    assert usuario_pii.cpf == "999.888.777-66"
