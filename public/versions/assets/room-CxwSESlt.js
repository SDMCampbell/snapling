import{A as e,C as t,F as n,G as r,L as i,M as a,R as o,S as s,W as c,a as l,h as u,l as d,m as f,s as p,w as m}from"./vendor-three-D4BA44Ny.js";import{i as h,n as g,o as _,r as v}from"./bounds-BUAcyd3X.js";var y={wallTop:0xfbe3da,wallBottom:0xf6d2c6,wallDots:0xfff0ea,wainscot:0xf1c3b5,wainscotStripe:0xf5cdc0,rail:0xfff6ee,railShade:0xe6aa9a,baseboard:0xfff3ea,floorA:0xf2c299,floorB:0xf7d1ae,floorGrout:0xe2a882,floorLip:0xd79473,frame:0xe9a99a,frameLight:0xf4c3b6,frameShade:0xcf8d80,outline:8013138},b={day:y,dusk:{wallTop:0xffc6a4,wallBottom:0xf6ad98,wallDots:0xffd8c0,wainscot:0xe79a8c,wainscotStripe:0xeda596,rail:0xffe4d2,railShade:0xc8776e,baseboard:0xffdecc,floorA:0xe3a07e,floorB:0xeaaf8d,floorGrout:0xcd866b,floorLip:0xba715f,frame:0xe08a84,frameLight:0xeea69c,frameShade:0xbd6c68,outline:7223882},night:{wallTop:7236264,wallBottom:8221872,wallDots:9209538,wainscot:6643100,wainscotStripe:7235238,rail:0xa7a1d8,railShade:4932734,baseboard:0x9c95d0,floorA:9138335,floorB:9993642,floorGrout:7165317,floorLip:5981554,frame:5919892,frameLight:7762610,frameShade:4406648,outline:3024464}},x={wallTop:`uWallTop`,wallBottom:`uWallBottom`,wallDots:`uWallDots`,wainscot:`uWainscot`,wainscotStripe:`uWainscotStripe`,rail:`uRail`,railShade:`uRailShade`,baseboard:`uBaseboard`,floorA:`uFloorA`,floorB:`uFloorB`,floorGrout:`uFloorGrout`,floorLip:`uFloorLip`,frame:`uFrame0`,frameLight:`uFrameLight`,frameShade:`uFrameShade`,outline:`uOutline`},S=new p,C=new p;function w(e,t,n,r){for(let i of Object.keys(x)){let a=e.uniforms[x[i]];a&&(S.setHex(t[i]),C.setHex(n[i]),a.value.copy(S).lerp(C,r))}}var T=`
varying vec2 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xy;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`,E=`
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
`;function D(){let e=y,t=e=>({value:new p(e)});return new i({uniforms:{uBounds:{value:new r(-1.5,1.5,0,3)},uFrame:{value:new r(.14,.42,.12,.32)},uPxPerM:{value:150},uWallTop:t(e.wallTop),uWallBottom:t(e.wallBottom),uWallDots:t(e.wallDots),uWainscot:t(e.wainscot),uWainscotStripe:t(e.wainscotStripe),uRail:t(e.rail),uRailShade:t(e.railShade),uBaseboard:t(e.baseboard),uFloorA:t(e.floorA),uFloorB:t(e.floorB),uFloorGrout:t(e.floorGrout),uFloorLip:t(e.floorLip),uFrame0:t(e.frame),uFrameLight:t(e.frameLight),uFrameShade:t(e.frameShade),uOutline:t(e.outline)},vertexShader:T,fragmentShader:E,depthWrite:!0})}var O=`#7a4552`,k=`#5a3442`,A={W:[`10001`,`10001`,`10101`,`10101`,`01010`],A:[`010`,`101`,`111`,`101`,`101`],N:[`10001`,`11001`,`10101`,`10011`,`10001`],T:[`111`,`010`,`010`,`010`,`010`],E:[`111`,`100`,`110`,`100`,`111`],D:[`110`,`101`,`101`,`101`,`110`],R:[`110`,`101`,`110`,`101`,`101`],C:[`011`,`100`,`100`,`100`,`011`],U:[`101`,`101`,`101`,`101`,`111`],G:[`0111`,`1000`,`1011`,`1001`,`0111`],H:[`101`,`101`,`111`,`101`,`101`]};function j(e,t,n,r,i){e.fillStyle=i;for(let i of t){let t=A[i];t&&t.forEach((t,i)=>[...t].forEach((t,a)=>{t===`1`&&e.fillRect(n+a,r+i,1,1)})),n+=(t?.[0].length??3)+1}}var M=40,N=46;function P(e,t=`day`){e.clearRect(0,0,M,N),e.fillStyle=k,e.fillRect(5,1,30,39),e.fillStyle=`#fff6ee`,e.fillRect(6,2,28,37);let n=t===`night`?[`#2c2a5e`,`#353370`,`#3f3c80`,`#4a468e`]:t===`dusk`?[`#ffb08a`,`#ffc39a`,`#ffd3ab`,`#ffe2bd`]:[`#bfe3fb`,`#cdeafc`,`#dbf0fd`,`#e8f6fe`];n.forEach((t,r)=>{e.fillStyle=t,e.fillRect(8,4+Math.floor(33*r/n.length),24,Math.ceil(33/n.length))});let r=(t,n,r,i=`#ffffff`,a=`#e3eef8`)=>{e.fillStyle=i,e.fillRect(t,n+2,r,3),e.fillRect(t+2,n,Math.max(3,r-6),3),e.fillRect(t+1,n+1,r-2,3),e.fillStyle=a,e.fillRect(t+1,n+4,r-2,1)};if(t===`night`){e.fillStyle=`#fff6c8`;for(let[t,n]of[[2,3],[9,9],[5,15],[12,2],[3,24],[11,28],[20,25],[24,31],[6,33],[17,16]])e.fillRect(8+t,4+n,1,1);e.fillStyle=`#fff1a8`,e.fillRect(23,6,5,7),e.fillRect(22,7,7,5),e.fillStyle=n[0],e.fillRect(25,6,4,5),e.fillRect(26,7,4,4),r(19,25,10,`#5b578f`,`#4a467e`)}else if(t===`dusk`){for(let t=1;t<=7;t++){let n=Math.round(Math.sqrt(49-(t-.5)*(t-.5)));e.fillStyle=t>5?`#ff7a50`:`#ff9a5c`,e.fillRect(18-n,37-t,n*2,1)}e.fillStyle=`#ffc070`,e.fillRect(15,34,6,3),e.fillStyle=`rgba(255,122,80,0.35)`,e.fillRect(8,36,24,1),r(10,10,11,`#f5c6e6`,`#e3a9cf`),r(19,18,10,`#f5c6e6`,`#e3a9cf`)}else e.fillStyle=`#ffe58a`,e.fillRect(24,6,5,5),e.fillRect(23,7,7,3),e.fillRect(25,5,3,7),e.fillStyle=`#ffd23f`,e.fillRect(25,7,3,3),r(10,10,11),r(19,25,10);e.fillStyle=`#fff6ee`,e.fillRect(19,4,2,33),e.fillRect(8,19,24,2),e.fillStyle=`rgba(122,69,82,0.35)`,e.fillRect(21,4,1,33),e.fillRect(8,21,24,1),e.fillStyle=`rgba(255,255,255,0.75)`,e.fillRect(10,32,1,3),e.fillRect(11,31,1,2),e.fillStyle=k,e.fillRect(3,39,34,4),e.fillStyle=`#f7d9cc`,e.fillRect(4,40,32,2);let i=(t,n)=>{for(let r=0;r<40;r++){let i=r>39*.55&&r<24.18,a=r>17.55&&r<29.25?4:7,o=n?t+7-a:t;e.fillStyle=k,e.fillRect(o,r,a,1),e.fillStyle=i?`#ffd23f`:r%6<3?`#ffb3cf`:`#ff9cc0`,e.fillRect(o+ +!!n,r,a-1,1)}};i(0,!1),i(33,!0),e.fillStyle=k,e.fillRect(0,0,M,2),e.fillStyle=`#ffd23f`,e.fillRect(0,0,2,2),e.fillRect(38,0,2,2)}var F=32,I=47;function L(e,t){e.clearRect(0,0,F,I),e.fillStyle=k,e.fillRect(0,1,F,46),e.fillStyle=`#fff1cf`,e.fillRect(1,2,30,44),e.fillStyle=`#f6dfae`;for(let t=0;t<4;t++)e.fillRect(30-t,45-(3-t),1+t,1);e.fillStyle=`rgba(122,69,82,0.12)`,e.fillRect(1,44,30,1),e.fillStyle=`rgba(214,239,255,0.9)`,e.fillRect(2,0,6,3),e.fillRect(24,0,6,3),j(e,`WANTED`,3,4,`#d6336c`),e.fillStyle=k,e.fillRect(3,10,26,24),e.fillStyle=`#ffe2c2`,e.fillRect(4,11,24,22),e.fillStyle=`rgba(122,69,82,0.12)`;for(let t=14;t<33;t+=4)e.fillRect(4,t,24,1);if(t){let n=t.size.x,r=t.size.y,i=Math.max(1,t.size.z),a=Math.min(22/n,21/r),o=Math.max(1,Math.round(n*a)),s=Math.max(1,Math.round(r*a)),c=4+Math.floor((24-o)/2),l=33-s;for(let u=0;u<s;u++)for(let d=0;d<o;d++){let o=Math.min(n-1,Math.floor((d+.5)/a)),f=Math.min(r-1,Math.floor((s-1-u+.5)/a)),p=0;for(let e=i-1;e>=0&&!p;e--)p=t.data[o+f*n+e*n*r];p&&(e.fillStyle=`#${(t.palette[p-1]??0x999999).toString(16).padStart(6,`0`)}`,e.fillRect(c+d,l+u,1,1))}}else e.fillStyle=O,e.fillRect(14,18,4,6),e.fillRect(15,26,2,2);j(e,`REWARD`,4,35,O)}function R(e,t){if(t<=0)return;let n=`#e8364f`;if(e.fillStyle=`rgba(255,241,207,0.8)`,e.fillRect(2,23,28,8),e.fillStyle=n,e.fillRect(1,22,30,1),e.fillRect(1,31,30,1),e.fillRect(1,22,1,10),e.fillRect(30,22,1,10),e.clearRect(7,22,2,1),e.clearRect(30,25,1,2),e.clearRect(17,31,3,1),j(e,`CAUGHT`,4,25,n),t>1){let n=Math.min(12,t),r=3;for(let t=0;t<n;t++)if(t%5==4){for(let t=0;t<4;t++)e.fillRect(r-9+t*2,44-t,2,1);r+=2}else e.fillRect(r,41,1,4),r+=2}}var z={k:260,damp:9,settle:4e-4};function ee(){let r=new f;r.name=`room-decor`;let i=new e(1,1),a=(e,a)=>{let o=document.createElement(`canvas`);o.width=e,o.height=a;let c=o.getContext(`2d`);c.imageSmoothingEnabled=!1;let u=function(e){let t=new l(e);return t.magFilter=m,t.minFilter=m,t.generateMipmaps=!1,t.colorSpace=n,t}(o),d=new t({map:u,transparent:!0,toneMapped:!1,depthWrite:!1}),f=new s(i,d);return f.frustumCulled=!1,f.renderOrder=-9.5,r.add(f),{g:c,tex:u,mat:d,mesh:f}},o=a(M,N),c=a(F,I);P(o.g),o.tex.needsUpdate=!0;let u=new Map([[o.mesh,{y:0,vy:0,r:0,vr:0,baseY:0,baseX:0}],[c.mesh,{y:0,vy:0,r:0,vr:0,baseY:0,baseX:0}]]),d=3;L(c.g,null),c.tex.needsUpdate=!0;let p=null,h=0,g=()=>{L(c.g,p),R(c.g,h),c.tex.needsUpdate=!0};return{group:r,layout(e,t,n){let r=e.right-e.left,i=Math.max(.6,e.ceiling-t),a=Math.min(M/N*1.3,i*.5*(M/N),r*.4),s=N/M*a;o.mesh.scale.set(a,s,1),o.mesh.position.set(e.left+Math.max(a*.6,r*.26),t+i*.56,n),d=r;let l=Math.min(F/I*.85,i*.33*(F/I),r*.27),f=I/F*l;c.mesh.scale.set(l,f,1),c.mesh.position.set(e.right-Math.max(l*.75,r*.22),t+i*.44,n),c.mesh.rotation.z=0,c.mesh.visible=r>a+l+.35;for(let[e,t]of u)t.baseX=e.position.x,t.baseY=e.position.y,e.position.y=t.baseY+t.y},impact(e,t,n){let r=Math.max(0,Math.min(1,e));if(!(r<.3))for(let[e,i]of u){let a=1-Math.min(1,Math.abs(t-i.baseX)/Math.max(1.2,d*.6)),o=(n?1:.55)*(.35+.65*a)*r;i.vy+=o*1.6,i.vr+=o*(t<i.baseX?-1:1)*4.5*(e===c.mesh?1.4:.6)}},update(e){let t=Math.min(e,1/30);for(let[e,n]of u)(n.vy||n.y||n.vr||n.r)&&(n.vy+=(-z.k*n.y-z.damp*n.vy)*t,n.y+=n.vy*t,n.vr+=(-z.k*n.r-z.damp*n.vr)*t,n.r+=n.vr*t,Math.abs(n.y)+Math.abs(n.vy)*.05<z.settle&&Math.abs(n.r)+Math.abs(n.vr)*.05<z.settle&&(n.y=n.vy=n.r=n.vr=0),e.position.y=n.baseY+n.y,e.rotation.z=n.r)},setTime(e,t){P(o.g,e),o.tex.needsUpdate=!0,o.mat.color.setHex(t),c.mat.color.setHex(t)},setPoster(e){p=e,h=0,g()},setKos(e){let t=e>h;if(h=Math.max(0,e),g(),t){let e=u.get(c.mesh);e&&(e.vy+=2.2,e.vr+=3.2);let t=u.get(o.mesh);t&&(t.vy+=.6,t.vr-=.8)}},dispose(){for(let e of[o,c])e.tex.dispose(),e.mat.dispose();i.dispose(),r.removeFromParent()}}}var B=10,V=14,H=`#5a3442`,U=[[`#e8584f`,`#fff3e0`,`#b8403a`],[`#45b6a9`,`#fff3e0`,`#2f8a80`],[`#f4b63f`,`#e8584f`,`#c98d24`]];function W(e,t){e.clearRect(0,0,B,V),e.fillStyle=H,e.fillRect(1,0,8,V),e.fillRect(0,1,B,12),e.fillStyle=`#d9dde8`,e.fillRect(1,1,8,2),e.fillRect(1,11,8,2),e.fillStyle=`#f6f8fc`,e.fillRect(2,1,3,1),e.fillStyle=`#a9aec0`,e.fillRect(1,2,8,1),e.fillRect(1,12,8,1);let[n,r,i]=t;e.fillStyle=n,e.fillRect(1,3,8,8),e.fillStyle=i,e.fillRect(7,3,2,8),e.fillStyle=r,e.fillRect(1,6,8,2),e.fillStyle=`rgba(255,255,255,0.45)`,e.fillRect(2,3,1,8),e.fillStyle=r,e.fillRect(4,9,2,1),e.fillRect(4,10,2,1),e.fillRect(3,9,1,1),e.fillRect(6,10,1,1)}var G={px:.019,mass:.35,friction:.55,restitution:.25,settle:2.2,maxDown:7,clankSpeed:.9};function te(r){let{Jolt:i,bodyInterface:o}=r.physics,u=new f;u.name=`room-cans`;let d=new e(1,1),p=[],h=U.map(e=>{let r=document.createElement(`canvas`);r.width=B,r.height=V;let i=r.getContext(`2d`);i.imageSmoothingEnabled=!1,W(i,e);let a=new l(r);a.magFilter=m,a.minFilter=m,a.generateMipmaps=!1,a.colorSpace=n,p.push(a);let o=new t({map:a,transparent:!0,alphaTest:.5,toneMapped:!1});return o.shadowSide=2,o}),g=B*G.px,_=V*G.px,v=new Set,y=e=>{for(let t of v)try{t(e)}catch(e){console.error(`[room] prop listener`,e)}},b=null,x=[],S=new i.Vec3(0,0,0),C=new i.RVec3(0,0,0),w=new i.Quat(0,0,0,1),T=0,E=0,D=!1,O=[[-1,0],[0,0],[1,0],[-.5,1],[.5,1],[0,2]],k=(e,t)=>t.set(T+O[e][0]*(g+.006),E+_/2+O[e][1]*(_+.002)+.001,0);for(let e=0;e<O.length;e++){let t=new i.Vec3(g/2,_/2,.15),n=new i.BoxShape(t,.01),r=new i.RVec3(0,-50-e,0),a=new i.BodyCreationSettings(n,r,w,i.EMotionType_Dynamic,1);a.mAllowedDOFs=i.EAllowedDOFs_Plane2D,a.mMotionQuality=i.EMotionQuality_LinearCast,a.mFriction=G.friction,a.mRestitution=G.restitution,a.mAngularDamping=.4,a.mOverrideMassProperties=i.EOverrideMassProperties_CalculateInertia,a.mMassPropertiesOverride.mMass=G.mass;let l=o.CreateBody(a);i.destroy(a),i.destroy(t),i.destroy(r);let f=new i.BodyID(l.GetID().GetIndexAndSequenceNumber());o.AddBody(f,i.EActivation_DontActivate);let p=new s(d,h[e%h.length]);p.scale.set(g,_,1),p.castShadow=!0,p.frustumCulled=!1,p.renderOrder=-1,u.add(p),x.push({id:f,body:l,mesh:p,rest:new c,down:!1,moving:!1})}let A=()=>{for(let e=0;e<x.length;e++){let t=x[e];k(e,t.rest),C.Set(t.rest.x,t.rest.y,0),o.SetPositionAndRotation(t.id,C,w,i.EActivation_DontActivate),S.Set(0,0,0),o.SetLinearVelocity(t.id,S),o.SetAngularVelocity(t.id,S),t.down=!1,t.moving=!1}N()},j=new c,M=new a,N=()=>{for(let e of x){let t=e.body.GetPosition(),n=e.body.GetRotation();e.mesh.position.set(t.GetX(),t.GetY(),-.02),M.set(n.GetX(),n.GetY(),n.GetZ(),n.GetW()),e.mesh.quaternion.copy(M)}},P=0,F=0,I=-1,L=0,R=0,z=new c,ee=e=>{let t=e.body.GetRotation();return 2*Math.atan2(t.GetZ(),t.GetW())},H={group:u,layout(e){let t=e.right-e.left;T=e.right-Math.max(g*1.9,Math.min(.75,t*.17)),E=e.floor,D=!0,A()},update(e){if(!D)return;R+=e;let t=!1,n=0;for(let e of x){let r=e.body.GetPosition();if(!Number.isFinite(r.GetX()+r.GetY())||r.GetY()<E-1){A();return}let i=e.body.GetLinearVelocity(),a=Math.hypot(i.GetX(),i.GetY());(a>.08||Math.abs(e.body.GetAngularVelocity().GetZ())>.3)&&(t=!0),a>G.clankSpeed&&!e.moving&&y({type:`clank`,strength:Math.min(1,a/5),x:r.GetX(),y:r.GetY()}),e.moving=a>G.clankSpeed*.5;let o=Math.abs(ee(e));(Math.abs(r.GetX()-e.rest.x)>g*.9||r.GetY()<e.rest.y-_*.45||o>.9&&o<Math.PI*2-.9)&&!e.down&&(e.down=!0,P++,F=0,z.set(r.GetX(),r.GetY(),0),I<0&&(I=R)),e.down&&n++}if(P>0&&(F+=e)>.5&&(y({type:`knock`,count:P,total:n,sweep:n===x.length,x:z.x,y:z.y}),P=0),I>=0&&((L=t?0:L+e)>G.settle||R-I>G.maxDown)){let e=b?.();(!e||Math.abs(e.x-T)>g*2.6)&&P===0&&H.restack()}N()},restack(){if(D){for(let e of x)if(e.down||e.moving){let t=e.body.GetPosition();j.set(t.GetX(),t.GetY(),0);try{r.burst(`dust`,j)}catch{}}A();for(let e of x){try{r.burst(`sparkle`,e.rest)}catch{}break}I=-1,L=0,P=0}},onEvent(e){return v.add(e),()=>v.delete(e)},setCreature(e){b=e},dispose(){for(let e of x)o.IsAdded(e.id)&&o.RemoveBody(e.id),o.DestroyBody(e.id),i.destroy(e.id);x.length=0,i.destroy(S),i.destroy(C),i.destroy(w);for(let e of p)e.dispose();for(let e of h)e.dispose();d.dispose(),v.clear(),u.removeFromParent()}};return H}var K=null,q=null;function J(e,t,n){if(t!==`zap`&&t!==`splash`&&t!==`tickle`)try{K?.impact(e,n,t===`smash`)}catch(e){console.warn(`[room] impact:`,e)}}var Y=0;function ne(e){Y=e;try{K?.setKos(e)}catch(e){console.warn(`[room] kos:`,e)}}var X=`day`,Z=null;function re(e){if(b[e]){X=e;try{Z?.(e)}catch(e){console.warn(`[room] time:`,e)}}}function ie(){return X}var ae={day:0xffffff,dusk:0xfff0e6,night:0xc9c4ec},Q={day:{hemi:0xfff6f0,key:0xfff3e8,shadow:7222344},dusk:{hemi:0xffe7d8,key:0xffd9b8,shadow:8010302},night:{hemi:0xd8d6ff,key:0xc8c4ff,shadow:1972288}},$=null,oe=new Set;function se(e){return oe.add(e),()=>oe.delete(e)}var ce=null;function le(e){ce=e,$?.setCreature(e)}function ue(){try{$?.restack()}catch(e){console.warn(`[room] restack:`,e)}}function de(e){Y=0,q=e;try{K?.setPoster(e)}catch(e){console.warn(`[room] poster:`,e)}}var et=1,tt=2,nt=.85,rt=.15,it=-.6,at=.34,ot=t=>{let{scene:n}=t,{Jolt:r,bodyInterface:i}=t.physics,a=new f;a.name=`room`;let l=new e(1,1),m=D(),x=new s(l,m);x.name=`room-backdrop`,x.frustumCulled=!1,x.renderOrder=-10,a.add(x);let S=ee();a.add(S.group),K=S,q&&S.setPoster(q),Y&&S.setKos(Y);let C=null;try{C=te(t),a.add(C.group),C.setCreature(ce),C.onEvent(e=>{for(let t of oe)try{t(e)}catch(e){console.error(`[room] prop listener`,e)}}),$=C}catch(e){console.warn(`[room] props failed (the room works without them):`,e),C=null}let T=new o({color:7222344,opacity:.16,depthWrite:!1}),E=new s(l,T);E.name=`room-shadow-catcher`,E.receiveShadow=!0,E.frustumCulled=!1,E.renderOrder=-9,a.add(E);let O=new u(0xfff6f0,0xf3d2c4,1.6);a.add(O);let k=new c(-.24,.3,1).normalize(),A=new d(0xfff3e8,1.5);A.castShadow=!0;let j=A.shadow,M=Math.min(window.innerWidth,window.innerHeight)<600;j.mapSize.set(M?1024:2048,M?1024:2048),j.radius=5,j.bias=-5e-4,j.normalBias=.01,a.add(A,A.target);let N=[],P=(e,t,n,a)=>{let o=new r.Vec3(e,t,tt),s=new r.BoxShape(o,.05),c=new r.RVec3(n,a,0),l=new r.Quat(0,0,0,1),u=new r.BodyCreationSettings(s,c,l,r.EMotionType_Static,0);u.mFriction=nt,u.mRestitution=rt;let d=i.CreateBody(u),f=new r.BodyID(d.GetID().GetIndexAndSequenceNumber());i.AddBody(f,r.EActivation_DontActivate),N.push(f),r.destroy(u),r.destroy(o),r.destroy(c),r.destroy(l)},F=()=>{for(let e of N)i.IsAdded(e)&&i.RemoveBody(e),i.DestroyBody(e),r.destroy(e);N=[]},I=e=>{F();let t=et,n=(e.left+e.right)/2,r=e.width/2+2,i=e.height/2+2;P(r,t/2,n,e.floor-t/2),P(r,t/2,n,e.ceiling+t/2),P(t/2,i,e.left-t/2,e.floor+e.height/2),P(t/2,i,e.right+t/2,e.floor+e.height/2);let a=h(),o=v(),s=a.right-a.left,c=a.top-a.bottom,l=(a.left+a.right)/2,u=(a.bottom+a.top)/2;x.scale.set(s+1,c+1,1),x.position.set(l,u,it);let d=a.top+.5;E.scale.set(s+1,d-e.floor,1),E.position.set(l,(d+e.floor)/2,-.59);let f=m.uniforms;f.uBounds.value.set(e.left,e.right,e.floor,e.ceiling),f.uFrame.value.set(o.wall,o.floorBand,o.ceilingBand,at),f.uPxPerM.value=e.pxPerMeter,S.layout(e,e.floor+Math.min(.7,Math.max(.42,(e.ceiling-e.floor)*.2)),-.595),C?.layout(e),A.target.position.set(l,u,0),A.position.copy(A.target.position).addScaledVector(k,10);let p=j.camera;p.left=-(s/2+1),p.right=s/2+1,p.top=c/2+1,p.bottom=-(c/2+1),p.near=1,p.far=20,p.updateProjectionMatrix(),O.position.set(l,e.ceiling,2)};I(g());let L=_(I),R=n.background;n.background=new p(y.frame);let z=n.background,B=b[X],V=B,H=1,U=e=>{w(m,B,V,e),z.setHex(B.frame).lerp(new p(V.frame),e)},W=e=>{let t={},n=new p,r=new p;for(let e of Object.keys(B))n.setHex(B[e]),r.setHex(V[e]),t[e]=n.lerp(r,H).getHex();B=t,V=b[e],H=0,S.setTime(e,ae[e]),O.color.setHex(Q[e].hemi),A.color.setHex(Q[e].key),T.color.setHex(Q[e].shadow)};Z=W,U(1),X!==`day`&&(S.setTime(X,ae[X]),O.color.setHex(Q[X].hemi),A.color.setHex(Q[X].key),T.color.setHex(Q[X].shadow));let G=!1,J={object3d:a,update(e){if(S.update(e),C?.update(e),H<1){H=Math.min(1,H+e/1.2);let t=H*H*(3-2*H);U(t),H>=1&&U(1)}},dispose(){G||(G=!0,L(),F(),l.dispose(),m.dispose(),S.dispose(),K===S&&(K=null),C?.dispose(),$===C&&($=null),Z===W&&(Z=null),T.dispose(),A.shadow.map?.dispose(),A.dispose(),O.dispose(),n.background===z&&(n.background=R),a.removeFromParent())}};return t.add(J),J};export{ot as createRoom,ie as getRoomTime,se as onRoomProps,ue as restackRoomProps,J as roomImpact,le as setRoomCreature,ne as setRoomKos,de as setRoomPoster,re as setRoomTime};