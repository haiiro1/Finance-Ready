import ast
from collections import Counter
from pathlib import Path

from alembic.config import Config
from alembic.script import ScriptDirectory

_BACKEND = Path(__file__).resolve().parents[1]


def test_revision_ids_are_unique():
    # Alembic only warns about a repeated id, and the deploy then fails with "multiple heads".
    revisions = []
    for path in (_BACKEND / "migrations" / "versions").glob("*.py"):
        for node in ast.parse(path.read_text()).body:
            if isinstance(node, ast.Assign) and getattr(node.targets[0], "id", None) == "revision":
                revisions.append(node.value.value)
    repeated = [rev for rev, count in Counter(revisions).items() if count > 1]
    assert repeated == []


def test_migrations_have_a_single_head():
    config = Config(str(_BACKEND / "alembic.ini"))
    config.set_main_option("script_location", str(_BACKEND / "migrations"))
    assert len(ScriptDirectory.from_config(config).get_heads()) == 1
