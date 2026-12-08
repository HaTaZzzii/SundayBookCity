// Work in CSS pixels measured inwards from the corner the reader has picked up.
function rdPrepareFold(fold,stage){
  const {canvas,width,height}=fold;
  const scale=Math.min(window.devicePixelRatio||1,1.75,Math.sqrt(1500000/(width*height)));
  canvas.width=Math.max(1,Math.round(width*scale));
  canvas.height=Math.max(1,Math.round(height*scale));
  fold.ctx=canvas.getContext('2d');
  fold.scaleX=canvas.width/width;
  fold.scaleY=canvas.height/height;
  fold.sheet=[[0,0],[width,0],[width,height],[0,height]];
  const rgb=getComputedStyle(stage).backgroundColor.match(/[\d.]+/g);
  const paper=rgb && rgb.length>=3 && rgb[3]!=='0'?rgb.slice(0,3).map(Number):[250,248,242];
  const dark=paper[0]*.21+paper[1]*.72+paper[2]*.07<105;
  const tint=(amount)=>'rgb('+paper.map(c=>Math.round(amount<0?c*(1+amount):c+(255-c)*amount)).join(',')+')';
  fold.ink={
    crest:tint(dark ? .20 : .76), edge:tint(dark ? -.26 : -.22),
    back:tint(dark ? .038 : -.036), shade:tint(dark ? -.18 : -.094), face:tint(0),
    rim:dark?'rgba(227,236,228,.19)':'rgba(50,43,32,.14)'
  };
}

// Intersect the sheet with a line perpendicular to the corner's travel.
function rdFoldCut(points,nx,ny,limit){
  const clipped=[];
  let a=points[points.length-1];
  for(const b of points){
    const da=a[0]*nx+a[1]*ny-limit, db=b[0]*nx+b[1]*ny-limit;
    if((da>0)!==(db>0)){
      const t=da/(da-db);
      clipped.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);
    }
    if(db<=0)clipped.push(b);
    a=b;
  }
  return clipped;
}

function rdDrawFold(fold,pullX,pullY){
  const {ctx,width,height,fromRight,fromBottom,reveal,ink}=fold;
  const sx=fromRight?-1:1, sy=fromBottom?-1:1;
  const ox=fromRight?width:0, oy=fromBottom?height:0;
  if(ctx){
    ctx.setTransform(sx*fold.scaleX,0,0,sy*fold.scaleY,ox*fold.scaleX,oy*fold.scaleY);
    ctx.clearRect(0,0,width,height);
  }
  const x=Math.max(0,pullX),y=Math.max(0,pullY),distance=Math.hypot(x,y);
  if(distance<.5 || (x>=2*width && y<.5)){
    reveal.style.clipPath=distance<.5?'inset(100%)':'inset(0)';
    return;
  }
  const nx=x/distance,ny=y/distance;
  // The lifted sheet wraps half a cylinder. Include its arc length when placing
  // the crease so the projected corner still lands directly under the finger.
  const radius=Math.min(24,width*.052,distance*.12),arc=Math.PI*radius;
  const crease=(distance+arc)/2;
  const lifted=rdFoldCut(fold.sheet,nx,ny,crease);
  reveal.style.clipPath='polygon('+lifted.map(([u,v])=>(ox+sx*u).toFixed(2)+'px '+(oy+sy*v).toFixed(2)+'px').join(',')+')';
  if(!ctx)return;

  function ramp(from,to){
    return ctx.createLinearGradient((crease+from)*nx,(crease+from)*ny,(crease+to)*nx,(crease+to)*ny);
  }
  // All the curvature is in the narrow band around the crease. Subdivide only
  // the edges passing through that band; the rest of the page is a flat plane.
  function outline(polygon){
    const path=new Path2D();
    function trace(u,v,d,first){
      const offset=d<arc?d-radius*Math.sin(d/radius):2*d-arc;
      if(first)path.moveTo(u+nx*offset,v+ny*offset);
      else path.lineTo(u+nx*offset,v+ny*offset);
    }
    for(let i=0;i<polygon.length;i++){
      const [u,v]=polygon[i], [bu,bv]=polygon[(i+1)%polygon.length];
      const d=crease-u*nx-v*ny, end=crease-bu*nx-bv*ny;
      trace(u,v,d,i===0);
      const step=arc/10;
      for(let j=1;j<=10;j++){
        const at=(d<end?j:11-j)*step;
        if((at>d && at<end)||(at<d && at>end)){
          const t=(at-d)/(end-d);
          trace(u+(bu-u)*t,v+(bv-v)*t,at,false);
        }
      }
    }
    path.closePath();
    return path;
  }
  const front=rdFoldCut(lifted,-nx,-ny,-crease+arc/2);
  const back=outline(rdFoldCut(lifted,nx,ny,crease-arc/2));
  const shadow=ramp(-radius*2.8,-radius*.5);
  shadow.addColorStop(0,'rgba(16,21,19,0)');
  shadow.addColorStop(.62,'rgba(16,21,19,.10)');
  shadow.addColorStop(1,'rgba(16,21,19,.26)');
  ctx.save();
  ctx.beginPath();
  lifted.forEach(([u,v],i)=>i?ctx.lineTo(u,v):ctx.moveTo(u,v));
  ctx.closePath();ctx.clip();
  ctx.fillStyle=shadow;ctx.fillRect(0,0,width,height);
  ctx.restore();

  const bend=ramp(-radius,0);
  bend.addColorStop(0,ink.edge);bend.addColorStop(1,ink.face);
  ctx.fillStyle=bend;ctx.fill(outline(front));
  ctx.save();
  // A small, directional penumbra along the free edge avoids a full-canvas
  // blur on each frame in the Android WebView.
  for(const spread of [.25,.13,.055]){
    ctx.save();ctx.translate(radius*spread*nx,radius*spread*ny);
    ctx.fillStyle='rgba(18,22,20,.055)';ctx.fill(back);ctx.restore();
  }
  const surface=ramp(-radius,radius*2.2);
  surface.addColorStop(0,ink.edge);
  surface.addColorStop(.10,ink.crest);
  surface.addColorStop(.33,ink.back);
  surface.addColorStop(.66,ink.shade);
  surface.addColorStop(1,ink.back);
  ctx.fillStyle=surface;ctx.fill(back);
  ctx.strokeStyle=ink.rim;ctx.lineWidth=.65;ctx.stroke(back);
  ctx.restore();
}
