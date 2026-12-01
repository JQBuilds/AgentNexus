"""Verify the deployed MCP producer without starting Codex or making inference calls."""
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory

ROOT = Path("D:/AI_Tools/antigravity-codex-mcp")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from collaboration import Collaboration

with TemporaryDirectory(prefix="observe-probe-",dir="D:/AI_Temp/AgentNexus") as scratch:
    path = Path(scratch)
    events = path/"events.jsonl"
    env = {**os.environ,"NEXUS_COLLABORATION_FILE":str(events),
           "CODEX_TELEMETRY_FILE":str(path/"telemetry.jsonl"),"PYTHONDONTWRITEBYTECODE":"1"}
    messages = [
        {"id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","clientInfo":{"name":"observation-probe","version":"1"},"capabilities":{}}},
        {"method":"notifications/initialized"}, {"id":2,"method":"tools/list"},
        {"id":3,"method":"tools/call","params":{"name":"report_collaboration_event","arguments":{
            "collaboration_session_id":"fixture","iteration_id":"round-1","task_id":"task-1",
            "event_type":"review.completed","summary":"fixture review","payload":{"decision":"revision_required"}}}},
        {"id":4,"method":"tools/call","params":{"name":"report_collaboration_event","arguments":{
            "collaboration_session_id":"fixture","event_type":"session.started","summary":"fixture start"}}},
    ]
    data = "".join(json.dumps({"jsonrpc":"2.0",**message})+"\n" for message in messages)
    process = subprocess.run([sys.executable,"-B",str(ROOT/"run_server.py")],cwd=ROOT,env=env,input=data,
                             capture_output=True,text=True,encoding="utf-8",timeout=15,check=True)
    got = {row["id"]:row["result"] for row in map(json.loads,process.stdout.splitlines())}
    names={tool["name"] for tool in got[2]["tools"]}
    assert {"codex_ask","codex_run_task","codex_start_task","codex_task_status","codex_cancel_task",
            "codex_manage_threads","codex_list_models","codex_app_quota","report_collaboration_event"} <= names
    assert got[3]["structuredContent"]["recorded"] and got[4]["structuredContent"]["recorded"]
    os.environ["NEXUS_TEMP"] = scratch
    db=sqlite3.connect(":memory:")
    reader=Collaboration(db,True)
    reader.inputs=[events]
    reader.ingest()
    reader.ingest()
    rows=reader.query("fixture",0,0,20)
    assert len(rows)==2 and all(row["source"]=="agent_report" for row in rows)
    assert any(row["status"]=="revision_required" for row in rows)
    code = '''
import run_server
from codex_mcp.telemetry import TelemetryStore
from codex_mcp.collaboration import context
class Client:
    def ask(self, **args):
        s = TelemetryStore()
        call = s.start_call(tool="codex_ask", model=None, reasoning_effort=None, sandbox="read-only", cwd="D:/AI_Workspace", prompt=args["prompt"])
        s.record_step(call,"commandExecution","Completed command")
        s.finish_call(call,status="completed",summary_preview="fixture report")
        return {"status":"completed"}
args={"prompt":"fixture instruction", "collaboration":{"collaboration_session_id":"fixture","task_id":"task-1","iteration_id":"round-1"}}
run_server._call_tool(Client(), "codex_ask", args)
assert context.get() is None
'''
    subprocess.run([sys.executable,"-B","-c",code],cwd=ROOT,env=env,check=True,timeout=15)
    reader.ingest()
    rows=reader.query("fixture",0,0,20)
    assert any(r["event_type"]=="task.started" and r["payload"]["instruction"]=="fixture instruction" for r in rows)
    assert any(r["event_type"]=="report.submitted" and r["task_id"]=="task-1" for r in rows)
    env["NEXUS_COLLABORATION_FILE"]=scratch  # Directory sink forces a write failure.
    subprocess.run([sys.executable,"-B","-c",code],cwd=ROOT,env=env,check=True,timeout=15)
    db.close()
    print("MCP compatibility, report submission, offline capture, persistence, correlation and failed sink: OK")
