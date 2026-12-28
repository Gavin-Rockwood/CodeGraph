"""Keeping stock."""

from __future__ import annotations

from typing import Any, Iterable, overload

from .models import Grade, Tree, Spot


class StockError(Exception):
    """Something is off with the stock."""


class Inventory:
    """Trees that are standing."""

    capacity: int = 100

    def __init__(self, name: str, trees: list[Tree] | None = None):
        """Start an inventory.

        Args:
            name: What to call it.
            trees: Trees already planted.
        """
        self.name = name
        self._trees = list(trees or [])

    def __len__(self) -> int:
        return len(self._trees)

    @property
    def oldest(self) -> Tree | None:
        """The oldest tree, if any."""
        return max(self._trees, key=lambda t: t.age, default=None)

    @oldest.setter
    def oldest(self, tree: Tree) -> None:
        self._trees.insert(0, tree)

    @classmethod
    def from_names(cls, names: Iterable[str]) -> "Inventory":
        """Make one tree per name."""
        inv = cls("imported")
        for name in names:
            inv.add(Tree(name))
        return inv

    @staticmethod
    def is_valid(species: str) -> bool:
        return bool(species.strip())

    @overload
    def add(self, item: Tree) -> int:
        """Add a single tree."""

    @overload
    def add(self, item: list[Tree]) -> int:
        """Add several trees."""

    def add(self, item):
        items = item if isinstance(item, list) else [item]
        for tree in items:
            if not self.is_valid(tree.species):
                raise StockError(tree.species)
            self._trees.append(tree)
        return len(items)

    def grade(self, tree: Tree, strict: bool = False) -> Grade:
        """Grade one tree.

        Args:
            tree: The tree to grade.
            strict: Young trees only make juice.

        Returns:
            The grade it deserves.

        Raises:
            ValueError: if the tree has a negative age.
        """
        if tree.age < 0:
            raise ValueError("negative age")
        elif strict and tree.age < 3:
            return Grade.JUICE
        return Grade.FIRST


class ColdStore(Inventory):
    """Picked fruit, chilled."""

    def __init__(self, name: str, degrees: float = 4.0):
        super().__init__(name)
        self.degrees = degrees

    def add(self, item):
        count = super().add(item)
        self.chill(count)
        return count

    def chill(self, count: int, *, fast: bool = False) -> None:
        """Bring new arrivals down to temperature."""
        while count > 0:
            count -= 1
