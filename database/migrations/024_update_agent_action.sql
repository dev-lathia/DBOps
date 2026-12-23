-- 024_update_agent_action.sql  (Batch 17, item 5)
-- Seeds the `update_agent` action so the running agent can self-update on a one-click.
-- Idempotent: guarded by the (name, version) unique key, so re-applying is a no-op.
-- Applies to the DBOps app PDB as DBOPS_ADMIN (the ACT_CATALOG owner).
--
-- What it does: adds a WRITE-lane, SERVER-target action named `update_agent` (v1) whose script is
-- scripts/update_agent.py (shipped in the agent package). The hub enqueues it on demand (POST
-- /api/actions/trigger {server_id, action_name:'update_agent'}); the running agent picks it up on
-- its next poll and self-updates (downloads the package with its own credential, replaces code,
-- self-restarts via its existing supervisor). No new transport, no systemd change.

DECLARE v_cnt NUMBER;
BEGIN
  SELECT COUNT(*) INTO v_cnt FROM DBOPS_ADMIN.ACT_CATALOG
    WHERE lower(name) = lower('update_agent') AND version = 1;
  IF v_cnt = 0 THEN
    INSERT INTO DBOPS_ADMIN.ACT_CATALOG (
      name, target_type, version, script_ref_body,
      required_permission_id, parameters, created_by,
      lane, is_active
    )
    VALUES (
      'update_agent', 'SERVER', 1, 'update_agent.py',
      (SELECT id FROM DBOPS_ADMIN.SEC_PERMISSIONS WHERE name = 'run.actions'),
      '{}',
      (SELECT id FROM DBOPS_ADMIN.SEC_USERS WHERE lower(name) = lower('admin')),
      'WRITE', 1
    );
  END IF;
END;
/
