# A local, reproducible shot

Use only an authorized local shell and installed Blender and FFmpeg. Check their versions and `ffmpeg -hide_banner -encoders` first. Work in a fresh version directory under the project's Agent workspace. Keep linked textures with the source. For existing work, copy the user's trusted scene or use a Live snapshot. Never open an untrusted .blend, activate embedded scripts, run downloaded Python or overwrite a source. Use only reviewed scripts you authored.

This short smoke shot starts from factory defaults. Save as `shot.py` in the fresh directory. It models a beveled block, animates the turn over one second and saves a separate editable source. The camera and light come from the factory scene.

```python
import bpy, math
from pathlib import Path

out = Path(__file__).resolve().parent
(out / "frames").mkdir()
scene = bpy.context.scene
block = bpy.data.objects["Cube"]
block.scale = (1.5, 0.65, 1.0)
bevel = block.modifiers.new("Soft edges", "BEVEL")
bevel.width, bevel.segments = 0.15, 5
for frame, degrees in [(1, -35), (24, 55)]:
    block.rotation_euler.z = math.radians(degrees)
    block.keyframe_insert(data_path="rotation_euler", frame=frame)
scene.frame_start, scene.frame_end = 1, 24
scene.render.fps = 24
scene.render.engine = "CYCLES"
scene.cycles.samples = 4
scene.render.resolution_x, scene.render.resolution_y = 640, 360
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.filepath = str(out / "frames" / "shot_####")
bpy.ops.wm.save_as_mainfile(filepath=str(out / "shot.blend"))
bpy.ops.render.render(animation=True)
```

Run from that directory. Use an absolute path to the installed executable if needed.

```sh
blender --background --factory-startup --offline-mode --disable-autoexec --python-exit-code 1 --python "$PWD/shot.py"
```

Check all 24 contiguous PNGs and review frames 1, 12 and 24. Match the input frame rate and use even output dimensions. Choose one encoder listed by the actual FFmpeg binary. With the software H.264 encoder libx264 use

```sh
ffmpeg -n -framerate 24 -start_number 1 -i frames/shot_%04d.png -c:v libx264 -crf 18 -preset medium -pix_fmt yuv420p shot.mp4
ffprobe -v error -select_streams v:0 -count_frames -show_entries stream=width,height,avg_frame_rate,nb_read_frames,duration shot.mp4
```

For Apple's H.264 VideoToolbox encoder replace the codec and quality options with `-c:v h264_videotoolbox -b:v 4M`. The native `mpeg4` encoder uses MPEG-4 Part 2, a different codec. Use `-c:v mpeg4 -q:v 2` only when that codec is acceptable. MP4 is the container. Report missing encoders or failures and retain the PNGs. Expect 640×360 at 24 fps, 24 frames, one second. Return to the Skill's import and edit sequence.
