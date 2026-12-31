# Stellar monitoring on Hetzner

Installed on lomi-internal-1 since 30 December 2026. The deployer does not update these host files automatically.

1. Install stellar-monitor.py as /opt/lomi-internal/shared/stellar-monitor.py (root, mode 700).
2. Install the four systemd units in this directory into /etc/systemd/system.
3. Run systemctl daemon-reload, then systemctl enable --now lomi-stellar-monitor.timer lomi-stellar-daily.timer.

Checks run every five minutes. Alerts and the daily summary (08:10 GMT) go to Buzz #devops.

    python3 /opt/lomi-internal/shared/stellar-monitor.py check --dry-run
    python3 /opt/lomi-internal/shared/stellar-monitor.py daily --dry-run
    python3 ops/monitoring/test-monitor.py
