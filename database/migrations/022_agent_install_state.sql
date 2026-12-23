-- Migration 022 (Batch 14) — agent install-state columns on REG_SERVERS
--
-- AGENT_HOSTNAME : the hostname the AGENT reports on its first enrollment/heartbeat
--                  (the "reported hostname" shown in the UI). Distinct from HOSTNAME
--                  (the name chosen at Add-server time). Lets the UI show "you typed X,
--                  the agent reports Y" so a mismatch is visible.
-- SETUP_DONE     : 1 once the server's post-connect setup (agent installed + verified)
--                  is complete. Drives the "setup" banner / wizard completion.
--
-- Idempotent: only adds the column if absent.

BEGIN
  FOR r IN (SELECT 1 FROM user_tab_columns
            WHERE table_name = 'REG_SERVERS' AND column_name = 'AGENT_HOSTNAME') LOOP
    EXECUTE IMMEDIATE 'ALTER TABLE dbops_admin.REG_SERVERS ADD (AGENT_HOSTNAME VARCHAR2(256))';
  END LOOP;
END;
/
BEGIN
  FOR r IN (SELECT 1 FROM user_tab_columns
            WHERE table_name = 'REG_SERVERS' AND column_name = 'SETUP_DONE') LOOP
    EXECUTE IMMEDIATE 'ALTER TABLE dbops_admin.REG_SERVERS ADD (SETUP_DONE NUMBER DEFAULT 0)';
  END LOOP;
END;
/
COMMENT ON COLUMN dbops_admin.REG_SERVERS.AGENT_HOSTNAME IS 'hostname reported by the agent (vs HOSTNAME chosen at add time)';
COMMENT ON COLUMN dbops_admin.REG_SERVERS.SETUP_DONE IS '1 = post-connect setup (agent installed + verified) complete';
