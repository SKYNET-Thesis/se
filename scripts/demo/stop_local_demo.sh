#!/usr/bin/env bash
# Stop what start_local_demo.sh started (by pid file; the disposable database containers are left running: `scripts/local_integration_stack.sh down` removes them).
RUN=/tmp/vista-demo
for n in agent web idp; do [ -f "$RUN/$n.pid" ] && kill "$(cat "$RUN/$n.pid")" 2>/dev/null && echo "stopped $n"; rm -f "$RUN/$n.pid"; done; exit 0
