#!/usr/bin/env python3
"""Read-only probe of a printer's local MQTT broker: requests a full status dump and saves it.

Usage:
  BAMBU_HOST=192.168.1.50 BAMBU_SERIAL=01P00A000000000 BAMBU_CODE=12345678 \
    python3 tools/lan_probe.py report.json
"""
import json
import os
import ssl
import sys
import time

import paho.mqtt.client as mqtt

HOST, SERIAL, CODE = os.environ["BAMBU_HOST"], os.environ["BAMBU_SERIAL"], os.environ["BAMBU_CODE"]
OUT = sys.argv[1]
state = {}
msgs = []

def on_connect(c, u, flags, rc, props=None):
    print("connect rc:", rc)
    c.subscribe(f"device/{SERIAL}/report")
    c.publish(f"device/{SERIAL}/request", json.dumps({"pushing": {"sequence_id": "0", "command": "pushall"}}))

def on_message(c, u, msg):
    d = json.loads(msg.payload)
    msgs.append(d)
    for k, v in d.items():
        if isinstance(v, dict):
            state.setdefault(k, {}).update(v)
        else:
            state[k] = v

c = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id="probe")
c.username_pw_set("bblp", CODE)
c.tls_set(cert_reqs=ssl.CERT_NONE)
c.tls_insecure_set(True)
c.on_connect, c.on_message = on_connect, on_message
c.connect(HOST, 8883, 30)
c.loop_start()
time.sleep(12)
c.loop_stop()
print("messages:", len(msgs))
with open(OUT, "w") as f:
    json.dump({"merged": state, "raw": msgs}, f, indent=1)
