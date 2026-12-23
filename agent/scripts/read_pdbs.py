#!/usr/bin/env python3
"""read_pdbs — READ action (CDB root). Pluggable databases of this CDB: open mode, restricted flag,
open-since time and size from V$PDBS. PDB$SEED is returned but flagged so callers can skip it.
Non-CDB databases simply return an empty list."""
import sys
from _dbread import rows, run


def go(cur):
    try:
        p = rows(cur, """SELECT name, con_id, open_mode, restricted,
                                TO_CHAR(open_time, 'YYYY-MM-DD HH24:MI'), ROUND(total_size / 1024 / 1024 / 1024, 2)
                         FROM v$pdbs ORDER BY con_id""",
                 ["name", "con_id", "open_mode", "restricted", "open_since", "size_gb"])
    except Exception as e:
        return {"pdbs": [], "warnings": ["V$PDBS not readable: %s" % str(e).splitlines()[0]]}
    for x in p:
        x["is_seed"] = x["name"] == "PDB$SEED"
    return {"pdbs": p, "warnings": []}


if __name__ == "__main__":
    sys.exit(run("read_pdbs", go))
