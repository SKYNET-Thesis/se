export VISTA_E2E_API_BASE_URL=http://127.0.0.1:3101/api/v1
export VISTA_E2E_JWKS_PORT=54323 VISTA_E2E_WEB_PORT=4273
export VISTA_E2E_ADMIN_DATABASE_URL="postgresql://vista_test:qa2pw@127.0.0.1:55631/vista_test_qa2?sslmode=disable"
export VISTA_E2E_FIXTURE_FILE=/tmp/vista-phase243-fixture-qa2.json
export VISTA_E2E_REUSE_LOCAL_AUTH=1 VISTA_E2E_ENGINE=mujoco PGPASSWORD=qa2pw QA2=$SCRATCH/qa2 QA1=/tmp/claude-1000/s/130045504269/scratchpad/qa2
