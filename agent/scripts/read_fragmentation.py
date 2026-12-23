#!/usr/bin/env python3
"""read_fragmentation — READ action. Free-space / table / index fragmentation summaries.

1.20.0 accuracy fixes:
  * Block size comes from DBA_TABLESPACES.BLOCK_SIZE (was a hard-coded 8192, wrong for 16K/32K
    tablespaces and for the MB figures).
  * The table estimate respects PCTFREE and block overhead: the rows need
        CEIL(num_rows * avg_row_len / ((block_size - 100) * (1 - pct_free/100)))  blocks,
    and everything above that (below the high-water mark, DBA_TABLES.BLOCKS) is reclaimable.
    It is still an optimizer-statistics estimate: last_analyzed and stale_stats come with each row.
  * Rows are ordered by reclaimable MB (was: biggest tables first, however tight they were).
  * Application schemas only, via DBA_USERS.ORACLE_MAINTAINED = 'N' (was a 5-name owner list).
  * Free-space fragmentation is only a real risk where a tablespace cannot autoextend, so each row
    says whether it can (can_autoextend) and its contents (UNDO free space is misleading).
Fixed SELECTs only.
"""
import sys
from _dbread import rows, run

SYS_OWNERS = "('SYS','SYSTEM','OUTLN','MDSYS','XDB','DBSNMP','AUDSYS','GSMADMIN_INTERNAL','LBACSYS','WMSYS','CTXSYS','ORDSYS','OJVMSYS','DVSYS','APPQOSSYS')"
MIN_BLOCKS = 128          # ignore tiny tables: nothing worth reclaiming below ~1 MB at 8K


def app_owner_filter(cur, col):
    """ORACLE_MAINTAINED exists from 12c; fall back to a name list where it does not."""
    try:
        cur.execute("SELECT oracle_maintained FROM DBA_USERS WHERE ROWNUM <= 1")
        cur.fetchall()
        return "%s IN (SELECT username FROM DBA_USERS WHERE oracle_maintained = 'N')" % col
    except Exception:
        return "%s NOT IN %s" % (col, SYS_OWNERS)


def go(cur):
    warnings = []
    ts = rows(cur, """
        SELECT f.tablespace_name, f.chunks, f.total_free_mb, f.largest_mb, f.frag_pct,
               t.contents, NVL(a.can_ext, 'NO')
        FROM (SELECT tablespace_name, COUNT(*) chunks, ROUND(SUM(bytes)/1024/1024) total_free_mb,
                     ROUND(MAX(bytes)/1024/1024) largest_mb,
                     ROUND((1 - MAX(bytes)/NULLIF(SUM(bytes),0)) * 100) frag_pct
              FROM DBA_FREE_SPACE GROUP BY tablespace_name) f
        JOIN DBA_TABLESPACES t ON t.tablespace_name = f.tablespace_name
        LEFT JOIN (SELECT tablespace_name, MAX(autoextensible) can_ext
                   FROM DBA_DATA_FILES GROUP BY tablespace_name) a ON a.tablespace_name = f.tablespace_name
        ORDER BY f.tablespace_name""",
              ["ts_name", "free_chunks", "total_free_mb", "largest_mb", "frag_pct", "contents", "can_autoextend"])
    for t in ts:
        t["can_autoextend"] = t["can_autoextend"] == "YES"
        # only a risk when the tablespace cannot grow and is a normal (non-UNDO) tablespace
        t["at_risk"] = (not t["can_autoextend"]) and t["contents"] == "PERMANENT"

    own = app_owner_filter(cur, "t.owner")
    TBL_SQL = """
        SELECT * FROM (
          SELECT t.owner, t.table_name, t.tablespace_name, ts.block_size, t.pct_free, t.blocks,
                 ROUND(t.blocks * ts.block_size / 1024 / 1024, 1) alloc_mb,
                 ROUND(t.num_rows * t.avg_row_len / 1024 / 1024, 1) data_mb,
                 CEIL(t.num_rows * t.avg_row_len
                      / ((ts.block_size - 100) * (1 - NVL(t.pct_free, 10) / 100))) need_blocks,
                 TO_CHAR(t.last_analyzed, 'YYYY-MM-DD HH24:MI') last_analyzed,
                 %(stale)s
          FROM DBA_TABLES t
          JOIN DBA_TABLESPACES ts ON ts.tablespace_name = t.tablespace_name
          %(stjoin)s
          WHERE t.blocks >= %(minb)d AND t.num_rows > 0 AND t.avg_row_len > 0
            AND t.temporary = 'N' AND t.iot_type IS NULL AND %(own)s)
        WHERE blocks > need_blocks
        ORDER BY (blocks - need_blocks) * block_size DESC
        FETCH FIRST 50 ROWS ONLY"""
    TBL_COLS = ["owner", "table_name", "ts_name", "block_size", "pct_free", "blocks", "blocks_alloc_mb",
                "data_mb", "need_blocks", "last_analyzed", "stale_stats"]
    try:
        tbl = rows(cur, TBL_SQL % {"minb": MIN_BLOCKS, "own": own, "stale": "st.stale_stats",
                                   "stjoin": "LEFT JOIN DBA_TAB_STATISTICS st ON st.owner = t.owner AND st.table_name = t.table_name AND st.object_type = 'TABLE'"},
                   TBL_COLS)
    except Exception as e:                  # DBA_TAB_STATISTICS not readable: same estimate, no stale flag
        warnings.append("stale-statistics flag unavailable: %s" % str(e).splitlines()[0])
        tbl = rows(cur, TBL_SQL % {"minb": MIN_BLOCKS, "own": own, "stale": "NULL", "stjoin": ""}, TBL_COLS)
    for t in tbl:
        b, nb, bs = int(t["blocks"] or 0), int(t["need_blocks"] or 0), int(t["block_size"] or 8192)
        t["est_used_mb"] = round(nb * bs / 1048576, 1)
        t["reclaim_mb"] = round(max(b - nb, 0) * bs / 1048576, 1)
        t["reclaim_pct"] = round(max(b - nb, 0) / b * 100) if b else 0
        t["stale_stats"] = None if t["stale_stats"] is None else t["stale_stats"] == "YES"

    own_i = app_owner_filter(cur, "i.owner")
    idx = rows(cur, """
        SELECT i.owner, i.index_name, i.table_name, i.blevel, i.leaf_blocks,
               ROUND(i.leaf_blocks * ts.block_size / 1024 / 1024, 1), i.num_rows, i.status,
               TO_CHAR(i.last_analyzed, 'YYYY-MM-DD HH24:MI')
        FROM DBA_INDEXES i
        LEFT JOIN DBA_TABLESPACES ts ON ts.tablespace_name = i.tablespace_name
        WHERE %s AND i.index_type NOT IN ('LOB', 'IOT - TOP') AND (i.blevel >= 2 OR i.status = 'UNUSABLE')
        ORDER BY CASE WHEN i.status = 'UNUSABLE' THEN 0 ELSE 1 END, i.blevel DESC, i.leaf_blocks DESC
        FETCH FIRST 50 ROWS ONLY""" % own_i,
               ["owner", "index_name", "table_name", "blevel", "leaf_blocks", "leaf_mb", "num_rows", "status",
                "last_analyzed"])
    return {"tablespaceFrag": ts, "tableFrag": tbl, "indexFrag": idx, "warnings": warnings,
            "method": {"table": "blocks below HWM vs CEIL(num_rows*avg_row_len/((block_size-100)*(1-pct_free/100)))",
                       "min_blocks": MIN_BLOCKS}}


if __name__ == "__main__":
    sys.exit(run("read_fragmentation", go))
