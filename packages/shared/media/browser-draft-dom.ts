/**
 * DOM adapter injected into non-Three browser drafts.
 *
 * The page deliberately speaks the same small postMessage protocol as the
 * Three viewer: callers can use the existing workbench tree, selection and
 * context-menu plumbing without giving DOM drafts access to host APIs.
 */
export const browserDraftDomInjectionScript = `(()=>{
  if(window.__openkinoDomDraft)return;
  Object.defineProperty(window,'__openkinoDomDraft',{value:true,configurable:true});
  const post=message=>parent.postMessage(message,'*');
  const selector=()=>document.querySelector('[data-part]')?'[data-part]':'[id]';
  // A <canvas> is pixels, not parts: picking it would just mean "the whole frame".
  const token=element=>{
    if(!(element instanceof Element)||element.tagName==='CANVAS')return null;
    const part=element.getAttribute('data-part');
    if(part)return part.slice(0,200);
    const id=element.getAttribute('id');
    return id?id.slice(0,200):null;
  };
  const name=element=>token(element)||element.tagName.toLowerCase();
  const part=element=>{
    if(!(element instanceof Element))return null;
    const own=token(element);if(!own)return null;
    return {id:own,name:name(element),type:element.tagName.toLowerCase(),depth:0,
      parentId:undefined,namedParentId:undefined,leaf:!element.querySelector(selector()),camera:false};
  };
  const parts=()=>Array.from(document.querySelectorAll(selector())).filter(element=>token(element)).map(element=>{
    const item=part(element),parent=element.parentElement?.closest(selector()),parentToken=parent&&token(parent);
    let depth=0;for(let ancestor=element.parentElement;ancestor;ancestor=ancestor.parentElement)if(token(ancestor))depth++;
    return {...item,depth,parentId:parentToken||undefined,namedParentId:parentToken||undefined};
  });
  let treeKey='',selected=[];
  const tree=()=>{
    const items=parts(),key=JSON.stringify(items);
    if(key===treeKey)return;
    treeKey=key;post({type:'canvas-draft-tree',items});
    const shots=Array.isArray(window.shots)?window.shots.slice(0,500).filter(s=>s&&typeof s.name==='string'&&Number.isFinite(s.start)&&Number.isFinite(s.end)&&s.start>=0&&s.end>s.start).map(s=>({name:s.name.slice(0,200),start:s.start,end:s.end})):[];
    post({type:'canvas-draft-shots',shots});
  };
  const find=id=>{if(typeof id!=='string'||!id)return null;return Array.from(document.querySelectorAll(selector())).find(element=>token(element)===id)||null;};
  const rect=element=>{const r=element.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,top:r.top,right:r.right,bottom:r.bottom,left:r.left};};
  const info=(element)=>{if(!element)return {};const parent=element.parentElement?.closest(selector());const parentId=parent&&token(parent);return {id:token(element),name:name(element),path:[name(element)],bounds:rect(element),...(parentId?{parentId}:{})};};
  const overlay=document.createElement('div');
  overlay.setAttribute('data-openkino-dom-overlay','');
  Object.assign(overlay.style,{position:'fixed',inset:'0',pointerEvents:'none',zIndex:'2147483646'});
  const boxes=new Map();
  const paint=()=>{
    const live=new Set(selected);
    for(const id of selected){const element=find(id);if(!element)continue;let box=boxes.get(id);if(!box){box=document.createElement('div');Object.assign(box.style,{position:'fixed',pointerEvents:'none',boxSizing:'border-box',border:'2px solid #f3d29a',background:'rgba(243,210,154,.08)',zIndex:'2147483646'});boxes.set(id,box);overlay.appendChild(box);}const r=element.getBoundingClientRect();Object.assign(box.style,{left:r.left+'px',top:r.top+'px',width:Math.max(0,r.width)+'px',height:Math.max(0,r.height)+'px',display:r.width||r.height?'block':'none'});}
    for(const [id,box] of boxes)if(!live.has(id)){box.remove();boxes.delete(id);}
  };
  const choose=(element,source,add)=>{
    const id=token(element),ids=id?(add?Array.from(new Set([...selected,id])):[id]):[];
    selected=ids;paint();post({type:'canvas-draft-select',source,...(add?{add:true}:{}),...(id?info(element):{})});
  };
  const targetAt=event=>{const raw=document.elementFromPoint(event.clientX,event.clientY);return raw instanceof Element?raw.closest(selector()):null;};
  const click=event=>choose(targetAt(event),'click',!!event.shiftKey);
  document.addEventListener('click',click,true);
  document.addEventListener('dblclick',event=>{event.preventDefault();const element=targetAt(event);choose(element,'click',false);post({type:'canvas-draft-dblclick',...(element&&token(element)?{id:token(element)}:{})});},true);
  document.addEventListener('contextmenu',event=>{event.preventDefault();const element=targetAt(event);post({type:'canvas-draft-context',x:event.clientX,y:event.clientY,...(element?info(element):{})});},true);
  window.addEventListener('resize',paint,{passive:true});window.addEventListener('scroll',paint,{passive:true,capture:true});
  window.addEventListener('message',event=>{if(event.source!==parent)return;const data=event.data||{};
    if(data.type==='canvas-draft-select'){selected=Array.isArray(data.ids)?data.ids.filter(id=>typeof id==='string'):[];paint();}
    else if(data.type==='canvas-draft-seek'){tree();paint();}
  });
  window.__canvasDraftDom={afterSeek:()=>{tree();paint();}};
  const start=()=>{if(!overlay.isConnected)document.documentElement.appendChild(overlay);tree();paint();};
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();`;
