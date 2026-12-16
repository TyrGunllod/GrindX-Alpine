"""add token_jti to sessoes for refresh token revocation

Revision ID: 024f0a1b2c3d
Revises: 023a4c5d6e7f
Create Date: 2026-12-14 12:00:00.000000

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "024f0a1b2c3d"
down_revision: Union[str, None] = "023a4c5d6e7f"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column(
        "sessoes",
        sa.Column("token_jti", sa.String(32), nullable=True),
        schema="org",
    )
    op.create_index("ix_sessoes_token_jti", "sessoes", ["token_jti"], schema="org")


def downgrade() -> None:
    op.drop_index("ix_sessoes_token_jti", table_name="sessoes", schema="org")
    op.drop_column("sessoes", "token_jti", schema="org")
