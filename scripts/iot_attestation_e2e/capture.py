import json, ssl, sys, time, uuid, os
import paho.mqtt.client as mqtt
S=os.environ["S"]; out, cmd, exp = sys.argv[1], sys.argv[2], sys.argv[3]
R="0838e65d-c50d-4b9c-92ce-7ec520b3d5d2"; P=f"vista/local/robots/{R}"; run=f"wf03-{exp}"
msgs=[]
c=mqtt.Client(callback_api_version=mqtt.CallbackAPIVersion.VERSION2, client_id="capture", protocol=mqtt.MQTTv311, clean_session=True)
ctx=ssl.create_default_context(cafile=f"{S}/certs/ca.pem"); ctx.load_cert_chain(f"{S}/certs/client.pem", f"{S}/certs/client.key"); c.tls_set_context(ctx)
c.on_message=lambda cl,u,m: msgs.append(json.loads(m.payload)) if m.topic!=f"{P}/commands" and m.payload[:1]==b"{" else None
c.on_connect=lambda cl,u,f,rc,p=None: cl.subscribe(f"{P}/#",1)
c.connect("127.0.0.1",8883,30); c.loop_start(); time.sleep(1)
t=time.time()
while time.time()-t<15 and not any(m.get("kind")=="status" and m.get("connection")=="connected" for m in msgs): time.sleep(0.2)
now=int(time.time()*1000)
env={"schemaVersion":1,"kind":"run","commandId":cmd,"robotId":R,"sequence":now,"issuedAtMs":now,"expiresAtMs":now+60000,"payload":{"runId":run,"robotId":R,"programVersionId":"v-e2e","profile":"lesson","program":{"kind":"robot_program","schemaVersion":1,"steps":[{"type":"arm.select","arm":"left"},{"type":"home"},{"type":"wait","durationMs":50}]}}}
c.publish(f"{P}/commands", json.dumps(env), qos=1).wait_for_publish()
t=time.time()
while time.time()-t<40 and not any(m.get("commandId")==cmd and m.get("status") in ("completed","failed") for m in msgs): time.sleep(0.2)
time.sleep(3)
ev=[m for m in msgs if m.get("commandId")==cmd]
json.dump({"commandId":cmd,"experimentId":exp,"robotId":R,"runId":run,"events":ev}, open(out,"w"))
print(out, "events:", [(m.get("kind"), m.get("status")) for m in ev])
c.loop_stop(); c.disconnect()
