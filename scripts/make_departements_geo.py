"""Fabrique frontend/data/departements.json : contours simplifiés des départements.

Usage (réseau nécessaire, une seule fois, le résultat est commité) :
    python scripts/make_departements_geo.py metropole.geojson dom-971.json dom-972.json ...

Sources : gregoiredavid/france-geojson (d'après IGN Admin Express, Licence ouverte Etalab) :
- departements-version-simplifiee.geojson (France métropolitaine)
- departements/97X-*/departement-97X-*.geojson (outre-mer, un fichier chacun)

Format de sortie : {"d": [{"c": code, "n": nom, "o": 1 si outre-mer, "p": [anneaux]}]}
Un anneau est une liste plate [lon0, lat0, lon1, lat1, ...] arrondie à 0,01° (environ 1 km).
"""

from __future__ import annotations

import json
import math
import sys
from pathlib import Path

TOL = {"m": 0.012, "o": 0.006}  # tolérance de simplification en degrés (métropole, outre-mer)
MIN_AREA = {"m": 0.004, "o": 0.0008}  # petits îlots ignorés (deg²)


def rdp(pts: list[tuple[float, float]], eps: float) -> list[tuple[float, float]]:
    """Douglas-Peucker itératif (évite la récursion profonde)."""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        (ax, ay), (bx, by) = pts[a], pts[b]
        dx, dy = bx - ax, by - ay
        norm = math.hypot(dx, dy) or 1e-12
        best, idx = 0.0, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            d = abs(dy * (px - ax) - dx * (py - ay)) / norm
            if d > best:
                best, idx = d, i
        if best > eps and idx > 0:
            keep[idx] = True
            stack += [(a, idx), (idx, b)]
    return [p for p, k in zip(pts, keep) if k]


def simplify_ring(ring: list[tuple[float, float]], eps: float) -> list[tuple[float, float]]:
    """Simplifie un anneau fermé : coupé en deux au point le plus éloigné du départ (Douglas-Peucker
    ne marche pas sur une ligne dont le début et la fin coïncident)."""
    pts = ring[:-1] if ring[0] == ring[-1] else ring
    if len(pts) < 5:
        return pts
    x0, y0 = pts[0]
    far = max(range(len(pts)), key=lambda i: (pts[i][0] - x0) ** 2 + (pts[i][1] - y0) ** 2)
    first = rdp(pts[: far + 1], eps)
    second = rdp(pts[far:] + [pts[0]], eps)
    return first[:-1] + second[:-1]


def area(ring: list[tuple[float, float]]) -> float:
    s = 0.0
    for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1]):
        s += x1 * y2 - x2 * y1
    return abs(s) / 2


def rings_of(geom: dict) -> list[list[tuple[float, float]]]:
    polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
    return [[(x, y) for x, y, *_ in poly[0]] for poly in polys]  # anneau extérieur seulement


def convert(feature: dict, overseas: bool) -> dict:
    key = "o" if overseas else "m"
    out = []
    for ring in rings_of(feature["geometry"]):
        if area(ring) < MIN_AREA[key]:
            continue
        simple = simplify_ring(ring, TOL[key])
        if len(simple) < 3:
            continue
        flat: list[float] = []
        for x, y in simple:
            flat += [round(x, 2), round(y, 2)]
        out.append(flat)
    props = feature["properties"]
    item = {"c": props["code"], "n": props["nom"], "p": out}
    if overseas:
        item["o"] = 1
    return item


def main(argv: list[str]) -> None:
    if len(argv) < 2:
        raise SystemExit(__doc__)
    items = []
    metro = json.loads(Path(argv[0]).read_text(encoding="utf-8"))
    for f in metro["features"]:
        items.append(convert(f, overseas=False))
    for path in argv[1:]:
        f = json.loads(Path(path).read_text(encoding="utf-8"))
        items.append(convert(f, overseas=True))
    out = Path("frontend/data/departements.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({"d": items}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(items)} départements, {out.stat().st_size / 1024:.0f} Ko -> {out}")


if __name__ == "__main__":
    main(sys.argv[1:])
