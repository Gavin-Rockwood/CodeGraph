import asyncio
import json
from pathlib import Path

from ..inventory import Inventory
from ..models import Tree


def load(path: Path, *extra: Path, encoding: str = "utf-8", **options) -> Inventory:
    """Read one or more stock files.

    Args:
        path: The first file.
        encoding: Text encoding.

    Returns:
        A filled inventory.
    """

    def read_one(p):
        with open(p, encoding=encoding) as handle:
            return json.load(handle, **options)

    inventory = Inventory(path.stem)
    for p in (path, *extra):
        try:
            for row in read_one(p):
                inventory.add(Tree(**row))
        except OSError:
            continue
    return inventory


def save(inventory: Inventory, path: Path) -> None:
    path.write_text(json.dumps([vars(t) for t in inventory._trees]))


async def watch(path: Path, interval: float = 1.0):
    """Reload whenever the file changes."""
    while True:
        await asyncio.sleep(interval)
        yield load(path)
