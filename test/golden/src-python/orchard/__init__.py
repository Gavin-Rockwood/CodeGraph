"""Orchard bookkeeping."""

from .inventory import Inventory, ColdStore
from .models import Tree, Grade

__all__ = ["Inventory", "ColdStore", "Tree", "Grade", "summarise"]


def summarise(inventory: Inventory) -> str:
    """One line about what is in stock."""
    return f"{len(inventory)} trees"
