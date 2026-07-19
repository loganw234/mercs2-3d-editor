#!/usr/bin/env python3
"""build_viewer.py -- build a minimal flythrough viewer: terrain + buildings + WASD/orbit movement.
No editor UI, no bridge, no TransformControls. Just a toy to fly around the world."""
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent
SRC = ROOT / "src"


def guard(s):
    return s.replace("</script", "<\\/script").replace("</style", "<\\/style")


def read(*parts):
    return SRC.joinpath(*parts).read_text(encoding="utf-8")


SHELL = """\
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Mercs2 World Viewer</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{height:100%;overflow:hidden}
body{background:#0b0c08}
#viewport{position:absolute;inset:0}
#viewport canvas{display:block}
#hud{position:absolute;left:12px;bottom:12px;padding:6px 10px;font:12px/1.4 Consolas,monospace;
  color:#8b9080;background:rgba(20,21,15,.88);border:1px solid #31342a;border-radius:7px;
  pointer-events:none;z-index:10}
</style>
<div id="viewport"></div>
<div id="hud"></div>
<script>/*__THREE__*/</script>
<script>/*__ORBIT__*/</script>
<script>/*__DATA__*/</script>
<script>/*__APP__*/</script>
"""

VIEWER_JS = """\
(function(){
"use strict";
var SENTINEL = -32768, SEA = -35;
var HM = null, hts = null;
function b64bytes(s){var b=atob(s),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u;}
function cellH(ix,iz){if(ix<0||iz<0||ix>=HM.w||iz>=HM.h)return null;var q=hts[iz*HM.w+ix];return q===SENTINEL?null:q/10;}

// ---- scene ----
var el=document.getElementById("viewport");
var scene=new THREE.Scene();
var sky=document.createElement("canvas");sky.width=2;sky.height=512;
var sctx2=sky.getContext("2d"),grad=sctx2.createLinearGradient(0,0,0,512);
grad.addColorStop(0,"#0d1830");grad.addColorStop(0.45,"#2c4368");
grad.addColorStop(0.62,"#8ea6c4");grad.addColorStop(0.7,"#5c748f");grad.addColorStop(1,"#131a26");
sctx2.fillStyle=grad;sctx2.fillRect(0,0,2,512);
scene.background=new THREE.CanvasTexture(sky);
scene.fog=new THREE.Fog(0x8ea6c4,5000,14000);

var camera=new THREE.PerspectiveCamera(55,el.clientWidth/el.clientHeight,1,20000);
camera.position.set(500,900,2000);
var renderer=new THREE.WebGLRenderer({antialias:true});
renderer.setSize(el.clientWidth,el.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));
el.appendChild(renderer.domElement);

var controls=new THREE.OrbitControls(camera,renderer.domElement);
controls.target.set(500,0,2600);
controls.maxPolarAngle=Math.PI*0.495;
controls.enableDamping=true;controls.dampingFactor=0.12;
controls.enableZoom=false;

scene.add(new THREE.AmbientLight(0x8899aa,0.75));
var sun=new THREE.DirectionalLight(0xfff2d9,0.9);
sun.position.set(-1500,2200,-1500);scene.add(sun);

// ---- zoom to cursor ----
var terrain=null;
var zray=new THREE.Raycaster(),zmouse=new THREE.Vector2();
renderer.domElement.addEventListener("wheel",function(ev){
  ev.preventDefault();
  var pivot=null;
  if(terrain){
    var r=el.getBoundingClientRect();
    zmouse.x=((ev.clientX-r.left)/r.width)*2-1;
    zmouse.y=-((ev.clientY-r.top)/r.height)*2+1;
    zray.setFromCamera(zmouse,camera);
    var hit=zray.intersectObject(terrain,false);
    if(hit.length)pivot=hit[0].point;
  }
  if(!pivot)pivot=controls.target;
  var s=Math.pow(0.90,-ev.deltaY/100),minD=6,camD=camera.position.distanceTo(pivot);
  if(camD*s<minD&&s<1)s=minD/camD;
  camera.position.lerpVectors(pivot,camera.position,s);
  controls.target.lerpVectors(pivot,controls.target,s);
},{passive:false});

// ---- WASD flight ----
var keys={};
window.addEventListener("keydown",function(e){if(!/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName))keys[e.code]=true;});
window.addEventListener("keyup",function(e){delete keys[e.code];});
var lastT=performance.now();
function flight(){
  var now=performance.now(),dt=Math.min((now-lastT)/1000,0.1);lastT=now;
  var any=keys.KeyW||keys.KeyA||keys.KeyS||keys.KeyD||keys.Space||keys.KeyC;
  if(!any)return;
  var speed=Math.max(40,camera.position.distanceTo(controls.target))*(keys.ShiftLeft||keys.ShiftRight?3.2:0.9)*dt;
  var fwd=new THREE.Vector3();camera.getWorldDirection(fwd);fwd.y=0;fwd.normalize();
  var right=new THREE.Vector3(fwd.z,0,-fwd.x);
  var mv=new THREE.Vector3();
  if(keys.KeyW)mv.add(fwd);if(keys.KeyS)mv.sub(fwd);
  if(keys.KeyD)mv.sub(right);if(keys.KeyA)mv.add(right);
  if(keys.Space)mv.y+=1;if(keys.KeyC)mv.y-=1;
  mv.multiplyScalar(speed);
  camera.position.add(mv);controls.target.add(mv);
}

// ---- terrain ----
var LAND=[[0,[72,142,82]],[0.3,[140,182,74]],[0.55,[214,202,84]],[0.78,[212,124,46]],[1,[172,50,50]]];
var BATHY=[[0,[14,38,74]],[1,[66,146,196]]];
function rampOf(stops,t){t=t<0?0:t>1?1:t;for(var i=1;i<stops.length;i++){if(t<=stops[i][0]){var a=stops[i-1],b=stops[i],f=(t-a[0])/((b[0]-a[0])||1);return[a[1][0]+(b[1][0]-a[1][0])*f,a[1][1]+(b[1][1]-a[1][1])*f,a[1][2]+(b[1][2]-a[1][2])*f];}}return stops[stops.length-1][1];}

function buildTerrain(){
  HM=window.MERCS_HEIGHTMAP||null;if(!HM)return;
  hts=new Int16Array(b64bytes(HM.heightsB64).buffer);
  var step=2,xs=[],zs=[];
  for(var i=0;i<HM.w;i+=step)xs.push(i);
  for(var j=0;j<HM.h;j+=step)zs.push(j);
  if(xs[xs.length-1]!==HM.w-1)xs.push(HM.w-1);
  if(zs[zs.length-1]!==HM.h-1)zs.push(HM.h-1);
  var nx=xs.length,nz=zs.length,c=HM.cell;
  var pos=new Float32Array(nx*nz*3),uv=new Float32Array(nx*nz*2);
  var k=0,ku=0;
  for(var r=0;r<nz;r++){for(var q2=0;q2<nx;q2++){
    var ix=xs[q2],iz=zs[r];
    var wx=(HM.ox+ix+0.5)*c,wz=(HM.oz+iz+0.5)*c;
    var hRaw=cellH(ix,iz),h=hRaw==null?SEA-2:hRaw;
    pos[k++]=wx;pos[k++]=h;pos[k++]=wz;
    uv[ku++]=(ix+0.5)/HM.w;uv[ku++]=(iz+0.5)/HM.h;
  }}
  var idx=[];
  for(var r2=0;r2<nz-1;r2++){for(var c2=0;c2<nx-1;c2++){
    var a=r2*nx+c2,b=a+1,d=a+nx,e=a+nx+1;
    idx.push(a,d,b,b,d,e);
  }}
  var geo=new THREE.BufferGeometry();
  geo.setAttribute("position",new THREE.BufferAttribute(pos,3));
  geo.setAttribute("uv",new THREE.BufferAttribute(uv,2));
  geo.setIndex(idx);geo.computeVertexNormals();
  var tex=new THREE.CanvasTexture(buildGroundTexture());
  tex.anisotropy=4;
  var mat=new THREE.MeshBasicMaterial({map:tex,side:THREE.DoubleSide});
  terrain=new THREE.Mesh(geo,mat);terrain.name="terrain";
  scene.add(terrain);
}

function buildGroundTexture(){
  var w=HM.w,h=HM.h,c=HM.cell;
  var land=[],deep=SEA;
  for(var i=0;i<hts.length;i++){if(hts[i]===SENTINEL)continue;var hv=hts[i]/10;if(hv>SEA)land.push(hv);else if(hv<deep)deep=hv;}
  land.sort(function(a,b){return a-b;});
  var hi=land.length?land[Math.floor(land.length*0.98)]:400;
  function hAt(ix,iz){ix=ix<0?0:ix>=w?w-1:ix;iz=iz<0?0:iz>=h?h-1:iz;var q=hts[iz*w+ix];return q===SENTINEL?SEA:q/10;}
  var small=document.createElement("canvas");small.width=w;small.height=h;
  var sctx=small.getContext("2d"),img=sctx.createImageData(w,h),px=img.data;
  for(var iz=0;iz<h;iz++){var row=h-1-iz;for(var ix=0;ix<w;ix++){
    var hv2=hAt(ix,iz);
    var col=hv2<=SEA?rampOf(BATHY,(hv2-deep)/((SEA-deep)||1)):rampOf(LAND,(hv2-SEA)/((hi-SEA)||1));
    var dzdx=(hAt(ix+1,iz)-hAt(ix-1,iz))/(2*c),dzdz=(hAt(ix,iz+1)-hAt(ix,iz-1))/(2*c);
    var slope=Math.atan(1.6*Math.sqrt(dzdx*dzdx+dzdz*dzdz));
    var aspect=Math.atan2(dzdz,-dzdx);
    var s2=Math.cos(0.785)*Math.cos(slope)+Math.sin(0.785)*Math.sin(slope)*Math.cos(5.497-aspect);
    s2=0.45+0.7*(s2<0?0:s2);
    var p=(row*w+ix)*4;
    px[p]=Math.min(255,col[0]*s2);px[p+1]=Math.min(255,col[1]*s2);px[p+2]=Math.min(255,col[2]*s2);px[p+3]=255;
  }}
  sctx.putImageData(img,0,0);
  var ts=2,cv=document.createElement("canvas");cv.width=w*ts;cv.height=h*ts;
  var ctx=cv.getContext("2d");ctx.imageSmoothingEnabled=true;ctx.drawImage(small,0,0,cv.width,cv.height);
  if(window.MERCS_MAP_IMAGE){
    var imgEl=new Image();imgEl.onload=function(){
      var IMG_W=imgEl.width,kx=IMG_W/8204,kyy=imgEl.height/8204,offp=50;
      var a2=-ts/(c*kx),e2=((4102-offp)/c-HM.ox-0.5)*ts;
      var d2=ts/(c*kyy),f2=(h-0.5+HM.oz-(4102-offp)/c)*ts;
      ctx.save();ctx.globalAlpha=0.38;ctx.setTransform(a2,0,0,d2,e2,f2);ctx.drawImage(imgEl,0,0);ctx.restore();
      if(terrain)terrain.material.map.needsUpdate=true;
    };imgEl.src=window.MERCS_MAP_IMAGE;
  }
  return cv;
}

// ---- sea ----
function buildSea(){
  var geo=new THREE.PlaneGeometry(9000,9000);
  var mat=new THREE.MeshLambertMaterial({color:0x14384f,transparent:true,opacity:0.78});
  var sea=new THREE.Mesh(geo,mat);sea.rotation.x=-Math.PI/2;sea.position.y=SEA-1.5;
  sea.name="sea";scene.add(sea);
}

// ---- buildings (instanced meshes) ----
var COLORS=[0x9aa0a8,0xb8b2a0,0xa8785a,0x8a815f,0x91836b,0x6f6a5e,0x66755c];
function base64ToArrayBuffer(b64){var bin=atob(b64),buf=new ArrayBuffer(bin.length),view=new Uint8Array(buf);for(var i=0;i<bin.length;i++)view[i]=bin.charCodeAt(i);return buf;}

function buildBuildings(){
  var raw=window.MERCS_MESH_DATA;
  if(!raw||!raw.v||!raw.f||!raw.idx)return;
  var md={verts:new Float32Array(base64ToArrayBuffer(raw.v)),faces:new Uint16Array(base64ToArrayBuffer(raw.f)),idx:raw.idx};
  var all=window.MERCS_BUILDINGS||[];
  var names=window.MERCS_MESH_NAMES||[];
  var byMesh={},boxRows=[];

  for(var i=0;i<all.length;i++){
    var b=all[i];
    var meshIdx=(b.length>=12&&typeof b[11]==="number")?b[11]:-1;
    var meshName=meshIdx>=0?names[meshIdx]:null;
    if(meshName&&md.idx[meshName]){if(!byMesh[meshName])byMesh[meshName]=[];byMesh[meshName].push(b);}
    else boxRows.push(b);
  }

  var M=new THREE.Matrix4(),Q=new THREE.Quaternion(),S=new THREE.Vector3(),P=new THREE.Vector3();
  var up=new THREE.Vector3(0,1,0),col=new THREE.Color(),off=new THREE.Vector3();

  for(var key in byMesh){
    var entry=md.idx[key];if(!entry)continue;
    var vOff=entry[0],vCount=entry[1],fOff=entry[2],fCount=entry[3];
    if(!vCount||!fCount)continue;
    var positions=md.verts.subarray(vOff*3,(vOff+vCount)*3);
    var indices=md.faces.subarray(fOff*3,(fOff+fCount)*3);
    var geo=new THREE.BufferGeometry();
    geo.setAttribute("position",new THREE.Float32BufferAttribute(new Float32Array(positions),3));
    geo.setIndex(new THREE.Uint16BufferAttribute(new Uint16Array(indices),1));
    geo.computeVertexNormals();
    var placements=byMesh[key];
    var mat=new THREE.MeshLambertMaterial({color:0xffffff});
    var m=new THREE.InstancedMesh(geo,mat,placements.length);
    var cx=entry[4],cy=entry[5],cz=entry[6];
    for(var j=0;j<placements.length;j++){
      var b2=placements[j];
      Q.setFromAxisAngle(up,-b2[3]*Math.PI/180);
      off.set(cx,cy,cz).applyQuaternion(Q);
      P.set(b2[0],b2[1],b2[2]).add(off);
      S.set(1,1,1);M.compose(P,Q,S);
      m.setMatrixAt(j,M);m.setColorAt(j,col.setHex(COLORS[b2[7]]||0x9aa0a8));
    }
    m.instanceMatrix.needsUpdate=true;if(m.instanceColor)m.instanceColor.needsUpdate=true;
    scene.add(m);
  }

  if(boxRows.length){
    var bgeo=new THREE.BoxGeometry(1,1,1);
    var bmat=new THREE.MeshLambertMaterial({color:0xffffff});
    var bm=new THREE.InstancedMesh(bgeo,bmat,boxRows.length);
    for(var k2=0;k2<boxRows.length;k2++){
      var b3=boxRows[k2];
      Q.setFromAxisAngle(up,-b3[3]*Math.PI/180);
      if(b3.length>8&&typeof b3[8]==="number"&&(b3[8]||b3[9]||b3[10]))
        off.set(b3[8],b3[9],b3[10]).applyQuaternion(Q);
      else off.set(0,b3[5]/2,0);
      P.set(b3[0],b3[1],b3[2]).add(off);
      S.set(b3[4],b3[5],b3[6]);M.compose(P,Q,S);
      bm.setMatrixAt(k2,M);bm.setColorAt(k2,col.setHex(COLORS[b3[7]]||0x9aa0a8));
    }
    bm.instanceMatrix.needsUpdate=true;if(bm.instanceColor)bm.instanceColor.needsUpdate=true;
    scene.add(bm);
  }
}

// ---- boot ----
buildTerrain();
buildSea();
buildBuildings();

window.addEventListener("resize",function(){
  camera.aspect=el.clientWidth/el.clientHeight;camera.updateProjectionMatrix();
  renderer.setSize(el.clientWidth,el.clientHeight);
});

var frames=0,last=performance.now();
(function loop(){
  requestAnimationFrame(loop);
  controls.update();flight();
  renderer.render(scene,camera);
  frames++;var now=performance.now();
  if(now-last>1000){
    document.getElementById("hud").textContent=frames+" fps | WASD fly, Shift=fast, Space/C=up/down, wheel=zoom";
    frames=0;last=now;
  }
})();
})();
"""


def main():
    meshes_path = SRC / "data" / "meshes.js"
    meshes = meshes_path.read_text(encoding="utf-8") if meshes_path.is_file() else ""
    data = (read("data", "terrain.js") + "\n" + read("data", "map-image.js") + "\n"
            + read("data", "buildings.js")
            + ("\n" + meshes if meshes else ""))

    html = (SHELL
            .replace("/*__THREE__*/", guard(read("lib", "three.min.js")))
            .replace("/*__ORBIT__*/", guard(read("lib", "OrbitControls.js")))
            .replace("/*__DATA__*/", guard(data))
            .replace("/*__APP__*/", guard(VIEWER_JS)))

    out = ROOT / "dist" / "viewer.html"
    out.parent.mkdir(exist_ok=True)
    out.write_text(html, encoding="utf-8")
    print("[viewer] wrote %s (%d KB)" % (out, out.stat().st_size // 1024))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
