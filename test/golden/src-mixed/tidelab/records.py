from dataclasses import dataclass
from enum import Enum


class Quality(Enum):
    GOOD = 0
    BAD = 1


@dataclass(frozen=True)
class Sample:
    time: float
    value: float
    quality: Quality
