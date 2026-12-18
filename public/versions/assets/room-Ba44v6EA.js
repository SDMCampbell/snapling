import{I as e,L as t,U as n,W as r,k as i,l as a,m as o,p as s,s as c,x as l}from"./vendor-three-DPbKF219.js";import{i as u,n as d,o as f,r as p}from"./bounds-BUAcyd3X.js";var m={wallTop:0xfbe3da,wallBottom:0xf6d2c6,wallDots:0xfff0ea,wainscot:0xf1c3b5,wainscotStripe:0xf5cdc0,rail:0xfff6ee,railShade:0xe6aa9a,baseboard:0xfff3ea,floorA:0xf2c299,floorB:0xf7d1ae,floorGrout:0xe2a882,floorLip:0xd79473,frame:0xe9a99a,frameLight:0xf4c3b6,frameShade:0xcf8d80,outline:8013138},h=`
varying vec2 vWorld;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xy;
  gl_Position = projectionMatrix * viewMatrix * w;
}
`,g=`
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
`;function _(){let t=m,n=e=>({value:new c(e)});return new e({uniforms:{uBounds:{value:new r(-1.5,1.5,0,3)},uFrame:{value:new r(.14,.42,.12,.32)},uPxPerM:{value:150},uWallTop:n(t.wallTop),uWallBottom:n(t.wallBottom),uWallDots:n(t.wallDots),uWainscot:n(t.wainscot),uWainscotStripe:n(t.wainscotStripe),uRail:n(t.rail),uRailShade:n(t.railShade),uBaseboard:n(t.baseboard),uFloorA:n(t.floorA),uFloorB:n(t.floorB),uFloorGrout:n(t.floorGrout),uFloorLip:n(t.floorLip),uFrame0:n(t.frame),uFrameLight:n(t.frameLight),uFrameShade:n(t.frameShade),uOutline:n(t.outline)},vertexShader:h,fragmentShader:g,depthWrite:!0})}var v=1,y=2,b=.85,x=.15,S=-.6,C=.34,w=e=>{let{scene:r}=e,{Jolt:h,bodyInterface:g}=e.physics,w=new s;w.name=`room`;let T=new i(1,1),E=_(),D=new l(T,E);D.name=`room-backdrop`,D.frustumCulled=!1,D.renderOrder=-10,w.add(D);let O=new t({color:7222344,opacity:.16,depthWrite:!1}),k=new l(T,O);k.name=`room-shadow-catcher`,k.receiveShadow=!0,k.frustumCulled=!1,k.renderOrder=-9,w.add(k);let A=new o(0xfff6f0,0xf3d2c4,1.6);w.add(A);let j=new n(-.24,.3,1).normalize(),M=new a(0xfff3e8,1.5);M.castShadow=!0;let N=M.shadow,P=Math.min(window.innerWidth,window.innerHeight)<600;N.mapSize.set(P?1024:2048,P?1024:2048),N.radius=5,N.bias=-5e-4,N.normalBias=.01,w.add(M,M.target);let F=[],I=(e,t,n,r)=>{let i=new h.Vec3(e,t,y),a=new h.BoxShape(i,.05),o=new h.RVec3(n,r,0),s=new h.Quat(0,0,0,1),c=new h.BodyCreationSettings(a,o,s,h.EMotionType_Static,0);c.mFriction=b,c.mRestitution=x;let l=g.CreateBody(c),u=new h.BodyID(l.GetID().GetIndexAndSequenceNumber());g.AddBody(u,h.EActivation_DontActivate),F.push(u),h.destroy(c),h.destroy(i),h.destroy(o),h.destroy(s)},L=()=>{for(let e of F)g.IsAdded(e)&&g.RemoveBody(e),g.DestroyBody(e),h.destroy(e);F=[]},R=e=>{L();let t=v,n=(e.left+e.right)/2,r=e.width/2+2,i=e.height/2+2;I(r,t/2,n,e.floor-t/2),I(r,t/2,n,e.ceiling+t/2),I(t/2,i,e.left-t/2,e.floor+e.height/2),I(t/2,i,e.right+t/2,e.floor+e.height/2);let a=u(),o=p(),s=a.right-a.left,c=a.top-a.bottom,l=(a.left+a.right)/2,d=(a.bottom+a.top)/2;D.scale.set(s+1,c+1,1),D.position.set(l,d,S);let f=a.top+.5;k.scale.set(s+1,f-e.floor,1),k.position.set(l,(f+e.floor)/2,-.59);let m=E.uniforms;m.uBounds.value.set(e.left,e.right,e.floor,e.ceiling),m.uFrame.value.set(o.wall,o.floorBand,o.ceilingBand,C),m.uPxPerM.value=e.pxPerMeter,M.target.position.set(l,d,0),M.position.copy(M.target.position).addScaledVector(j,10);let h=N.camera;h.left=-(s/2+1),h.right=s/2+1,h.top=c/2+1,h.bottom=-(c/2+1),h.near=1,h.far=20,h.updateProjectionMatrix(),A.position.set(l,e.ceiling,2)};R(d());let z=f(R),B=r.background;r.background=new c(m.frame);let V=!1,H={object3d:w,update(){},dispose(){V||(V=!0,z(),L(),T.dispose(),E.dispose(),O.dispose(),M.shadow.map?.dispose(),M.dispose(),A.dispose(),r.background instanceof c&&r.background.getHex()===m.frame&&(r.background=B),w.removeFromParent())}};return e.add(H),H};export{w as createRoom};