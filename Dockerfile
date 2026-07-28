FROM python:3.11-slim

# Install Mosquitto MQTT broker, Supervisor, and build tools
RUN apt-get update && apt-get install -y --no-install-recommends \
    mosquitto \
    supervisor \
    build-essential \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy Mosquitto config
COPY mosquitto.conf /etc/mosquitto/mosquitto.conf

# Install Python dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy application source code
COPY engine/ /app/engine/
COPY supervisord.conf /etc/supervisor/conf.d/supervisord.conf

# Set Environment Defaults
ENV MQTT_BROKER_HOST=localhost
# INFLUX_HOST / INFLUX_TOKEN / INFLUX_DATABASE are secrets — set them as
# environment variables in the Render dashboard, not baked into the image.

# Expose HTTP health check port for Render and WebSockets port for dashboard
EXPOSE 10000 9001

CMD ["/usr/bin/supervisord", "-c", "/etc/supervisor/conf.d/supervisord.conf"]
