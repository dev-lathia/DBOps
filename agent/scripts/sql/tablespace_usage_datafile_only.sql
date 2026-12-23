-- tablespace_usage_datafile_only — the same columns as tablespace_usage, for an account WITHOUT SELECT on
-- DBA_FREE_SPACE: free bytes are 0 and the caller must not turn them into a percentage (it sends null, not a guess).
-- Used by: dbops_agent.py _collect_one (fallback after tablespace_usage fails).
select df.tablespace_name, t.contents, t.status,
       sum(df.bytes), 0, sum(case when df.autoextensible='YES' then greatest(df.maxbytes,df.bytes) else df.bytes end),
       sum(case when df.autoextensible='YES' then 1 else 0 end), count(*)
from dba_data_files df
join dba_tablespaces t on t.tablespace_name = df.tablespace_name
group by df.tablespace_name, t.contents, t.status
order by 1
