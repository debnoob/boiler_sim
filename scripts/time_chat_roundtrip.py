"""
Time an operator chat question end to end, exactly as the dashboard sees it.

Connects to the SAME broker the frontend uses, publishes a question on the chat
topic, waits for the answer, and reports the wall-clock round trip. This isolates
"is the analyst slow" from "is the transport slow" — run it once against the
remote broker and once against a local one to compare.

    python scripts/time_chat_roundtrip.py                 # uses MQTT_BROKER_HOST
    MQTT_BROKER_HOST=localhost python scripts/time_chat_roundtrip.py

Requires a running ai_analyst.py connected to the same broker.
"""

import json
import os
import ssl
import sys
import time

import paho.mqtt.client as mqtt

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "engine"))
from dotenv import load_dotenv
load_dotenv()

TOPIC_IN = "factory/pumphouse4/boiler/unit01/ai/question"
TOPIC_OUT = "factory/pumphouse4/boiler/unit01/ai/response"

BROKER = os.environ.get("MQTT_BROKER_HOST", "boiler-sim-1.onrender.com")
USE_WSS = BROKER not in ("localhost", "127.0.0.1")
PORT = int(os.environ.get("MQTT_BROKER_PORT", "443" if USE_WSS else "1883"))

QUESTIONS = [
    # Deterministic route: no historian, no LLM. Pure transport + dispatch cost.
    "Calculate current shift OEE and show availability, thermal performance, and quality factors.",
    # Deterministic route, trivially cheap. Baseline for comparison.
    "What is the current steam pressure?",
]

TIMEOUT = 180.0


def main():
    got = {}

    def on_connect(client, userdata, flags, rc):
        client.subscribe(TOPIC_OUT, qos=1)

    def on_message(client, userdata, msg):
        got["at"] = time.time()
        try:
            got["payload"] = json.loads(msg.payload.decode())
        except Exception:
            got["payload"] = {"answer": msg.payload.decode()[:200]}

    if USE_WSS:
        client = mqtt.Client(client_id="nexus_latency_probe", transport="websockets")
        client.tls_set_context(ssl.create_default_context())
    else:
        client = mqtt.Client(client_id="nexus_latency_probe")
    client.on_connect = on_connect
    client.on_message = on_message

    t0 = time.time()
    client.connect(BROKER, PORT, 60)
    client.loop_start()
    time.sleep(2.0)  # let SUBACK settle so we cannot miss a fast reply
    print(f"broker   : {BROKER}:{PORT} ({'WSS' if USE_WSS else 'TCP'})")
    print(f"connect  : {time.time() - t0:.2f}s\n")

    for q in QUESTIONS:
        got.clear()
        sent = time.time()
        client.publish(TOPIC_IN, json.dumps({"question": q}), qos=1)
        while "at" not in got and time.time() - sent < TIMEOUT:
            time.sleep(0.02)

        if "at" not in got:
            print(f"  TIMEOUT after {TIMEOUT:.0f}s  <- {q[:60]}")
            continue

        answer = str(got["payload"].get("answer", ""))[:70].replace("\n", " ")
        print(f"  {got['at'] - sent:6.2f}s  <- {q[:60]}")
        print(f"           -> {answer}\n")

    client.loop_stop()
    client.disconnect()


if __name__ == "__main__":
    main()
