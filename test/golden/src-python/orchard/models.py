"""The things the orchard keeps track of."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from enum import Enum, auto
from typing import Generic, Optional, TypeAlias, TypeVar, Union

T = TypeVar("T")


class Grade(Enum):
    """How good the fruit is."""

    FIRST = auto()
    SECOND = auto()
    JUICE = auto()


class Plant(ABC):
    """Anything rooted."""

    @abstractmethod
    def yearly_yield(self) -> float: ...


@dataclass
class Tree:
    """One tree in a row."""

    species: str
    age: int = 0
    tags: list[str] = field(default_factory=list)
    notes: dict[str, str] = field(default_factory=dict)
    planted: Optional[str] = None


@dataclass(frozen=True)
class Spot:
    row: int
    column: int


@dataclass
class Crate(Generic[T]):
    contents: list[T]
    weight: float = 0.0
    label: Union[str, None] = None


Layout: TypeAlias = dict[Spot, Tree]
