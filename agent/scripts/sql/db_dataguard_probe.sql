-- db_dataguard_probe — is Data Guard configured here? (an active STANDBY destination, or a standby role)
-- Used by: dbops_agent.py _collect_one (moved verbatim from the code in Batch 61, D4b).
select (select count(*) from v$archive_dest where target = 'STANDBY' and status <> 'INACTIVE'), database_role from v$database
