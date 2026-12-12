#!/usr/bin/env bash
# Defense demo dataset on a DISPOSABLE loopback stack (PostgreSQL 17 on tmpfs + RustFS + Education API). Never contacts Production, AWS or hosted Supabase.
#   scripts/defense_demo_local.sh up      # containers, schema, courses, school, accounts, classrooms, published assignments, API on :3101
#   scripts/defense_demo_local.sh down
# Sign-in for the demo accounts uses the repo's local auth stub (web/robot-edu/tests/e2e/local-jwks-server.mjs, port 54323); no password is stored anywhere.
set -euo pipefail
cd "$(dirname "$0")/.."
PG=defense-pg; S3=defense-s3; PGPORT=55641; S3PORT=59641; DB=vista_test_defense
ENV_FILE=/tmp/vista-defense-api.env; OUT=/tmp/vista-defense-dataset.json
API_PID_FILE=/tmp/vista-defense-api.pid   # only the API this script started is stopped (by PID), never by process name
stop_api() { [ -f "$API_PID_FILE" ] && kill "$(cat "$API_PID_FILE")" 2>/dev/null || true; rm -f "$API_PID_FILE"; }
case "${1:-}" in
down) stop_api; docker rm -f "$PG" "$S3" >/dev/null 2>&1 || true; rm -f "$ENV_FILE" "$OUT"; exit 0;;
up) ;;
*) echo "usage: $0 up|down" >&2; exit 2;;
esac
stop_api
docker rm -f "$PG" "$S3" >/dev/null 2>&1 || true
docker run -d --name "$PG" --tmpfs /var/lib/postgresql/data -e POSTGRES_USER=vista_test -e POSTGRES_PASSWORD=defensepw -e POSTGRES_DB=$DB -p 127.0.0.1:$PGPORT:5432 postgres:17 >/dev/null
docker run -d --name "$S3" --tmpfs /data:size=1g,uid=10001,gid=10001,mode=700 --tmpfs /logs:uid=10001,gid=10001,mode=700 \
  -e RUSTFS_ACCESS_KEY=vista_media_test -e RUSTFS_SECRET_KEY=vista_media_test_only_password -p 127.0.0.1:$S3PORT:9000 rustfs/rustfs@sha256:b81d16a90ee25bd9511280127ca1471788c6e874cf0f0da759645f46b2dc1d74 >/dev/null
sleep 8
ADMIN_URL="postgresql://vista_test:defensepw@127.0.0.1:$PGPORT/$DB?sslmode=disable"
export VISTA_DATABASE_PROJECT_REF=defense-local VISTA_DEV_DATABASE_URL="postgresql://vista_test:defensepw@127.0.0.1:$PGPORT/$DB"
python3 scripts/bootstrap_dev_database.py --confirm-local-bootstrap >/dev/null
python3 scripts/apply_staged_migration_to_test_database.py --database-url "$VISTA_DEV_DATABASE_URL" database/staged-migrations/20261212_ac_notifications.sql >/dev/null
docker exec "$PG" psql -U vista_test -d $DB -c "ALTER ROLE vista_app_runtime WITH LOGIN PASSWORD 'rtpw_local'" >/dev/null
export AWS_ACCESS_KEY_ID=vista_media_test AWS_SECRET_ACCESS_KEY=vista_media_test_only_password AWS_DEFAULT_REGION=us-east-1; unset AWS_PROFILE
aws --endpoint-url http://127.0.0.1:$S3PORT s3 mb s3://vista-defense-demo >/dev/null
cat > "$ENV_FILE" <<EOT
NODE_ENV=development
PORT=3101
DATABASE_URL=postgresql://vista_app_runtime:rtpw_local@127.0.0.1:$PGPORT/$DB?sslmode=disable
VISTA_DATABASE_PROJECT_REF=defense-local
SUPABASE_URL=http://127.0.0.1:54323
SUPABASE_SERVICE_ROLE_KEY=defense-local-service-role-not-a-secret
SUPABASE_ANON_KEY=defense-local-anon-key-not-a-secret
DEVICE_PROVISIONING_ENABLED=true
ROBOT_EXECUTION_ENABLED=true
DEVICE_AUTH_LIMIT_PER_MINUTE=40
DEVICE_TOKEN_SECRET=defense-local-device-token-secret-not-a-secret-0123456789
SUPABASE_JWT_ISSUER=http://127.0.0.1:54323/auth/v1
SUPABASE_JWT_AUDIENCE=authenticated
WEB_ORIGIN=http://127.0.0.1:4273
LEARNING_MEDIA_BUCKET=vista-defense-demo
LEARNING_MEDIA_S3_ENDPOINT=http://127.0.0.1:$S3PORT
LEARNING_MEDIA_S3_ACCESS_KEY=vista_media_test
LEARNING_MEDIA_S3_SECRET_KEY=vista_media_test_only_password
AWS_REGION=us-east-1
AWS_ACCESS_KEY_ID=vista_media_test
AWS_SECRET_ACCESS_KEY=vista_media_test_only_password
HTTP_KEEP_ALIVE_TIMEOUT_MS=65000
EOT
cd services/education-api && npm run build >/dev/null
export VISTA_E2E_ADMIN_DATABASE_URL="$ADMIN_URL" VISTA_TEST_DATABASE_NAME=$DB VISTA_TEST_DATABASE_PORT=$PGPORT VISTA_DATABASE_PROJECT_REF=defense-local SUPABASE_URL=http://127.0.0.1:54323 \
       LEARNING_MEDIA_S3_ENDPOINT=http://127.0.0.1:$S3PORT LEARNING_MEDIA_BUCKET=vista-defense-demo AWS_REGION=us-east-1
IDS=$(node dist/scripts/seed-defense-demo.js identities)
ADMIN_ID=$(node -e 'console.log(JSON.parse(process.argv[1]).adminUserId)' "$IDS")
export VISTA_SEED_ADMIN_USER_ID=$ADMIN_ID
node dist/scripts/seed-theory-demo.js
node dist/scripts/seed-practical-demo.js
CLS=$(node dist/scripts/seed-defense-demo.js classes)
for room in level1 level2; do
  VISTA_SEED_DELIVER_CLASSROOM_ID=$(node -e 'console.log(JSON.parse(process.argv[1])[process.argv[2]].classroomId)' "$CLS" $room) node dist/scripts/seed-practical-demo.js >/dev/null
done
node -e 'console.log(JSON.stringify({identities:JSON.parse(process.argv[1]),classes:JSON.parse(process.argv[2])}))' "$IDS" "$CLS" > "$OUT"
cd ../..
(set -a; . "$ENV_FILE"; set +a; cd services/education-api; exec node dist/main.js >/tmp/vista-defense-api.log 2>&1 </dev/null) & echo $! > "$API_PID_FILE"
sleep 7; curl -fsS http://127.0.0.1:3101/api/v1/health >/dev/null
# Publish: Level 1 gets the two Blockly practicals, Level 2 gets all four. Publishing is the instructor's own API action (needs the auth stub on :54323).
python3 scripts/defense_demo_publish.py "$OUT"
echo "defense demo up: API http://127.0.0.1:3101/api/v1, dataset $OUT"
