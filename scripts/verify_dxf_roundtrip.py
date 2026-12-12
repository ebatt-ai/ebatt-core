#!/usr/bin/env python3
"""EBATT-312 §8.A executed ezdxf round-trip (Sprint 5) — the PRD §9 phase gate.

Round-trips the DXF bytes the runtime probe fetched from a REAL Workers
preview (scripts/verify-dxf-export-runtime.ts) through an independent Python
CAD parser: ezdxf.readfile → doc.audit() must report NO structural errors
(fixable issues print informationally — they are not errors) → count
modelspace entities per (layer, dxftype) and exact-compare the FULL nested
dict against expected.json (probe scene arithmetic) — unexpected layers or
entity types fail the gate, not just undercounts. In R12, ezdxf yields
POLYLINE once; VERTEX/SEQEND are owned by it.

Usage: python scripts/verify_dxf_roundtrip.py <export.dxf> <expected.json>
Exit 0 = audit clean + every layer matches; 1 = any mismatch or exception.
Deps: stdlib + ezdxf (CI-only: pip install 'ezdxf>=1.3,<2').
"""

import json
import sys
from collections import defaultdict

import ezdxf


def entity_bounds(dxf_path: str):
    """(xs, ys) of every group 10/11 and 20/21 value in the ENTITIES section."""
    with open(dxf_path, encoding="utf-8") as fh:
        lines = [line.strip() for line in fh.read().splitlines()]
    xs, ys = [], []
    inside = False
    for i in range(0, len(lines) - 1, 2):
        code, value = lines[i], lines[i + 1]
        if code == "0" and value == "SECTION" and i + 3 < len(lines) and lines[i + 2] == "2" and lines[i + 3] == "ENTITIES":
            inside = True
            continue
        if inside and code == "0" and value == "ENDSEC":
            break
        if not inside:
            continue
        if code in ("10", "11"):
            xs.append(float(value))
        elif code in ("20", "21"):
            ys.append(float(value))
    return xs, ys


def check_header(doc, dxf_path: str) -> bool:
    """EBATT-803 (PRD S4-4): $EXTMIN <= and $EXTMAX >= every ENTITIES coordinate, each bound within 1 mm."""
    xs, ys = entity_bounds(dxf_path)
    if not xs or not ys:
        print("FAIL  RA-header: no ENTITIES coordinate pair parsed")
        return False
    extmin, extmax = doc.header["$EXTMIN"], doc.header["$EXTMAX"]
    ok = True
    for name, header, bounds, lower in (
        ("$EXTMIN", extmin, (min(xs), min(ys)), True),
        ("$EXTMAX", extmax, (max(xs), max(ys)), False),
    ):
        # ezdxf returns a 3-tuple for these header vars (1.4.x; Vec3 in older releases); both index 0/1.
        for axis, index, bound in (("x", 0, bounds[0]), ("y", 1, bounds[1])):
            value = header[index]
            encloses = value <= bound + 1e-9 if lower else value >= bound - 1e-9
            passed = encloses and abs(value - bound) <= 1.0
            ok = ok and passed
            print(f"{'PASS' if passed else 'FAIL'}  RA-header: {name}.{axis} {value} vs entity {bound}")
    return ok


def main(dxf_path: str, expected_path: str) -> int:
    doc = ezdxf.readfile(dxf_path)

    auditor = doc.audit()
    print(f"[audit] fixable issues repaired: {len(auditor.fixes)} (not errors)")
    if auditor.has_errors:
        for error in auditor.errors:
            print(f"FAIL  RA-audit error: {error}")
        return 1
    print("PASS  RA-audit: no structural errors")

    counts: dict = defaultdict(lambda: defaultdict(int))
    for entity in doc.modelspace():
        counts[entity.dxf.layer][entity.dxftype()] += 1
    observed = {layer: dict(types) for layer, types in counts.items()}

    with open(expected_path, encoding="utf-8") as fh:
        expected = json.load(fh)

    ok = check_header(doc, dxf_path)
    for layer in sorted(set(expected) | set(observed)):
        exp = expected.get(layer, {})
        obs = observed.get(layer, {})
        if exp == obs:
            print(f"PASS  RA-{layer}: {obs}")
        else:
            ok = False
            print(f"FAIL  RA-{layer}: expected {exp} got {obs}")
    return 0 if ok else 1


if __name__ == "__main__":
    if len(sys.argv) != 3:
        print("usage: verify_dxf_roundtrip.py <export.dxf> <expected.json>")
        sys.exit(1)
    try:
        sys.exit(main(sys.argv[1], sys.argv[2]))
    except Exception as exc:  # noqa: BLE001 — any parse/IO failure fails the gate
        print(f"FAIL  RA-exception: {exc}")
        sys.exit(1)
