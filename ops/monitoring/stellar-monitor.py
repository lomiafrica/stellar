#!/usr/bin/env python3
"""Lightweight Stellar monitor for lomi-internal-1. All data checks are read-only."""
import argparse
import base64
import collections
import concurrent.futures
import datetime as dt
import fcntl
import json
import os
import re
import subprocess
import sys
import time
import tomllib
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

STATE_DIR = Path("/var/lib/lomi-stellar-monitor")
UTC = dt.timezone.utc
NETWORKS = {
    "mainnet": {
        "toml": "https://lomi.africa/.well-known/stellar.toml",
        "anchor": "https://anchor.lomi.africa",
        "home": "lomi.africa",
        "passphrase": "Public Global Stellar Network ; September 2015",
        "db": "stellar-postgres-mainnet",
    },
    "testnet": {
        "toml": "https://stellar.lomi.africa/.well-known/stellar.toml",
        "anchor": "https://anchor-testnet.lomi.africa",
        "home": "stellar.lomi.africa",
        "passphrase": "Test SDF Network ; September 2015",
        "db": "stellar-postgres-testnet",
    },
}
CONTAINERS = [
    "stellar-anchor-mainnet", "stellar-anchor", "stellar-callback-mainnet",
    "stellar-lab", "stellar-postgres-mainnet", "stellar-postgres-testnet",
]
FAILURES_BEFORE_ALERT = 2
REMIND_AFTER = 24 * 3600


class CheckError(Exception):
    pass


def run(args, input=None, timeout=15):
    p = subprocess.run(args, input=input, text=True, capture_output=True, timeout=timeout)
    if p.returncode:
        raise CheckError(args[0] + " " + (args[1] if len(args) > 1 else "") + " failed")
    return p.stdout


def inspect(name):
    return json.loads(run(["docker", "inspect", name]))[0]


def env_of(d):
    return dict(e.split("=", 1) for e in d["Config"].get("Env") or [] if "=" in e)


def internal(name, port, path):
    d = inspect(name)
    ip = d["NetworkSettings"]["Networks"]["stellar_default"]["IPAddress"]
    if not ip:
        raise CheckError("container has no network address")
    return f"http://{ip}:{port}{path}"


def request(url, headers=None, expected=(200,)):
    h = {"User-Agent": "lomi-stellar-monitor/1"}
    h.update(headers or {})
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=10) as r:
            code, body = r.status, r.read(1_000_000).decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        code, body = e.code, e.read(4096).decode("utf-8", "replace")
    except Exception as e:
        raise CheckError("request failed (" + type(e).__name__ + ")") from None
    if code not in expected:
        raise CheckError(f"HTTP {code}")
    return body


def get_json(url, **kw):
    try:
        return json.loads(request(url, **kw))
    except json.JSONDecodeError:
        raise CheckError("invalid JSON response") from None


def require(condition, message):
    if not condition:
        raise CheckError(message)


def read_toml(network):
    n = NETWORKS[network]
    try:
        d = tomllib.loads(request(n["toml"]))
    except tomllib.TOMLDecodeError:
        raise CheckError("invalid stellar.toml") from None
    require(d.get("NETWORK_PASSPHRASE") == n["passphrase"], "wrong network in stellar.toml")
    require(d.get("WEB_AUTH_ENDPOINT") == n["anchor"] + "/auth", "unexpected SEP-10 endpoint")
    require(d.get("TRANSFER_SERVER_SEP0024") == n["anchor"] + "/sep24", "unexpected SEP-24 endpoint")
    require(d.get("TRANSFER_SERVER") == n["anchor"] + "/sep6", "unexpected SEP-6 endpoint")
    require(bool(re.fullmatch(r"G[A-Z2-7]{55}", str(d.get("SIGNING_KEY", "")))), "missing signing key")
    return d


def sep10(network):
    n = NETWORKS[network]
    # Request a challenge only. Never sign or submit it, and create no transaction.
    d = read_toml(network)
    query = urllib.parse.urlencode({"account": d["SIGNING_KEY"], "home_domain": n["home"]})
    c = get_json(n["anchor"] + "/auth?" + query)
    require(c.get("network_passphrase") == n["passphrase"], "wrong SEP-10 network")
    try:
        xdr = base64.b64decode(c.get("transaction", ""), validate=True)
    except Exception:
        raise CheckError("invalid SEP-10 challenge") from None
    require((n["home"] + " auth").encode() in xdr, "SEP-10 challenge does not match home domain")


def anchor_info(network, sep):
    d = get_json(NETWORKS[network]["anchor"] + f"/{sep}/info")
    require(isinstance(d, dict) and "deposit" in d and "withdraw" in d, "invalid anchor info")


def health_at(url):
    d = get_json(url)
    require(isinstance(d, dict) and d.get("ok") is True, "health response is not ok")


def alize():
    d = get_json("https://api.lomi.africa/alize/v1/health")
    require(d.get("ok") is True and d.get("quote_ready") is True and d.get("config_ready") is True,
            "Alizé is not ready")
    require(d.get("network") == "mainnet", "Alizé is not on mainnet")


def callback_public():
    # Without a user token the callback must reject the page. This verifies the public route.
    body = request("https://anchor.lomi.africa/anchor/sep24/interactive", expected=(400,))
    require("SEP-24 token required" in body, "unexpected callback response")


def pg(name, sql):
    db = "railway" ;
    script = 'exec psql -X -q -At -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d ' + (
        db if name.startswith("stellar-postgres-") else '"$POSTGRES_DB"')
    out = run(["docker", "exec", "-i", name, "sh", "-c", script],
              input="BEGIN READ ONLY; SET LOCAL statement_timeout='5s'; SET LOCAL timezone='UTC';\n" + sql + ";\nCOMMIT;",
              timeout=15)
    return [json.loads(line) for line in out.splitlines() if line.strip()]


def literal(value):
    return "'" + value + "'"


def iso(t):
    return dt.datetime.fromtimestamp(t, UTC).isoformat()


def sqltime(t):
    return literal(dt.datetime.fromtimestamp(t, UTC).strftime("%Y-%m-%d %H:%M:%S"))


TX_UNION = " union all ".join(
    f"select '{sep}' as sep, id, {chr(39) + 'payment' + chr(39) if sep == 'sep31' else 'kind'} as kind, status, started_at, updated_at, stellar_transaction_id, transfer_received_at from {sep}_transaction"
    for sep in ("sep6", "sep24", "sep31")
)

FINAL = {"completed", "expired", "refunded", "no_market", "too_small", "too_large", "expired_refunded"}
FAILED = {"error", "failed"}


def transactions(network, since, now):
    db = NETWORKS[network]["db"]
    rows = pg(db, "select row_to_json(x) from (" + TX_UNION + ") x where coalesce(updated_at, started_at) >= "
              + sqltime(since) + " and coalesce(status,'') not in ('completed','expired','refunded')")
    result = {}
    for r in rows:
        status = r.get("status") or "unknown"
        stamp = r.get("updated_at") or r.get("started_at")
        if not stamp:
            continue
        age = now - dt.datetime.fromisoformat(stamp).replace(tzinfo=UTC).timestamp()
        key = f"{network}:{r['sep']}:{r['id']}"
        label = f"{network} {r['sep'].upper()} {r.get('kind') or 'transaction'} {r['id']}"
        if status in FAILED:
            result[key] = f"{label}: {status}"
        elif status in FINAL:
            continue
        elif status in ("pending_anchor", "pending_stellar", "pending_external", "pending_trust", "in_progress"):
            if age >= 30 * 60:
                result[key] = f"{label}: stuck in {status} for over 30 minutes"
        elif status == "incomplete":
            # Usually a user who left before submitting anything.
            continue
        elif r.get("sep") == "sep31" and status in ("pending_sender", "pending_receiver"):
            funded = bool(r.get("stellar_transaction_id") or r.get("transfer_received_at"))
            if not funded:
                # Unfunded SEP-31 records (scanner probes or senders who never paid on-chain)
                # hold no customer funds and should not page.
                continue
            if status == "pending_receiver" and age >= 30 * 60:
                result[key] = f"{label}: funded but stuck in pending_receiver for over 30 minutes"
        elif status == "pending_user_transfer_start":
            funded = bool(r.get("stellar_transaction_id") or r.get("transfer_received_at"))
            if not funded:
                # Abandoned interactive sessions or external wallet probes where the user
                # never sent funds hold no customer funds and should not page.
                continue
            if network == "mainnet" and age >= 6 * 3600:
                result[key] = f"{label}: funded but stuck in {status} for over 6 hours"
        elif status.startswith("pending_user"):
            if network == "mainnet" and age >= 6 * 3600:
                result[key] = f"{label}: unfinished ({status}) for over 6 hours"
        elif age >= 2 * 3600 and network == "mainnet":
            result[key] = f"{label}: unfinished ({status}) for over 2 hours"
    return result


def callback_logs(since):
    p = subprocess.run(
        ["docker", "logs", "--timestamps", "--since", iso(since), "stellar-callback-mainnet"],
        text=True, capture_output=True, timeout=15)
    require(p.returncode == 0, "cannot read callback logs")
    counts = collections.Counter()
    for line in (p.stdout + "\n" + p.stderr).splitlines():
        if '"event":"tx.send_error"' in line.replace(" ", "") or '"tx.send_error"' in line:
            if re.search(r'\b403\b', line):
                counts["403"] += 1
            else:
                counts["SEP-6 send error"] += 1
        if '"sep24.platform_patch_failed"' in line:
            counts["SEP-24 status update failed"] += 1
    out = {}
    if counts["403"] or counts["SEP-6 send error"]:
        detail = "HTTP 403 from mainnet anchor" if counts["403"] else "mainnet SEP-6 driver error"
        out["callback SEP-6 driver"] = f"callback-mainnet: {detail} ({counts['403'] + counts['SEP-6 send error']} errors)"
    if counts["SEP-24 status update failed"]:
        out["callback SEP-24 updates"] = (
            f"callback-mainnet: {counts['SEP-24 status update failed']} SEP-24 status updates failed")
    return out


def run_check(fn):
    start = time.time()
    error = None
    for attempt in range(2):
        try:
            fn()
            return {"ok": True, "ms": round((time.time() - start) * 1000)}
        except CheckError as e:
            error = str(e)
        except Exception as e:
            error = type(e).__name__
        if attempt == 0:
            time.sleep(2)
    return {"ok": False, "ms": round((time.time() - start) * 1000), "error": error}


def checks():
    c = {}
    for net, n in NETWORKS.items():
        c[f"{net} stellar.toml"] = lambda net=net: read_toml(net)
        c[f"{net} SEP-10 challenge"] = lambda net=net: sep10(net)
        c[f"{net} SEP-24 info"] = lambda net=net: anchor_info(net, "sep24")
    c["callback-mainnet health"] = lambda: health_at(internal("stellar-callback-mainnet", 3456, "/health"))
    c["callback-mainnet public SEP-24"] = callback_public
    c["lab stellar-lab.lomi.africa"] = lambda: health_at("https://stellar-lab.lomi.africa/health")
    c["lab stellar.lomi.africa"] = lambda: health_at("https://stellar.lomi.africa/health")
    c["Alizé API health"] = alize
    c["Caddy"] = lambda: require(inspect("lomi-caddy")["State"]["Running"], "Caddy is not running")
    return c


def send(text):
    secret = env_of(inspect("buzz-gate")).get("NOTIFY_SECRET", "")
    require(bool(secret), "Buzz notification secret is missing")
    data = json.dumps({"text": text}).encode()
    req = urllib.request.Request(
        "http://127.0.0.1:18102/notify/alize/devops",
        data=data, method="POST",
        headers={"Content-Type": "application/json", "X-Webhook-Secret": secret})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            require(200 <= r.status < 300, f"Buzz HTTP {r.status}")
    except urllib.error.HTTPError as e:
        raise CheckError(f"Buzz HTTP {e.code}") from None
    except urllib.error.URLError:
        raise CheckError("Buzz unreachable") from None


def save(path, data):
    tmp = path.with_suffix(".tmp")
    with open(tmp, "w") as f:
        os.chmod(tmp, 0o600)
        json.dump(data, f, indent=2, sort_keys=True)
        f.write("\n")
    os.replace(tmp, path)


def load(path, default):
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        return default


def container_checks(state):
    failures = {}
    previous = state.setdefault("containers", {})
    pending = state.setdefault("restart_events", {})
    restarts = {}
    for name in CONTAINERS:
        try:
            d = inspect(name)
        except Exception:
            failures["container " + name] = "container not found or Docker unavailable"
            continue
        st = d["State"]
        count = int(d.get("RestartCount", 0))
        health = (st.get("Health") or {}).get("Status")
        restarts[name] = count
        if not st.get("Running"):
            failures["container " + name] = "stopped"
        elif health == "unhealthy":
            failures["container " + name] = "unhealthy"
        if st.get("OOMKilled"):
            failures["container " + name] = "killed because it ran out of memory"
        prev = previous.get(name)
        if prev and prev.get("id") == d["Id"]:
            delta = count - int(prev.get("restarts", 0))
            if delta > 0:
                pending[name] = f"{name} restarted automatically ({delta} new restart(s), total {count})"
        previous[name] = {"id": d["Id"], "restarts": count, "started": st.get("StartedAt")}
    return failures, restarts


def deployment_failures():
    d = load(Path("/opt/lomi-internal/deployer/state/state.json"), {})
    failed = d.get("failed") or {}
    return {"deploy " + k: f"automatic deployment of {k} failed"
            for k in failed if str(k).startswith("stellar/")}


def update_alerts(state, current, now, unknown=()):
    alerts = state.setdefault("alerts", {})
    new, recovered = [], []
    for key, info in current.items():
        a = alerts.setdefault(key, {"failures": 0, "notified": False, "sent_at": 0, "since": now})
        a["failures"] = a.get("failures", 0) + 1
        a["message"] = info
        if a["failures"] >= FAILURES_BEFORE_ALERT and (
                not a["notified"] or now - a.get("sent_at", 0) >= REMIND_AFTER):
            new.append(key)
    for key, a in list(alerts.items()):
        if key in current or any(key.startswith(p) for p in unknown):
            continue
        if a.get("notified"):
            recovered.append(key)
        else:
            del alerts[key]
    return new, recovered


def daily_text(now):
    today = dt.datetime.fromtimestamp(now, UTC).replace(hour=0, minute=0, second=0, microsecond=0)
    end = today.timestamp()
    start = end - 86400
    day = dt.datetime.fromtimestamp(start, UTC).strftime("%Y-%m-%d")
    lines = [f"**Stellar daily summary · {day} (GMT)**"]

    def section(fn):
        try:
            lines.extend(fn())
        except Exception as e:
            lines.append(f"- Could not read one data source ({type(e).__name__})")

    def anchors():
        out = []
        for net, n in NETWORKS.items():
            rows = pg(n["db"], "select row_to_json(x) from (select sep, kind, status, count(*) as n from ("
                      + TX_UNION + ") t where started_at >= " + sqltime(start) + " and started_at < "
                      + sqltime(end) + " group by sep,kind,status order by sep,kind,status) x")
            info = pg(n["db"], "select json_build_object("
                      "'accounts', (select count(distinct web_auth_account) from (" 
                      + " union all ".join(
                          f"select web_auth_account, started_at from {s}_transaction" for s in ("sep6", "sep24"))
                      + ") a where started_at >= " + sqltime(start) + " and started_at < " + sqltime(end) + "),"
                      "'completed', (select count(*) from (select coalesce(completed_at, updated_at, started_at) as done from sep6_transaction where status='completed' union all select coalesce(completed_at, updated_at, started_at) as done from sep24_transaction where status='completed' union all select coalesce(completed_at, updated_at, started_at) as done from sep31_transaction where status='completed') c where done >= " + sqltime(start) + " and done < " + sqltime(end) + "),"
                      "'quotes', (select count(*) from exchange_quote where created_at >= " + sqltime(start)
                      + " and created_at < " + sqltime(end) + "))")[0]
            total = sum(int(r["n"]) for r in rows)
            detail = ", ".join(f"{r['sep'].upper()} {r['kind']} {r['status']}: {r['n']}" for r in rows)
            out.append(f"- Anchor {net}: {total} transactions started"
                       + (f" ({detail})" if detail else "")
                       + f"; {info['completed']} completed that day; {info['quotes']} quotes")
        return out

    def signups():
        rows = pg("buzz-postgres",
                  "select json_build_object('n',count(*)) from events e join channels c on c.id=e.channel_id "
                  "where c.name='sales' and e.kind=9 and e.deleted_at is null "
                  "and e.content like '**Sign-up · Alizé**%' "
                  "and e.created_at >= " + literal(iso(start)) + " and e.created_at < " + literal(iso(end)))
        return [f"- Alizé signup notifications: {rows[0]['n']}"]

    section(signups)
    section(anchors)
    return "\n".join(lines)


def collect(state, now):
    results = {}
    cs = checks()
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        futs = {pool.submit(run_check, fn): name for name, fn in cs.items()}
        for f in concurrent.futures.as_completed(futs):
            results[futs[f]] = f.result()
    current = {k: f"{k}: {v['error']}" for k, v in sorted(results.items()) if not v["ok"]}
    unknown = []
    cfail, restarts = container_checks(state)
    for k, v in cfail.items():
        current[k] = f"{k}: {v}"
    baseline = state.setdefault("baseline", now)
    for net in NETWORKS:
        try:
            current.update(transactions(net, baseline, now))
        except Exception as e:
            current[f"{net} database"] = f"{net} anchor database check failed ({type(e).__name__})"
            unknown.append(net + ":")
    current.update(deployment_failures())
    try:
        logs = callback_logs(now - 6 * 60)
        latch = state.setdefault("latched", {})
        if "callback SEP-24 updates" in logs:
            latch["callback SEP-24 updates"] = now
            latch["message"] = logs["callback SEP-24 updates"]
        if now - latch.get("callback SEP-24 updates", 0) < 20 * 60:
            logs["callback SEP-24 updates"] = latch.get("message", "callback-mainnet SEP-24 status update failed")
        current.update(logs)
    except Exception as e:
        current["callback logs"] = f"callback-mainnet logs check failed ({type(e).__name__})"
    return results, current, restarts, unknown


def monitor(dry=False):
    now = time.time()
    path = STATE_DIR / "state.json"
    state = load(path, {})
    results, current, restarts, unknown = collect(state, now)
    new, recovered = update_alerts(state, current, now, unknown)
    alerts = state["alerts"]
    restart_events = state.get("restart_events", {})
    ok = not current and not restart_events
    print(json.dumps({"time": iso(now), "ok": ok, "checks": dict(sorted(results.items())),
                      "failures": current, "restart_counts": restarts,
                      "restart_events": restart_events}, sort_keys=True))
    if dry:
        return 0 if not current else 1

    lines = []
    if new:
        lines.append("**Stellar monitor · problem**")
        tx = [k for k in new if re.match(r"^(mainnet|testnet):sep", k)]
        for k in new:
            if k in tx and tx.index(k) >= 10:
                continue
            lines.append("- " + alerts[k]["message"])
        if len(tx) > 10:
            lines.append(f"- {len(tx) - 10} more anchor transactions failed or stuck")
    if restart_events:
        lines.append("**Stellar monitor · container restart**")
        lines.extend("- " + v for v in restart_events.values())
    if recovered:
        lines.append("**Stellar monitor · recovered**")
        for k in recovered:
            if re.match(r"^(mainnet|testnet):sep", k):
                lines.append("- " + k + " is no longer reported as failed or stuck")
            else:
                lines.append("- " + k)
    delivered = True
    if lines:
        try:
            send("\n".join(lines))
            for k in new:
                alerts[k]["notified"] = True
                alerts[k]["sent_at"] = now
            for k in recovered:
                del alerts[k]
            state["restart_events"] = {}
        except Exception as e:
            delivered = False
            print(json.dumps({"time": iso(now), "delivery_error": str(e) if isinstance(e, CheckError) else type(e).__name__}),
                  file=sys.stderr)
    save(path, state)
    save(STATE_DIR / "latest.json", {"time": iso(now), "ok": bool(not current), "checks": results,
                                    "failures": current, "restart_counts": restarts})
    return 0 if delivered else 2


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", nargs="?", default="check", choices=["check", "daily"])
    ap.add_argument("--dry-run", action="store_true", help="print results without sending or saving")
    args = ap.parse_args()
    os.umask(0o077)
    if args.dry_run:
        if args.mode == "daily":
            print(daily_text(time.time()))
            return 0
        return monitor(dry=True)
    STATE_DIR.mkdir(mode=0o700, parents=True, exist_ok=True)
    with open(STATE_DIR / "lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if args.mode == "daily":
            now = time.time()
            day = dt.datetime.fromtimestamp(now, UTC).strftime("%Y-%m-%d")
            marker = STATE_DIR / "daily.json"
            if load(marker, {}).get("sent") == day:
                return 0
            send(daily_text(now))
            save(marker, {"sent": day})
            return 0
        return monitor()


if __name__ == "__main__":
    sys.exit(main())
