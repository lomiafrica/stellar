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
