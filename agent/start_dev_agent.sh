#!/bin/bash
cd ${DBOPS_AGENT_DIR:-/opt/dbops/agent}
# kill existing dev agent
for p in $(pgrep -f "dbops_agent.py --hub ${DBOPS_HUB:-http://localhost:8091}"); do
  [ "$p" != "$$" ] && kill "$p" 2>/dev/null
done
sleep 2
rm -f dev_agent.log
# start fully detached
setsid python3 dbops_agent.py --hub ${DBOPS_HUB:-http://localhost:8091} > dev_agent.log 2>&1 < /dev/null &
echo $! > dev_agent.pid
disown 2>/dev/null || true
exit 0
