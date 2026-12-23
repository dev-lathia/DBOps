-- db_instance — the instance's state, version and uptime in hours
-- Used by: dbops_agent.py _collect_one (moved verbatim from the code in Batch 61, D4b).
select status, database_status, instance_name, version, startup_time, trunc((sysdate-startup_time)*24), host_name from v$instance
