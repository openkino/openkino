/** Conservative paint-emptiness check, evaluated inside the isolated draft.
 * It does not trust authored hints or skip timeline seeks. Unsupported paint
 * (including SVG/raster/replaced elements) falls back to normal dual captures. */
export const browserEmptyFrameScript = `(()=>{
  try{
  if(document.getAnimations().length||document.fonts.status!=='loaded')return false;
  const clear=c=>c==='transparent'||/^rgba\\([^)]*,\\s*0\\)$/.test(c);
  const painted=(s,root=false)=>s.backgroundImage!=='none'||!root&&!clear(s.backgroundColor)||s.borderImageSource!=='none'||s.boxShadow!=='none'||s.filter!=='none'||s.backdropFilter!=='none'||s.outlineStyle!=='none'&&parseFloat(s.outlineWidth)>0||['Top','Right','Bottom','Left'].some(k=>s['border'+k+'Style']!=='none'&&s['border'+k+'Style']!=='hidden'&&parseFloat(s['border'+k+'Width'])>0&&!clear(s['border'+k+'Color']));
  const textPaints=(n,s)=>{
    const range=document.createRange();range.selectNodeContents(n);const rects=Array.from(range.getClientRects());
    if(!rects.length)return false; // Collapsed inter-element whitespace.
    if(/^[\\t\\n\\r ]*$/.test(n.textContent)&&s.whiteSpace==='normal'&&rects.every(r=>r.width===0||r.height===0))return false;
    if(rects.some(r=>r.right>=-4&&r.left<=innerWidth+4&&r.bottom>=-4&&r.top<=innerHeight+4))return true;
    // A common offscreen font-measurement span is not visible paint. Use actual
    // glyph ink bounds, not just element/layout bounds (italic overhang etc.).
    const unchangedCase=s.textTransform==='none'||s.textTransform==='uppercase'&&n.textContent.toUpperCase()===n.textContent||s.textTransform==='lowercase'&&n.textContent.toLowerCase()===n.textContent;
    if(!['pre','nowrap'].includes(s.whiteSpace)||n.textContent.includes('\\n')||s.direction!=='ltr'||s.writingMode!=='horizontal-tb'||!unchangedCase||s.textShadow!=='none'||parseFloat(s.webkitTextStrokeWidth)||s.fontFeatureSettings!=='normal'||s.fontVariationSettings!=='normal'||s.textDecorationLine!=='none'||s.textEmphasisStyle!=='none'||!s.font)return true;
    for(let e=n.parentElement;e;e=e.parentElement){const a=getComputedStyle(e);if(!['none','matrix(1, 0, 0, 1, 0, 0)'].includes(a.transform)||a.zoom!=='1')return true;}
    const c=document.createElement('canvas').getContext('2d');c.font=s.font;c.fontKerning=s.fontKerning;c.fontStretch=s.fontStretch;c.fontVariantCaps=s.fontVariantCaps;c.letterSpacing=s.letterSpacing;c.wordSpacing=s.wordSpacing;c.direction='ltr';
    const m=c.measureText(n.textContent),r=range.getBoundingClientRect();
    const left=r.left-m.actualBoundingBoxLeft-4,right=r.left+m.actualBoundingBoxRight+4;
    return !Number.isFinite(left)||!Number.isFinite(right)||right>=0&&left<=innerWidth;
  };
  const visit=e=>{
    if(['SCRIPT','STYLE','LINK','META'].includes(e.tagName))return true;
    const s=getComputedStyle(e);if(s.display==='none'||Number(s.opacity)===0)return true;
    const visible=s.visibility==='visible';
    if(visible){
      if(['CANVAS','SVG','IMG','VIDEO','AUDIO','IFRAME','OBJECT','EMBED','INPUT','TEXTAREA','SELECT','BUTTON','HR','METER','PROGRESS'].includes(e.tagName.toUpperCase())||e.isContentEditable)return false;
      if(s.display==='list-item'||painted(s,e===document.body))return false;
      for(const pseudo of ['::before','::after']){const p=getComputedStyle(e,pseudo);if(p.display!=='none'&&p.visibility==='visible'&&Number(p.opacity)!==0&&p.content!=='none'&&p.content!=='normal')return false;}
      if(s.textDecorationLine!=='none'||Array.from(e.childNodes).some(n=>n.nodeType===3&&n.textContent.length&&textPaints(n,s)))return false;
    }
    return Array.from(e.children).every(visit);
  };
  // Root backgrounds are the host's black/white matte planes. Any other root
  // paint, custom image, border, shadow or filter prevents the shortcut.
  for(const e of [document.documentElement,document.body]){const s=getComputedStyle(e),r=e.getBoundingClientRect();if(painted(s,true)||s.opacity!=='1'||s.visibility!=='visible'||s.transform!=='none'||s.clipPath!=='none'||s.maskImage!=='none'||s.mixBlendMode!=='normal'||!['hidden','clip'].includes(s.overflowX)||!['hidden','clip'].includes(s.overflowY)||r.x!==0||r.y!==0||r.width!==innerWidth||r.height!==innerHeight)return false;}
  return visit(document.body);
  }catch{return false;}
})()`;
