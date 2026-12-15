import { z } from "zod";
import {
  CODE_DRAFT_MAX_SECONDS,
  CODE_DRAFT_MAX_SIDE,
  CODE_DRAFT_MAX_PIXELS,
  CODE_DRAFT_MAX_ASSET_URL_CHARS,
} from "./code-draft-limits";
import { browserDraftDomInjectionScript } from "./browser-draft-dom";

/** Pinned offline runtimes the host can inject; versions are persisted in each scene. */
export const browserDraftLibraries = ["brush-2.2.3", "three-0.182.0"] as const;
const assetId = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/)
  .refine(value => !["constructor", "prototype", "__proto__"].includes(value));
/** Code-native scene contract. Asset aliases remain stable across project imports. */
export const browserDraftSchema = z
  .object({
    version: z.literal(1),
    width: z.number().int().min(64).max(CODE_DRAFT_MAX_SIDE),
    height: z.number().int().min(64).max(CODE_DRAFT_MAX_SIDE),
    duration: z.number().finite().min(0).max(CODE_DRAFT_MAX_SECONDS),
    fps: z.number().finite().positive(),
    title: z.string().min(1).max(200),
    markup: z.string().max(160_000),
    css: z.string().max(80_000),
    script: z.string().max(160_000),
    assets: z.record(assetId, assetId).optional(),
    fonts: z
      .record(assetId, assetId)
      .optional()
      .describe(
        "Font-family aliases mapped to current-project font assets (TTF/OTF/WOFF/WOFF2). Host generates offline @font-face rules; use the alias in CSS or Canvas font.",
      ),
    models: z
      .record(assetId, assetId)
      .optional()
      .describe(
        "glTF model aliases mapped to current-project model assets (GLB). Requires three-0.182.0; load with await loadModel(alias).",
      ),
    libraries: z
      .array(z.enum(browserDraftLibraries))
      .max(browserDraftLibraries.length)
      .refine(names => new Set(names).size === names.length, "绘图库不能重复")
      .optional(),
  })
  .strict()
  .superRefine((scene, ctx) => {
    if (scene.width * scene.height > CODE_DRAFT_MAX_PIXELS)
      ctx.addIssue({ code: "custom", message: "浏览器草稿超过像素限制" });
    if (JSON.stringify(scene).length > 480_000) ctx.addIssue({ code: "custom", message: "浏览器草稿源超过限制" });
    if (scene.models && Object.keys(scene.models).length && !scene.libraries?.includes("three-0.182.0"))
      ctx.addIssue({ code: "custom", message: "模型需要 three-0.182.0 绘图库" });
  });
export type BrowserDraft = z.infer<typeof browserDraftSchema>;
const escape = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const jsUrl = (value: string) => `data:text/javascript;charset=utf-8,${encodeURIComponent(value)}`;

/** The editor hosts this opaque, script-only document in its sandboxed iframe. */
export function browserDraftDocument(
  input: BrowserDraft,
  images: ReadonlyMap<string, string> = new Map(),
  libraries: ReadonlyMap<string, string> = new Map(),
): string {
  return authoredDocument(input, images, libraries, "editor");
}

/** Live 3D workbench view: the editor protocol plus free navigation over the
 * draft's own shot camera and picking of named parts. In: canvas-draft-view
 * {mode: shot|free}, canvas-draft-view-reset, canvas-draft-scale, canvas-draft-set-view,
 * canvas-draft-select {ids}, canvas-draft-focus, canvas-draft-visibility,
 * canvas-draft-seen, canvas-draft-snapshot, canvas-draft-camera-pose. Out: tree/shots/select/context/
 * dblclick/key/seen/frame/snapshot/view state messages. */
export function browserDraftViewerDocument(
  input: BrowserDraft,
  images: ReadonlyMap<string, string> = new Map(),
  libraries: ReadonlyMap<string, string> = new Map(),
): string {
  return authoredDocument(input, images, libraries, "viewer");
}

/** Execute only inside a host-owned capture document. Inspection seeks through
 * the same deterministic rendering path as film capture, without viewer UI. */
export function browserDraftSceneInspectScript(options: { time?: number } = {}): string {
  const time = Number.isFinite(options.time) ? Math.max(0, options.time!) : 0;
  return `(async()=>{if(!window.__canvasDraft?.inspect)throw new Error('草稿不支持场景检查');const time=await window.__canvasDraft.seek(${time});return {...window.__canvasDraft.inspect(),time};})()`;
}

// Kept identical for live selection and capture inspection: world-space metres.
const threeInspectionHelpers = `
const bounds=object=>{try{object.updateWorldMatrix(true,true);const box=new T.Box3().setFromObject(object,true);if(box.isEmpty())return null;const size=box.getSize(new T.Vector3());const values=[...box.min.toArray(),...box.max.toArray(),...size.toArray()];return values.every(Number.isFinite)?{min:box.min.toArray(),max:box.max.toArray(),size:size.toArray()}:null;}catch(_){return null;}};
const objectPath=object=>{const names=[];for(let o=object;o&&!o.isScene;o=o.parent)if(o.name&&!o.userData.__viewer)names.unshift(o.name);return names;};
const shots=()=>Array.isArray(window.shots)?window.shots.slice(0,500).filter(s=>s&&typeof s.name==='string'&&Number.isFinite(s.start)&&Number.isFinite(s.end)&&s.start>=0&&s.end>s.start&&s.start<DURATION).map(s=>({name:s.name.slice(0,200),start:s.start,end:Math.min(s.end,DURATION)})):[];
`;

// Per-shot lens from window.shots (user.mm ?? mm, user.camera ?? camera), applied to
// window.shotCamera for the duration of each of its renders, identically in the editor
// preview, viewer, capture and inspection; free view leaves it alone. Same math as
// applyShotOffset/shotFov in shared/three-shots.ts: the pivot is the point ahead of the
// camera nearest the scene's centre (else 3 units), pan moves it, the eye orbits it by
// yaw about +Y then pitch about the horizontal axis, at dist × the distance.
const shotLensHelpers = `
const lensShot=t=>{const list=Array.isArray(window.shots)?window.shots:[],valid=list.filter(s=>s&&Number.isFinite(s.start)&&Number.isFinite(s.end)&&s.end>s.start);return valid.find(s=>t>=s.start&&t<s.end)||valid.find(s=>t>=s.start&&t<=s.end)||null;};
const lensCamera=c=>c&&typeof c==='object'&&[c.yaw,c.pitch,c.dist].every(Number.isFinite)&&c.dist>0&&Array.isArray(c.pan)&&c.pan.length===3&&c.pan.every(Number.isFinite)?c:null;
const lensOf=s=>{if(!s)return null;const u=s.user&&typeof s.user==='object'?s.user:{};const mm=[u.mm,s.mm].find(v=>Number.isFinite(v)&&v>0&&v<=1200),camera=lensCamera(u.camera)||lensCamera(s.camera);return mm||camera?{mm,camera}:null;};
const lensBox=new T.Box3(),lensCenter=new T.Vector3(),lensUp=new T.Vector3(0,1,0),lensLook=new T.Matrix4(),lensQ=new T.Quaternion(),lensOne=new T.Vector3(1,1,1);
const lensPose=(camera,scene)=>{
  if(camera.matrixWorldAutoUpdate!==false)camera.updateWorldMatrix(true,false);
  const position=new T.Vector3().setFromMatrixPosition(camera.matrixWorld),forward=new T.Vector3(0,0,-1).transformDirection(camera.matrixWorld);
  let d=3;lensBox.makeEmpty();if(scene&&scene.isScene)for(const child of scene.children)if(!child.userData.__viewer)lensBox.expandByObject(child);
  if(!lensBox.isEmpty()){const along=lensBox.getCenter(lensCenter).sub(position).dot(forward);if(along>0.5)d=Math.min(along,100);}
  return {position,target:position.clone().addScaledVector(forward,d),fov:camera.fov};
};
const lensOffset=(pose,o)=>{
  const target=pose.target.clone().add(new T.Vector3().fromArray(o.pan)),v=pose.position.clone().sub(pose.target).applyAxisAngle(lensUp,o.yaw);
  const side=new T.Vector3(-v.z,0,v.x);if(side.lengthSq()>1e-24)v.applyAxisAngle(side.normalize(),o.pitch);
  return {position:target.clone().addScaledVector(v,o.dist),target};
};
// Returns the undo, or null when the shot at time t sets nothing.
const lensApply=(scene,camera,t)=>{
  if(!camera||!camera.isPerspectiveCamera||camera!==window.shotCamera)return null;
  const lens=lensOf(lensShot(t));if(!lens)return null;
  const auto=camera.matrixWorldAutoUpdate,fov=camera.fov,saved=camera.matrixWorld.clone();
  if(lens.camera){
    const pose=lensOffset(lensPose(camera,scene),lens.camera);
    lensQ.setFromRotationMatrix(lensLook.lookAt(pose.position,pose.target,lensUp));
    camera.matrixWorldAutoUpdate=false;camera.matrixWorld.compose(pose.position,lensQ,lensOne);camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
  }
  if(lens.mm)camera.setFocalLength(lens.mm);
  return ()=>{camera.matrixWorldAutoUpdate=auto;camera.matrixWorld.copy(saved);camera.matrixWorldInverse.copy(saved).invert();if(lens.mm){camera.fov=fov;camera.updateProjectionMatrix();}};
};
`;

// Inspection is deliberately heuristic: it reports authored visibility and a
// frustum overlap/clearance estimate without changing the scene or requiring a
// GPU readback.  Keep these helpers pure-ish so capture and external agents get
// deterministic evidence from the same camera pose.
const captureInspect = `
const inspectVisible=o=>{for(let a=o;a;a=a.parent){if(a.visible===false)return false;}return true;};
const inspectCamera=(scene,camera)=>{if(!camera||!camera.isCamera)return null;camera.updateWorldMatrix(true,false);const position=new T.Vector3().setFromMatrixPosition(camera.matrixWorld),direction=new T.Vector3(0,0,-1).transformDirection(camera.matrixWorld),target=position.clone().addScaledVector(direction,3);const out={position:position.toArray(),target:target.toArray(),forward:direction.toArray(),type:camera.type};if(camera.isPerspectiveCamera){out.fov=camera.fov;out.aspect=camera.aspect;out.near=camera.near;out.far=camera.far;}else if(camera.isOrthographicCamera){out.left=camera.left;out.right=camera.right;out.top=camera.top;out.bottom=camera.bottom;out.near=camera.near;out.far=camera.far;}return out;};
const inspectProjection=(box,camera)=>{if(!box||!box.min||!box.max||!camera||!camera.isCamera)return {visible:false,inFrame:false,clearance:null,ndc:null};const min=new T.Vector3().fromArray(box.min),max=new T.Vector3().fromArray(box.max);camera.updateMatrixWorld(true);camera.updateProjectionMatrix?.();const corners=[];for(const x of [min.x,max.x])for(const y of [min.y,max.y])for(const z of [min.z,max.z])corners.push(new T.Vector3(x,y,z).project(camera));const xs=corners.map(p=>p.x),ys=corners.map(p=>p.y),zs=corners.map(p=>p.z),minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys),minZ=Math.min(...zs),maxZ=Math.max(...zs),inFrame=minX<=1&&maxX>=-1&&minY<=1&&maxY>=-1&&minZ<=1&&maxZ>=-1,clearance={left:Math.max(0,minX+1),right:Math.max(0,1-maxX),top:Math.max(0,1-maxY),bottom:Math.max(0,maxY+1)};clearance.min=Math.min(clearance.left,clearance.right,clearance.top,clearance.bottom);clearance.signed={left:minX+1,right:1-maxX,top:1-maxY,bottom:maxY+1};clearance.signedMin=Math.min(...Object.values(clearance.signed));return {visible:inFrame,inFrame,clearance,ndc:{min:[minX,minY,minZ],max:[maxX,maxY,maxZ]}};};
window.__canvasDraftInspect=()=>{const items=[];const scene=lastScene;const camera=scene&&((window.shotCamera&&window.shotCamera.isCamera?window.shotCamera:null)||scene.camera||lastCamera)||null;const undo=camera?lensApply(scene,camera,lensTime):null;try{if(scene)scene.updateMatrixWorld(true);if(camera)camera.updateMatrixWorld(true);const visit=(object,depth,model)=>{if(object.userData.__viewer||object.isBone||items.length>=500)return;const own=object!==scene&&!!object.name,root=!!object.userData.model;if(root)model=String(object.userData.model);if(own){const box=bounds(object),projection=inspectProjection(box,camera),authoredVisible=inspectVisible(object);items.push({id:object.uuid,name:object.name,path:objectPath(object),type:object.type,depth,bounds:box,visible:box?authoredVisible&&projection.visible:null,inFrame:projection.inFrame,clearance:projection.clearance,ndc:projection.ndc,...(model?{model,...(root?{modelRoot:true}:{})}:{})});}for(const child of object.children)visit(child,own?depth+1:depth,model);};if(scene)visit(scene,0,undefined);const world=scene?new T.Box3().setFromObject(scene):null;let cameraClearance=null;if(world&&!world.isEmpty()&&camera){const p=new T.Vector3().setFromMatrixPosition(camera.matrixWorld),entries=items.filter(item=>item.bounds).map(item=>({item,box:new T.Box3().setFromArray([...item.bounds.min,...item.bounds.max])}));let nearest=null,nearestDistance=Infinity;const inside=[];for(const e of entries){const d=e.box.distanceToPoint(p);if(d<nearestDistance){nearestDistance=d;nearest=e.item.name;}if(e.box.containsPoint(p))inside.push(e.item.name);}cameraClearance={heuristic:true,minDistance:inside.length?0:nearestDistance,nearest,inside};const ray=new T.Raycaster();ray.camera=camera;for(const e of entries){const center=e.box.getCenter(new T.Vector3()),direction=center.clone().sub(p),distance=direction.length();let occludedBy,uncertain=false;if(distance>0){ray.set(p,direction.normalize());let hit=null;try{hit=ray.intersectObjects(scene.children,true).find(h=>h.distance<distance-1e-4&&!h.object.userData.__viewer);}catch(_){uncertain=true;}if(hit){const owner=items.find(i=>i.id===hit.object.uuid||i.name===hit.object.name);if(owner&&owner.id!==e.item.id)occludedBy=owner.id;else uncertain=true;}}e.item.occludedBy=occludedBy;e.item.uncertain=uncertain;}}const visibility=items.map(item=>({id:item.id,name:item.name,inFrame:item.inFrame?1:0,occludedBy:item.occludedBy,uncertain:item.uncertain??(!item.bounds||!item.ndc)}));const summary=inspectCamera(scene,camera);if(summary)summary.clearance=cameraClearance,summary.visibility=visibility,summary.heuristic=true;return {items,shots:shots(),duration:DURATION,time:lensTime,camera:summary};}finally{if(undo)undo();}};
`;

// Capture (with inspection) and the editor preview: the boot reports each seek time
// through window.__canvasDraftLens before calling renderFrame(t).
const captureInspectionHarness = (duration: number, inspect = true) => `(()=>{
const T=window.THREE,DURATION=${duration};if(!T)return;
${threeInspectionHelpers}
${shotLensHelpers}
let lastScene=null,lastCamera=null,lensTime=0;
Object.defineProperty(window,'__canvasDraftLens',{value:t=>{lensTime=Number(t)||0;},writable:false,configurable:false});
const wrap=raw=>function(scene,camera){const undo=lensApply(scene,camera,lensTime);let result;try{result=raw.call(this,scene,camera);}finally{if(undo)undo();}if(scene?.isScene&&camera?.isCamera&&(!lastScene||camera.isPerspectiveCamera)){lastScene=scene;lastCamera=camera;}return result;};
const proto=T.WebGLRenderer.prototype,own=Object.getOwnPropertyDescriptor(proto,'render'),inherited=own&&typeof own.value==='function'?wrap(own.value):undefined;
Object.defineProperty(proto,'render',{configurable:true,get(){return inherited;},set(fn){Object.defineProperty(this,'render',{value:wrap(fn),writable:true,configurable:true,enumerable:true});}});
${inspect ? captureInspect : ""}
})();`;

// Runs before the draft script so it can wrap every WebGLRenderer's render
// (three assigns it per instance in the constructor). Free view re-poses only
// the shot camera (window.shotCamera, else the perspective camera whose render
// finished last in the previous frame, so reflection pre-passes and nested
// mirror renders are skipped) and zeroes depth-of-field apertures.
// Navigation: click selects a named part (⇧ click adds a reference), ⌥-drag
// orbits, ⌘-drag zooms, space/right/middle/shift-drag and two-finger scroll
// pan, ⌥-scroll orbits, ⌘-scroll and pinch zoom. A right click without dragging
// and a double click are reported; every other key goes to the workbench, which
// owns the keymap (shared/three-viewer-protocol.ts).
const viewerHarness = (duration: number) => `(()=>{
const T=window.THREE,DURATION=${duration};if(!T)return;
${threeInspectionHelpers}
${shotLensHelpers}
const V={mode:'shot',shot:null,scene:null,last:null,lastScene:null,time:0,yaw:0,pitch:0,dist:5,target:new T.Vector3(),init:false,pending:false,dirty:false,
  view:new T.Matrix4(),projInv:new T.Matrix4(),fov:50,viewed:false,selectedIds:[],helpers:[],treeKey:'',hidden:new Set(),isolate:null,follow:false,freeFov:null,probing:false,scale:1};
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
const eye=new T.Vector3(),dir=new T.Vector3(),look=new T.Matrix4(),q=new T.Quaternion(),one=new T.Vector3(1,1,1),up=new T.Vector3(0,1,0),saved=new T.Matrix4();
const post=message=>parent.postMessage(message,'*');
const publishView=()=>{
  if(!V.viewed)return;
  const position=new T.Vector3().setFromMatrixPosition(V.view);
  const target=V.mode==='free'?V.target.clone():new T.Vector3(0,0,-1).transformDirection(V.view).add(position);
  const state={shot:V.shot&&V.shot.name||'镜头视角',view:{position:position.toArray(),target:target.toArray(),fov:V.fov}};
  const key=JSON.stringify(state);if(key!==V.contextKey){V.contextKey=key;post({type:'canvas-draft-three-state',...state});}
};
const init=camera=>{
  camera.getWorldPosition(eye);camera.getWorldDirection(dir);
  let d=3;
  if(V.scene){const box=new T.Box3().setFromObject(V.scene);if(!box.isEmpty()){const along=box.getCenter(new T.Vector3()).sub(eye).dot(dir);if(along>0.5)d=Math.min(along,100);}}
  V.target.copy(eye).addScaledVector(dir,d);
  const offset=eye.clone().sub(V.target);V.dist=Math.max(offset.length(),0.05);
  V.pitch=Math.asin(clamp(offset.y/V.dist,-1,1));V.yaw=Math.atan2(offset.x,offset.z);V.init=true;
};
const frame=()=>{if(window.shotCamera){V.shot=window.shotCamera;V.scene=V.lastScene;}else if(V.last){V.shot=V.last;V.scene=V.lastScene;}};
// V.scene follows what the shot camera renders: lastScene may still be an earlier
// pre-pass such as PMREM baking RoomEnvironment through its cube cameras.
// Named parts are what the Agent authored and can change; unnamed meshes pick their nearest named ancestor.
const named=object=>{for(let o=object;o;o=o.parent){if(o.name&&!o.userData.__viewer&&!o.isBone)return o;if(o.isScene)return null;}return null;};
const find=id=>{const scene=V.scene||V.lastScene;return scene&&typeof id==='string'&&id?scene.getObjectByProperty('uuid',id):null;};
const tree=()=>{
  const segments=shots(),shotKey=JSON.stringify(segments);if(shotKey!==V.shotKey){V.shotKey=shotKey;post({type:'canvas-draft-shots',shots:segments});}
  const scene=V.scene||V.lastScene;if(!scene)return;
  const items=[];
  // Skeleton bones are rig internals, not parts anyone points at.
  const visit=(object,depth,model)=>{
    if(object.userData.__viewer||object.isBone||items.length>=500)return;
    const own=object!==scene&&!!object.name,root=!!object.userData.model;
    if(root)model=String(object.userData.model);
    if(own)items.push({id:object.uuid,name:object.name,type:object.type,depth,parentId:object.parent?.uuid,namedParentId:named(object.parent)?.uuid,leaf:object.children.length===0,camera:!!object.isCamera,...(model?{model,...(root?{modelRoot:true}:{})}:{})});
    for(const child of object.children)visit(child,own?depth+1:depth,model);
  };
  visit(scene,0,undefined);
  const key=JSON.stringify(items);
  if(key!==V.treeKey){V.treeKey=key;post({type:'canvas-draft-tree',items});}
};
const box=new T.Box3();
const selectionBox=()=>{const area=new T.Box3();for(const o of V.selectedIds.map(find))if(o){o.updateWorldMatrix(true,true);area.expandByObject(o,true);}return area.isEmpty()?null:area;};
// One reused box helper per selected part, added only for the main viewport render.
const outline=scene=>{
  if(!scene||!scene.isScene||scene!==V.scene)return [];
  const drawn=[];
  for(const o of V.selectedIds.map(find)){
    if(!o)continue;o.updateWorldMatrix(true,true);box.setFromObject(o,true);if(box.isEmpty())continue;
    let h=V.helpers[drawn.length];
    if(!h){h=new T.Box3Helper(new T.Box3(),0xf3d29a);h.userData.__viewer=true;h.material.depthTest=false;h.renderOrder=1e9;V.helpers.push(h);}
    h.box.copy(box);scene.add(h);drawn.push(h);
  }
  return drawn;
};
// Workbench hide/isolate, main viewport only. Hiding an object hides its subtree;
// isolate hides every other drawable (lights stay on) but keeps the isolated parts,
// their subtrees and the path down to them.
const isolated=()=>{if(!V.isolate)return null;const keep=new Set();for(const o of V.isolate.map(find))if(o){o.traverse(c=>keep.add(c));for(let a=o.parent;a;a=a.parent)keep.add(a);}return keep;};
const veiled=(o,keep)=>V.hidden.has(o.uuid)||!!keep&&!keep.has(o)&&!!(o.isMesh||o.isLine||o.isPoints||o.isSprite);
const concealed=(o,keep)=>{for(let a=o;a;a=a.parent)if(veiled(a,keep))return true;return false;};
const drawnAsAuthored=o=>{for(let a=o;a;a=a.parent)if(!a.visible)return false;return true;};
const conceal=scene=>{
  const changed=[],keep=isolated();if(!scene||!V.hidden.size&&!keep)return changed;
  const visit=o=>{if(o.userData.__viewer)return;if(o!==scene&&o.visible&&veiled(o,keep)){o.visible=false;changed.push(o);return;}for(const c of o.children)visit(c);};
  visit(scene);return changed;
};
const wrap=raw=>function(scene,camera){
  if(V.monitoring){const undo=lensApply(scene,camera,V.time);try{return raw.call(this,scene,camera);}finally{if(undo)undo();}}
  // canvas-draft-seen evaluates other times without drawing them.
  if(V.probing)return;
  const done=()=>{if(camera&&camera.isPerspectiveCamera&&scene&&scene.isScene){V.last=camera;V.lastScene=scene;}};
  // Picking rays use this view, so take it after the draft moved the camera, the way render() would (a stale matrix aimed clicks at the last probed shot).
  const remember=()=>{if(camera===V.shot||!V.shot&&camera&&camera.isPerspectiveCamera&&scene&&scene.isScene){if(scene&&scene.isScene)V.scene=scene;if(camera.matrixWorldAutoUpdate!==false)camera.updateWorldMatrix(true,false);V.view.copy(camera.matrixWorld);V.projInv.copy(camera.projectionMatrixInverse);V.fov=camera.fov;V.viewed=true;publishView();if(!V.treeQueued){V.treeQueued=true;try{setTimeout(()=>{V.treeQueued=false;try{tree();}catch{}},300);}catch{V.treeQueued=false;}}}};
  // Applied after the draft's renderFrame(t) set its own state; snapshots and the monitor stay as authored.
  const main=!!camera&&camera===V.shot&&!V.snapshot;
  const helpers=main?outline(scene):[],changed=main?conceal(scene):[];
  try{
    if(V.mode!=='free'){const undo=lensApply(scene,camera,V.time);try{remember();return raw.call(this,scene,camera);}finally{if(undo)undo();done();}}
    const uniforms=scene&&scene.isMesh&&scene.material&&scene.material.uniforms;
    if(uniforms&&uniforms.aperture){const kept=uniforms.aperture.value;uniforms.aperture.value=0;try{return raw.call(this,scene,camera);}finally{uniforms.aperture.value=kept;}}
    if(!camera||camera!==V.shot){try{return raw.call(this,scene,camera);}finally{done();}}
    // Free view starts where the shot camera, lens included, is.
    if(!V.init){const undo=lensApply(scene,camera,V.time);try{init(camera);}finally{if(undo)undo();}}
    if(V.follow){const area=selectionBox();if(area)area.getCenter(V.target);}
    eye.set(Math.cos(V.pitch)*Math.sin(V.yaw),Math.sin(V.pitch),Math.cos(V.pitch)*Math.cos(V.yaw)).multiplyScalar(V.dist).add(V.target);
    q.setFromRotationMatrix(look.lookAt(eye,V.target,up));
    const auto=camera.matrixWorldAutoUpdate,fov=V.freeFov&&camera.isPerspectiveCamera&&camera.fov!==V.freeFov?camera.fov:null;saved.copy(camera.matrixWorld);
    camera.matrixWorldAutoUpdate=false;camera.matrixWorld.compose(eye,q,one);camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    if(fov!==null){camera.fov=V.freeFov;camera.updateProjectionMatrix();}
    try{remember();return raw.call(this,scene,camera);}
    finally{camera.matrixWorldAutoUpdate=auto;camera.matrixWorld.copy(saved);camera.matrixWorldInverse.copy(saved).invert();if(fov!==null){camera.fov=fov;camera.updateProjectionMatrix();}done();}
  }finally{
    for(const o of changed)o.visible=true;
    helpers.forEach(h=>h.removeFromParent());
    // The final composer pass may use a screen quad, so draw after any default
    // framebuffer render, using the original shot scene and camera. No helpers.
    if(V.mode==='free'&&!V.snapshot&&V.shot&&V.scene&&this.getRenderTarget?.()===null){
        const viewport=this.getViewport(new T.Vector4()),scissor=this.getScissor(new T.Vector4()),scissorTest=this.getScissorTest(),size=this.getSize(new T.Vector2());
        const width=Math.max(1,Math.floor(size.x*0.28)),height=Math.max(1,Math.floor(width*size.y/size.x)),inset=Math.max(4,Math.floor(size.x*0.015));
        V.monitoring=true;const undo=lensApply(V.scene,V.shot,V.time);
        try{this.setViewport(size.x-width-inset,inset,width,height);this.setScissor(size.x-width-inset,inset,width,height);this.setScissorTest(true);this.clear(true,true,true);raw.call(this,V.scene,V.shot);}
        finally{if(undo)undo();this.setViewport(viewport);this.setScissor(scissor);this.setScissorTest(scissorTest);V.monitoring=false;}
    }
  }
};
const proto=T.WebGLRenderer.prototype,own=Object.getOwnPropertyDescriptor(proto,'render'),inherited=own&&typeof own.value==='function'?wrap(own.value):undefined;
Object.defineProperty(proto,'render',{configurable:true,get(){return inherited;},set(fn){Object.defineProperty(this,'render',{value:wrap(fn),writable:true,configurable:true,enumerable:true});}});
const request=()=>{
  if(V.pending||V.probing){V.dirty=true;return;}
  V.pending=true;
  requestAnimationFrame(async()=>{
    try{frame();if(typeof window.renderFrame==='function')await window.renderFrame(V.time);tree();}
    catch(error){post({type:'canvas-draft-view-error',error:String(error&&error.message||error)});}
    finally{V.pending=false;if(V.dirty&&!V.probing){V.dirty=false;request();}}
  });
};
const free=()=>{if(V.mode==='free')return;V.mode='free';V.init=false;post({type:'canvas-draft-view-mode',mode:'free'});};
const select=(ids,source,add)=>{
  V.selectedIds=ids;const o=find(ids[0]);
  post({type:'canvas-draft-select',source,...(add?{add:true}:{}),...(o?{id:o.uuid,name:o.name,path:objectPath(o),bounds:bounds(o)}:{})});
  request();
};
const focus=(all,follow)=>{
  const scene=V.scene||V.lastScene;if(!scene||!V.shot)return;
  if(V.mode!=='free'){V.mode='free';init(V.shot);post({type:'canvas-draft-view-mode',mode:'free'});}else if(!V.init)init(V.shot);
  const chosen=all?null:selectionBox(),area=chosen||new T.Box3().setFromObject(scene,true);if(area.isEmpty())return;
  const sphere=area.getBoundingSphere(new T.Sphere());
  // Free view keeps the shot camera's projection, so stay well inside its far plane:
  // framing a 190 m street from beyond it would show nothing but the clear colour.
  const reach=V.shot.far>0?V.shot.far*0.6:10000;
  V.target.copy(sphere.center);V.dist=clamp(sphere.radius/Math.sin(Math.max(0.1,V.fov*Math.PI/360))*1.15,0.05,reach);V.follow=!!follow&&!!chosen;request();
};
// The nearest named part under the pointer that the main viewport actually shows.
const hit=(x,y)=>{
  frame();const scene=V.scene||V.lastScene;if(!scene||!V.viewed)return null;
  scene.updateMatrixWorld();
  const canvas=[...document.querySelectorAll('canvas')].sort((a,b)=>b.width*b.height-a.width*a.height)[0];
  const rect=canvas&&canvas.getBoundingClientRect?canvas.getBoundingClientRect():{left:0,top:0,width:innerWidth,height:innerHeight};
  const ndc=new T.Vector3((x-rect.left)/rect.width*2-1,1-(y-rect.top)/rect.height*2,0.5);
  const origin=new T.Vector3().setFromMatrixPosition(V.view);
  const ray=new T.Raycaster(origin,ndc.applyMatrix4(V.projInv).applyMatrix4(V.view).sub(origin).normalize()),keep=isolated();
  const found=ray.intersectObject(scene,true).find(item=>!item.object.userData.__viewer&&drawnAsAuthored(item.object)&&!concealed(item.object,keep)&&named(item.object));
  return found?named(found.object):null;
};
// ⇧ click adds a reference instead of replacing the current one.
const pick=(x,y,add)=>{const o=hit(x,y);select(o?[o.uuid]:[],'click',add);};
// Evaluates the draft at 6 times inside each shot without drawing, then the caller restores the current frame.
const seenIn=async groups=>{
  const segments=shots();if(!segments.length)segments.push({start:0,end:DURATION});
  const entries=Object.entries(groups&&typeof groups==='object'?groups:{}).map(([key,ids])=>[key,Array.isArray(ids)?ids:[]]);
  const seen=Object.fromEntries(entries.map(([key])=>[key,[]])),center=new T.Vector3(),area=new T.Box3();
  const inFrame=(id,camera)=>{const o=find(id);if(!o)return false;area.setFromObject(o,true);if(area.isEmpty())return false;area.getCenter(center).project(camera);return center.z>=-1&&center.z<=1&&Math.abs(center.x)<=1&&Math.abs(center.y)<=1;};
  V.probing=true;
  try{
    for(let index=0;index<segments.length;index++){
      const {start,end}=segments[index],open=new Set(entries.map(([key])=>key));
      for(let j=0;j<6&&open.size;j++){
        const t=start+(end-start)*(j+0.5)/6;
        if(typeof window.renderFrame==='function')await window.renderFrame(t);
        frame();const camera=V.shot,scene=V.scene||V.lastScene;if(!camera||!scene)continue;
        scene.updateMatrixWorld();camera.updateMatrixWorld();
        const undo=lensApply(scene,camera,t);
        try{for(const [key,ids] of entries)if(open.has(key)&&ids.some(id=>inFrame(id,camera))){open.delete(key);seen[key].push(index);}}finally{if(undo)undo();}
      }
    }
  }finally{V.probing=false;}
  return seen;
};
const vector=value=>Array.isArray(value)&&value.length===3&&value.every(Number.isFinite)?new T.Vector3().fromArray(value):null;
const keyMessage=(event,key)=>({type:'canvas-draft-key',key,code:event.code,shift:!!event.shiftKey,alt:!!event.altKey,meta:!!event.metaKey,ctrl:!!event.ctrlKey});
let drag=null,space=false,spaceUsed=false;
addEventListener('contextmenu',event=>event.preventDefault());
addEventListener('pointerdown',event=>{
  // A right click stays a click until it drags, then it pans.
  // ⇧ stays a click (additive pick) until it drags, then it pans.
  const kind=(event.metaKey||event.ctrlKey)?'zoom':space||event.button===1?'pan':event.altKey?'orbit':'click';
  if(space)spaceUsed=true;
  drag={x:event.clientX,y:event.clientY,startX:event.clientX,startY:event.clientY,kind,button:event.button,shift:event.shiftKey};
  try{event.target.setPointerCapture(event.pointerId);}catch{}
  if(kind!=='click')free();
});
addEventListener('pointermove',event=>{
  if(!drag)return;
  // Rates are per on-screen pixel: the workbench shows this page scaled to fit.
  const dx=(event.clientX-drag.x)*V.scale,dy=(event.clientY-drag.y)*V.scale;drag.x=event.clientX;drag.y=event.clientY;
  // A plain drag orbits once it is clearly not a click.
  if(drag.kind==='click'){if(Math.hypot(event.clientX-drag.startX,event.clientY-drag.startY)<4)return;drag.kind=drag.button===2||drag.shift?'pan':'orbit';free();}
  // Following keeps orbit and zoom around the moving part; panning away ends it.
  if(drag.kind==='pan'){V.follow=false;const s=V.dist*0.0015;V.target.x+=(-dx*Math.cos(V.yaw)-dy*Math.sin(V.pitch)*Math.sin(V.yaw))*s;V.target.y+=dy*Math.cos(V.pitch)*s;V.target.z+=(dx*Math.sin(V.yaw)-dy*Math.sin(V.pitch)*Math.cos(V.yaw))*s;}
  else if(drag.kind==='zoom')V.dist=clamp(V.dist*Math.exp(dy*0.008),0.05,10000);
  else{V.yaw-=dx*0.003;V.pitch=clamp(V.pitch+dy*0.003,-1.5,1.5);}
  request();
});
addEventListener('pointerup',event=>{
  const button=drag&&drag.kind==='click'?drag.button:null,shift=!!(drag&&drag.shift);drag=null;
  if(button===2){const o=hit(event.clientX,event.clientY);post({type:'canvas-draft-context',x:event.clientX,y:event.clientY,...(o?{id:o.uuid,name:o.name,path:objectPath(o)}:{})});}
  else if(button!==null)pick(event.clientX,event.clientY,shift);
});
addEventListener('dblclick',event=>{event.preventDefault();pick(event.clientX,event.clientY);const id=V.selectedIds[0];post({type:'canvas-draft-dblclick',...(id?{id}:{})});if(id)focus(false,false);});
addEventListener('pointercancel',()=>{drag=null;});
addEventListener('wheel',event=>{
  event.preventDefault();free();
  const unit=event.deltaMode===1?16:1,dx=(event.deltaX||0)*unit,dy=(event.deltaY||0)*unit;
  if(event.metaKey||event.ctrlKey||event.deltaMode===1)V.dist=clamp(V.dist*Math.exp(dy*(event.deltaMode===0&&Math.abs(dy)<40&&event.ctrlKey&&!event.metaKey?0.01:0.0015)),0.05,10000);
  else if(event.altKey){V.yaw-=dx*0.003;V.pitch=clamp(V.pitch+dy*0.003,-1.5,1.5);}
  else{V.follow=false;const s=V.dist*0.0015;V.target.x+=(dx*Math.cos(V.yaw)+dy*Math.sin(V.pitch)*Math.sin(V.yaw))*s;V.target.y-=dy*Math.cos(V.pitch)*s;V.target.z+=(-dx*Math.sin(V.yaw)+dy*Math.sin(V.pitch)*Math.cos(V.yaw))*s;}
  request();
},{passive:false});
// Space is held for space-drag panning; a tap without a drag is forwarded on keyup as key 'space'.
addEventListener('keydown',event=>{
  if(event.code==='Space'&&!event.metaKey&&!event.ctrlKey&&!event.altKey){event.preventDefault();if(!event.repeat){space=true;spaceUsed=false;}return;}
  post(keyMessage(event,event.key));
});
addEventListener('keyup',event=>{if(event.code==='Space'&&space){space=false;if(!spaceUsed)post(keyMessage(event,'space'));}});
addEventListener('blur',()=>{space=false;drag=null;});
addEventListener('message',async event=>{
  if(event.source!==parent)return;
  const data=event.data||{};
  // The first seek follows the workbench's ready handshake, so its listener exists:
  // republish the part tree and shots that may have been posted before it attached.
  if(data.type==='canvas-draft-seek'){V.time=clamp(Number(data.time)||0,0,${duration});frame();if(!V.handshake){V.handshake=true;V.treeKey=null;V.shotKey=null;V.contextKey=null;}}
  else if(data.type==='canvas-draft-view'&&(data.mode==='shot'||data.mode==='free')){V.mode=data.mode;V.init=false;V.follow=false;V.freeFov=null;request();}
  else if(data.type==='canvas-draft-view-reset'){V.init=false;V.follow=false;V.freeFov=null;request();}
  else if(data.type==='canvas-draft-scale'){const scale=Number(data.scale);if(scale>0&&Number.isFinite(scale))V.scale=scale;}
  else if(data.type==='canvas-draft-set-view'){
    const position=vector(data.position),target=vector(data.target),fov=Number(data.fov);if(!position||!target)return;
    if(V.mode!=='free'){V.mode='free';post({type:'canvas-draft-view-mode',mode:'free'});}
    const offset=position.sub(target);V.target.copy(target);V.dist=Math.max(offset.length(),0.05);
    V.pitch=Math.asin(clamp(offset.y/V.dist,-1,1));V.yaw=Math.atan2(offset.x,offset.z);V.init=true;V.follow=false;V.freeFov=fov>0&&fov<180?fov:null;request();
  }
  else if(data.type==='canvas-draft-select')select(Array.isArray(data.ids)?data.ids.filter(id=>typeof id==='string'):[],'api');
  else if(data.type==='canvas-draft-focus')focus(!!data.all,!!data.follow);
  else if(data.type==='canvas-draft-visibility'){
    const ids=value=>Array.isArray(value)?value.filter(id=>typeof id==='string'):[];
    V.hidden=new Set(ids(data.hidden));V.isolate=ids(data.isolate).length?ids(data.isolate):null;request();
  }
  else if(data.type==='canvas-draft-seen'){
    let seen={};
    try{seen=await seenIn(data.groups);}catch(error){post({type:'canvas-draft-view-error',error:String(error&&error.message||error)});}
    // Put the current frame back before answering; requests that arrived meanwhile wait for this.
    try{frame();if(typeof window.renderFrame==='function')await window.renderFrame(V.time);}catch{}
    if(V.dirty){V.dirty=false;request();}
    post({type:'canvas-draft-seen',id:data.id,seen});
  }
  else if(data.type==='canvas-draft-camera-pose'){
    let reply;
    try{
      V.probing=true;
      try{frame();if(typeof window.renderFrame==='function')await window.renderFrame(V.time);frame();}finally{V.probing=false;}
      const camera=V.shot,scene=V.scene||V.lastScene;if(!camera||!camera.isPerspectiveCamera)throw new Error('草稿没有透视镜头相机');
      const authored=lensPose(camera,scene),shot=lensShot(V.time);
      if(V.mode==='free'&&!V.init){const undo=lensApply(scene,camera,V.time);try{init(camera);}finally{if(undo)undo();}}
      const free=V.mode==='free'?{position:new T.Vector3(Math.cos(V.pitch)*Math.sin(V.yaw),Math.sin(V.pitch),Math.cos(V.pitch)*Math.cos(V.yaw)).multiplyScalar(V.dist).add(V.target).toArray(),target:V.target.toArray(),fov:V.freeFov||camera.fov}:null;
      reply={type:'canvas-draft-camera-pose',id:data.id,time:V.time,...(shot&&typeof shot.name==='string'?{shot:shot.name}:{}),authored:{position:authored.position.toArray(),target:authored.target.toArray(),fov:authored.fov},free};
    }catch(error){reply={type:'canvas-draft-camera-pose',id:data.id,time:V.time,error:String(error&&error.message||error)};}
    V.dirty=false;request();
    post(reply);
  }
  else if(data.type==='canvas-draft-snapshot'){
    try{
      V.snapshot=true;
      try{frame();if(typeof window.renderFrame==='function')await window.renderFrame(V.time);}finally{V.snapshot=false;}
      const canvas=[...document.querySelectorAll('canvas')].sort((a,b)=>b.width*b.height-a.width*a.height)[0];
      if(!canvas)throw new Error('草稿没有画布');
      const text=atob(canvas.toDataURL('image/png').split(',')[1]),png=new Uint8Array(text.length);
      for(let i=0;i<text.length;i++)png[i]=text.charCodeAt(i);
      parent.postMessage({type:'canvas-draft-snapshot',id:data.id,time:V.time,png},'*',[png.buffer]);
      request();
    }catch(error){post({type:'canvas-draft-snapshot',id:data.id,error:String(error&&error.message||error)});}
  }
});
})();`;

function authoredDocument(
  input: BrowserDraft,
  images: ReadonlyMap<string, string>,
  libraries: ReadonlyMap<string, string>,
  mode: "editor" | "capture" | "viewer",
): string {
  const capture = mode === "capture";
  const scene = browserDraftSchema.parse(input);
  let embeddedLength = 0;
  const checkBudget = (url: string) => {
    embeddedLength += url.length;
    if (embeddedLength > CODE_DRAFT_MAX_ASSET_URL_CHARS)
      throw new Error("草稿内嵌素材超过 256 MiB URL 内存预算，请缩小素材或拆分图层");
  };
  const resolved = Object.fromEntries(
    Object.entries(scene.assets ?? {}).map(([name, id]) => {
      const url = images.get(id);
      if (!url || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(url)) throw new Error("浏览器草稿图片引用未解析");
      checkBudget(url);
      return [name, url];
    }),
  );
  const fontFaces = Object.entries(scene.fonts ?? {})
    .map(([name, id]) => {
      const url = images.get(id);
      if (!url || !/^data:font\/(?:ttf|otf|woff|woff2);base64,[A-Za-z0-9+/=]+$/.test(url))
        throw new Error("浏览器草稿字体引用未解析");
      checkBudget(url);
      return `@font-face{font-family:${JSON.stringify(name)};src:url("${url}");font-display:block;}`;
    })
    .join("");
  const models = Object.fromEntries(
    Object.entries(scene.models ?? {}).map(([name, id]) => {
      const url = images.get(id);
      if (!url || !/^data:model\/gltf-binary;base64,[A-Za-z0-9+/=]+$/.test(url))
        throw new Error("浏览器草稿模型引用未解析");
      checkBudget(url);
      return [name, url];
    }),
  );
  // GLB bytes are decoded once per alias; the parsed glTF is shared, so clone
  // (THREE_ADDONS.SkeletonUtils.clone) before adding a model twice.
  const modelLoader = Object.keys(models).length
    ? `const models=Object.freeze(${JSON.stringify(models)}),loaded=new Map();window.models=Object.freeze(Object.keys(models));window.loadModel=name=>{if(!Object.hasOwn(models,name))return Promise.reject(new Error('未知模型别名'));if(!loaded.has(name))loaded.set(name,(async()=>{const text=atob(models[name].slice(models[name].indexOf(',')+1)),bytes=new Uint8Array(text.length);for(let i=0;i<text.length;i++)bytes[i]=text.charCodeAt(i);return new window.THREE_ADDONS.GLTFLoader().parseAsync(bytes.buffer,'');})());return loaded.get(name);};`
    : "";
  const bindings =
    modelLoader +
    `window.assets=Object.freeze(${JSON.stringify(resolved)});window.assetUrl=name=>{if(!Object.hasOwn(window.assets,name))throw new Error('未知图片别名');return window.assets[name];};for(const image of document.querySelectorAll('img[data-asset]'))image.src=window.assetUrl(image.dataset.asset);`;
  const libraryScripts =
    (scene.libraries ?? [])
      .map(name => {
        const source = libraries.get(name);
        if (!source) throw new Error("草稿绘图库未加载");
        return `<script src="${escape(jsUrl(source))}"></script>`;
      })
      .join("") +
    (scene.libraries?.includes("three-0.182.0")
      ? `<script src="${escape(jsUrl(mode === "viewer" ? viewerHarness(scene.duration) : captureInspectionHarness(scene.duration, capture)))}"></script>`
      : mode === "viewer"
        ? `<script src="${escape(jsUrl(browserDraftDomInjectionScript))}"></script>`
        : "");
  const boot = `
    (()=>{
    const fontsReady=Promise.all(${JSON.stringify(Object.keys(scene.fonts ?? {}))}.map(name=>document.fonts.load('16px '+JSON.stringify(name))));
    const seek=async requestedTime=>{
        await fontsReady;
        await document.fonts.ready;
        for(const image of document.images) await image.decode().catch(()=>{});
        if(typeof window.renderFrame!=='function') throw new Error('草稿需要 renderFrame(seconds)');
        const time=Math.max(0,Math.min(${scene.duration},Number(requestedTime)||0));
        window.__canvasDraftLens?.(time);
        await window.renderFrame(time);
        for(const animation of document.getAnimations()){animation.pause();animation.currentTime=time*1000;}
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        window.__canvasDraftDom?.afterSeek?.(time);
        return time;
    };
    ${
      capture
        ? `const inspect=window.__canvasDraftInspect;delete window.__canvasDraftInspect;Object.defineProperty(window,'__canvasDraft',{value:Object.freeze({ready:true,seek,inspect:typeof inspect==='function'?inspect:()=>({items:[],shots:[],duration:${scene.duration}})}),writable:false,configurable:false});`
        : `
    window.addEventListener('message', async event => {
      if(event.source!==parent || event.data?.type!=='canvas-draft-seek') return;
      const id=event.data.id;
      try {
        const time=await seek(event.data.time);
        parent.postMessage({type:'canvas-draft-frame',id,time},'*');
      }catch(error){parent.postMessage({type:'canvas-draft-frame',id,error:String(error.message||error)},'*');}
    });
    parent.postMessage({type:'canvas-draft-ready'},'*');`
    }
    })();
  `;
  // The top-level capture has no iframe modal restrictions. This parser-blocking
  // guard precedes even authored markup data scripts; it introduces no globals.
  const captureGuard = capture
    ? `<script src="${escape(jsUrl("Object.defineProperty(window,'print',{value:()=>undefined,writable:false,configurable:false});"))}"></script>`
    : "";
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src data:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src blob:; media-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">${captureGuard}<style>${fontFaces}html,body{margin:0;padding:0;width:${scene.width}px;height:${scene.height}px;overflow:hidden}${mode === "viewer" ? "html{background:#000}" : ""}*{box-sizing:border-box}${scene.css.replace(/<\/style/gi, "<\\/style")}</style></head><body>${scene.markup}<script src="${escape(jsUrl(bindings))}"></script>${libraryScripts}<script src="${escape(jsUrl(scene.script))}"></script><script src="${escape(jsUrl(boot))}"></script></body></html>`;
}

/** Capture runs in its own opaque data-origin BrowserWindow, with no app preload
 * or Node access. Keeping the authored document top-level avoids an additional
 * iframe surface whose compositing can lag behind the seek acknowledgement. */
export function browserDraftCaptureDocument(
  scene: BrowserDraft,
  images: ReadonlyMap<string, string> = new Map(),
  libraries: ReadonlyMap<string, string> = new Map(),
): string {
  return authoredDocument(scene, images, libraries, "capture");
}
