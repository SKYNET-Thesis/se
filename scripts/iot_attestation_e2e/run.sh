#!/usr/bin/env bash
# Local, loopback-only proof of: real MuJoCo (R1 + adapter) -> mutual-TLS MQTT -> signed attestation. Never contacts AWS, Supabase or Production.
#   MUJOCO_PYTHON  interpreter with mujoco, numpy and paho-mqtt        e.g. ~/vista-robotics-0.1.1/edge/robot-runtime/.venv/bin/python
#   SO101_MODEL_DIR  SO-101 model directory (scene.xml); read only
#   usage: scripts/iot_attestation_e2e/run.sh <workdir>   -> <workdir>/out/{good,wrong,nokey}.json + model.sha + key-good.b64
# Then feed the captures through the real SQS worker and schema (needs scripts/local_integration_stack.sh up):
#   VISTA_IOT_E2E_DIR=<workdir>/out VISTA_EDGE_ATTESTATION_KEYS='{"kid-1":{"robotId":"0838e65d-c50d-4b9c-92ce-7ec520b3d5d2","key":"<contents of key-good.b64>"}}' \
#   npx jest --testPathPatterns iot-simulation-attestation.captured --runInBand      (in services/education-api, with the usual RUN_POSTGRES_INTEGRATION env)
# The certificates and keys are throw-away test material created in <workdir>; nothing here is a production secret.
set -uo pipefail
cd "$(dirname "$0")/../.."
S=$(mkdir -p "$1" && cd "$1" && pwd); WT=$PWD; HERE=$WT/scripts/iot_attestation_e2e
: "${MUJOCO_PYTHON:?}" "${SO101_MODEL_DIR:?}"; PY=$MUJOCO_PYTHON
export PYTHONDONTWRITEBYTECODE=1 VISTA_CHECKIK_ADAPTER_TOKEN=local-adapter-token-not-secret VISTA_RUNTIME_TOKEN=local-runtime-token-not-secret
for port in 8015 8016 8883; do ss -ltn | grep -q "127.0.0.1:$port \|0.0.0.0:$port " && { echo "port $port in use" >&2; exit 1; }; done
mkdir -p "$S/certs" "$S/out"; C=$S/certs
if [ ! -f "$C/ca.pem" ]; then
  openssl req -x509 -newkey rsa:2048 -nodes -keyout $C/ca.key -out $C/ca.pem -days 2 -subj "/CN=vista-local-test-ca" 2>/dev/null
  printf "subjectAltName=DNS:localhost,IP:127.0.0.1\n" > $C/san.ext
  openssl req -newkey rsa:2048 -nodes -keyout $C/server.key -out $C/server.csr -subj "/CN=localhost" 2>/dev/null
  openssl x509 -req -in $C/server.csr -CA $C/ca.pem -CAkey $C/ca.key -CAcreateserial -out $C/server.pem -days 2 -extfile $C/san.ext 2>/dev/null
  openssl req -newkey rsa:2048 -nodes -keyout $C/client.key -out $C/client.csr -subj "/CN=vista-local-thing" 2>/dev/null
  openssl x509 -req -in $C/client.csr -CA $C/ca.pem -CAkey $C/ca.key -CAcreateserial -out $C/client.pem -days 2 2>/dev/null
  chmod 644 $C/*.key $C/*.pem
fi
for v in good wrong; do [ -f "$S/key-$v.b64" ] || { head -c 32 /dev/urandom | base64 > "$S/key-$v.b64"; chmod 600 "$S/key-$v.b64"; }; done
docker rm -f vista-mqtt-tls >/dev/null 2>&1
docker run -d --name vista-mqtt-tls -p 127.0.0.1:8883:8883 -v "$HERE/mosquitto.conf:/mosquitto/config/mosquitto.conf:ro" -v "$C:/mosquitto/config/certs:ro" eclipse-mosquitto:2 >/dev/null
SHA=$($PY web/checkIk/wf03_mujoco_adapter.py --model-dir "$SO101_MODEL_DIR" --print-model-digest); echo "$SHA" > "$S/out/model.sha"; cp "$S/key-good.b64" "$S/out/key-good.b64"
R=0838e65d-c50d-4b9c-92ce-7ec520b3d5d2
python3 - "$SHA" $R "$S/r1.json" "$WT" <<'PYEOF'
import json,sys
cfg=json.load(open(sys.argv[4]+"/services/robot-runtime/config/runtime.mujoco-simulation.example.json"))
cfg["simulation"]={"enabled":True,"modelSha256":sys.argv[1]}
r=sys.argv[2]; cfg["iot"]={"enabled":True,"thingName":"vista-local-thing","robotId":r,"topicPrefix":f"vista/local/robots/{r}","heartbeatSeconds":5}
json.dump(cfg,open(sys.argv[3],"w"),indent=2)
PYEOF
nohup $PY web/checkIk/wf03_mujoco_adapter.py --model-dir "$SO101_MODEL_DIR" --port 8016 > "$S/adapter.log" 2>&1 < /dev/null & ADP=$!
sleep 3
for v in good wrong nokey; do
  case $v in good) k="VISTA_EDGE_ATTESTATION_KID=kid-1 VISTA_EDGE_ATTESTATION_KEY_FILE=$S/key-good.b64";; wrong) k="VISTA_EDGE_ATTESTATION_KID=kid-1 VISTA_EDGE_ATTESTATION_KEY_FILE=$S/key-wrong.b64";; nokey) k="";; esac
  env VISTA_IOT_ENDPOINT=localhost VISTA_IOT_CA_PATH=$C/ca.pem VISTA_IOT_CERTIFICATE_PATH=$C/client.pem VISTA_IOT_PRIVATE_KEY_PATH=$C/client.key $k $PY services/robot-runtime/src/server.py --config "$S/r1.json" > "$S/r1-$v.log" 2>&1 < /dev/null & RP=$!
  sleep 6
  S=$S $PY "$HERE/capture.py" "$S/out/$v.json" "$($PY -c 'import uuid;print(uuid.uuid4())')" "$($PY -c 'import uuid;print(uuid.uuid4())')"
  kill $RP 2>/dev/null; wait $RP 2>/dev/null; sleep 1
done
kill $ADP 2>/dev/null; docker rm -f vista-mqtt-tls >/dev/null
