import csv

from .records import Sample, Quality


def read_samples(path: str, limit: int = 0) -> list[Sample]:
    """Read samples from a CSV file.

    Args:
        path: The file.
        limit: Stop after this many, 0 for all.

    Returns:
        The samples in file order.
    """
    samples = []
    with open(path) as handle:
        for row in csv.reader(handle):
            samples.append(parse_row(row))
            if limit and len(samples) >= limit:
                break
    return samples


def parse_row(row: list[str]) -> Sample:
    return Sample(float(row[0]), float(row[1]), Quality.GOOD)
