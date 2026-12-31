"""Reap this drill's orphans even on runners where PID 1 delays reaping."""

import ctypes
import json
import os
from pathlib import Path
import signal
import sys
import time


def wait_for(predicate, seconds=5):
    end = time.monotonic() + seconds
    while not predicate():
        if time.monotonic() >= end:
            raise TimeoutError(predicate)
        time.sleep(0.01)


def gone(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return True
    return False


def reap():
    """Only this helper's descendants are children. Include adopted zombies."""
    while True:
        try:
            pid, status = os.waitpid(-1, os.WNOHANG)
        except ChildProcessError:
            return True
        if not pid:
            return False
        exits[pid] = os.waitstatus_to_exitcode(status)


def verify_child(role, parent):
    marker = root / role
    wait_for(marker.exists)
    pid = int(marker.read_text())
    # Match the entire chain while still live, before any fault injection.
    fields = Path(f"/proc/{pid}/stat").read_text().rsplit(")", 1)[1].split()
    assert fields[0] != "Z"
    assert list(map(int, fields[1:4])) == [parent, leader, leader]
    pids[role] = pid
    return pid


def exercise():
    controller = verify_child("controller", leader)
    worker = verify_child("worker", controller)
    survivors = [worker]
    if scenario in ("controller", "supervisor"):
        survivors.append(verify_child("grandchild", worker))
    times["ready"] = time.monotonic_ns()
    if scenario in ("deadline", "clean"):
        (root / "continue").touch()
        wait_for(reap)
        assert exits == {leader: 0}
        assert (root / "expired").exists() == (scenario == "deadline")
        return

    victim = leader if scenario == "supervisor" else controller
    os.kill(victim, signal.SIGKILL)
    if victim == controller:
        wait_for((root / "observed").exists)
    wait_for(lambda: reap() or leader in exits)
    assert exits[leader] == (0 if victim == controller else -signal.SIGKILL)
    assert gone(victim)
    times["victimGone"] = time.monotonic_ns()
    (root / "fault").touch()
    wait_for(lambda: all((root / (role + ".blocked")).exists() for role in roles), 2)
    times["stillBlocked"] = time.monotonic_ns()
    # Descendants are still running after the single-PID fault. The session
    # leader created a fresh group that no process outside it can join.
    for pid in survivors:
        assert os.getpgid(pid) == leader
    os.killpg(leader, signal.SIGTERM)
    time.sleep(0.15)
    for pid in survivors:
        assert os.getpgid(pid) == leader
    os.killpg(leader, signal.SIGKILL)
    wait_for(reap, 3)
    for pid in survivors:
        assert exits[pid] == -signal.SIGKILL


node, directory, scenario, *roles = sys.argv[1:]
root = Path(directory)
assert sys.platform == "linux" and __debug__
pr_set_child_subreaper = 36
if ctypes.CDLL(None, use_errno=True).prctl(pr_set_child_subreaper, 1, 0, 0, 0):
    raise OSError(ctypes.get_errno(), "Cannot adopt fixture descendants")
wait_for(lambda: all((root / (role + ".busy")).exists() for role in roles))
times = {"contended": time.monotonic_ns()}
exits = {}
leader = os.fork()
if not leader:
    os.setsid()
    script = str(Path(__file__).with_name("participant.mjs"))
    os.execl(node, node, script, "supervisor", directory, scenario)

pids = {"supervisor": leader}
try:
    exercise()
    assert gone(-leader) and all(gone(pid) for pid in pids.values())
    times["drained"] = time.monotonic_ns()
    print(json.dumps({"pids": pids, "exits": exits, "times": times}))
finally:
    # Even on failed setup, kill only our own unreaped direct children. Their
    # descendants become our children on exit, so no PID search is necessary.
    def cleanup():
        if reap():
            return True
        children = Path(f"/proc/self/task/{os.getpid()}/children")
        for pid in children.read_text().split():
            os.kill(int(pid), signal.SIGKILL)
        return False

    wait_for(cleanup, 3)
