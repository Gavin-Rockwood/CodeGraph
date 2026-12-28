from __future__ import annotations

from pathlib import Path

from . import models
from .io import loader
from .inventory import Inventory


def count_by_grade(inventory: Inventory) -> dict[str, int]:
    counts: dict[str, int] = {}
    for tree in inventory._trees:
        key = inventory.grade(tree).name
        counts[key] = counts.get(key, 0) + 1
    return counts


def totals(path: Path) -> tuple[int, float]:
    """Number of trees and their mean age."""
    inventory = loader.load(path)
    ages = [t.age for t in inventory._trees]
    return len(ages), _mean(ages)


def build_report(path: Path, title: str = "Stock") -> str:
    inventory = loader.load(path)
    counts = count_by_grade(inventory)
    number, age = totals(path)
    return "\n".join([title, f"{number} trees, {age:.1f} years", str(counts)])


def _mean(values: list[int]) -> float:
    return sum(values) / len(values) if values else 0.0


def widest(layout: models.Layout) -> int: return max((s.column for s in layout), default=0)
