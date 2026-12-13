"""Run with blender -b --factory-startup --offline-mode --disable-autoexec --python-exit-code 1 --python tests/blender-live.py."""
import hashlib
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import time
from uuid import uuid4

import bpy

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "blender"))
import openkino_live as live


def write(path, data):
    path.write_text(json.dumps(data), encoding="utf-8")


def send(action, **params):
    uid = str(uuid4())
    request = dict(identity, id=uid, action=action, expiresAt=time.time_ns() // 1_000_000 + 30000)
    request.update(params)
    path = root / f"request-{uid}.json"
    write(path, request)
    poll()
    assert not path.exists() and not list(root.glob(".claimed-*"))
    reply = json.loads((root / f"response-{uid}.json").read_text())
    assert reply.get("ok") in (True, False), reply
    return reply


def rejected(code, action, **params):
    reply = send(action, **params)
    assert not reply["ok"] and reply["code"] == code and reply["committed"] is False, reply


def success(action, **params):
    reply = send(action, **params)
    assert reply["ok"], reply
    return reply["result"]


with TemporaryDirectory() as directory:
    root = Path(directory).resolve()
    config = root / "openkino-blender.json"
    write(config, {"protocol": 1, "projectId": "live-test"})
    live.register()
    assert bpy.ops.openkino.connect(filepath=str(config)) == {'FINISHED'}
    assert bpy.app.timers.is_registered(live._tick)
    session = live._session
    poll = live._tick
    identity = json.loads((root / "session.json").read_text())
    assert identity == session.identity
    for path, code in [(root / "wrong.json", "INVALID_CONFIG"), (config, "SESSION_BUSY")]:
        try:
            live.Session(path)
        except live.Rejected as error:
            assert error.code == code
        else:
            raise AssertionError(path)
    assert session.owns_session()
    rejected("STALE_SESSION", "inspect", projectId="other")
    rejected("STALE_SESSION", "snapshot", sessionId=str(uuid4()))
    rejected("EXPIRED", "edit_selected", expiresAt=0)
    rejected("INVALID_REQUEST", "snapshot", id="../outside")
    rejected("INVALID_REQUEST", "execute", script="raise RuntimeError()")
    assert not list(root.glob("snapshot-*"))
    vanished = root / f"request-{uuid4()}.json"
    follow_id = str(uuid4())
    follow_path = root / f"request-{follow_id}.json"
    write(follow_path, dict(identity, id=follow_id, action="inspect", expiresAt=time.time_ns() // 1_000_000 + 30000))
    real_glob = Path.glob
    Path.glob = lambda self, pat: iter([vanished, follow_path]) if self == root and pat == "request-*.json" else real_glob(self, pat)
    try:
        assert poll() == 0.2
    finally:
        Path.glob = real_glob
    assert not follow_path.exists() and json.loads((root / f"response-{follow_id}.json").read_text())["ok"] is True
    print("PASS exclusive session, wrong name, project, expiry, ID, action and vanished-request race")

    cube = bpy.context.object
    other = cube.copy()
    bpy.context.collection.objects.link(other)
    bpy.context.view_layer.update()
    other.select_set(False)
    cube.select_set(True)
    bpy.context.view_layer.objects.active = cube
    material = cube.active_material
    original_color = material.diffuse_color[:]
    original = root / "original.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(original))
    digest = hashlib.sha256(original.read_bytes()).hexdigest()

    state = success("inspect")
    assert state["selected"] == ["Cube"] and state["active"] == "Cube"
    assert state["filepath"] == str(original) and state["sessionId"] == identity["sessionId"]
    assert len(bytes.fromhex(state["stateToken"])) == 32
    cube.location.x = 2
    rejected("STALE_STATE", "edit_selected", stateToken=state["stateToken"], scale=[2, 2, 2])
    state = success("inspect")
    material.diffuse_color[1] = 0.5
    rejected("STALE_STATE", "edit_selected", stateToken=state["stateToken"], location=[3, 2, 1])
    material.diffuse_color = original_color
    token = success("inspect")["stateToken"]
    rejected("INVALID_REQUEST", "edit_selected", stateToken=token, location=[3, 2, 1], color=[0, 2, 0, 1])
    assert cube.location[:] == (2, 0, 0) and cube.data == other.data
    rgba = [0.5, 0.25, 0.125, 1]
    edited = success("edit_selected", stateToken=token, location=[3, 2, 1],
                     rotationEuler=[0.5, 0, 0], scale=[2, 2, 2], color=rgba)
    assert edited["stateToken"] != token and edited == success("inspect")
    assert edited["isDirty"] is True
    assert cube.location[:] == (3, 2, 1) and cube.rotation_euler.x == 0.5 and cube.scale[:] == (2, 2, 2)
    assert cube.data != other.data and cube.active_material != material
    assert list(cube.active_material.diffuse_color) == rgba
    assert other.active_material == material and material.diffuse_color[:] == original_color
    assert other.location[:] == (0, 0, 0)
    print("PASS live transforms, material state, validation, shared mesh and material isolation")
    print("BACKGROUND dirty:", edited["isDirty"])

    cube.select_set(False)
    empty = success("inspect")
    rejected("INVALID_SELECTION", "edit_selected", stateToken=empty["stateToken"], scale=[3, 3, 3])
    cube.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    in_edit = success("inspect")
    rejected("INVALID_SELECTION", "edit_selected", stateToken=in_edit["stateToken"], location=[0, 0, 0])
    bpy.ops.object.mode_set(mode='OBJECT')
    camera = bpy.data.objects["Camera"]
    camera.select_set(True)
    mixed = success("inspect")
    rejected("INVALID_SELECTION", "edit_selected", stateToken=mixed["stateToken"],
             location=[6, 6, 6], color=rgba)
    assert cube.location[:] == (3, 2, 1)
    camera.select_set(False)
    print("PASS empty selection, Edit Mode and mixed selection validation")

    before = success("inspect")
    copy = success("snapshot", snapshotPath=str(original), filepath=str(original))
    snapshot = Path(copy["snapshotPath"])
    assert copy["sessionId"] == identity["sessionId"] and snapshot.parent == root
    assert snapshot.name.startswith("snapshot-") and snapshot.suffix == ".blend"
    assert before == success("inspect")
    assert hashlib.sha256(original.read_bytes()).hexdigest() == digest
    assert bpy.ops.openkino.disconnect() == {'FINISHED'}
    assert not session.path.exists() and not bpy.app.timers.is_registered(live._tick)
    live.connect(config)
    rejected("STALE_SESSION", "inspect")
    bpy.ops.wm.open_mainfile(filepath=str(snapshot), use_scripts=False)
    assert live._session is None and not session.path.exists()
    assert not bpy.app.timers.is_registered(live._tick)
    assert bpy.data.objects["Cube"].location[:] == (3, 2, 1)
    assert list(bpy.data.objects["Cube"].active_material.diffuse_color) == rgba
    assert bpy.data.objects["Cube.001"].active_material.diffuse_color[:] == original_color
    bpy.ops.wm.open_mainfile(filepath=str(original), use_scripts=False)
    assert bpy.data.objects["Cube"].location[:] == (0, 0, 0)
    assert hashlib.sha256(original.read_bytes()).hexdigest() == digest
    print("PASS snapshot reopen and unchanged original SHA256", digest)
    live.connect(config)
    live.unregister()
    assert not session.path.exists() and not bpy.app.timers.is_registered(live._tick)
    print("PASS disconnect, reconnect, load_pre and unregister")
