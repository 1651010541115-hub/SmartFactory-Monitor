import json
from datetime import datetime
import mysql.connector
import paho.mqtt.client as mqtt
from flask import Flask, jsonify
from flask_cors import CORS

# ---------- CONFIG ----------
DB_CONFIG = {
    "host": "localhost",
    "user": "root",
    "password": "",
    "database": "factory_iot"
}

MQTT_BROKER = "172.20.12.42"
MQTT_TOPIC = "factory/sensors"

# ---------- DB ----------
def get_db():
    return mysql.connector.connect(**DB_CONFIG)

# ---------- MQTT ----------
def on_message(client, userdata, msg):
    payload = msg.payload.decode()
    data = json.loads(payload)

    device_id = data["DeviceId"]
    temp = data["TemperatureC"]
    hum = data["HumidityPercent"]

    conn = get_db()
    cursor = conn.cursor()

    # อัปเดต last_seen
    cursor.execute("""
        INSERT INTO devices (device_id, last_seen)
        VALUES (%s, NOW())
        ON DUPLICATE KEY UPDATE last_seen=NOW()
    """, (device_id,))

    # หา sensor id
    cursor.execute("""
        SELECT id FROM sensors
        WHERE device_id=%s AND sensor_type='temperature'
        LIMIT 1
    """, (device_id,))
    temp_sensor = cursor.fetchone()

    if temp_sensor:
        cursor.execute("""
            INSERT INTO sensor_logs (sensor_id, value)
            VALUES (%s, %s)
        """, (temp_sensor[0], temp))

    cursor.execute("""
        SELECT id FROM sensors
        WHERE device_id=%s AND sensor_type='humidity'
        LIMIT 1
    """, (device_id,))
    hum_sensor = cursor.fetchone()

    if hum_sensor:
        cursor.execute("""
            INSERT INTO sensor_logs (sensor_id, value)
            VALUES (%s, %s)
        """, (hum_sensor[0], hum))

    conn.commit()
    conn.close()

# ---------- MQTT START ----------
mqtt_client = mqtt.Client()
mqtt_client.on_message = on_message
mqtt_client.connect(MQTT_BROKER, 1883)
mqtt_client.subscribe(MQTT_TOPIC)
mqtt_client.loop_start()

# ---------- API ----------
app = Flask(__name__)
CORS(app)

@app.route("/api/latest")
def latest():
    conn = get_db()
    cursor = conn.cursor(dictionary=True)

    cursor.execute("""
        SELECT d.device_id, s.sensor_type, l.value, l.recorded_at
        FROM sensor_logs l
        JOIN sensors s ON l.sensor_id = s.id
        JOIN devices d ON s.device_id = d.device_id
        ORDER BY l.recorded_at DESC
        LIMIT 20
    """)

    rows = cursor.fetchall()
    conn.close()
    return jsonify(rows)

# ---------- RUN ----------
if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000)
