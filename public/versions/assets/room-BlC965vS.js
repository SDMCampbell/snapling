import{C as e,I as t,L as n,P as r,S as i,U as a,W as o,a as s,k as c,l,m as u,p as d,s as f,x as p}from"./vendor-three-DPbKF219.js";import{i as m,n as h,o as g,r as ee}from"./bounds-BUAcyd3X.js";var _={wallTop:0xfbe3da,wallBottom:0xf6d2c6,wallDots:0xfff0ea,wainscot:0xf1c3b5,wainscotStripe:0xf5cdc0,rail:0xfff6ee,railShade:0xe6aa9a,baseboard:0xfff3ea,floorA:0xf2c299,floorB:0xf7d1ae,floorGrout:0xe2a882,floorLip:0xd79473,frame:0xe9a99a,frameLight:0xf4c3b6,frameShade:0xcf8d80,outline:8013138},v={day:_,dusk:{wallTop:0xffc6a4,wallBottom:0xf6ad98,wallDots:0xffd8c0,wainscot:0xe79a8c,wainscotStripe:0xeda596,rail:0xffe4d2,railShade:0xc8776e,baseboard:0xffdecc,floorA:0xe3a07e,floorB:0xeaaf8d,floorGrout:0xcd866b,floorLip:0xba715f,frame:0xe08a84,frameLight:0xeea69c,frameShade:0xbd6c68,outline:7223882},night:{wallTop:7236264,wallBottom:8221872,wallDots:9209538,wainscot:6643100,wainscotStripe:7235238,rail:0xa7a1d8,railShade:4932734,baseboard:0x9c95d0,floorA:9138335,floorB:9993642,floorGrout:7165317,floorLip:5981554,frame:5919892,frameLight:7762610,frameShade:4406648,outline:3024464}},y={wallTop:`uWallTop`,wallBottom:`uWallBottom`,wallDots:`uWallDots`,wainscot:`uWainscot`,wainscotStripe:`uWainscotStripe`,rail:`uRail`,railShade:`uRailShade`,baseboard:`uBaseboard`,floorA:`uFloorA`,floorB:`uFloorB`,floorGrout:`uFloorGrout`,floorLip:`uFloorLip`,frame:`uFrame0`,frameLight:`uFrameLight`,frameShade:`uFrameShade`,outline:`uOutline`},b=new f,x=new f;function te(e,t,n,r){for(let i of Object.keys(y)){let a=e.uniforms[y[i]];a&&(b.setHex(t[i]),x.setHex(n[i]),a.value.copy(b).lerp(x,r))}}var S=`
varying vec2 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xy;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`,C=`
uniform vec4 uBounds;   // left, right, floor, ceiling
uniform vec4 uFrame;    // wall band, floor band, ceiling band, corner radius
uniform float uPxPerM;  // CSS px per meter (for crisp 1-2px lines)
uniform vec3 uWallTop, uWallBottom, uWallDots, uWainscot, uWainscotStripe, uRail, uRailShade, uBaseboard;
uniform vec3 uFloorA, uFloorB, uFloorGrout, uFloorLip;
uniform vec3 uFrame0, uFrameLight, uFrameShade, uOutline;
varying vec2 vWorld;

float sdRoundBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

void main() {
  vec2 p = vWorld;
  float px = 1.0 / uPxPerM;              // one CSS pixel in meters
  float aa = px * 0.9;
  float L = uBounds.x, R = uBounds.y, F = uBounds.z, C = uBounds.w;
  float rad = uFrame.w;

  // The room opening: a rounded rectangle; outside it is the stage frame (walls/ceiling).
  vec2 c = vec2((L + R) * 0.5, (F + C) * 0.5);
  vec2 hb = vec2((R - L) * 0.5, (C - F) * 0.5);
  // floor corners are square (the floor band continues under the walls); top corners rounded
  float dRoom = sdRoundBox(p - c, hb, rad);
  float dSquare = max(abs(p.x - c.x) - hb.x, abs(p.y - c.y) - hb.y);
  float dOpen = p.y < c.y ? dSquare : dRoom;

  // ---------------- back wall -------------------------------------------------------
  float h = clamp((p.y - F) / max(0.5, C - F), 0.0, 1.0);
  vec3 wall = mix(uWallBottom, uWallTop, smoothstep(0.0, 1.0, h));
  // soft polka dots in a staggered grid
  float sp = 0.34;
  vec2 g = p / sp;
  float row = floor(g.y);
  g.x += mod(row, 2.0) * 0.5;
  vec2 cell = fract(g) - 0.5;
  float dDot = length(cell) * sp - 0.045;
  wall = mix(wall, uWallDots, (1.0 - smoothstep(-aa, aa, dDot)) * 0.85);

  // wainscot (lower panel) + rail + baseboard
  float wainTop = F + clamp((C - F) * 0.2, 0.42, 0.7);
  if (p.y < wainTop) {
    vec3 wc = uWainscot;
    // vertical panel stripes
    float s = fract((p.x - L) / 0.22);
    float stripe = smoothstep(0.0, 0.04, s) * (1.0 - smoothstep(0.5, 0.54, s));
    wc = mix(wc, uWainscotStripe, stripe * 0.7);
    wall = wc;
  }
  float railH = 0.045;
  float dRail = abs(p.y - (wainTop + railH * 0.5)) - railH * 0.5;
  wall = mix(wall, uRail, 1.0 - smoothstep(-aa, aa, dRail));
  // small shadow under the rail
  float underRail = smoothstep(wainTop, wainTop - 0.05, p.y) * step(p.y, wainTop);
  wall = mix(wall, uRailShade, underRail * 0.25);
  float baseH = 0.09;
  float dBase = p.y - (F + baseH);
  wall = mix(wall, uBaseboard, 1.0 - smoothstep(-aa, aa, dBase));
  wall = mix(wall, uRailShade, (1.0 - smoothstep(0.0, 1.5 * px, abs(dBase))) * 0.55);

  // ambient occlusion toward the frame edges and the floor
  float ao = 1.0 - 0.10 * (1.0 - smoothstep(0.0, 0.45, -dOpen));
  ao *= 1.0 - 0.08 * (1.0 - smoothstep(0.0, 0.35, p.y - F));
  wall *= ao;

  // ---------------- floor band (below y = floor) ---------------------------------------
  vec3 floorC;
  {
    float fb = uFrame.y;
    float t = (F - p.y) / max(0.05, fb);         // 0 at the floor line, 1 at the bottom
    // checker tiles with rounded grout, rows get a touch taller toward the viewer
    float rowH = fb * 0.5;
    float r = floor((F - p.y) / rowH);
    float tw = 0.42;
    float x = (p.x - c.x) / tw + mod(r, 2.0) * 0.5;
    float tileIdx = floor(x);
    vec2 tl = vec2(fract(x) - 0.5, fract((F - p.y) / rowH) - 0.5);
    float gx = (0.5 - abs(tl.x)) * tw, gy = (0.5 - abs(tl.y)) * rowH;
    float grout = 1.0 - smoothstep(0.012, 0.012 + aa, min(gx, gy));
    vec3 tile = mod(tileIdx + r, 2.0) < 1.0 ? uFloorA : uFloorB;
    tile *= 1.0 - 0.06 * smoothstep(0.0, 0.5, tl.y);      // soft shade inside each tile
    floorC = mix(tile, uFloorGrout, grout * 0.8);
    floorC *= 1.0 - 0.16 * smoothstep(0.0, 1.0, t);        // darker toward the front
    // bright top edge (the floor line) + front lip
    float edge = 1.0 - smoothstep(0.0, 0.035, F - p.y);
    floorC = mix(floorC, vec3(1.0, 0.95, 0.9), edge * 0.45);
    float lip = smoothstep(0.86, 0.9, t);
    floorC = mix(floorC, uFloorLip, lip);
  }

  // ---------------- frame (walls + ceiling seen face-on) --------------------------------
  vec3 frameC = uFrame0;
  {
    // bevel: lighter near the opening, darker toward the screen edge
    float d = dOpen;
    // crisp light rim along the opening, then the frame colour darkening toward the edges
    frameC = mix(uFrameLight, uFrame0, smoothstep(px * 3.0, px * 4.5, d));
    frameC = mix(frameC, uFrameShade, smoothstep(0.1, 0.7, d) * 0.45);
    // subtle diagonal stripes on the frame
    float s = fract((p.x + p.y) / 0.16);
    frameC *= 1.0 - 0.035 * smoothstep(0.45, 0.5, s) * (1.0 - smoothstep(0.95, 1.0, s));
  }

  // ---------------- compose -----------------------------------------------------------------
  vec3 col = p.y < F ? floorC : wall;
  // walls & ceiling frame cover everything outside the opening (except the floor band)
  float inFrame = smoothstep(-aa, aa, dOpen);
  if (p.y < F) inFrame = 0.0; // the floor band runs the full width, under the walls
  col = mix(col, frameC, inFrame);
  // outline of the opening (2 CSS px), and a soft inner shadow on the wall side
  float ol = 1.0 - smoothstep(px * 1.0, px * 2.2, abs(dOpen));
  if (p.y > F - 2.0 * px) col = mix(col, uOutline, ol * 0.55);
  float inner = (1.0 - smoothstep(0.0, 0.08, -dOpen)) * step(dOpen, 0.0) * step(F, p.y);
  col = mix(col, uFrameShade, inner * 0.18);
  // floor line outline
  float fl = 1.0 - smoothstep(px * 0.6, px * 1.8, abs(p.y - F));
  col = mix(col, uOutline, fl * 0.45);

  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;function ne(){let e=_,n=e=>({value:new f(e)});return new t({uniforms:{uBounds:{value:new o(-1.5,1.5,0,3)},uFrame:{value:new o(.14,.42,.12,.32)},uPxPerM:{value:150},uWallTop:n(e.wallTop),uWallBottom:n(e.wallBottom),uWallDots:n(e.wallDots),uWainscot:n(e.wainscot),uWainscotStripe:n(e.wainscotStripe),uRail:n(e.rail),uRailShade:n(e.railShade),uBaseboard:n(e.baseboard),uFloorA:n(e.floorA),uFloorB:n(e.floorB),uFloorGrout:n(e.floorGrout),uFloorLip:n(e.floorLip),uFrame0:n(e.frame),uFrameLight:n(e.frameLight),uFrameShade:n(e.frameShade),uOutline:n(e.outline)},vertexShader:S,fragmentShader:C,depthWrite:!0})}var w=`#7a4552`,T=`#5a3442`,E={W:[`10001`,`10001`,`10101`,`10101`,`01010`],A:[`010`,`101`,`111`,`101`,`101`],N:[`10001`,`11001`,`10101`,`10011`,`10001`],T:[`111`,`010`,`010`,`010`,`010`],E:[`111`,`100`,`110`,`100`,`111`],D:[`110`,`101`,`101`,`101`,`110`],R:[`110`,`101`,`110`,`101`,`101`],C:[`011`,`100`,`100`,`100`,`011`],U:[`101`,`101`,`101`,`101`,`111`],G:[`0111`,`1000`,`1011`,`1001`,`0111`],H:[`101`,`101`,`111`,`101`,`101`]};function D(e,t,n,r,i){e.fillStyle=i;for(let i of t){let t=E[i];t&&t.forEach((t,i)=>[...t].forEach((t,a)=>{t===`1`&&e.fillRect(n+a,r+i,1,1)})),n+=(t?.[0].length??3)+1}}var O=40,k=46;function A(e,t=`day`){e.clearRect(0,0,O,k),e.fillStyle=T,e.fillRect(5,1,30,39),e.fillStyle=`#fff6ee`,e.fillRect(6,2,28,37);let n=t===`night`?[`#2c2a5e`,`#353370`,`#3f3c80`,`#4a468e`]:t===`dusk`?[`#ffb08a`,`#ffc39a`,`#ffd3ab`,`#ffe2bd`]:[`#bfe3fb`,`#cdeafc`,`#dbf0fd`,`#e8f6fe`];n.forEach((t,r)=>{e.fillStyle=t,e.fillRect(8,4+Math.floor(33*r/n.length),24,Math.ceil(33/n.length))});let r=(t,n,r,i=`#ffffff`,a=`#e3eef8`)=>{e.fillStyle=i,e.fillRect(t,n+2,r,3),e.fillRect(t+2,n,Math.max(3,r-6),3),e.fillRect(t+1,n+1,r-2,3),e.fillStyle=a,e.fillRect(t+1,n+4,r-2,1)};if(t===`night`){e.fillStyle=`#fff6c8`;for(let[t,n]of[[2,3],[9,9],[5,15],[12,2],[3,24],[11,28],[20,25],[24,31],[6,33],[17,16]])e.fillRect(8+t,4+n,1,1);e.fillStyle=`#fff1a8`,e.fillRect(23,6,5,7),e.fillRect(22,7,7,5),e.fillStyle=n[0],e.fillRect(25,6,4,5),e.fillRect(26,7,4,4),r(19,25,10,`#5b578f`,`#4a467e`)}else if(t===`dusk`){for(let t=1;t<=7;t++){let n=Math.round(Math.sqrt(49-(t-.5)*(t-.5)));e.fillStyle=t>5?`#ff7a50`:`#ff9a5c`,e.fillRect(18-n,37-t,n*2,1)}e.fillStyle=`#ffc070`,e.fillRect(15,34,6,3),e.fillStyle=`rgba(255,122,80,0.35)`,e.fillRect(8,36,24,1),r(10,10,11,`#f5c6e6`,`#e3a9cf`),r(19,18,10,`#f5c6e6`,`#e3a9cf`)}else e.fillStyle=`#ffe58a`,e.fillRect(24,6,5,5),e.fillRect(23,7,7,3),e.fillRect(25,5,3,7),e.fillStyle=`#ffd23f`,e.fillRect(25,7,3,3),r(10,10,11),r(19,25,10);e.fillStyle=`#fff6ee`,e.fillRect(19,4,2,33),e.fillRect(8,19,24,2),e.fillStyle=`rgba(122,69,82,0.35)`,e.fillRect(21,4,1,33),e.fillRect(8,21,24,1),e.fillStyle=`rgba(255,255,255,0.75)`,e.fillRect(10,32,1,3),e.fillRect(11,31,1,2),e.fillStyle=T,e.fillRect(3,39,34,4),e.fillStyle=`#f7d9cc`,e.fillRect(4,40,32,2);let i=(t,n)=>{for(let r=0;r<40;r++){let i=r>39*.55&&r<24.18,a=r>17.55&&r<29.25?4:7,o=n?t+7-a:t;e.fillStyle=T,e.fillRect(o,r,a,1),e.fillStyle=i?`#ffd23f`:r%6<3?`#ffb3cf`:`#ff9cc0`,e.fillRect(o+ +!!n,r,a-1,1)}};i(0,!1),i(33,!0),e.fillStyle=T,e.fillRect(0,0,O,2),e.fillStyle=`#ffd23f`,e.fillRect(0,0,2,2),e.fillRect(38,0,2,2)}var j=32,M=47;function N(e,t){e.clearRect(0,0,j,M),e.fillStyle=T,e.fillRect(0,1,j,46),e.fillStyle=`#fff1cf`,e.fillRect(1,2,30,44),e.fillStyle=`#f6dfae`;for(let t=0;t<4;t++)e.fillRect(30-t,45-(3-t),1+t,1);e.fillStyle=`rgba(122,69,82,0.12)`,e.fillRect(1,44,30,1),e.fillStyle=`rgba(214,239,255,0.9)`,e.fillRect(2,0,6,3),e.fillRect(24,0,6,3),D(e,`WANTED`,3,4,`#d6336c`),e.fillStyle=T,e.fillRect(3,10,26,24),e.fillStyle=`#ffe2c2`,e.fillRect(4,11,24,22),e.fillStyle=`rgba(122,69,82,0.12)`;for(let t=14;t<33;t+=4)e.fillRect(4,t,24,1);if(t){let n=t.size.x,r=t.size.y,i=Math.max(1,t.size.z),a=Math.min(22/n,21/r),o=Math.max(1,Math.round(n*a)),s=Math.max(1,Math.round(r*a)),c=4+Math.floor((24-o)/2),l=33-s;for(let u=0;u<s;u++)for(let d=0;d<o;d++){let o=Math.min(n-1,Math.floor((d+.5)/a)),f=Math.min(r-1,Math.floor((s-1-u+.5)/a)),p=0;for(let e=i-1;e>=0&&!p;e--)p=t.data[o+f*n+e*n*r];p&&(e.fillStyle=`#${(t.palette[p-1]??0x999999).toString(16).padStart(6,`0`)}`,e.fillRect(c+d,l+u,1,1))}}else e.fillStyle=w,e.fillRect(14,18,4,6),e.fillRect(15,26,2,2);D(e,`REWARD`,4,35,w)}function P(e,t){if(t<=0)return;let n=`#e8364f`;if(e.fillStyle=`rgba(255,241,207,0.8)`,e.fillRect(2,23,28,8),e.fillStyle=n,e.fillRect(1,22,30,1),e.fillRect(1,31,30,1),e.fillRect(1,22,1,10),e.fillRect(30,22,1,10),e.clearRect(7,22,2,1),e.clearRect(30,25,1,2),e.clearRect(17,31,3,1),D(e,`CAUGHT`,4,25,n),t>1){let n=Math.min(12,t),r=3;for(let t=0;t<n;t++)if(t%5==4){for(let t=0;t<4;t++)e.fillRect(r-9+t*2,44-t,2,1);r+=2}else e.fillRect(r,41,1,4),r+=2}}var F={k:260,damp:9,settle:4e-4};function I(){let t=new d;t.name=`room-decor`;let n=new c(1,1),a=(a,o)=>{let c=document.createElement(`canvas`);c.width=a,c.height=o;let l=c.getContext(`2d`);l.imageSmoothingEnabled=!1;let u=function(t){let n=new s(t);return n.magFilter=e,n.minFilter=e,n.generateMipmaps=!1,n.colorSpace=r,n}(c),d=new i({map:u,transparent:!0,toneMapped:!1,depthWrite:!1}),f=new p(n,d);return f.frustumCulled=!1,f.renderOrder=-9.5,t.add(f),{g:l,tex:u,mat:d,mesh:f}},o=a(O,k),l=a(j,M);A(o.g),o.tex.needsUpdate=!0;let u=new Map([[o.mesh,{y:0,vy:0,r:0,vr:0,baseY:0,baseX:0}],[l.mesh,{y:0,vy:0,r:0,vr:0,baseY:0,baseX:0}]]),f=3;N(l.g,null),l.tex.needsUpdate=!0;let m=null,h=0,g=()=>{N(l.g,m),P(l.g,h),l.tex.needsUpdate=!0};return{group:t,layout(e,t,n){let r=e.right-e.left,i=Math.max(.6,e.ceiling-t),a=Math.min(O/k*1.3,i*.5*(O/k),r*.4),s=k/O*a;o.mesh.scale.set(a,s,1),o.mesh.position.set(e.left+Math.max(a*.6,r*.26),t+i*.56,n),f=r;let c=Math.min(j/M*.85,i*.33*(j/M),r*.27),d=M/j*c;l.mesh.scale.set(c,d,1),l.mesh.position.set(e.right-Math.max(c*.75,r*.22),t+i*.44,n),l.mesh.rotation.z=0,l.mesh.visible=r>a+c+.35;for(let[e,t]of u)t.baseX=e.position.x,t.baseY=e.position.y,e.position.y=t.baseY+t.y},impact(e,t,n){let r=Math.max(0,Math.min(1,e));if(!(r<.3))for(let[e,i]of u){let a=1-Math.min(1,Math.abs(t-i.baseX)/Math.max(1.2,f*.6)),o=(n?1:.55)*(.35+.65*a)*r;i.vy+=o*1.6,i.vr+=o*(t<i.baseX?-1:1)*4.5*(e===l.mesh?1.4:.6)}},update(e){let t=Math.min(e,1/30);for(let[e,n]of u)(n.vy||n.y||n.vr||n.r)&&(n.vy+=(-F.k*n.y-F.damp*n.vy)*t,n.y+=n.vy*t,n.vr+=(-F.k*n.r-F.damp*n.vr)*t,n.r+=n.vr*t,Math.abs(n.y)+Math.abs(n.vy)*.05<F.settle&&Math.abs(n.r)+Math.abs(n.vr)*.05<F.settle&&(n.y=n.vy=n.r=n.vr=0),e.position.y=n.baseY+n.y,e.rotation.z=n.r)},setTime(e,t){A(o.g,e),o.tex.needsUpdate=!0,o.mat.color.setHex(t),l.mat.color.setHex(t)},setPoster(e){m=e,h=0,g()},setKos(e){let t=e>h;if(h=Math.max(0,e),g(),t){let e=u.get(l.mesh);e&&(e.vy+=2.2,e.vr+=3.2);let t=u.get(o.mesh);t&&(t.vy+=.6,t.vr-=.8)}},dispose(){for(let e of[o,l])e.tex.dispose(),e.mat.dispose();n.dispose(),t.removeFromParent()}}}var L=null,R=null;function z(e,t,n){if(t!==`zap`&&t!==`splash`&&t!==`tickle`)try{L?.impact(e,n,t===`smash`)}catch(e){console.warn(`[room] impact:`,e)}}var B=0;function V(e){B=e;try{L?.setKos(e)}catch(e){console.warn(`[room] kos:`,e)}}var H=`day`,U=null;function W(e){if(v[e]){H=e;try{U?.(e)}catch(e){console.warn(`[room] time:`,e)}}}function G(){return H}var K={day:0xffffff,dusk:0xfff0e6,night:0xc9c4ec},q={day:{hemi:0xfff6f0,key:0xfff3e8,shadow:7222344},dusk:{hemi:0xffe7d8,key:0xffd9b8,shadow:8010302},night:{hemi:0xd8d6ff,key:0xc8c4ff,shadow:1972288}};function J(e){B=0,R=e;try{L?.setPoster(e)}catch(e){console.warn(`[room] poster:`,e)}}var Y=1,X=2,Z=.85,re=.15,ie=-.6,ae=.34,Q=e=>{let{scene:t}=e,{Jolt:r,bodyInterface:i}=e.physics,o=new d;o.name=`room`;let s=new c(1,1),y=ne(),b=new p(s,y);b.name=`room-backdrop`,b.frustumCulled=!1,b.renderOrder=-10,o.add(b);let x=I();o.add(x.group),L=x,R&&x.setPoster(R),B&&x.setKos(B);let S=new n({color:7222344,opacity:.16,depthWrite:!1}),C=new p(s,S);C.name=`room-shadow-catcher`,C.receiveShadow=!0,C.frustumCulled=!1,C.renderOrder=-9,o.add(C);let w=new u(0xfff6f0,0xf3d2c4,1.6);o.add(w);let T=new a(-.24,.3,1).normalize(),E=new l(0xfff3e8,1.5);E.castShadow=!0;let D=E.shadow,O=Math.min(window.innerWidth,window.innerHeight)<600;D.mapSize.set(O?1024:2048,O?1024:2048),D.radius=5,D.bias=-5e-4,D.normalBias=.01,o.add(E,E.target);let k=[],A=(e,t,n,a)=>{let o=new r.Vec3(e,t,X),s=new r.BoxShape(o,.05),c=new r.RVec3(n,a,0),l=new r.Quat(0,0,0,1),u=new r.BodyCreationSettings(s,c,l,r.EMotionType_Static,0);u.mFriction=Z,u.mRestitution=re;let d=i.CreateBody(u),f=new r.BodyID(d.GetID().GetIndexAndSequenceNumber());i.AddBody(f,r.EActivation_DontActivate),k.push(f),r.destroy(u),r.destroy(o),r.destroy(c),r.destroy(l)},j=()=>{for(let e of k)i.IsAdded(e)&&i.RemoveBody(e),i.DestroyBody(e),r.destroy(e);k=[]},M=e=>{j();let t=Y,n=(e.left+e.right)/2,r=e.width/2+2,i=e.height/2+2;A(r,t/2,n,e.floor-t/2),A(r,t/2,n,e.ceiling+t/2),A(t/2,i,e.left-t/2,e.floor+e.height/2),A(t/2,i,e.right+t/2,e.floor+e.height/2);let a=m(),o=ee(),s=a.right-a.left,c=a.top-a.bottom,l=(a.left+a.right)/2,u=(a.bottom+a.top)/2;b.scale.set(s+1,c+1,1),b.position.set(l,u,ie);let d=a.top+.5;C.scale.set(s+1,d-e.floor,1),C.position.set(l,(d+e.floor)/2,-.59);let f=y.uniforms;f.uBounds.value.set(e.left,e.right,e.floor,e.ceiling),f.uFrame.value.set(o.wall,o.floorBand,o.ceilingBand,ae),f.uPxPerM.value=e.pxPerMeter,x.layout(e,e.floor+Math.min(.7,Math.max(.42,(e.ceiling-e.floor)*.2)),-.595),E.target.position.set(l,u,0),E.position.copy(E.target.position).addScaledVector(T,10);let p=D.camera;p.left=-(s/2+1),p.right=s/2+1,p.top=c/2+1,p.bottom=-(c/2+1),p.near=1,p.far=20,p.updateProjectionMatrix(),w.position.set(l,e.ceiling,2)};M(h());let N=g(M),P=t.background;t.background=new f(_.frame);let F=t.background,z=v[H],V=z,W=1,G=e=>{te(y,z,V,e),F.setHex(z.frame).lerp(new f(V.frame),e)},J=e=>{let t={},n=new f,r=new f;for(let e of Object.keys(z))n.setHex(z[e]),r.setHex(V[e]),t[e]=n.lerp(r,W).getHex();z=t,V=v[e],W=0,x.setTime(e,K[e]),w.color.setHex(q[e].hemi),E.color.setHex(q[e].key),S.color.setHex(q[e].shadow)};U=J,G(1),H!==`day`&&(x.setTime(H,K[H]),w.color.setHex(q[H].hemi),E.color.setHex(q[H].key),S.color.setHex(q[H].shadow));let Q=!1,$={object3d:o,update(e){if(x.update(e),W<1){W=Math.min(1,W+e/1.2);let t=W*W*(3-2*W);G(t),W>=1&&G(1)}},dispose(){Q||(Q=!0,N(),j(),s.dispose(),y.dispose(),x.dispose(),L===x&&(L=null),U===J&&(U=null),S.dispose(),E.shadow.map?.dispose(),E.dispose(),w.dispose(),t.background===F&&(t.background=P),o.removeFromParent())}};return e.add($),$};export{Q as createRoom,G as getRoomTime,z as roomImpact,V as setRoomKos,J as setRoomPoster,W as setRoomTime};