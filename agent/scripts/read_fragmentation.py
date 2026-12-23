#!/usr/bin/env python3
"""read_fragmentation — READ action. Free-space / table / index fragmentation summaries."""
import sys
from _dbread import rows, run

SYS_OWNERS = "('SYS','SYSTEM','OUTLN','MDSYS','XDB')"


def go(cur):
    ts = rows(cur, """SELECT tablespace_name, COUNT(*), ROUND(SUM(bytes)/1024/1024),
                             ROUND(MAX(bytes)/1024/1024),
                             ROUND((1 - MAX(bytes)/NULLIF(SUM(bytes),0)) * 100)
                      FROM DBA_FREE_SPACE GROUP BY tablespace_name ORDER BY tablespace_name""",
              ["ts_name", "free_chunks", "total_free_mb", "largest_mb", "frag_pct"])
    tbl = rows(cur, """SELECT t.owner, t.table_name, ROUND(t.blocks/128),
                              ROUND(t.num_rows * t.avg_row_len / 1024 / 1024),
                              ROUND((1 - (t.num_rows * t.avg_row_len) / NULLIF(t.blocks * 8192,0)) * 100)
                       FROM DBA_TABLES t
                       WHERE t.blocks > 0 AND t.num_rows > 0 AND t.owner NOT IN %s
                       ORDER BY t.blocks DESC FETCH FIRST 50 ROWS ONLY""" % SYS_OWNERS,
               ["owner", "table_name", "blocks_alloc_mb", "est_used_mb", "reclaim_pct"])
    idx = rows(cur, """SELECT owner, index_name, blevel, leaf_blocks, num_rows, status
                       FROM DBA_INDEXES
                       WHERE owner NOT IN %s AND blevel >= 2
                       ORDER BY leaf_blocks DESC FETCH FIRST 50 ROWS ONLY""" % SYS_OWNERS,
               ["owner", "index_name", "blevel", "leaf_blocks", "num_rows", "status"])
    return {"tablespaceFrag": ts, "tableFrag": tbl, "indexFrag": idx}


if __name__ == "__main__":
    sys.exit(run("read_fragmentation", go))
