#!/usr/bin/env bash
set -euo pipefail

runtime="${GAIA_DEVICE_RUNTIME:-pi}"
service_name="${GAIA_DEVICE_SERVICE_NAME:-gaia-pi-runtime}"
working_directory="${GAIA_DEVICE_RUNTIME_WORKING_DIRECTORY:-${PWD}}"
host_bin="${GAIA_DEVICE_HOST_BIN:-$(command -v gaia-device || true)}"
env_dir="${HOME}/.config/gaia"
env_file="${env_dir}/pi-runtime.env"
user_systemd_dir="${HOME}/.config/systemd/user"
service_file="${user_systemd_dir}/${service_name}.service"

if [[ -z "${host_bin}" || ! -x "${host_bin}" ]]; then
  echo "Could not find the gaia-device executable. Install @gaia-framework/device-runtime-host or set GAIA_DEVICE_HOST_BIN." >&2
  exit 1
fi

if [[ ! -d "${working_directory}" ]]; then
  echo "Runtime working directory does not exist: ${working_directory}" >&2
  exit 1
fi

host_bin="$(realpath "${host_bin}")"
working_directory="$(realpath "${working_directory}")"

mkdir -p "${env_dir}" "${user_systemd_dir}"
chmod 700 "${env_dir}" "${user_systemd_dir}"

if [[ ! -f "${env_file}" ]]; then
  cat > "${env_file}" <<'EOF'
# Optional GAIA Pi device runtime overrides.
# The enrolled credential stores backendApiUrl, deviceId, and deviceKey.
# Use these only when the runtime needs local overrides.
#
# GAIA_BACKEND_WS_URL=wss://example.ngrok-free.dev/local-agent
# LOCAL_AGENT_ROOT_DIR=/home/pi
# LOCAL_AGENT_DEVICE_NAME=Workbench Raspberry Pi
# GAIA_PI_TEMPERATURE_EVENT_INTERVAL_MS=30000
#
# Real Raspberry Pi GPIO mode. Leave GAIA_PI_HARDWARE unset to auto-detect
# Raspberry Pi hardware, or force virtual mode for flow testing.
# GAIA_PI_HARDWARE=real
# GAIA_PI_GPIO_CHIP=gpiochip0
# GAIA_PI_LIGHT_PIN=17
# GAIA_PI_MOTION_PIN=18
# GAIA_PI_MOTION_POLL_INTERVAL_MS=500
# GAIA_PI_MOTION_LIGHT_ENABLED=true
# GAIA_PI_MOTION_LIGHT_ZONE=motion
# GAIA_PI_MOTION_LIGHT_OFF_DELAY_MS=5000
EOF
  chmod 600 "${env_file}"
fi

cat > "${service_file}" <<EOF
[Unit]
Description=GAIA Pi Device Runtime
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${working_directory}
Environment=NODE_ENV=production
EnvironmentFile=-%h/.config/gaia/pi-runtime.env
ExecStart=${host_bin} start --runtime ${runtime}
Restart=on-failure
RestartSec=5s

[Install]
WantedBy=default.target
EOF

chmod 600 "${service_file}"

systemctl --user daemon-reload
systemctl --user enable "${service_name}.service"
systemctl --user restart "${service_name}.service"

cat <<EOF
Installed and started ${service_name}.service for runtime '${runtime}'.

Useful commands:
  systemctl --user status ${service_name}.service
  journalctl --user -u ${service_name}.service -f
  systemctl --user restart ${service_name}.service
  systemctl --user stop ${service_name}.service

Optional boot-without-login:
  sudo loginctl enable-linger ${USER}
EOF
