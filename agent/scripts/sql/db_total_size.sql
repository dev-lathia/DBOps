-- db_total_size — datafiles + tempfiles + online redo, in bytes
-- Used by: dbops_agent.py _collect_one (moved verbatim from the code in Batch 61, D4b).
select (select nvl(sum(bytes),0) from v$datafile) + (select nvl(sum(bytes),0) from v$tempfile) + (select nvl(sum(bytes*members),0) from v$log) from dual
