# SPDX-License-Identifier: GPL-3.0-or-later
import hashlib
import json
import os
from pathlib import Path
import re
import stat
from tempfile import NamedTemporaryFile
import time
from uuid import uuid4

import bpy
from bpy.app.handlers import persistent


_CONFIG = "openkino-blender.json"
_REQUEST = re.compile(r"request-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.json", re.I)
_session = None


class Rejected(Exception):
    def __init__(self, code, message):
        self.code = code
        super().__init__(message)


def _read(path):
    if not stat.S_ISREG(path.lstat().st_mode):
        raise Rejected("INVALID_REQUEST", "Expected a regular JSON file")
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise Rejected("INVALID_REQUEST", str(error)) from error


def _publish(path, data, *, exclusive=False):
    with NamedTemporaryFile(dir=path.parent, mode="w", encoding="utf-8", delete=False) as tmp:
        json.dump(data, tmp, allow_nan=False)
    if exclusive:
        try:
            os.link(tmp.name, path)
        except FileExistsError as error:
            raise Rejected("SESSION_BUSY", "This project already has a live session") from error
        finally:
            os.unlink(tmp.name)
    else:
        os.replace(tmp.name, path)


class Session:
    def __init__(self, config):
        if config.name != _CONFIG:
            raise Rejected("INVALID_CONFIG", f"Select {_CONFIG}")
        data = _read(config)
        if (not isinstance(data, dict) or type(data.get("protocol")) is not int
                or data["protocol"] != 1 or not isinstance(data.get("projectId"), str)
                or not data["projectId"].strip()):
            raise Rejected("INVALID_CONFIG", "Expected protocol 1 and a projectId")
        self.root = config.parent.resolve()
        self.path = self.root / "session.json"
        self.identity = {"sessionId": str(uuid4()), "projectId": data["projectId"]}
        _publish(self.path, self.identity, exclusive=True)

    def owns_session(self):
        return self.path.exists() and _read(self.path) == self.identity

    def handle(self, request, uid):
        if not isinstance(request, dict) or request.get("id") != uid:
            raise Rejected("INVALID_REQUEST", "Request ID must match filename")
        if any(request.get(key) != value for key, value in self.identity.items()):
            raise Rejected("STALE_SESSION", "Session or project changed")
        if type(request.get("expiresAt")) is not int:
            raise Rejected("INVALID_REQUEST", "Expected expiresAt in Unix milliseconds")
        if request["expiresAt"] <= time.time_ns() // 1_000_000:
            raise Rejected("EXPIRED", "Request expired")
        action = request.get("action")
        sid = self.identity["sessionId"]
        if action == "inspect":
            return _inspect(sid)
        if action == "edit_selected":
            return _edit(request, sid)
        if action == "snapshot":
            path = self.root / f"snapshot-{uid}.blend"
            if os.path.lexists(path):
                raise Rejected("INVALID_REQUEST", "Snapshot path already exists")
            result = bpy.ops.wm.save_as_mainfile(filepath=str(path), copy=True, relative_remap=True)
            if result != {'FINISHED'}:
                raise RuntimeError(f"save_as_mainfile returned {result}")
            return {"sessionId": sid, "snapshotPath": str(path)}
        raise Rejected("INVALID_REQUEST", "Unknown action")

    def poll(self):
        for path in self.root.glob("request-*.json"):
            match = _REQUEST.fullmatch(path.name)
            if not match:
                continue
            uid = match[1]
            try:
                claimed = path.rename(self.root / f".claimed-{uuid4()}")
            except FileNotFoundError:
                continue
            try:
                reply = {"ok": True, "result": self.handle(_read(claimed), uid)}
            except Rejected as error:
                reply = {"ok": False, "code": error.code, "message": str(error), "committed": False}
            except Exception as error:
                # The protocol boundary cannot infer how far a Blender operation got.
                reply = {"ok": False, "code": "INTERNAL_ERROR", "message": str(error), "committed": None}
            _publish(self.root / f"response-{uid}.json", reply)
            claimed.unlink()
            break


def _material_state(material):
    if material is None:
        return None
    return {
        "id": material.session_uid, "name": material.name,
        "color": material.diffuse_color[:],
        "shaders": [(node.name, node.inputs["Base Color"].default_value[:],
                     node.inputs["Alpha"].default_value)
                    for node in material.node_tree.nodes if node.type == 'BSDF_PRINCIPLED'],
    }


def _target(obj):
    return {
        "id": obj.session_uid, "name": obj.name, "type": obj.type,
        "dataId": obj.data.session_uid if obj.data else None,
        "location": obj.location[:], "rotationEuler": obj.rotation_euler[:],
        "rotationMode": obj.rotation_mode, "scale": obj.scale[:],
        "matrix": [row[:] for row in obj.matrix_basis],
        "color": obj.color[:], "activeMaterialIndex": obj.active_material_index,
        "materials": [_material_state(slot.material) for slot in obj.material_slots],
    }


def _inspect(sid):
    context = bpy.context
    active = context.active_object
    objects = sorted(context.selected_objects, key=lambda obj: obj.name)
    state = {
        "sessionId": sid, "scene": context.scene.name, "frame": context.scene.frame_current,
        "mode": context.mode, "filepath": bpy.data.filepath, "isDirty": bpy.data.is_dirty,
        "active": active.name if active else None, "selected": [obj.name for obj in objects],
        "targets": [_target(obj) for obj in objects],
    }
    state["stateToken"] = hashlib.sha256(json.dumps(state, sort_keys=True).encode()).hexdigest()
    return state


def _color(obj, rgba):
    # A material slot on DATA belongs to every object using this mesh.
    if obj.data.users > 1 or not obj.data.is_editable:
        obj.data = obj.data.copy()
    material = obj.active_material
    if material is None:
        material = bpy.data.materials.new("OpenKino")
        if obj.material_slots:
            obj.active_material = material
        else:
            obj.data.materials.append(material)
    elif material.users > 1 or not material.is_editable:
        material = material.copy()
        obj.active_material = material
    obj.color = rgba
    material.diffuse_color = rgba
    for node in material.node_tree.nodes:
        if node.type == 'BSDF_PRINCIPLED':
            node.inputs["Base Color"].default_value = rgba
            node.inputs["Alpha"].default_value = rgba[3]


class OPENKINO_OT_edit_selected(bpy.types.Operator):
    bl_idname = "openkino.edit_selected"
    bl_label = "OpenKino Edit Selected"
    bl_options = {'UNDO', 'INTERNAL'}

    values: bpy.props.StringProperty(options={'HIDDEN', 'SKIP_SAVE'})

    def execute(self, context):
        values = json.loads(self.values)
        for obj in context.selected_objects:
            if "location" in values:
                obj.location = values["location"]
            if "rotationEuler" in values:
                if obj.rotation_mode in {'QUATERNION', 'AXIS_ANGLE'}:
                    obj.rotation_mode = 'XYZ'
                obj.rotation_euler = values["rotationEuler"]
            if "scale" in values:
                obj.scale = values["scale"]
            if "color" in values:
                _color(obj, values["color"])
        return {'FINISHED'}


def _edit(request, sid):
    context = bpy.context
    if request.get("stateToken") != _inspect(sid)["stateToken"]:
        raise Rejected("STALE_STATE", "Inspect the current selection again")
    objects = context.selected_objects
    if (context.mode != 'OBJECT' or not objects
            or len(objects) != len(context.selected_editable_objects)
            or any(not obj.is_editable for obj in objects)):
        raise Rejected("INVALID_SELECTION", "Select editable objects in Object Mode")
    values = {}
    for key in ("location", "rotationEuler", "scale", "color"):
        if key not in request:
            continue
        vector = request[key]
        if (not isinstance(vector, list) or len(vector) != (4 if key == "color" else 3)
                or not all(type(x) in (int, float) and -3.402823466e38 <= x <= 3.402823466e38
                           for x in vector)):
            raise Rejected("INVALID_REQUEST", f"Invalid {key} vector")
        values[key] = vector
    if not values:
        raise Rejected("INVALID_REQUEST", "No edit supplied")
    if "color" in values:
        if not all(0 <= x <= 1 for x in values["color"]):
            raise Rejected("INVALID_REQUEST", "Color must be linear RGBA in [0, 1]")
        if any(obj.type != 'MESH' for obj in objects):
            raise Rejected("INVALID_SELECTION", "Color requires mesh objects")
    result = bpy.ops.openkino.edit_selected('EXEC_DEFAULT', True, values=json.dumps(values))
    if result != {'FINISHED'}:
        raise RuntimeError(f"edit_selected returned {result}")
    context.view_layer.update()
    return _inspect(sid)


def _redraw():
    for window in bpy.context.window_manager.windows:
        for area in window.screen.areas:
            if area.type == 'VIEW_3D':
                area.tag_redraw()


def _tick():
    global _session
    if not _session.owns_session():
        _session = None
        _redraw()
        return None
    _session.poll()
    return 0.2


def connect(config):
    global _session
    if _session:
        raise Rejected("SESSION_BUSY", "Disconnect the current session first")
    _session = Session(config)
    bpy.app.timers.register(_tick)
    _redraw()


@persistent
def disconnect(*_args):
    global _session
    if _session is None:
        return
    if bpy.app.timers.is_registered(_tick):
        bpy.app.timers.unregister(_tick)
    if _session.owns_session():
        _session.path.unlink()
    _session = None
    _redraw()


class OPENKINO_OT_connect(bpy.types.Operator):
    bl_idname = "openkino.connect"
    bl_label = "Connect to OpenKino"
    bl_description = "Select openkino-blender.json in your OpenKino project folder"

    filepath: bpy.props.StringProperty(subtype='FILE_PATH')
    filter_glob: bpy.props.StringProperty(default=_CONFIG, options={'HIDDEN'})

    def invoke(self, context, event):
        context.window_manager.fileselect_add(self)
        return {'RUNNING_MODAL'}

    def execute(self, context):
        try:
            connect(Path(self.filepath))
        except (Rejected, OSError) as error:
            self.report({'ERROR'}, str(error))
            return {'CANCELLED'}
        return {'FINISHED'}


class OPENKINO_OT_disconnect(bpy.types.Operator):
    bl_idname = "openkino.disconnect"
    bl_label = "Disconnect"

    def execute(self, context):
        disconnect()
        return {'FINISHED'}


class OPENKINO_PT_live(bpy.types.Panel):
    bl_label = "OpenKino Live"
    bl_idname = "OPENKINO_PT_live"
    bl_space_type = 'VIEW_3D'
    bl_region_type = 'UI'
    bl_category = "OpenKino"

    def draw(self, context):
        layout = self.layout
        if _session:
            layout.label(text=_session.identity["projectId"], icon='LINKED')
            layout.operator("openkino.disconnect", icon='UNLINKED')
        else:
            layout.label(text=f"Select {_CONFIG}")
            layout.operator("openkino.connect", icon='FILE_FOLDER')


_CLASSES = (OPENKINO_OT_edit_selected, OPENKINO_OT_connect, OPENKINO_OT_disconnect, OPENKINO_PT_live)


def register():
    for cls in _CLASSES:
        bpy.utils.register_class(cls)
    bpy.app.handlers.load_pre.append(disconnect)
    bpy.app.handlers.exit_pre.append(disconnect)


def unregister():
    disconnect()
    bpy.app.handlers.exit_pre.remove(disconnect)
    bpy.app.handlers.load_pre.remove(disconnect)
    for cls in reversed(_CLASSES):
        bpy.utils.unregister_class(cls)
