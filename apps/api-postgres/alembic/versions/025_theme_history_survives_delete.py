"""theme_history sobrevive ao delete: FK SET NULL e theme_id nullable

Revision ID: 025b1c2d3e4f
Revises: 024f0a1b2c3d
Create Date: 2026-12-14 12:30:00.000000

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "025b1c2d3e4f"
down_revision: Union[str, None] = "024f0a1b2c3d"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.drop_constraint(
        "theme_history_theme_id_fkey",
        "theme_history",
        type_="foreignkey",
        schema="org",
    )
    op.alter_column(
        "theme_history",
        "theme_id",
        existing_type=sa.Integer(),
        nullable=True,
        schema="org",
    )
    op.create_foreign_key(
        None,
        "theme_history",
        "company_themes",
        ["theme_id"],
        ["id"],
        source_schema="org",
        referent_schema="org",
        ondelete="SET NULL",
    )


def downgrade() -> None:
    # Falha se existirem linhas com theme_id NULL (deletes de tema pós-upgrade):
    # apague-as manualmente antes do downgrade
    op.drop_constraint(
        "theme_history_theme_id_fkey",
        "theme_history",
        type_="foreignkey",
        schema="org",
    )
    op.alter_column(
        "theme_history",
        "theme_id",
        existing_type=sa.Integer(),
        nullable=False,
        schema="org",
    )
    op.create_foreign_key(
        None,
        "theme_history",
        "company_themes",
        ["theme_id"],
        ["id"],
        source_schema="org",
        referent_schema="org",
        ondelete="CASCADE",
    )
