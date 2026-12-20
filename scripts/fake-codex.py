"""A Codex turn logged as Codex 0.179 logs one, for the sandbox's fake agent:
its rollout in $CODEX_HOME, named by the thread's own session id, which the
app finds by folder and start time (codex_find.rs).

  fake-codex.py ID start PROMPT   the turn starts, with your message
  fake-codex.py ID end REPLY      it replies, and the turn is over
"""
import json, os, pathlib, sys, time

sid, what, text = sys.argv[1:4]
now = time.time()
at = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(now)) + ".%03dZ" % (now % 1 * 1000)
home = pathlib.Path(os.environ.get("CODEX_HOME") or pathlib.Path(__file__).parent.parent / ".sandbox/codex")
root = home / "sessions"
log = next(root.glob(f"*/*/*/rollout-*-{sid}.jsonl"), None)
if not log:
    day = root / time.strftime("%Y/%m/%d")
    day.mkdir(parents=True, exist_ok=True)
    log = day / f"rollout-{time.strftime('%Y-%m-%dT%H-%M-%S')}-{sid}.jsonl"
    meta = {"id": sid, "timestamp": at, "cwd": os.getcwd(), "thread_source": "user"}
    log.write_text(json.dumps({"timestamp": at, "type": "session_meta", "payload": meta}) + "\n")


def event(**payload):
    return json.dumps({"timestamp": at, "type": "event_msg", "payload": payload}) + "\n"


def said(kind):
    return event(type="item_completed", item={"type": kind, "id": f"i{now}", "content": [{"type": "text", "text": text}]})


with log.open("a") as f:
    if what == "start":
        f.write(event(type="task_started") + said("UserMessage"))
    else:
        f.write(said("AgentMessage") + event(type="task_complete", turn_id=sid, root_turn_id=sid))
