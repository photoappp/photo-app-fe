"""Generate the map overlay from the pinned Natural Earth GeoJSON (Shapely 2.1.2)."""

import argparse
import hashlib
import json
from pathlib import Path

from shapely.geometry import shape


COUNTRY_DATA = Path(__file__).resolve().parents[1] / "lib" / "geo" / "countries"
SIMPLIFICATION_DEGREES = 0.01
COORDINATE_SCALE = 10_000


def encode_ring(ring):
    """Encode latitude/longitude deltas as a polyline without the closing duplicate."""
    previous = (0, 0)
    encoded = []
    for longitude, latitude in list(ring.coords)[:-1]:
        point = (round(latitude * COORDINATE_SCALE), round(longitude * COORDINATE_SCALE))
        for value, last_value in zip(point, previous):
            delta = value - last_value
            unsigned = (delta << 1) ^ (-1 if delta < 0 else 0)
            while unsigned >= 32:
                encoded.append(chr(63 + (32 | (unsigned & 31))))
                unsigned >>= 5
            encoded.append(chr(63 + unsigned))
        previous = point
    return "".join(encoded)


def polygon_rings(polygon):
    return [encode_ring(ring) for ring in (polygon.exterior, *polygon.interiors)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="GeoJSON from the URL in countries/manifest.json")
    args = parser.parse_args()

    source = args.source.read_bytes()
    manifest = json.loads((COUNTRY_DATA / "manifest.json").read_text(encoding="utf-8"))
    if hashlib.sha256(source).hexdigest() != manifest["sourceSha256"]:
        raise ValueError("Natural Earth source hash does not match the country lookup manifest")

    outlines = {}
    for feature in json.loads(source)["features"]:
        code = feature["properties"]["ADM0_A3"]
        geometry = shape(feature["geometry"])
        if geometry.geom_type not in {"Polygon", "MultiPolygon"}:
            raise ValueError(f"Invalid country geometry type for {code}: {geometry.geom_type}")
        simplified = geometry.simplify(SIMPLIFICATION_DEGREES, preserve_topology=True)
        polygons = [simplified] if simplified.geom_type == "Polygon" else simplified.geoms
        outlines.setdefault(code, []).extend(polygon_rings(polygon) for polygon in polygons)

    catalog = set(json.loads((COUNTRY_DATA / "catalog.json").read_text(encoding="utf-8")))
    if set(outlines) != catalog or any(not polygons for polygons in outlines.values()):
        raise ValueError("Overlay geometry must cover every country in the country lookup catalog")

    lines = [
        f'  "{code}":{json.dumps(polygons, separators=(",", ":"))}'
        for code, polygons in sorted(outlines.items())
    ]
    (COUNTRY_DATA / "map-outlines.json").write_text(
        "{\n" + ",\n".join(lines) + "\n}\n", encoding="utf-8", newline="\n"
    )


if __name__ == "__main__":
    main()
