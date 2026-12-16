# Guia Completo de Migrações com Alembic

Alembic é um lightweight database migration tool para SQLAlchemy. Fornece versionamento automático de schema e facilita updates em produção.

> Movido de `apps/api-postgres/MIGRATIONS_GUIDE.py` (era um guia disfarçado de `.py`).

## 1. Instalação

Já está em `requirements.txt`: `pip install alembic`

## 2. Estrutura de diretórios

```text
alembic/
├── env.py                 → Configuração do ambiente
├── script.py.mako         → Template para novas migrations
├── versions/              → Histórico de migrations
│   ├── 001_initial_schema.py
│   ├── 002_add_campo_email.py
│   └── ...
└── __init__.py

alembic.ini                → Configuração principal do Alembic
manage_db.py               → CLI para executar migrations
seed.py                    → Script para popular dados iniciais
```

## 3. Workflow de desenvolvimento

1. Modificar models em `app/models/`. Exemplo — adicionar novo campo:

   ```python
   from app.models.produto import Produto

   class Produto(Base):
       ...
       novo_campo: Mapped[str] = mapped_column(String(100), nullable=True)
   ```

2. Gerar migration automática: `python manage_db.py revision --autogenerate -m "add novo_campo to Produto"`
3. Revisar o arquivo gerado em `alembic/versions/` — o Alembic detecta mudanças e cria o SQL automaticamente
4. Aplicar: `python manage_db.py upgrade heads`
5. Commitar no Git: `git add alembic/versions/` → `git commit -m "Add novo_campo to Produto"`

## 4. Comandos principais

```bash
# UPGRADE (aplicar migrações)
python manage_db.py upgrade heads           # Aplica todas as pendentes
python manage_db.py upgrade +2              # Aplica as próximas 2
python manage_db.py upgrade 002_add_campo   # Vai para essa versão específica

# DOWNGRADE (desfazer migrações)
python manage_db.py downgrade -1            # Desfaz a última
python manage_db.py downgrade base          # Remove todas
python manage_db.py downgrade 001_initial   # Volta para essa versão

# INFO
python manage_db.py current                 # Versão atual do banco
python manage_db.py history                 # Lista de todas as migrations
python manage_db.py heads                   # Última migration (head)
python manage_db.py branches                # Branches de migrations

# CREATE
python manage_db.py revision -m "descrição"            # Migration manual
python manage_db.py revision --autogenerate -m "desc"  # Detecção automática
```

## 5. Fluxo: development vs production

**Desenvolvimento:** modificar models → `revision --autogenerate` → revisar e testar a migration → `upgrade heads` → testar a aplicação → commit.

**Produção:** pull do código com nova migration → `python manage_db.py upgrade heads` (aplica antes de iniciar serviço) → iniciar aplicação → monitorar logs. Se falhar: `python manage_db.py downgrade -1`.

## 6. Estrutura de uma migration

```python
# alembic/versions/002_add_email_to_users.py
"""Add email to usuarios table

Revision ID: 002_add_email_to_users
Revises: 001_initial_schema
Create Date: 2025-01-15 12:00:00
"""
from alembic import op
import sqlalchemy as sa

revision = "002_add_email_to_users"
down_revision = "001_initial_schema"
branch_labels = None
depends_on = None

def upgrade() -> None:
    """Adiciona coluna email à tabela usuarios."""
    op.add_column(
        "usuarios",
        sa.Column("email", sa.String(255), nullable=False, server_default="unknown@example.com")
    )
    # Remove server default após população
    op.alter_column("usuarios", "email", server_default=None)

def downgrade() -> None:
    """Remove coluna email."""
    op.drop_column("usuarios", "email")
```

## 7. Autogenerate vs manual

- **Autogenerate (recomendado):** `python manage_db.py revision --autogenerate -m "add campo"`. Vantagem: detecta mudanças automaticamente. Desvantagem: pode não detectar tudo (ex.: constraints complexos).
- **Manual:** `python manage_db.py revision -m "add campo"`. Vantagem: controle total sobre o SQL. Desvantagem: mais código a escrever.

Dica: use autogenerate e revise o arquivo gerado.

## 8. Operações comuns em migrations

```python
op.add_column("tabela", sa.Column("campo", sa.String(100)))                     # Adicionar coluna
op.drop_column("tabela", "campo")                                              # Remover coluna
op.alter_column("tabela", "nome_antigo", new_column_name="nome_novo")          # Renomear coluna
op.create_index("ix_usuarios_email", "usuarios", ["email"], unique=False)      # Criar índice
op.create_unique_constraint("uq_usuarios_email", "usuarios", ["email"])        # Restrição única
op.create_foreign_key("fk_produtos_categoria", "produtos", "categorias",
                      ["categoria_id"], ["id"])                                # Foreign key
```

## 9. Sementes (seed data)

Usar `seed.py` para popular dados iniciais: `python seed.py`. Cria usuários e dados de exemplo — útil para development e testes.

## 10. Boas práticas

**Fazer:**
- Usar autogenerate quando possível
- Revisar o SQL gerado antes de commitar
- Descrever bem a migration no `-m "descrição"`
- Testar upgrade E downgrade localmente
- Uma mudança por migration (não acumular)
- Commitar migrations junto com models
- Em produção: fazer backup antes de upgrade

**Não fazer:**
- Modificar migrations já aplicadas (cria inconsistência)
- Aplicar migrations sem backup em produção
- Esquecer de revisar o SQL do autogenerate
- Misturar múltiplas mudanças em uma migration
- Deixar migrations no working directory sem commitar

## 11. Troubleshooting

| Erro | Solução |
|---|---|
| "Target database is not up to date" | `python manage_db.py upgrade heads` |
| "Can't locate revision identified by 'xxx'" | Verificar se o arquivo da migration existe em `versions/` |
| "No such table: alembic_version" | Primeira vez? Execute qualquer upgrade |
| Migration falhou e não dá downgrade | Editar a versão atual em `alembic_version` (último recurso) |

## 12. Exemplo real: adicionar campo

1. Adicionar ao Model:

   ```python
   class Produto(Base):
       ...
       sku: Mapped[str] = mapped_column(String(50), nullable=True)
   ```

2. Gerar migration: `python manage_db.py revision --autogenerate -m "add sku to produtos"`
3. Revisar em `alembic/versions/003_add_sku.py`:

   ```python
   def upgrade():
       op.add_column("produtos", sa.Column("sku", sa.String(50), nullable=True))

   def downgrade():
       op.drop_column("produtos", "sku")
   ```

4. Aplicar: `python manage_db.py upgrade heads`
5. Testar: banco atualizado (`SELECT * FROM produtos`) e aplicação funciona (`pytest tests/`)
6. Commitar: `git add alembic/versions/003_add_sku.py app/models/produto.py`

## 13. Deploy em produção

```bash
# 1. Pull do código novo
git pull origin main

# 2. Aplicar migrations
python manage_db.py upgrade heads

# 3. Iniciar aplicação
uvicorn app.main:app

# 4. Se falhar:
python manage_db.py downgrade -1
git checkout HEAD~1
python manage_db.py downgrade base  # volta para antes
python manage_db.py upgrade heads   # reaplica versão anterior
```
