import importlib.util, tempfile, json, time, sys, io, contextlib
from pathlib import Path
spec=importlib.util.spec_from_file_location("m",sys.argv[1] if len(sys.argv)>1 else Path(__file__).with_name("stellar-monitor.py"))
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)

with tempfile.TemporaryDirectory() as td:
 m.STATE_DIR=Path(td)
 current={}
 sent=[]
 fail=[False]
 m.collect=lambda state,now: ({},dict(current),{},[])
 def send(t):
  if fail[0]: raise m.CheckError("Buzz unreachable")
  sent.append(t)
 m.send=send
 def step():
  with contextlib.redirect_stdout(io.StringIO()),contextlib.redirect_stderr(io.StringIO()):
   return m.monitor()
 assert step()==0 and not sent
 current["mainnet SEP-10 challenge"]="mainnet SEP-10 challenge: HTTP 502"
 step(); assert not sent
 step(); assert len(sent)==1 and "problem" in sent[-1]
 step(); assert len(sent)==1
 current.clear()
 fail[0]=True
 assert step()==2
 fail[0]=False
 step(); assert len(sent)==2 and "recovered" in sent[-1]
 step(); assert len(sent)==2

 current["Alizé API health"]="Alizé API health: HTTP 503"
 step()
 fail[0]=True
 assert step()==2
 fail[0]=False
 step(); assert len(sent)==3
 step(); assert len(sent)==3
print("alert state tests passed")

# SEP-31 unfunded vs funded transaction alerting
now = time.time()
old_ts = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(now - 3 * 3600))
funded_ts = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(now - 45 * 60))
orig_pg = m.pg
try:
 m.pg = lambda db, sql: [
  {"sep": "sep31", "id": "unfunded-1", "kind": "payment", "status": "pending_receiver", "started_at": old_ts, "updated_at": old_ts, "stellar_transaction_id": None, "transfer_received_at": None},
  {"sep": "sep31", "id": "unfunded-2", "kind": "payment", "status": "pending_sender", "started_at": old_ts, "updated_at": old_ts, "stellar_transaction_id": None, "transfer_received_at": None},
  {"sep": "sep31", "id": "funded-1", "kind": "payment", "status": "pending_receiver", "started_at": funded_ts, "updated_at": funded_ts, "stellar_transaction_id": "txhash123", "transfer_received_at": funded_ts},
 ]
 alerts = m.transactions("mainnet", now - 86400, now)
 assert "mainnet:sep31:unfunded-1" not in alerts
 assert "mainnet:sep31:unfunded-2" not in alerts
 assert "mainnet:sep31:funded-1" in alerts and "funded" in alerts["mainnet:sep31:funded-1"]

 # SEP-24 pending_user_transfer_start: unfunded ignored, funded >6h alerted, funded <6h & testnet ignored
 stale_ts = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(now - 7 * 3600))
 fresh_ts = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(now - 2 * 3600))
 m.pg = lambda db, sql: [
  {"sep": "sep24", "id": "unfunded-dep", "kind": "deposit", "status": "pending_user_transfer_start", "started_at": stale_ts, "updated_at": stale_ts, "stellar_transaction_id": None, "transfer_received_at": None},
  {"sep": "sep24", "id": "unfunded-wd", "kind": "withdrawal", "status": "pending_user_transfer_start", "started_at": stale_ts, "updated_at": stale_ts, "stellar_transaction_id": None, "transfer_received_at": None},
  {"sep": "sep24", "id": "funded-stale", "kind": "deposit", "status": "pending_user_transfer_start", "started_at": stale_ts, "updated_at": stale_ts, "stellar_transaction_id": None, "transfer_received_at": stale_ts},
  {"sep": "sep24", "id": "funded-fresh", "kind": "deposit", "status": "pending_user_transfer_start", "started_at": fresh_ts, "updated_at": fresh_ts, "stellar_transaction_id": "txhash999", "transfer_received_at": fresh_ts},
 ]
 alerts = m.transactions("mainnet", now - 86400, now)
 assert "mainnet:sep24:unfunded-dep" not in alerts
 assert "mainnet:sep24:unfunded-wd" not in alerts
 assert "mainnet:sep24:funded-stale" in alerts and "funded" in alerts["mainnet:sep24:funded-stale"]
 assert "mainnet:sep24:funded-fresh" not in alerts
 testnet_alerts = m.transactions("testnet", now - 86400, now)
 assert "testnet:sep24:funded-stale" not in testnet_alerts
finally:
 m.pg = orig_pg
print("sep31 + sep24 monitor filter tests passed")
