-- tablespace_usage — the space facts of every tablespace that has datafiles, in BYTES (exact). ONE definition (B5).
-- Used by: dbops_agent.py _collect_one (the db collector; it keeps PERMANENT -> CUR_TABLESPACE_STATUS and the alerts)
--          scripts/read_tablespaces.py (the Tablespaces tab; every tablespace, rounded the way Oracle's ROUND does).
-- Per file the ceiling is GREATEST(MAXBYTES, BYTES) when autoextensible, else BYTES (MAXBYTES is 0 for a fixed file).
-- Columns: tablespace_name, contents, status, allocated bytes, free bytes (DBA_FREE_SPACE, 0 when none), maximum
--          bytes, autoextensible files, all files.
select df.tablespace_name, t.contents, t.status,
       df.alloc_b, nvl(fs.free_b, 0), df.max_b, df.n_yes, df.n_all
from (select tablespace_name, sum(bytes) alloc_b,
             sum(case when autoextensible='YES' then greatest(maxbytes,bytes) else bytes end) max_b,
             sum(case when autoextensible='YES' then 1 else 0 end) n_yes, count(*) n_all
      from dba_data_files group by tablespace_name) df
join dba_tablespaces t on t.tablespace_name = df.tablespace_name
left join (select tablespace_name, sum(bytes) free_b from dba_free_space group by tablespace_name) fs
       on fs.tablespace_name = df.tablespace_name
order by 1
