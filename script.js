// ═══════════════════════════════════════════════
// GLOBALS
// ═══════════════════════════════════════════════
pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

let pdfDoc=null, pdfBytes=null;
let currentPage=1, totalPages=0;
let scale=1.5;
let currentTool='select';
let annotations=[], annId=0;
let hlColor='rgba(255,230,0,0.35)', ulColor='#f06060';
let sigColor='#1a1a1a', sigBrushSize=2;
let sigHasContent=false, sigDrawing=false;
let sigImgDataUrl=null;
let splitMode='every';
let mergeFiles=[];   // [{name, bytes, pages}]
let pageOrder=[];    // current order of pages (1-based)
let selectedThumbPages=new Set();
let modalCb=null;
let readingModeActive=false;

// drag-rect for highlight/underline
let dragStart=null, dragRect=null, isDraggingRect=false;

const pdfCanvas  = document.getElementById('pdf-canvas');
const pdfCtx     = pdfCanvas.getContext('2d');
const pdfWrap    = document.getElementById('pdf-wrap');
const annLayer   = document.getElementById('ann-layer');
const canvasArea = document.getElementById('canvas-area');
const emptyState = document.getElementById('empty-state');

// ═══════════════════════════════════════════════
// LANDING OVERLAY
// ═══════════════════════════════════════════════
function handleLandingFile(file) {
  if(!file) return;
  loadFile(file);
}
function handleLandingDrop(e) {
  e.preventDefault();
  document.getElementById('landing-drop-zone').classList.remove('drag');
  const f = e.dataTransfer.files[0];
  if(f && f.type==='application/pdf') loadFile(f);
}
function hideLanding() {
  const ol = document.getElementById('landing-overlay');
  ol.classList.add('hidden');
  setTimeout(()=>{ ol.style.display='none'; }, 420);
}

// ═══════════════════════════════════════════════
// MOBILE SIDEBAR
// ═══════════════════════════════════════════════
function toggleMobileSidebar() {
  const app = document.getElementById('app');
  const overlay = document.getElementById('mobile-sidebar-overlay');
  app.classList.toggle('sidebar-open');
  overlay.classList.toggle('open');
}

// ═══════════════════════════════════════════════
// READING MODE
// ═══════════════════════════════════════════════
async function toggleReadingMode() {
  if(!pdfDoc){ toast('Open a PDF first'); return; }
  readingModeActive = !readingModeActive;
  const btn = document.getElementById('tb-read-btn');
  const rc = document.getElementById('reading-container');
  const pn = document.getElementById('page-nav') || null;

  if(readingModeActive) {
    btn.classList.add('active');
    // Hide normal view
    pdfWrap.style.display = 'none';
    emptyState.classList.add('hidden');
    // Show reading container
    rc.classList.add('active');
    canvasArea.style.alignItems = 'flex-start';
    canvasArea.style.justifyContent = 'center';
    await renderAllPagesReading();
  } else {
    btn.classList.remove('active');
    rc.classList.remove('active');
    // Clear reading pages
    clearReadingPages();
    // Show normal view
    pdfWrap.style.display = 'inline-block';
    canvasArea.style.alignItems = 'flex-start';
    canvasArea.style.justifyContent = 'center';
    renderPage(currentPage);
  }
}

function clearReadingPages() {
  const rc = document.getElementById('reading-container');
  // Remove all .read-page-wrap elements but keep #read-loading
  rc.querySelectorAll('.read-page-wrap,.read-page-num').forEach(el=>el.remove());
  document.getElementById('read-loading').classList.remove('active');
}

async function renderAllPagesReading() {
  if(!pdfDoc) return;
  clearReadingPages();
  const rc = document.getElementById('reading-container');
  const loadingEl = document.getElementById('read-loading');
  const progressEl = document.getElementById('read-progress');
  loadingEl.classList.add('active');

  // Calculate fit scale based on canvas area width
  const areaW = canvasArea.clientWidth - 40;
  const firstPage = await pdfDoc.getPage(1);
  const vp1 = firstPage.getViewport({scale:1});
  const readScale = Math.min(areaW / vp1.width, 2);
  const dpr = window.devicePixelRatio || 1;

  for(let i=1; i<=totalPages; i++) {
    progressEl.textContent = `Page ${i} of ${totalPages}`;
    const page = await pdfDoc.getPage(i);
    const vp = page.getViewport({scale: readScale});
    const render_vp = page.getViewport({scale: readScale * dpr});

    const wrapper = document.createElement('div');
    wrapper.className = 'read-page-wrap';
    wrapper.style.width = vp.width+'px';

    const cv = document.createElement('canvas');
    cv.className = 'read-page-canvas';
    cv.width = render_vp.width;
    cv.height = render_vp.height;
    cv.style.width = '100%';
    cv.style.display = 'block';

    await page.render({canvasContext: cv.getContext('2d'), viewport: render_vp}).promise;
    wrapper.appendChild(cv);

    // Page number label
    const lbl = document.createElement('div');
    lbl.className = 'read-page-num';
    lbl.textContent = `— ${i} —`;

    rc.appendChild(wrapper);
    rc.appendChild(lbl);
    // Small yield to keep UI responsive
    if(i % 3 === 0) await new Promise(r=>setTimeout(r,0));
  }

  loadingEl.classList.remove('active');
  toast(`Reading mode: all ${totalPages} pages rendered`);
}

// ═══════════════════════════════════════════════
// PANEL / RAIL SWITCHING
// ═══════════════════════════════════════════════
function switchPanel(name) {
  const panel = document.getElementById('panel-'+name);
  const rb = document.getElementById('rb-'+name);
  const app = document.getElementById('app');
  const overlay = document.getElementById('mobile-sidebar-overlay');

  // If the user clicks the button that is already active
  if (rb && rb.classList.contains('active')) {
    // Hide sidebar
    app.classList.remove('sidebar-open');
    app.classList.add('sidebar-closed');
    if (overlay) overlay.classList.remove('open');
    
    // Completely un-activate it so next click re-opens properly
    rb.classList.remove('active');
    if (panel) panel.classList.remove('active');
    return; // Stop execution
  }

  // User is opening a new panel, or re-opening a closed one
  app.classList.remove('sidebar-closed');
  app.classList.add('sidebar-open');
  if (overlay) overlay.classList.add('open');

  // Instantly deactivate all
  document.querySelectorAll('.panel').forEach(p => {
    p.classList.remove('active');
    p.style.display = 'none'; // Force DOM to hide strictly
  });
  document.querySelectorAll('.rail-btn').forEach(b => b.classList.remove('active'));

  // Instantly activate targeted panel
  if(panel) {
    panel.classList.add('active');
    panel.style.display = 'flex'; // Force DOM to show strictly
  }
  if(rb) rb.classList.add('active');

  if (name==='pages') buildPageThumbs();
  if (name !== 'textedit' && typeof clearTextEdits === 'function') clearTextEdits();
}

// ═══════════════════════════════════════════════
// FILE LOADING
// ═══════════════════════════════════════════════
document.getElementById('file-input').addEventListener('change',e=>{if(e.target.files[0])loadFile(e.target.files[0]);});
document.getElementById('landing-file-input').addEventListener('change',e=>{if(e.target.files[0])loadFile(e.target.files[0]);});

['dragover','dragleave','drop'].forEach(ev=>{
  document.getElementById('upload-zone').addEventListener(ev, e=>{
    e.preventDefault();
    if(ev==='drop'){document.getElementById('upload-zone').classList.remove('drag');const f=e.dataTransfer.files[0];if(f&&f.type==='application/pdf')loadFile(f);}
    else if(ev==='dragover') document.getElementById('upload-zone').classList.add('drag');
    else document.getElementById('upload-zone').classList.remove('drag');
  });
  canvasArea.addEventListener(ev, e=>{
    e.preventDefault();
    if(ev==='drop'){canvasArea.classList.remove('drop-active');const f=e.dataTransfer.files[0];if(f&&f.type==='application/pdf')loadFile(f);}
    else if(ev==='dragover') canvasArea.classList.add('drop-active');
    else canvasArea.classList.remove('drop-active');
  });
});

async function loadFile(file) {
  document.getElementById('topbar-filename').textContent = file.name;
  annotations=[]; annId=0; selectedThumbPages.clear();
  const ab = await file.arrayBuffer();
  pdfBytes  = new Uint8Array(ab);
  pdfDoc    = await pdfjsLib.getDocument({data:pdfBytes.slice()}).promise;
  totalPages = pdfDoc.numPages;
  pageOrder  = Array.from({length:totalPages},(_,i)=>i+1);
  currentPage = 1;
  // Exit reading mode if active
  if(readingModeActive) {
    readingModeActive = false;
    document.getElementById('tb-read-btn').classList.remove('active');
    document.getElementById('reading-container').classList.remove('active');
    clearReadingPages();
  }
  emptyState.classList.add('hidden');
  pdfWrap.style.display = 'inline-block';
  zoomFit(); // Start in fit mode
  // Hide landing overlay
  hideLanding();
  // auto switch to edit
  switchPanel('edit');
  document.getElementById('rb-edit').classList.add('active');
  document.getElementById('rb-open').classList.remove('active');
  toast('Loaded: '+file.name+' ('+totalPages+' pages)');
}

async function renderPage(num) {
  if(!pdfDoc) return;
  const page = await pdfDoc.getPage(num);
  const dpr = window.devicePixelRatio || 1;
  const vp   = page.getViewport({scale});
  const render_vp = page.getViewport({scale: scale * dpr});
  pdfCanvas.width  = render_vp.width;
  pdfCanvas.height = render_vp.height;
  pdfCanvas.style.width = vp.width + 'px';
  pdfCanvas.style.height = vp.height + 'px';
  annLayer.style.width  = vp.width+'px';
  annLayer.style.height = vp.height+'px';
  await page.render({canvasContext:pdfCtx,viewport:render_vp}).promise;
  rebuildAnnotations();
}

function updatePageNav() {
  document.getElementById('page-info').textContent = currentPage+' / '+totalPages;
  document.getElementById('prev-btn').disabled = currentPage<=1;
  document.getElementById('next-btn').disabled = currentPage>=totalPages;
  document.getElementById('zoom-label').textContent = Math.round(scale*100)+'%';
}

function changePage(d) {
  const n=currentPage+d;
  if(n<1||n>totalPages) return;
  currentPage=n; clearTextEdits(); renderPage(currentPage); updatePageNav();
}

// ═══════════════════════════════════════════════
// ZOOM
// ═══════════════════════════════════════════════
function zoom(delta) {
  scale = Math.max(0.25, Math.min(4, scale+delta));
  renderPage(currentPage); updatePageNav();
}
function zoomFit() {
  const areaW = canvasArea.clientWidth - 64;
  const areaH = canvasArea.clientHeight - 64;
  if(!pdfDoc) return;
  pdfDoc.getPage(currentPage).then(page=>{
    const vp = page.getViewport({scale:1});
    scale = Math.min(areaW/vp.width, areaH/vp.height, 2);
    renderPage(currentPage); updatePageNav();
  });
}

// ═══════════════════════════════════════════════
// TOOLS
// ═══════════════════════════════════════════════
function setTool(t) {
  currentTool=t;
  document.querySelectorAll('.tool-btn').forEach(b=>b.classList.remove('active'));
  const tb = document.getElementById('tool-'+t);
  if(tb) tb.classList.add('active');
  // hide all sub-panels
  document.querySelectorAll('.sub-panel').forEach(p=>p.classList.remove('open'));
  const map={text:'opts-text',highlight:'opts-highlight',underline:'opts-underline',sig:'opts-sig'};
  if(map[t]) document.getElementById(map[t]).classList.add('open');
  const cur = t==='text'?'text':['highlight','underline'].includes(t)?'crosshair':t==='comment'?'cell':'default';
  pdfCanvas.style.cursor=cur; pdfWrap.style.cursor=cur;
}
setTool('select');

document.getElementById('font-color').addEventListener('input',function(){document.getElementById('font-color-hex').textContent=this.value;});

let hlCurColor='rgba(255,230,0,0.35)';
let ulCurColor='#f06060';
function setHlColor(dot){document.querySelectorAll('#opts-highlight .swatch').forEach(d=>d.classList.remove('active'));dot.classList.add('active');hlCurColor=dot.dataset.hl;}
function setUlColor(dot){document.querySelectorAll('#opts-underline .swatch').forEach(d=>d.classList.remove('active'));dot.classList.add('active');ulCurColor=dot.dataset.ul;}
function setUlColorCustom(inp){ulCurColor=inp.value;document.querySelectorAll('#opts-underline .swatch').forEach(d=>d.classList.remove('active'));}

// ═══════════════════════════════════════════════
// CANVAS INTERACTION
// ═══════════════════════════════════════════════
let hlDragEl=null;

pdfWrap.addEventListener('mousedown', e=>{
  if(e.target.closest('.annotation')||e.target.closest('.comment-box')) return;
  if(!pdfDoc) return;
  const rect=pdfCanvas.getBoundingClientRect();
  const x=e.clientX-rect.left, y=e.clientY-rect.top;

  if(currentTool==='highlight'||currentTool==='underline') {
    dragStart={x,y}; isDraggingRect=true;
    hlDragEl=document.createElement('div');
    hlDragEl.style.cssText=`position:absolute;left:${x}px;top:${y}px;width:0;height:0;pointer-events:none;z-index:5;`;
    if(currentTool==='highlight'){
      hlDragEl.style.background=hlCurColor;
      hlDragEl.style.borderRadius='2px';
    } else {
      hlDragEl.style.borderBottom=`2px solid ${ulCurColor}`;
    }
    annLayer.appendChild(hlDragEl);
    e.preventDefault();
  }
});

pdfWrap.addEventListener('mousemove', e=>{
  if(!isDraggingRect||!dragStart) return;
  const rect=pdfCanvas.getBoundingClientRect();
  const x=e.clientX-rect.left, y=e.clientY-rect.top;
  const w=x-dragStart.x, h=y-dragStart.y;
  if(hlDragEl){
    hlDragEl.style.left   = (w<0?x:dragStart.x)+'px';
    hlDragEl.style.top    = (h<0?y:dragStart.y)+'px';
    hlDragEl.style.width  = Math.abs(w)+'px';
    hlDragEl.style.height = currentTool==='underline'?Math.max(16,Math.abs(h))+'px':Math.abs(h)+'px';
  }
});

pdfWrap.addEventListener('mouseup', e=>{
  if(!isDraggingRect||!dragStart) {
    // click to place text or comment
    if(!pdfDoc||e.target.closest('.annotation')||e.target.closest('.comment-box')) return;
    const rect=pdfCanvas.getBoundingClientRect();
    const x=e.clientX-rect.left, y=e.clientY-rect.top;
    if(currentTool==='text') {
      const text=document.getElementById('text-input').value||'Text';
      const size=parseInt(document.getElementById('font-size').value)||18;
      const color=document.getElementById('font-color').value;
      const font=document.getElementById('font-family').value;
      addTextAnnotation(x,y,text,size,color,font);
      toast('Text placed');
    }
    if(currentTool==='comment') {
      addCommentAnnotation(x,y);
    }
    return;
  }
  isDraggingRect=false;
  const rect=pdfCanvas.getBoundingClientRect();
  const x2=e.clientX-rect.left, y2=e.clientY-rect.top;
  const fx=Math.min(dragStart.x,x2), fy=Math.min(dragStart.y,y2);
  const fw=Math.abs(x2-dragStart.x), fh=Math.abs(y2-dragStart.y);
  if(hlDragEl){hlDragEl.remove();hlDragEl=null;}
  dragStart=null;
  if(fw<4&&fh<4) return;
  if(currentTool==='highlight') addHighlightAnnotation(fx,fy,fw,fh,hlCurColor);
  if(currentTool==='underline') addUnderlineAnnotation(fx,fy,fw,ulCurColor);
});

// ═══════════════════════════════════════════════
// ANNOTATIONS
// ═══════════════════════════════════════════════
function addTextAnnotation(x,y,text,size,color,font) {
  const a={id:++annId,type:'text',page:currentPage,x,y,text,size,color,font};
  annotations.push(a); addTextEl(a);
}
function addHighlightAnnotation(x,y,w,h,color) {
  const a={id:++annId,type:'highlight',page:currentPage,x,y,w,h,color};
  annotations.push(a); addHighlightEl(a);
}
function addUnderlineAnnotation(x,y,w,color) {
  const a={id:++annId,type:'underline',page:currentPage,x,y,w,color};
  annotations.push(a); addUnderlineEl(a);
}
function addCommentAnnotation(x,y) {
  const a={id:++annId,type:'comment',page:currentPage,x,y,text:'Add comment…',w:170,h:74};
  annotations.push(a); addCommentEl(a);
}
function addSigAnnotation(x,y,dataUrl,w,h) {
  const a={id:++annId,type:'sig',page:currentPage,x,y,dataUrl,w,h};
  annotations.push(a); addSigEl(a);
}

function removeAnnotation(id) {
  annotations=annotations.filter(a=>a.id!==id);
  const el=document.getElementById('ann-'+id); if(el) el.remove();
}

function makeDelBtn(id) {
  const b=document.createElement('button');
  b.className='ann-delete';b.textContent='×';
  b.addEventListener('click',e=>{e.stopPropagation();removeAnnotation(id);});
  return b;
}

function addTextEl(a) {
  const el=document.createElement('div');
  el.className='annotation ann-text'; el.id='ann-'+a.id;
  const ss=a.size*scale;
  el.style.cssText=`left:${a.x}px;top:${a.y-ss}px;font-size:${ss}px;color:${a.color};font-family:'${a.font}',sans-serif;pointer-events:all`;
  el.textContent=a.text; el.appendChild(makeDelBtn(a.id));
  const rh=document.createElement('div'); rh.className='ann-resize-h'; rh.title='Drag to scale text';
  makeAnnotResize(rh,a.id,'text'); el.appendChild(rh);
  makeDraggable(el,a.id,'text'); annLayer.appendChild(el);
}
function addHighlightEl(a) {
  const el=document.createElement('div');
  el.className='annotation ann-highlight'; el.id='ann-'+a.id;
  el.style.cssText=`left:${a.x}px;top:${a.y}px;width:${a.w}px;height:${a.h}px;background:${a.color};pointer-events:all`;
  el.appendChild(makeDelBtn(a.id));
  const rh=document.createElement('div'); rh.className='ann-resize-h'; rh.title='Drag to resize';
  makeAnnotResize(rh,a.id,'rect'); el.appendChild(rh);
  makeDraggable(el,a.id,'rect'); annLayer.appendChild(el);
}
function addUnderlineEl(a) {
  const el=document.createElement('div');
  el.className='annotation ann-underline'; el.id='ann-'+a.id;
  el.style.cssText=`left:${a.x}px;top:${a.y}px;width:${a.w}px;height:18px;border-bottom-color:${a.color};pointer-events:all`;
  el.appendChild(makeDelBtn(a.id));
  const rh=document.createElement('div'); rh.className='ann-resize-h'; rh.title='Drag to resize width';
  makeAnnotResize(rh,a.id,'width'); el.appendChild(rh);
  makeDraggable(el,a.id,'rect'); annLayer.appendChild(el);
}
function addSigEl(a) {
  const el=document.createElement('div');
  el.className='annotation ann-sig'; el.id='ann-'+a.id;
  el.style.cssText=`left:${a.x}px;top:${a.y}px;pointer-events:all`;
  const img=document.createElement('img');
  img.src=a.dataUrl; img.draggable=false;
  img.style.cssText=`width:${a.w*scale}px;height:${a.h*scale}px;display:block`;
  img.id='sig-img-'+a.id;
  el.appendChild(img); el.appendChild(makeDelBtn(a.id));
  // resize handle
  const rh=document.createElement('div'); rh.className='ann-resize';
  makeSigResize(rh,a.id); el.appendChild(rh);
  makeDraggable(el,a.id,'sig'); annLayer.appendChild(el);
}
function addCommentEl(a) {
  if(!a.w) a.w=170; if(!a.h) a.h=74;
  const cb=document.createElement('div');
  cb.className='comment-box annotation'; cb.id='ann-'+a.id;
  cb.style.cssText=`left:${a.x}px;top:${a.y-60}px;width:${a.w}px;min-height:${a.h}px;pointer-events:all`;
  const ta=document.createElement('textarea');
  ta.rows=3; ta.value=a.text; ta.style.cssText='width:100%;resize:none;';
  ta.addEventListener('input',()=>{const ann=annotations.find(x=>x.id===a.id);if(ann)ann.text=ta.value;});
  ta.addEventListener('mousedown',e=>e.stopPropagation());
  const del=document.createElement('button'); del.className='cb-del'; del.textContent='×';
  del.addEventListener('click',e=>{e.stopPropagation();removeAnnotation(a.id);});
  const arrow=document.createElement('div'); arrow.className='cb-arrow';
  const rh=document.createElement('div'); rh.className='ann-resize-h'; rh.title='Drag to resize';
  makeAnnotResize(rh,a.id,'box');
  cb.appendChild(ta); cb.appendChild(del); cb.appendChild(arrow); cb.appendChild(rh);
  makeDraggable(cb,a.id,'comment'); annLayer.appendChild(cb);
}

function rebuildAnnotations() {
  document.querySelectorAll('.annotation').forEach(e=>e.remove());
  annotations.filter(a=>a.page===currentPage).forEach(a=>{
    if(a.type==='text')      addTextEl(a);
    else if(a.type==='highlight') addHighlightEl(a);
    else if(a.type==='underline') addUnderlineEl(a);
    else if(a.type==='sig')       addSigEl(a);
    else if(a.type==='comment')   addCommentEl(a);
  });
}

// ═══════════════════════════════════════════════
// DRAG / RESIZE
// ═══════════════════════════════════════════════
function makeDraggable(el,id,kind) {
  let ox,oy,sx,sy;
  el.addEventListener('pointerdown',e=>{
    if(e.target.classList.contains('ann-delete')||e.target.classList.contains('cb-del')||e.target.classList.contains('ann-resize')||e.target.classList.contains('ann-resize-h')) return;
    if(e.target.tagName==='TEXTAREA') return;
    e.preventDefault(); e.stopPropagation();
    el.setPointerCapture(e.pointerId);
    const r=el.getBoundingClientRect(), pr=pdfWrap.getBoundingClientRect();
    sx=r.left-pr.left; sy=r.top-pr.top; ox=e.clientX; oy=e.clientY; el.style.zIndex=100;
  });
  el.addEventListener('pointermove',e=>{
    if(!el.hasPointerCapture(e.pointerId)) return;
    const nx=sx+(e.clientX-ox), ny=sy+(e.clientY-oy);
    el.style.left=nx+'px'; el.style.top=ny+'px';
    const a=annotations.find(a=>a.id===id);
    if(a){
      a.x=nx;
      if(kind==='text') a.y=ny+a.size*scale;
      else a.y=ny;
    }
  });
  el.addEventListener('pointerup',()=>{el.style.zIndex='';});
}

function makeSigResize(handle,id) {
  let startW,startH,ox,oy;
  handle.addEventListener('pointerdown',e=>{
    e.preventDefault(); e.stopPropagation();
    handle.setPointerCapture(e.pointerId);
    const a=annotations.find(a=>a.id===id);
    startW=a.w*scale; startH=a.h*scale; ox=e.clientX; oy=e.clientY;
  });
  handle.addEventListener('pointermove',e=>{
    if(!handle.hasPointerCapture(e.pointerId)) return;
    const nw=Math.max(40,startW+(e.clientX-ox));
    const nh=Math.max(20,startH+(e.clientY-oy));
    const a=annotations.find(a=>a.id===id);
    if(!a) return;
    a.w=nw/scale; a.h=nh/scale;
    const img=document.getElementById('sig-img-'+id);
    if(img){img.style.width=nw+'px';img.style.height=nh+'px';}
    const el=document.getElementById('ann-'+id);
    if(el){const rh=el.querySelector('.ann-resize');if(rh)el.classList.add('resizing');}
  });
  handle.addEventListener('pointerup',()=>{
    const el=document.getElementById('ann-'+id);
    if(el) el.classList.remove('resizing');
  });
}

// Universal resize for text (font scale), rect (w+h), width-only, and box (comment)
function makeAnnotResize(handle, id, kind) {
  let startW, startH, startSize, ox, oy;
  handle.addEventListener('pointerdown', e=>{
    e.preventDefault(); e.stopPropagation();
    handle.setPointerCapture(e.pointerId);
    const a = annotations.find(a=>a.id===id); if(!a) return;
    ox = e.clientX; oy = e.clientY;
    if(kind==='text') startSize = a.size * scale;
    else { startW = a.w || 100; startH = a.h || 20; }
    const el = document.getElementById('ann-'+id);
    if(el) el.classList.add('resizing');
  });
  handle.addEventListener('pointermove', e=>{
    if(!handle.hasPointerCapture(e.pointerId)) return;
    const a = annotations.find(a=>a.id===id); if(!a) return;
    const el = document.getElementById('ann-'+id);
    const dx = e.clientX - ox, dy = e.clientY - oy;
    if(kind==='text') {
      // diagonal drag = scale font; right/down = bigger
      const delta = (dx + dy) * 0.35;
      const newPx = Math.max(6*scale, startSize + delta);
      a.size = newPx / scale;
      if(el){ el.style.fontSize = newPx + 'px'; el.style.top = (a.y - newPx) + 'px'; }
    } else if(kind==='rect') {
      a.w = Math.max(16, startW + dx);
      a.h = Math.max(8,  startH + dy);
      if(el){ el.style.width = a.w + 'px'; el.style.height = a.h + 'px'; }
    } else if(kind==='width') {
      a.w = Math.max(16, startW + dx);
      if(el) el.style.width = a.w + 'px';
    } else if(kind==='box') {
      a.w = Math.max(100, startW + dx);
      a.h = Math.max(50,  startH + dy);
      if(el){ el.style.width = a.w + 'px'; el.style.minHeight = a.h + 'px'; }
    }
  });
  handle.addEventListener('pointerup', ()=>{
    const el = document.getElementById('ann-'+id);
    if(el) el.classList.remove('resizing');
  });
}
// ═══════════════════════════════════════════════
const sigCanvas=document.getElementById('sig-canvas');
const sigCtx=sigCanvas.getContext('2d');

function setupSigCanvas(){
  sigCtx.clearRect(0,0,sigCanvas.width,sigCanvas.height);
  sigCtx.strokeStyle=sigColor; sigCtx.lineWidth=sigBrushSize;
  sigCtx.lineCap='round'; sigCtx.lineJoin='round'; sigHasContent=false;
}
setupSigCanvas();

function setSigColor(dot){sigColor=dot.dataset.color;document.querySelectorAll('.color-dot').forEach(d=>d.classList.remove('active'));dot.classList.add('active');sigCtx.strokeStyle=sigColor;}
function setSigColorCustom(inp){sigColor=inp.value;document.querySelectorAll('.color-dot').forEach(d=>d.classList.remove('active'));sigCtx.strokeStyle=sigColor;}
function setSigBrush(btn){sigBrushSize=parseInt(btn.dataset.size);document.querySelectorAll('.brush-btn').forEach(b=>b.classList.remove('active'));btn.classList.add('active');sigCtx.lineWidth=sigBrushSize;}

function getSigPos(e){const r=sigCanvas.getBoundingClientRect();return{x:(e.clientX-r.left)*(sigCanvas.width/r.width),y:(e.clientY-r.top)*(sigCanvas.height/r.height)};}
sigCanvas.addEventListener('pointerdown',e=>{e.preventDefault();sigCanvas.setPointerCapture(e.pointerId);sigDrawing=true;sigHasContent=true;const p=getSigPos(e);sigCtx.beginPath();sigCtx.moveTo(p.x,p.y);});
sigCanvas.addEventListener('pointermove',e=>{if(!sigDrawing)return;const p=getSigPos(e);sigCtx.lineTo(p.x,p.y);sigCtx.stroke();});
sigCanvas.addEventListener('pointerup',()=>{sigDrawing=false;sigCtx.beginPath();});

function clearSig(){setupSigCanvas();}
function applySigDraw(){
  if(!sigHasContent){toast('Draw your signature first');return;}
  if(!pdfDoc){toast('Open a PDF first');return;}
  const cx = (pdfCanvas.offsetWidth || parseFloat(pdfCanvas.style.width))/2 - 114;
  const cy = (pdfCanvas.offsetHeight || parseFloat(pdfCanvas.style.height))/2 - 50;
  addSigAnnotation(cx,cy,sigCanvas.toDataURL('image/png'),228,100);
  toast('Signature placed — drag to reposition');
  setTool('select');
}

function handleSigImgDrop(e){e.preventDefault();document.getElementById('sig-upload-zone').classList.remove('drag');const f=e.dataTransfer.files[0];if(f&&f.type.startsWith('image/'))loadSigImg(f);}
function handleSigImgFile(f){if(f)loadSigImg(f);}
function loadSigImg(file){
  const r=new FileReader();
  r.onload=ev=>{
    sigImgDataUrl=ev.target.result;
    document.getElementById('sig-img-thumb').src=sigImgDataUrl;
    document.getElementById('sig-img-preview').style.display='block';
    document.getElementById('sig-img-place').style.display='block';
    document.getElementById('sig-upload-zone').style.display='none';
  };
  r.readAsDataURL(file);
}
function clearSigImg(){
  sigImgDataUrl=null;
  document.getElementById('sig-img-thumb').src='';
  document.getElementById('sig-img-preview').style.display='none';
  document.getElementById('sig-img-place').style.display='none';
  document.getElementById('sig-upload-zone').style.display='';
  document.getElementById('sig-img-input').value='';
}
function applySigImage(){
  if(!sigImgDataUrl){toast('Upload an image first');return;}
  if(!pdfDoc){toast('Open a PDF first');return;}
  const tmp=new Image();
  tmp.onload=()=>{
    const maxW=228,maxH=100,ratio=Math.min(maxW/tmp.naturalWidth,maxH/tmp.naturalHeight,1);
    const w=Math.round(tmp.naturalWidth*ratio),h=Math.round(tmp.naturalHeight*ratio);
    const cx = (pdfCanvas.offsetWidth || parseFloat(pdfCanvas.style.width))/2 - w/2;
    const cy = (pdfCanvas.offsetHeight || parseFloat(pdfCanvas.style.height))/2 - h/2;
    addSigAnnotation(cx,cy,sigImgDataUrl,w,h);
    toast('Signature placed');
    setTool('select');
  };
  tmp.src=sigImgDataUrl;
}
function switchSigTab(tab){
  document.querySelectorAll('.tab-btn').forEach(t=>t.classList.remove('active'));
  document.querySelectorAll('.tab-pane').forEach(p=>p.classList.remove('active'));
  document.getElementById('tab-'+tab).classList.add('active');
  document.getElementById('pane-'+tab).classList.add('active');
}

// ═══════════════════════════════════════════════
// PAGE MANAGER
// ═══════════════════════════════════════════════
async function buildPageThumbs() {
  if(!pdfDoc) return;
  const container=document.getElementById('page-thumbs');
  container.innerHTML='';
  selectedThumbPages.clear();

  for(let i=0;i<pageOrder.length;i++){
    const pageNum=pageOrder[i];
    const item=document.createElement('div');
    item.className='thumb-item'; item.dataset.idx=i; item.dataset.page=pageNum;

    // render tiny thumbnail
    const page=await pdfDoc.getPage(pageNum);
    const vp=page.getViewport({scale:0.2});
    const tc=document.createElement('canvas'); tc.className='thumb-canvas';
    tc.width=vp.width; tc.height=vp.height;
    await page.render({canvasContext:tc.getContext('2d'),viewport:vp}).promise;
    item.appendChild(tc);

    const label=document.createElement('div'); label.className='thumb-label'; label.textContent='Page '+pageNum;
    item.appendChild(label);

    const del=document.createElement('button'); del.className='thumb-del'; del.textContent='×';
    del.addEventListener('click',e=>{e.stopPropagation();deleteThumbPage(i);});
    item.appendChild(del);

    // select toggle
    item.addEventListener('click',()=>{
      item.classList.toggle('selected');
      if(item.classList.contains('selected')) selectedThumbPages.add(i);
      else selectedThumbPages.delete(i);
    });

    // drag-to-reorder
    item.draggable=true;
    item.addEventListener('dragstart',e=>{e.dataTransfer.setData('text/plain',i);item.style.opacity='.4';});
    item.addEventListener('dragend',()=>{item.style.opacity='';container.querySelectorAll('.thumb-item').forEach(t=>t.classList.remove('drag-over'));});
    item.addEventListener('dragover',e=>{e.preventDefault();item.classList.add('drag-over');});
    item.addEventListener('dragleave',()=>item.classList.remove('drag-over'));
    item.addEventListener('drop',e=>{
      e.preventDefault(); item.classList.remove('drag-over');
      const fromIdx=parseInt(e.dataTransfer.getData('text/plain'));
      const toIdx=i;
      if(fromIdx===toIdx) return;
      const moved=pageOrder.splice(fromIdx,1)[0];
      pageOrder.splice(toIdx,0,moved);
      buildPageThumbs();
    });

    container.appendChild(item);
  }
}

function deleteThumbPage(idx) {
  if(pageOrder.length<=1){toast('Cannot delete the only page');return;}
  pageOrder.splice(idx,1);
  buildPageThumbs();
  toast('Page removed from order');
}

function deleteSelectedPages() {
  if(selectedThumbPages.size===0){toast('Click pages to select them first');return;}
  if(pageOrder.length-selectedThumbPages.size<1){toast('Cannot delete all pages');return;}
  const indices=Array.from(selectedThumbPages).sort((a,b)=>b-a);
  indices.forEach(i=>pageOrder.splice(i,1));
  selectedThumbPages.clear();
  buildPageThumbs();
  toast(indices.length+' page(s) removed');
}

async function applyPageOrder() {
  if(!pdfBytes){toast('No PDF loaded');return;}
  toast('Reordering pages…');
  try {
    const src=await PDFLib.PDFDocument.load(pdfBytes.slice());
    const out=await PDFLib.PDFDocument.create();
    const indices=pageOrder.map(p=>p-1);
    const copied=await out.copyPages(src,indices);
    copied.forEach(p=>out.addPage(p));
    const bytes=await out.save();
    // reload with new order
    pdfBytes=new Uint8Array(bytes);
    pdfDoc=await pdfjsLib.getDocument({data:pdfBytes.slice()}).promise;
    totalPages=pdfDoc.numPages;
    pageOrder=Array.from({length:totalPages},(_,i)=>i+1);
    currentPage=1; annotations=[];
    renderPage(1); updatePageNav(); buildPageThumbs();
    toast('Pages reordered ✓');
  } catch(err){toast('Error: '+err.message);}
}

// ═══════════════════════════════════════════════
// MERGE PDFs
// ═══════════════════════════════════════════════
async function addMergeFiles(files) {
  for(const f of files){
    if(f.type!=='application/pdf') continue;
    const ab=await f.arrayBuffer();
    const bytes=new Uint8Array(ab);
    const doc=await pdfjsLib.getDocument({data:bytes.slice()}).promise;
    mergeFiles.push({name:f.name,bytes,pages:doc.numPages});
  }
  renderMergeList();
  document.getElementById('merge-input').value='';
}

function renderMergeList(){
  const list=document.getElementById('merge-list');
  list.innerHTML='';
  mergeFiles.forEach((f,i)=>{
    const item=document.createElement('div'); item.className='merge-item';
    const name=document.createElement('div'); name.className='merge-item-name'; name.textContent=f.name;
    const pages=document.createElement('div'); pages.className='merge-item-pages'; pages.textContent=f.pages+' pg';
    const del=document.createElement('button'); del.className='merge-item-del'; del.textContent='×';
    del.onclick=()=>{mergeFiles.splice(i,1);renderMergeList();};
    item.appendChild(name); item.appendChild(pages); item.appendChild(del);
    list.appendChild(item);
  });
}

async function mergePDFs(){
  if(mergeFiles.length<2){toast('Add at least 2 PDFs to merge');return;}
  toast('Merging…');
  try {
    const out=await PDFLib.PDFDocument.create();
    for(const mf of mergeFiles){
      const src=await PDFLib.PDFDocument.load(mf.bytes.slice());
      const pages=await out.copyPages(src,src.getPageIndices());
      pages.forEach(p=>out.addPage(p));
    }
    const bytes=await out.save();
    triggerDownload(bytes,'merged.pdf');
    toast('Merged PDF downloaded ✓');
  } catch(err){toast('Error: '+err.message);}
}

// ═══════════════════════════════════════════════
// SPLIT PDF
// ═══════════════════════════════════════════════
function setSplitMode(mode){
  splitMode=mode;
  document.querySelectorAll('#panel-split .tool-btn').forEach(b=>b.classList.remove('active'));
  document.getElementById('split-'+mode).classList.add('active');
  document.getElementById('split-range-opts').classList.toggle('open', mode==='range');
}
setSplitMode('every');
document.getElementById('split-range-opts').classList.remove('open'); // hidden by default initially

async function splitPDF(){
  if(!pdfBytes){toast('Open a PDF first');return;}
  toast('Splitting…');
  try {
    const src=await PDFLib.PDFDocument.load(pdfBytes.slice());
    if(splitMode==='every'){
      // create a zip-like: download each page individually
      for(let i=0;i<src.getPageCount();i++){
        const out=await PDFLib.PDFDocument.create();
        const [p]=await out.copyPages(src,[i]);
        out.addPage(p);
        const bytes=await out.save();
        triggerDownload(bytes,'page-'+(i+1)+'.pdf');
        await new Promise(r=>setTimeout(r,200));
      }
      toast('Split: '+src.getPageCount()+' files downloaded');
    } else {
      const from=parseInt(document.getElementById('split-from').value)-1;
      const to  =parseInt(document.getElementById('split-to').value)-1;
      if(from<0||to>=src.getPageCount()||from>to){toast('Invalid page range');return;}
      const out=await PDFLib.PDFDocument.create();
      const indices=[];
      for(let i=from;i<=to;i++) indices.push(i);
      const pages=await out.copyPages(src,indices);
      pages.forEach(p=>out.addPage(p));
      const bytes=await out.save();
      triggerDownload(bytes,'split-p'+(from+1)+'-p'+(to+1)+'.pdf');
      toast('Split PDF downloaded ✓');
    }
  } catch(err){toast('Error: '+err.message);}
}

// ═══════════════════════════════════════════════
// DOWNLOAD WITH ANNOTATIONS BAKED IN
// ═══════════════════════════════════════════════
async function downloadPDF(){
  if(!pdfBytes){toast('No PDF loaded');return;}
  if(annotations.length===0){triggerDownload(pdfBytes,'edited.pdf');return;}
  toast('Generating PDF…');
  try {
    const doc=await PDFLib.PDFDocument.load(pdfBytes.slice());
    const pages=doc.getPages();
    const fontCache={};

    async function getFont(name){
      if(fontCache[name]) return fontCache[name];
      const map={
        'Helvetica':PDFLib.StandardFonts.Helvetica,'Arial':PDFLib.StandardFonts.Helvetica,
        'Verdana':PDFLib.StandardFonts.Helvetica,'Trebuchet MS':PDFLib.StandardFonts.Helvetica,
        'Gill Sans':PDFLib.StandardFonts.Helvetica,'Tahoma':PDFLib.StandardFonts.Helvetica,
        'Times New Roman':PDFLib.StandardFonts.TimesRoman,'Georgia':PDFLib.StandardFonts.TimesRoman,
        'Garamond':PDFLib.StandardFonts.TimesRoman,'Palatino':PDFLib.StandardFonts.TimesRoman,'Didot':PDFLib.StandardFonts.TimesRoman,
        'Courier New':PDFLib.StandardFonts.Courier,'DM Mono':PDFLib.StandardFonts.Courier,'Consolas':PDFLib.StandardFonts.Courier,
        'Dancing Script':PDFLib.StandardFonts.TimesRomanItalic,'Great Vibes':PDFLib.StandardFonts.TimesRomanItalic,
        'Satisfy':PDFLib.StandardFonts.TimesRomanItalic,'Playfair Display':PDFLib.StandardFonts.TimesRomanItalic,
        'Pacifico':PDFLib.StandardFonts.TimesRomanBoldItalic,'Lobster':PDFLib.StandardFonts.TimesRomanBoldItalic,
        'Caveat':PDFLib.StandardFonts.HelveticaOblique,'Kalam':PDFLib.StandardFonts.HelveticaOblique,
        'Patrick Hand':PDFLib.StandardFonts.Helvetica,'Permanent Marker':PDFLib.StandardFonts.HelveticaBold,
      };
      const f=await doc.embedFont(map[name]||PDFLib.StandardFonts.Helvetica);
      fontCache[name]=f; return f;
    }

    function hexToRgb(hex){
      const h=hex.replace('#','');
      return{r:parseInt(h.slice(0,2),16)/255,g:parseInt(h.slice(2,4),16)/255,b:parseInt(h.slice(4,6),16)/255};
    }
    function parseRgba(s){
      const m=s.match(/[\d.]+/g);
      if(!m||m.length<3) return{r:1,g:1,b:0,a:.35};
      return{r:parseFloat(m[0])/255,g:parseFloat(m[1])/255,b:parseFloat(m[2])/255,a:m[3]?parseFloat(m[3]):1};
    }

    for(const ann of annotations){
      const pg=pages[ann.page-1]; if(!pg) continue;
      const{width:pw,height:ph}=pg.getSize();
      const cw=pdfCanvas.width,ch=pdfCanvas.height;

      if(ann.type==='text'){
        const px=(ann.x/cw)*pw, py=ph-(ann.y/ch)*ph;
        const font=await getFont(ann.font);
        const{r,g,b}=hexToRgb(ann.color);
        pg.drawText(ann.text,{x:px,y:py,size:ann.size,font,color:PDFLib.rgb(r,g,b)});
      }
      if(ann.type==='highlight'){
        const px=(ann.x/cw)*pw, py=ph-((ann.y+ann.h)/ch)*ph;
        const pw2=(ann.w/cw)*pw, ph2=(ann.h/ch)*ph;
        const c=parseRgba(ann.color);
        pg.drawRectangle({x:px,y:py,width:pw2,height:ph2,color:PDFLib.rgb(c.r,c.g,c.b),opacity:c.a});
      }
      if(ann.type==='underline'){
        const px=(ann.x/cw)*pw, py=ph-((ann.y+18)/ch)*ph;
        const pw2=(ann.w/cw)*pw;
        const{r,g,b}=hexToRgb(ann.color);
        pg.drawLine({start:{x:px,y:py},end:{x:px+pw2,y:py},thickness:1.5,color:PDFLib.rgb(r,g,b)});
      }
      if(ann.type==='sig'){
        const px=(ann.x/cw)*pw, py=ph-((ann.y+ann.h*scale)/ch)*ph;
        const sw=(ann.w/cw)*pw, sh=(ann.h/ch)*ph;
        const b64=ann.dataUrl.split(',')[1];
        const raw=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
        const emb=ann.dataUrl.startsWith('data:image/png')?await doc.embedPng(raw):await doc.embedJpg(raw);
        pg.drawImage(emb,{x:px,y:py,width:sw,height:sh});
      }
      if(ann.type==='comment'){
        // draw a small callout box
        const px=(ann.x/cw)*pw, py=ph-((ann.y)/ch)*ph;
        const font=await getFont('Helvetica');
        pg.drawRectangle({x:px,y:py-40,width:120,height:38,color:PDFLib.rgb(1,0.97,0.8),borderColor:PDFLib.rgb(0.9,0.7,0),borderWidth:1});
        const txt=(ann.text||'').slice(0,60);
        pg.drawText(txt,{x:px+4,y:py-16,size:8,font,color:PDFLib.rgb(0.2,0.2,0.2),maxWidth:112});
      }
    }
    const out=await doc.save();
    triggerDownload(out,'edited.pdf');
    toast('PDF downloaded ✓');
  } catch(err){console.error(err);toast('Error: '+err.message);}
}

function triggerDownload(bytes,name){
  const blob=new Blob([bytes],{type:'application/pdf'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download=name;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
}

// ═══════════════════════════════════════════════
// MODAL
// ═══════════════════════════════════════════════
function openModal(title,body,cb,showInput=false){
  document.getElementById('modal-title').textContent=title;
  document.getElementById('modal-body').textContent=body;
  document.getElementById('modal-input').style.display=showInput?'block':'none';
  if(showInput) document.getElementById('modal-input').value='';
  document.getElementById('modal-overlay').classList.add('open');
  modalCb=cb;
}
function closeModal(){document.getElementById('modal-overlay').classList.remove('open');modalCb=null;}
function modalOk(){if(modalCb){modalCb(document.getElementById('modal-input').value);}closeModal();}

// ═══════════════════════════════════════════════
// TOAST
// ═══════════════════════════════════════════════
let toastTimer;
function toast(msg){
  const el=document.getElementById('toast');
  el.textContent=msg;el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>el.classList.remove('show'),2800);
}

// ═══════════════════════════════════════════════
// KEYBOARD SHORTCUTS
// ═══════════════════════════════════════════════
document.addEventListener('keydown',e=>{
  if(e.target.tagName==='INPUT'||e.target.tagName==='TEXTAREA') return;
  if(e.key==='ArrowRight'||e.key==='ArrowDown') changePage(1);
  if(e.key==='ArrowLeft'||e.key==='ArrowUp')   changePage(-1);
  if(e.key==='='||e.key==='+') zoom(0.25);
  if(e.key==='-') zoom(-0.25);
  if(e.key==='0') zoomFit();
  if(e.key==='t'||e.key==='T') setTool('text');
  if(e.key==='h'||e.key==='H') setTool('highlight');
  if(e.key==='u'||e.key==='U') setTool('underline');
  if(e.key==='s'||e.key==='S') setTool('sig');
  if(e.key==='Escape')          setTool('select');
});

// ═══════════════════════════════════════════════
// BATCH SECTION TOGGLE
// ═══════════════════════════════════════════════
function toggleBatchSec(head) {
  const body = head.nextElementSibling;
  const arrow = head.querySelector('.batch-sec-arrow');
  const open = body.classList.toggle('open');
  arrow.classList.toggle('open', open);
}

// ═══════════════════════════════════════════════
// EDIT EXISTING TEXT (Text Layer)
// ═══════════════════════════════════════════════
let teItems = [];       // {el, origText, newText, x, y, w, h, fontSize, fontFamily, color, changed}
let teActiveEl = null;
let img2pdfFiles = [];

const teLayer = document.getElementById('text-edit-layer');
const teToolbar = document.getElementById('te-toolbar');

async function extractTextForEditing() {
  if (!pdfDoc) { toast('Open a PDF first'); return; }
  clearTextEdits();
  toast('Extracting text layer…');
  const page = await pdfDoc.getPage(currentPage);
  const vp = page.getViewport({ scale });
  const textContent = await page.getTextContent();

  teItems = [];
  textContent.items.forEach(item => {
    if (!item.str || !item.str.trim()) return;
    // Transform: PDF coordinate transform matrix
    const tx = pdfjsLib.Util.transform(vp.transform, item.transform);
    const x = tx[4];
    const y = tx[5];
    const fontSize = Math.sqrt(tx[0] * tx[0] + tx[1] * tx[1]);
    const w = item.width * scale;
    const h = fontSize * 1.3;

    const el = document.createElement('div');
    el.className = 'te-item';
    el.style.cssText = `left:${x}px;top:${y - fontSize}px;width:${Math.max(w,20)}px;height:${h}px;font-size:${fontSize}px;font-family:'${item.fontName||'Helvetica'}',sans-serif`;
    el.textContent = item.str;
    el.setAttribute('contenteditable', 'false');
    el.dataset.origText = item.str;
    el.dataset.idx = teItems.length;

    el.addEventListener('click', e => { e.stopPropagation(); startTeEdit(el, teItems[parseInt(el.dataset.idx)]); });

    teLayer.style.width = vp.width + 'px';
    teLayer.style.height = vp.height + 'px';
    teLayer.style.pointerEvents = 'all';
    teLayer.appendChild(el);

    teItems.push({ el, origText: item.str, newText: item.str, x, y: y - fontSize, w: Math.max(w,20), h, fontSize, fontFamily: item.fontName || 'Helvetica', color: '#000000', changed: false });
  });

  document.getElementById('te-status-box').style.display = 'block';
  document.getElementById('te-status').textContent = `Found ${teItems.length} text items. Click any to edit.`;
  toast(`${teItems.length} text items extracted ✓`);
}

function startTeEdit(el, item) {
  if (teActiveEl) confirmTeEdit();
  teActiveEl = el;
  el.classList.add('editing');
  el.setAttribute('contenteditable', 'true');
  el.focus();
  // Select all text
  const range = document.createRange();
  range.selectNodeContents(el);
  window.getSelection().removeAllRanges();
  window.getSelection().addRange(range);

  // Set toolbar values
  document.getElementById('te-size').value = Math.round(item.fontSize / scale) || 12;
  document.getElementById('te-color').value = item.color;

  // Position toolbar above the element
  const elRect = el.getBoundingClientRect();
  const wrapRect = pdfWrap.getBoundingClientRect();
  teToolbar.style.left = Math.min(elRect.left - wrapRect.left, pdfCanvas.width - 320) + 'px';
  teToolbar.style.top  = (elRect.top - wrapRect.top - 44) + 'px';
  teToolbar.classList.add('visible');
  teToolbar.style.position = 'absolute';
  pdfWrap.style.position = 'relative';
  pdfWrap.appendChild(teToolbar);
}

function applyTeStyle() {
  if (!teActiveEl) return;
  const fs = parseFloat(document.getElementById('te-size').value) * scale;
  const color = document.getElementById('te-color').value;
  const font = document.getElementById('te-font').value;
  teActiveEl.style.fontSize = fs + 'px';
  teActiveEl.style.color = color;
  teActiveEl.style.fontFamily = `'${font}',sans-serif`;
}

function confirmTeEdit() {
  if (!teActiveEl) return;
  const idx = parseInt(teActiveEl.dataset.idx);
  const item = teItems[idx];
  item.newText = teActiveEl.textContent;
  item.fontSize = parseFloat(document.getElementById('te-size').value) * scale;
  item.color = document.getElementById('te-color').value;
  item.fontFamily = document.getElementById('te-font').value;
  item.changed = item.newText !== item.origText || item.color !== '#000000';
  teActiveEl.setAttribute('contenteditable', 'false');
  teActiveEl.classList.remove('editing');
  if (item.changed) {
    teActiveEl.style.border = '1px dashed rgba(200,240,96,.8)';
    teActiveEl.style.background = 'rgba(200,240,96,.06)';
  }
  teActiveEl = null;
  teToolbar.classList.remove('visible');
  const changed = teItems.filter(i => i.changed).length;
  document.getElementById('te-status').textContent = `${teItems.length} items · ${changed} edited. Click "Apply Changes" to save.`;
}

function cancelTeEdit() {
  if (!teActiveEl) return;
  const idx = parseInt(teActiveEl.dataset.idx);
  teActiveEl.textContent = teItems[idx].origText;
  teActiveEl.setAttribute('contenteditable', 'false');
  teActiveEl.classList.remove('editing');
  teActiveEl = null;
  teToolbar.classList.remove('visible');
}

async function applyTextEdits() {
  if (!pdfBytes) { toast('No PDF loaded'); return; }
  const changed = teItems.filter(i => i.changed);
  if (changed.length === 0) { toast('No edits to apply'); return; }
  toast('Applying text edits…');
  try {
    const doc = await PDFLib.PDFDocument.load(pdfBytes.slice());
    const page = doc.getPages()[currentPage - 1];
    const { width: pw, height: ph } = page.getSize();
    const cw = pdfCanvas.width, ch = pdfCanvas.height;

    const fontCache = {};
    async function getFont(name) {
      if (fontCache[name]) return fontCache[name];
      const map = {
        'Helvetica': PDFLib.StandardFonts.Helvetica, 'Arial': PDFLib.StandardFonts.Helvetica,
        'Verdana': PDFLib.StandardFonts.Helvetica, 'Times New Roman': PDFLib.StandardFonts.TimesRoman,
        'Georgia': PDFLib.StandardFonts.TimesRoman, 'Courier New': PDFLib.StandardFonts.Courier,
      };
      const f = await doc.embedFont(map[name] || PDFLib.StandardFonts.Helvetica);
      fontCache[name] = f; return f;
    }
    function hexToRgb(hex) {
      const h = hex.replace('#', '');
      return { r: parseInt(h.slice(0,2),16)/255, g: parseInt(h.slice(2,4),16)/255, b: parseInt(h.slice(4,6),16)/255 };
    }

    for (const item of changed) {
      const px = (item.x / cw) * pw;
      const py = ph - ((item.y + item.fontSize) / ch) * ph;
      const fs = (item.fontSize / ch) * ph;
      // Cover original text with background rect
      page.drawRectangle({ x: px - 1, y: py - 2, width: (item.w / cw) * pw + 2, height: fs * 1.4, color: PDFLib.rgb(1, 1, 1), opacity: 1 });
      // Draw new text
      const font = await getFont(item.fontFamily);
      const { r, g, b } = hexToRgb(item.color);
      page.drawText(item.newText, { x: px, y: py, size: Math.max(fs, 4), font, color: PDFLib.rgb(r, g, b) });
    }

    const out = await doc.save();
    triggerDownload(out, 'text-edited.pdf');
    toast(`${changed.length} text edit(s) applied & downloaded ✓`);
  } catch(err) { console.error(err); toast('Error: ' + err.message); }
}

function clearTextEdits() {
  teItems = [];
  teActiveEl = null;
  teLayer.innerHTML = '';
  teLayer.style.pointerEvents = 'none';
  teToolbar.classList.remove('visible');
  document.getElementById('te-status-box').style.display = 'none';
}

// ═══════════════════════════════════════════════
// CONVERT: PDF → IMAGES
// ═══════════════════════════════════════════════
async function exportPDFAsImages() {
  if (!pdfDoc) { toast('Open a PDF first'); return; }
  const fmt = document.getElementById('img-export-fmt').value;
  const sc  = parseFloat(document.getElementById('img-export-scale').value);
  const scope = document.getElementById('img-export-pages').value;
  const ext  = fmt === 'image/jpeg' ? 'jpg' : fmt === 'image/webp' ? 'webp' : 'png';

  const pages = scope === 'all' ? Array.from({length: totalPages}, (_,i) => i+1) : [currentPage];
  const prog = document.getElementById('conv-img-progress');
  const fill = document.getElementById('conv-img-fill');
  prog.style.display = 'block';
  toast(`Exporting ${pages.length} page(s) as ${ext.toUpperCase()}…`);

  const tmpCanvas = document.createElement('canvas');
  const tmpCtx = tmpCanvas.getContext('2d');

  for (let i = 0; i < pages.length; i++) {
    const pg = await pdfDoc.getPage(pages[i]);
    const vp = pg.getViewport({ scale: sc });
    tmpCanvas.width = vp.width; tmpCanvas.height = vp.height;
    await pg.render({ canvasContext: tmpCtx, viewport: vp }).promise;
    const quality = fmt === 'image/jpeg' ? 0.9 : undefined;
    const blob = await new Promise(res => tmpCanvas.toBlob(res, fmt, quality));
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `page-${pages[i]}.${ext}`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    fill.style.width = ((i + 1) / pages.length * 100) + '%';
    await new Promise(r => setTimeout(r, 100));
  }
  setTimeout(() => { prog.style.display = 'none'; fill.style.width = '0%'; }, 1500);
  toast(`${pages.length} image(s) exported ✓`);
}

// ═══════════════════════════════════════════════
// CONVERT: IMAGES → PDF
// ═══════════════════════════════════════════════
function handleImg2PDFDrop(e) {
  e.preventDefault();
  document.getElementById('img2pdf-zone').classList.remove('drag');
  handleImg2PDFFiles(e.dataTransfer.files);
}
function handleImg2PDFFiles(files) {
  img2pdfFiles = [...img2pdfFiles, ...Array.from(files).filter(f => f.type.startsWith('image/'))];
  const list = document.getElementById('img2pdf-list');
  if (img2pdfFiles.length > 0) {
    list.style.display = 'block';
    list.innerHTML = img2pdfFiles.map((f,i) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:2px 0"><span>📷 ${f.name}</span><span style="color:var(--muted)">${(f.size/1024).toFixed(1)}KB</span></div>`).join('') +
      `<button class="btn" style="margin-top:4px;font-size:10px" onclick="img2pdfFiles=[];document.getElementById('img2pdf-list').style.display='none'">Clear all</button>`;
  }
}

async function convertImagesToPDF() {
  if (img2pdfFiles.length === 0) { toast('Add images first'); return; }
  toast('Converting images to PDF…');
  try {
    const doc = await PDFLib.PDFDocument.create();
    const layout = document.getElementById('img2pdf-layout').value;
    for (const file of img2pdfFiles) {
      const ab = await file.arrayBuffer();
      const u8 = new Uint8Array(ab);
      let img;
      if (file.type === 'image/jpeg') img = await doc.embedJpg(u8);
      else {
        // convert to PNG via canvas
        const blob = new Blob([u8], { type: file.type });
        const burl = URL.createObjectURL(blob);
        const image = new Image();
        await new Promise(res => { image.onload = res; image.src = burl; });
        const cv = document.createElement('canvas'); cv.width = image.naturalWidth; cv.height = image.naturalHeight;
        cv.getContext('2d').drawImage(image, 0, 0);
        const pngBlob = await new Promise(res => cv.toBlob(res, 'image/png'));
        const pngAb = await pngBlob.arrayBuffer();
        img = await doc.embedPng(new Uint8Array(pngAb));
        URL.revokeObjectURL(burl);
      }
      const iw = img.width, ih = img.height;
      let pw, ph, ix = 0, iy = 0, iw2, ih2;
      if (layout === 'original') { pw = iw; ph = ih; iw2 = iw; ih2 = ih; }
      else if (layout === 'fill')  { pw = 595; ph = 842; iw2 = pw; ih2 = ph; }
      else { // fit
        pw = 595; ph = 842;
        const ratio = Math.min(pw/iw, ph/ih);
        iw2 = iw * ratio; ih2 = ih * ratio;
        ix = (pw - iw2) / 2; iy = (ph - ih2) / 2;
      }
      const page = doc.addPage([pw, ph]);
      page.drawImage(img, { x: ix, y: iy, width: iw2, height: ih2 });
    }
    const out = await doc.save();
    triggerDownload(out, 'images-converted.pdf');
    toast(`${img2pdfFiles.length} image(s) → PDF downloaded ✓`);
  } catch(err) { console.error(err); toast('Error: ' + err.message); }
}

// ═══════════════════════════════════════════════
// CONVERT: PDF → TEXT
// ═══════════════════════════════════════════════
async function extractTextToFile() {
  if (!pdfDoc) { toast('Open a PDF first'); return; }
  const scope = document.getElementById('text-extract-scope').value;
  const pages = scope === 'all' ? Array.from({length:totalPages},(_,i)=>i+1) : [currentPage];
  let output = '';
  for (const pn of pages) {
    const pg = await pdfDoc.getPage(pn);
    const tc = await pg.getTextContent();
    output += `\n--- Page ${pn} ---\n`;
    output += tc.items.map(i => i.str).join(' ');
    output += '\n';
  }
  const blob = new Blob([output], { type: 'text/plain' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = 'extracted-text.txt'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  toast('Text extracted & downloaded ✓');
}

// ═══════════════════════════════════════════════
// COMPRESS PDF
// ═══════════════════════════════════════════════
function updateQualityLabel(inp) {
  const v = parseFloat(inp.value);
  const lbl = v < 0.4 ? 'Low' : v < 0.7 ? 'Medium' : 'High';
  document.getElementById('compress-quality-label').textContent = lbl;
}
function setQualityPreset(level) {
  const map = { low: 0.25, medium: 0.55, high: 0.85 };
  const inp = document.getElementById('compress-quality');
  inp.value = map[level]; updateQualityLabel(inp);
}

async function compressPDF() {
  if (!pdfDoc) { toast('Open a PDF first'); return; }
  const quality = parseFloat(document.getElementById('compress-quality').value);
  const prog = document.getElementById('compress-progress');
  const fill = document.getElementById('compress-fill');
  const info = document.getElementById('compress-size-info');
  prog.style.display = 'block';
  info.textContent = 'Processing…';
  toast('Compressing PDF…');

  try {
    const outDoc = await PDFLib.PDFDocument.create();
    const tmpCanvas = document.createElement('canvas');
    const tmpCtx = tmpCanvas.getContext('2d');
    const renderScale = quality < 0.4 ? 1.0 : quality < 0.7 ? 1.5 : 2.0;

    for (let i = 1; i <= totalPages; i++) {
      const pg = await pdfDoc.getPage(i);
      const vp = pg.getViewport({ scale: renderScale });
      tmpCanvas.width = vp.width; tmpCanvas.height = vp.height;
      await pg.render({ canvasContext: tmpCtx, viewport: vp }).promise;
      const blob = await new Promise(res => tmpCanvas.toBlob(res, 'image/jpeg', quality));
      const ab = await blob.arrayBuffer();
      const img = await outDoc.embedJpg(new Uint8Array(ab));
      const page = outDoc.addPage([vp.width, vp.height]);
      page.drawImage(img, { x: 0, y: 0, width: vp.width, height: vp.height });
      fill.style.width = (i / totalPages * 100) + '%';
    }

    const out = await outDoc.save();
    const origKB = (pdfBytes.length / 1024).toFixed(1);
    const newKB  = (out.length / 1024).toFixed(1);
    const pct    = Math.round((1 - out.length / pdfBytes.length) * 100);
    info.textContent = `${origKB} KB → ${newKB} KB (−${pct}%)`;
    triggerDownload(out, 'compressed.pdf');
    toast(`Compressed: ${origKB}KB → ${newKB}KB (${pct}% smaller) ✓`);
  } catch(err) { console.error(err); toast('Error: ' + err.message); }
  setTimeout(() => { prog.style.display = 'none'; fill.style.width = '0%'; }, 2000);
}

// ═══════════════════════════════════════════════
// OPTIMIZE PDF (metadata strip + re-save)
// ═══════════════════════════════════════════════
async function optimizePDF() {
  if (!pdfBytes) { toast('No PDF loaded'); return; }
  toast('Optimizing…');
  try {
    const doc = await PDFLib.PDFDocument.load(pdfBytes.slice(), { ignoreEncryption: true });
    // Strip metadata
    doc.setTitle(''); doc.setAuthor(''); doc.setSubject('');
    doc.setKeywords([]); doc.setProducer('PDFedit Pro'); doc.setCreator('PDFedit Pro');
    const out = await doc.save({ useObjectStreams: true });
    const origKB = (pdfBytes.length / 1024).toFixed(1);
    const newKB  = (out.length / 1024).toFixed(1);
    const pct    = Math.max(0, Math.round((1 - out.length / pdfBytes.length) * 100));
    document.getElementById('optimize-size-info').textContent = `${origKB} KB → ${newKB} KB (−${pct}%)`;
    triggerDownload(out, 'optimized.pdf');
    toast(`Optimized: ${origKB}KB → ${newKB}KB ✓`);
  } catch(err) { console.error(err); toast('Error: ' + err.message); }
}

// ═══════════════════════════════════════════════
// PDF RC4-40 ENCRYPTION ENGINE (Standard Security Handler R=2)
// ═══════════════════════════════════════════════
const _PDF_PAD = new Uint8Array([
  0x28,0xBF,0x4E,0x5E,0x4E,0x75,0x8A,0x41,0x64,0x00,0x4E,0x56,0xFF,0xFA,0x01,0x08,
  0x2E,0x2E,0x00,0xB6,0xD0,0x68,0x3E,0x80,0x2F,0x0C,0xA9,0xFE,0x64,0x53,0x69,0x7A
]);

function _padPwd(s) {
  const b = s ? Array.from(new TextEncoder().encode(s)).slice(0,32) : [];
  return new Uint8Array(Array.from({length:32}, (_,i) => i < b.length ? b[i] : _PDF_PAD[i - b.length]));
}

function _md5(arr) {
  const words = [];
  for(let i=0;i<arr.length;i++) words[i>>>2] = (words[i>>>2]||0) | arr[i] << (24-(i%4)*8);
  const wa = CryptoJS.lib.WordArray.create(words, arr.length);
  const h = CryptoJS.MD5(wa);
  const r = new Uint8Array(16);
  for(let i=0;i<4;i++){const w=h.words[i];r[i*4]=(w>>>24)&0xFF;r[i*4+1]=(w>>>16)&0xFF;r[i*4+2]=(w>>>8)&0xFF;r[i*4+3]=w&0xFF;}
  return r;
}

function _rc4(key, data) {
  const S = Uint8Array.from({length:256},(_,i)=>i);
  for(let i=0,j=0;i<256;i++){j=(j+S[i]+key[i%key.length])&0xFF;const t=S[i];S[i]=S[j];S[j]=t;}
  const out = new Uint8Array(data.length);
  for(let i=0,x=0,y=0;i<data.length;i++){x=(x+1)&0xFF;y=(y+S[x])&0xFF;const t=S[x];S[x]=S[y];S[y]=t;out[i]=data[i]^S[(S[x]+S[y])&0xFF];}
  return out;
}

function _computeO(ownerPwd, userPwd) {
  const oKey = _md5(_padPwd(ownerPwd||userPwd)).slice(0,5);
  return _rc4(oKey, _padPwd(userPwd));
}

function _computeEncKey(userPwd, O, P, fileId) {
  const Pb = new Uint8Array(4);
  new DataView(Pb.buffer).setInt32(0, P|0, true);
  const data = new Uint8Array([..._padPwd(userPwd), ...O, ...Pb, ...fileId]);
  return _md5(data).slice(0,5);
}

function _computeU(encKey) { return _rc4(encKey, _PDF_PAD); }

function _encStream(encKey, objNum, genNum, data) {
  const k = new Uint8Array([...encKey, objNum&0xFF,(objNum>>8)&0xFF,(objNum>>16)&0xFF, genNum&0xFF,(genNum>>8)&0xFF]);
  const objKey = _md5(k).slice(0, Math.min(16, encKey.length+5));
  return _rc4(objKey, data);
}

// Builds a complete encrypted PDF from rendered page images
async function _buildEncryptedPDF(pagesData, userPwd, ownerPwd, P) {
  // pagesData: [{dataUrl, w, h, pdfW, pdfH}]
  const fileId = crypto.getRandomValues(new Uint8Array(16));
  const O = _computeO(ownerPwd||userPwd, userPwd);
  const encKey = _computeEncKey(userPwd, O, P|0, fileId);
  const U = _computeU(encKey);
  const hexStr = a => Array.from(a).map(b=>b.toString(16).padStart(2,'0')).join('');
  const enc = new TextEncoder();

  // --- Object numbering ---
  // 1=catalog, 2=pages, 3=encrypt, then per-page: 4+i*3=page, 5+i*3=content, 6+i*3=image
  const N = pagesData.length;
  const CATALOG=1, PAGES=2, ENCRYPT=3;
  const PAGE = i => 4+i*3, CONT = i => 5+i*3, IMG = i => 6+i*3;
  const TOTAL = 4 + N*3; // total object count (0..TOTAL-1)

  const parts = [], offsets = {};
  let pos = 0;

  function wr(data) {
    const b = (typeof data==='string') ? enc.encode(data) : data;
    parts.push(b); pos += b.length;
  }
  function wrObj(num, dict, stream) {
    offsets[num] = pos;
    wr(`${num} 0 obj\n${dict}`);
    if(stream){ wr('\nstream\n'); wr(stream); wr('\nendstream'); }
    wr('\nendobj\n');
  }

  // PDF header (binary comment marks it as binary PDF)
  wr('%PDF-1.4\n'); wr(new Uint8Array([0x25,0xE2,0xE3,0xCF,0xD3,0x0A]));

  // Encrypt dict (NOT itself encrypted per spec)
  wrObj(ENCRYPT, `<</Filter /Standard /V 1 /R 2 /O <${hexStr(O)}> /U <${hexStr(U)}> /P ${P|0}>>`);

  // Per-page objects
  for(let i=0;i<N;i++){
    const pg = pagesData[i];
    // Image
    const b64 = pg.dataUrl.split(',')[1];
    const jpgBytes = Uint8Array.from(atob(b64), c=>c.charCodeAt(0));
    const encJpg = _encStream(encKey, IMG(i), 0, jpgBytes);
    wrObj(IMG(i), `<</Type /XObject /Subtype /Image /Width ${pg.w} /Height ${pg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${encJpg.length}>>`, encJpg);
    // Content stream
    const cs = enc.encode(`q ${pg.pdfW.toFixed(2)} 0 0 ${pg.pdfH.toFixed(2)} 0 0 cm /Im Do Q`);
    const encCs = _encStream(encKey, CONT(i), 0, cs);
    wrObj(CONT(i), `<</Length ${encCs.length}>>`, encCs);
    // Page dict (dict refs are not encrypted, only streams/strings)
    wrObj(PAGE(i), `<</Type /Page /Parent ${PAGES} 0 R /MediaBox [0 0 ${pg.pdfW.toFixed(2)} ${pg.pdfH.toFixed(2)}] /Contents ${CONT(i)} 0 R /Resources <</XObject <</Im ${IMG(i)} 0 R>> /ProcSet [/PDF /ImageC]>>>>`);
  }

  // Pages + Catalog
  wrObj(PAGES, `<</Type /Pages /Kids [${Array.from({length:N},(_,i)=>`${PAGE(i)} 0 R`).join(' ')}] /Count ${N}>>`);
  wrObj(CATALOG, `<</Type /Catalog /Pages ${PAGES} 0 R>>`);

  // xref (exactly 20 bytes per entry)
  const xrefPos = pos;
  wr(`xref\n0 ${TOTAL}\n`);
  wr(`0000000000 65535 f\r\n`); // obj 0: always free
  for(let i=1;i<TOTAL;i++){
    const off = offsets[i];
    wr(off!==undefined ? `${String(off).padStart(10,'0')} 00000 n\r\n` : `0000000000 65535 f\r\n`);
  }

  // Trailer
  const hId = hexStr(fileId);
  wr(`trailer\n<</Size ${TOTAL} /Root ${CATALOG} 0 R /Encrypt ${ENCRYPT} 0 R /ID [<${hId}> <${hId}>]>>\nstartxref\n${xrefPos}\n%%EOF`);

  // Concat
  let total = 0; for(const p of parts) total += p.length;
  const result = new Uint8Array(total);
  let off2 = 0; for(const p of parts){result.set(p,off2);off2+=p.length;}
  return result;
}

// Common helper: renders all pages and calls the encryption engine
async function _renderAndEncrypt(userPwd, ownerPwd, P, filename) {
  if(!pdfDoc){ toast('Open a PDF first'); return; }
  if(!userPwd){ toast('Enter a user password first'); return; }

  // Show progress
  toast('Rendering pages… (may take a moment)');
  await new Promise(r=>setTimeout(r,40)); // let toast render

  const pagesData = [];
  const cv = document.createElement('canvas');
  const ctx = cv.getContext('2d');

  for(let i=1;i<=totalPages;i++){
    const pg = await pdfDoc.getPage(i);
    const vp1 = pg.getViewport({scale:1});           // original PDF units (points)
    const vp2 = pg.getViewport({scale:2});            // render at 144 dpi
    cv.width = vp2.width; cv.height = vp2.height;
    await pg.render({canvasContext:ctx, viewport:vp2}).promise;
    const dataUrl = cv.toDataURL('image/jpeg', 0.88);
    pagesData.push({ dataUrl, w:cv.width, h:cv.height, pdfW:vp1.width, pdfH:vp1.height });
    // Update toast progress
    if(totalPages > 1) toast(`Rendering page ${i}/${totalPages}…`);
  }

  toast('Encrypting…');
  await new Promise(r=>setTimeout(r,20));

  try {
    const result = await _buildEncryptedPDF(pagesData, userPwd, ownerPwd||userPwd+'_owner', P);
    triggerDownload(result, filename);
    toast(`✓ Protected PDF downloaded — opens with: "${userPwd}"`);
  } catch(err){ console.error(err); toast('Encryption error: '+err.message); }
}

// ═══════════════════════════════════════════════
// SECURITY: PASSWORD PROTECTION
// ═══════════════════════════════════════════════
async function addPasswordProtection() {
  const userPw  = document.getElementById('sec-user-pw').value.trim();
  const ownerPw = document.getElementById('sec-owner-pw').value.trim();
  // P = -4 (0xFFFFFFFC): all standard permissions enabled (printing/copy/modify allowed)
  await _renderAndEncrypt(userPw, ownerPw, -4, 'protected.pdf');
}

async function removePasswordProtection() {
  if(!pdfBytes){ toast('No PDF loaded'); return; }
  toast('Saving unprotected copy…');
  try {
    const doc = await PDFLib.PDFDocument.load(pdfBytes.slice(), {ignoreEncryption:true});
    const out = await doc.save();
    triggerDownload(out, 'unprotected.pdf');
    toast('Unprotected copy downloaded ✓');
  } catch(err){ toast('Error: '+err.message); }
}

async function applyPermissions() {
  const userPw  = document.getElementById('sec-user-pw').value.trim();
  const ownerPw = document.getElementById('sec-owner-pw').value.trim();
  // Build permission int: base = 0xFFFFFF00 (bits 7-32 = 1, bits 1-2 = 0)
  let P = 0xFFFFFF00|0; // -256 signed
  if(document.getElementById('perm-print').checked)  P = (P|4)|0;
  if(document.getElementById('perm-modify').checked) P = (P|8)|0;
  if(document.getElementById('perm-copy').checked)   P = (P|16)|0;
  if(document.getElementById('perm-annot').checked)  P = (P|32)|0;
  await _renderAndEncrypt(userPw||'', ownerPw, P, 'restricted.pdf');
}

// ═══════════════════════════════════════════════
// DIGITAL STAMP / SEAL
// ═══════════════════════════════════════════════
async function addDigitalStamp() {
  if (!pdfBytes) { toast('No PDF loaded'); return; }
  const name     = document.getElementById('stamp-name').value  || 'Signer';
  const title    = document.getElementById('stamp-title').value || 'Verified';
  const pageNum  = parseInt(document.getElementById('stamp-page').value) || 1;
  const position = document.getElementById('stamp-position').value;

  toast('Adding digital stamp…');
  try {
    const doc = await PDFLib.PDFDocument.load(pdfBytes.slice());
    const pages = doc.getPages();
    if (pageNum < 1 || pageNum > pages.length) { toast('Invalid page number'); return; }
    const page = pages[pageNum - 1];
    const { width: pw, height: ph } = page.getSize();
    const font = await doc.embedFont(PDFLib.StandardFonts.HelveticaBold);
    const fontReg = await doc.embedFont(PDFLib.StandardFonts.Helvetica);

    const now = new Date();
    const dateStr = now.toLocaleDateString('en-GB') + ' ' + now.toLocaleTimeString('en-GB', { hour:'2-digit', minute:'2-digit' });
    // Generate simple hash from name+date
    let hash = 0;
    for (const ch of name + dateStr) hash = ((hash << 5) - hash) + ch.charCodeAt(0);
    const hashStr = Math.abs(hash).toString(16).padStart(8, '0').toUpperCase();

    const stampW = 180, stampH = 60, margin = 18;
    let sx, sy;
    switch(position) {
      case 'bottom-right': sx = pw - stampW - margin; sy = margin; break;
      case 'bottom-left':  sx = margin; sy = margin; break;
      case 'top-right':    sx = pw - stampW - margin; sy = ph - stampH - margin; break;
      case 'top-left':     sx = margin; sy = ph - stampH - margin; break;
      default:             sx = (pw - stampW)/2; sy = (ph - stampH)/2;
    }

    // Stamp background
    page.drawRectangle({ x: sx, y: sy, width: stampW, height: stampH, color: PDFLib.rgb(0.95, 0.98, 1), borderColor: PDFLib.rgb(0.1, 0.4, 0.8), borderWidth: 1.5, opacity: 0.95 });
    // Stamp header
    page.drawRectangle({ x: sx, y: sy + stampH - 16, width: stampW, height: 16, color: PDFLib.rgb(0.1, 0.4, 0.8) });
    page.drawText('✓ DIGITALLY STAMPED', { x: sx + 6, y: sy + stampH - 12, size: 7, font, color: PDFLib.rgb(1, 1, 1) });
    // Content
    page.drawText(name, { x: sx + 6, y: sy + stampH - 26, size: 9, font, color: PDFLib.rgb(0.1, 0.1, 0.4) });
    page.drawText(title, { x: sx + 6, y: sy + stampH - 37, size: 7, font: fontReg, color: PDFLib.rgb(0.3, 0.3, 0.5) });
    page.drawText(dateStr, { x: sx + 6, y: sy + stampH - 48, size: 7, font: fontReg, color: PDFLib.rgb(0.3, 0.3, 0.5) });
    page.drawText(`ID: ${hashStr}`, { x: sx + 6, y: sy + 4, size: 6, font: fontReg, color: PDFLib.rgb(0.5, 0.5, 0.6) });

    const out = await doc.save();
    triggerDownload(out, 'stamped.pdf');
    toast(`Digital stamp added on page ${pageNum} ✓`);
  } catch(err) { console.error(err); toast('Error: ' + err.message); }
}

// ═══════════════════════════════════════════════
// TOOLTIP FIX FOR TOUCH DEVICES (AVOID SAFARI HOVER BUG)
// ═══════════════════════════════════════════════
document.querySelectorAll('.rail-btn').forEach(btn => {
  btn.addEventListener('mouseenter', () => {
    const tip = btn.querySelector('.rail-tip');
    if (tip) tip.style.opacity = '1';
  });
  btn.addEventListener('mouseleave', () => {
    const tip = btn.querySelector('.rail-tip');
    if (tip) tip.style.opacity = '0';
  });
});