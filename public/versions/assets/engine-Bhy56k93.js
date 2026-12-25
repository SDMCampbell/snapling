import{A as e,E as t,G as n,I as r,J as i,K as a,L as o,M as s,N as c,R as l,S as u,V as d,a as f,b as p,i as m,l as h,o as g,p as _,q as v,s as y,t as b,w as x,x as S,z as C}from"./vendor-three-B32zFwHB.js";import{Hand as w,a as T,drawToolIcon as E,i as D,n as O,r as k,t as A}from"./hand-sH6YaOoc.js";import{a as j,i as M,n as N,o as P,r as F,t as I}from"./bounds-BUAcyd3X.js";import{t as L}from"./vendor-jolt-BvUIDCh8.js";var R=10,ee=.075,te=.028,ne=1.7,re=class{camera;trauma=0;shakeTime=0;shakeScale;base=new a(0,0,R);viewW=1;viewH=1;zoom=1;center=new a(0,0,R);punchT=-1;punchDur=0;punchPeak=1;punchAt=new n;punchFollow=null;snapZoom=1;snapRoll=0;snapPull=0;snapAt=new n;effZoom=1;holdShake=!1;constructor(){this.camera=new e(-1,1,1,-1,.1,40),this.camera.position.copy(this.base);let t=typeof matchMedia==`function`&&matchMedia(`(prefers-reduced-motion: reduce)`).matches;this.shakeScale=t?.25:1}setView(e){this.viewW=e.right-e.left,this.viewH=e.top-e.bottom;let t=this.camera;t.left=-this.viewW/2,t.right=this.viewW/2,t.top=this.viewH/2,t.bottom=-this.viewH/2,t.updateProjectionMatrix(),this.base.set((e.left+e.right)/2,(e.bottom+e.top)/2,R),this.center.copy(this.base),this.apply(0,0,0)}addTrauma(e){e>0&&(this.trauma=Math.min(1,this.trauma+e))}punch(e,t,n,r,i){this.punchAt.set(e,t),this.punchFollow=i??null,this.punchPeak=Math.max(1,Math.min(2,n)),this.punchDur=Math.max(.3,r),this.punchT=0}snap(e,t,n,r,i=0){this.snapAt.set(e,t),this.snapZoom=Math.max(1,Math.min(2,n)),this.snapRoll=Math.max(-.3,Math.min(.3,r)),this.snapPull=Math.max(0,Math.min(1,i))}clearSnap(){this.snapZoom=1,this.snapRoll=0,this.snapPull=0}updatePunch(e){if(this.punchT<0)return;this.punchT+=e;let t=this.punchFollow;if(t&&Number.isFinite(t.x)&&Number.isFinite(t.y)){let n=1-Math.exp(-e*10);this.punchAt.x+=(t.x-this.punchAt.x)*n,this.punchAt.y+=(t.y-this.punchAt.y)*n}let n=this.punchT,r=this.punchDur,i=.12,a=Math.min(.45,r*.5),o;if(n<i){let e=n/i;o=1-(1-e)*(1-e)}else if(n<r-a)o=1;else if(n<r){let e=(n-(r-a))/a;o=1-e*e*(3-2*e)}else o=0,this.punchT=-1,this.punchFollow=null;this.zoom=1+(this.punchPeak-1)*o;let s=this.viewW/2*(1-1/this.zoom),c=this.viewH/2*(1-1/this.zoom),l=u.clamp((this.punchAt.x-this.base.x)*o,-s,s),d=u.clamp((this.punchAt.y-this.base.y)*o,-c,c);this.center.set(this.base.x+l,this.base.y+d,R)}applyZoom(){let e=this.zoom;if(this.snapZoom>1||this.snapPull>0){let t=this.snapZoom,n=this.snapAt.x+(this.center.x-this.snapAt.x)/t,r=this.snapAt.y+(this.center.y-this.snapAt.y)/t;e=this.zoom*t;let i=this.viewW/2*(1-1/e),a=this.viewH/2*(1-1/e),o=this.snapPull;this.center.set(this.base.x+u.clamp(n-this.base.x,-i,i)*(1-o)+(this.snapAt.x-this.base.x)*o,this.base.y+u.clamp(r-this.base.y,-a,a)*(1-o)+(this.snapAt.y-this.base.y)*o,R)}this.effZoom=e;let t=this.camera;t.zoom!==e&&(t.zoom=e,t.updateProjectionMatrix())}update(e){if(this.punchT<0&&this.center.copy(this.base),this.updatePunch(e),this.applyZoom(),this.shakeTime+=e,this.trauma<=0||this.holdShake){this.apply(0,0,0);return}this.trauma=Math.max(0,this.trauma-ne*e);let t=this.trauma*this.trauma*this.shakeScale,n=this.shakeTime,r=Math.sin(n*61.3)*.6+Math.sin(n*97.1+1.3)*.4,i=Math.sin(n*71.7+2.1)*.6+Math.sin(n*89.3+.4)*.4,a=Math.sin(n*53.9+4.2)*.7+Math.sin(n*83.1)*.3;this.apply(r*ee*t,i*ee*t,a*te*t)}apply(e,t,n){let r=this.camera;r.position.set(this.center.x+e,this.center.y+t,R),r.rotation.set(0,0,n+this.snapRoll),r.updateMatrixWorld()}screenToWorld(e,t,n,r,i){return i.set(this.center.x+(e/n-.5)*this.viewW/this.effZoom,this.center.y+(.5-t/r)*this.viewH/this.effZoom,0)}worldToScreen(e,t,n,r,i){let a=this.camera,o=e-a.position.x,s=t-a.position.y,c=-a.rotation.z,l=Math.cos(c),u=Math.sin(c),d=o*l-s*u,f=o*u+s*l;return i.set((d*this.effZoom/this.viewW+.5)*n,(.5-f*this.effZoom/this.viewH)*r)}get roll(){return this.camera.rotation.z}},ie={lines:0,urchin:1,cross:2,beam:3,tint:4},z=[`lines`,`urchin`,`cross`,`beam`,`tint`],B={lines:.03,cross:.05,urchin:.86,beam:.72,tint:.83},V=.55,ae=.1,H=.35,U=e=>B[e]>.3;function oe(e,t){return Math.abs(e-t)>=ae&&Math.min(e,t)<.8}function W(e){let t=[V,...e.map(e=>B[e]),V],n=0;for(let e=1;e<t.length;e++)oe(t[e-1],t[e])&&n++;return n}function se(e){let t=[[],[`lines`],[`lines`,`cross`],[`lines`,`urchin`,`cross`],[`lines`,`urchin`,`cross`,`tint`],[`lines`,`urchin`,`cross`,`beam`,`tint`]],n=Math.max(1,Math.min(8,Math.round(e)||1));if(n<=5)return t[n].slice();let r=t[5].slice();for(let e=5;e<n;e++)r.splice(3,0,e%2?`lines`:`cross`);return r}function ce(e,t){let n=[...e.filter(e=>!U(e)),...e.filter(U)],r=function(e){let t=e.filter(e=>!U(e)).slice(0,3),n=[`beam`,`tint`,`urchin`].find(t=>e.includes(t));return n?[...t.length?t:[`lines`],n]:t}(e),i=function(e){let t=e.filter(e=>!U(e)).slice(0,3);return t[0]!==`lines`&&t.unshift(`lines`),t.length<2&&e.length>1&&t.push(`cross`),t.slice(0,3)}(e);return W(e)<=t?{seq:e.slice(),mode:`full`}:W(n)<=t?{seq:n,mode:`single`}:r.some(U)&&W(r)<=t?{seq:r,mode:`short`}:W(i)<=t?{seq:i,mode:`dark`}:{seq:[`lines`],mode:`calm`}}function le(e,t,n=1){let r=Math.min(1,Math.max(0,t)),i=[];for(let t=0;t<e;t++){let a=t===0?40+30*r:t===e-1?40+16*r:30+10*r;i.push(Math.max(34,a*n))}return i}var G={ink:{glow:0xffeedd,rim:0xc8f8ff,tint:6975372,streak:2767426},red:{glow:0xff5040,rim:0xffd0c4,tint:0xc4283c,streak:4856868},gold:{glow:0xffb830,rim:0xfff0b0,tint:0xd4960e,streak:4864530},electric:{glow:3200255,rim:0xc4f4ff,tint:2783487,streak:1196122},water:{glow:2678988,rim:0xc0fff4,tint:1219216,streak:932922},purple:{glow:0xb050ff,rim:0xe8ccff,tint:0x9a4cc8,streak:3545164},void:{glow:0xff7a3a,rim:0xffd9b8,tint:0xd0306a,streak:3805220}},K=(e,t)=>t.set((e>>16&255)/255,(e>>8&255)/255,(e&255)/255),q=`
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`,ue=`
precision highp float;
uniform vec2 res;
uniform float px;
uniform float kind;
uniform float over;
uniform float seed;
uniform vec2 hitP;
uniform vec2 urcP;
uniform vec2 bdir;
uniform sampler2D tSubj;
uniform float hasSubj;
uniform vec4 sBox;
uniform sampler2D tTool;
uniform float hasTool;
uniform vec3 cGlow, cRim, cTint, cStreak;
uniform float uR, uL, uN, uSt;
uniform vec4 sec[4];
uniform float nSec;
uniform vec4 shard[3];
uniform float nShard;
uniform float rayN, rayL;
uniform float hLen, vLen, beamW, flareR;
uniform float blobR, bigW;
uniform float caPx;

const float PI = 3.14159265;
const float TAU = 6.2831853;

float hash(float n) { return fract(sin(n * 12.9898 + seed * 7.233) * 43758.5453); }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 hue(float h) { return clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); }

// A spiky "sea urchin": a solid core of radius R with three layers of needle spikes up to L long,
// the longest toward angle sdA (stretch st). Returns coverage 0..1 (anti-aliased).
float spiky(vec2 q, float R, float L, float N, float st, float sdA, float s0) {
  float r = length(q);
  if (r > L * (1.0 + st) + 4.0 * px) return 0.0;
  float aa = 0.75 * px;
  float a = atan(q.y, q.x);
  float cov = smoothstep(R + aa, R - aa, r);
  for (int layer = 0; layer < 3; layer++) {
    // a few broad spikes, then more and more thin needles
    float fl = float(layer);
    float n = floor(N * (1.0 + 1.1 * fl + 0.3 * fl * fl));
    float seg = TAU / n;
    float i0 = floor((a + PI) / seg);
    float base = R * (0.72 - 0.08 * fl);
    float wm = 1.0 / (1.0 + 0.75 * fl + 0.25 * fl * fl);
    float k0 = 0.35 - 0.1 * fl;
    float k1 = 0.45 + 0.3 * fl;
    for (int j = -1; j <= 1; j++) {
      float i = mod(i0 + float(j), n);
      float k = i + fl * 131.0 + s0;
      float h1 = hash(k * 1.7);
      float h2 = hash(k * 3.3 + 7.0);
      float h3 = hash(k * 5.1 + 3.0);
      float ac = (i + 0.5 + (h1 - 0.5) * 0.8) * seg - PI;
      float da = mod(a - ac + PI, TAU) - PI;
      float lm = 1.0 + st * pow(max(cos(ac - sdA), 0.0), 4.0);
      float len = R + (L - R) * (k0 + k1 * h2 * h2) * lm;
      float t = (r - base) / max(len - base, 1.0);
      if (t < 0.0 || t > 1.0) continue;
      float hw = (0.5 + 0.6 * h3) * seg * base * wm * pow(1.0 - t, 1.25);
      float d = abs(da) * r;
      cov = max(cov, smoothstep(hw + aa, hw - aa, d));
    }
  }
  return cov;
}

// Fine radial streaks inside a dark burst (lighter hairs toward the tips).
float streaks(vec2 q, float R) {
  float a = atan(q.y, q.x);
  float r = length(q);
  float s = hash(floor((a + PI) / TAU * 420.0) + 900.0);
  return s * s * smoothstep(R * 0.8, R * 1.7, r);
}

// Thin bright streaks out of the contact: x = line, y = glow.
vec2 rays(vec2 q) {
  vec2 o = vec2(0.0);
  float aa = 0.75 * px;
  for (int k = 0; k < 20; k++) {
    float fk = float(k);
    if (fk >= rayN) break;
    float ang = (fk + 0.5 + (hash(fk * 2.3 + 50.0) - 0.5) * 0.9) / rayN * TAU;
    float len = rayL * (0.3 + 0.7 * hash(fk * 4.1 + 60.0));
    vec2 u = vec2(cos(ang), sin(ang));
    float al = dot(q, u);
    if (al < 0.0 || al > len) continue;
    float pr = abs(dot(q, vec2(-u.y, u.x)));
    float t = al / len;
    float w = px * (0.7 + 1.1 * hash(fk * 6.7 + 70.0)) * (1.0 - t);
    o.x = max(o.x, smoothstep(w + aa, w - aa, pr) * (1.0 - 0.4 * t));
    o.y += exp(-pr / (6.0 * px)) * (1.0 - t) * 0.4;
  }
  return o;
}

// One long thin streak from the origin along u.
vec2 streak(vec2 q, vec2 u, float len, float w) {
  float al = dot(q, u);
  if (al < 0.0 || al > len) return vec2(0.0);
  float pr = abs(dot(q, vec2(-u.y, u.x)));
  float t = al / len;
  float hw = w * (1.0 - t);
  float aa = 0.75 * px;
  return vec2(smoothstep(hw + aa, hw - aa, pr), exp(-pr / (4.0 * px)) * (1.0 - t) * 0.5);
}

// A beam along axis u through the origin, tapering to points at +-len: x = coverage, y = glow.
vec2 beam(vec2 q, vec2 u, float len, float w) {
  float al = abs(dot(q, u));
  float pr = abs(dot(q, vec2(-u.y, u.x)));
  float t = al / len;
  if (t > 1.0) return vec2(0.0);
  float hw = w * pow(1.0 - t, 0.8);
  float aa = 0.75 * px;
  return vec2(smoothstep(hw + aa, hw - aa, pr), exp(-pr / (w * 3.0 + 3.0 * px)) * (1.0 - t));
}

// A jagged shard: a saw-toothed blade at s.xy, angle s.z, length s.w.
float shardCov(vec2 p, vec4 s) {
  vec2 q = p - s.xy;
  float c = cos(s.z), sn = sin(s.z);
  vec2 l = vec2(c * q.x + sn * q.y, -sn * q.x + c * q.y);
  float L = s.w;
  if (l.x < 0.0 || l.x > L) return 0.0;
  float t = l.x / L;
  float top = L * 0.34 * (1.0 - t) * (0.45 + 0.55 * fract(t * 5.0));
  float bot = -L * 0.2 * (1.0 - t) * (0.5 + 0.5 * fract(t * 3.7 + 0.4));
  float aa = 0.75 * px;
  return smoothstep(bot - aa, bot + aa, l.y) * smoothstep(top + aa, top - aa, l.y);
}

// Line art of a sprite: its silhouette edge, plus colour boundaries inside (fainter).
float lineArt(sampler2D t, vec2 p, float w) {
  vec4 a = texture2D(t, (p + vec2(w, 0.0)) / res);
  vec4 b = texture2D(t, (p - vec2(w, 0.0)) / res);
  vec4 c = texture2D(t, (p + vec2(0.0, w)) / res);
  vec4 d = texture2D(t, (p - vec2(0.0, w)) / res);
  float outer = max(abs(a.a - b.a), abs(c.a - d.a));
  float inside = min(min(a.a, b.a), min(c.a, d.a));
  float inner = inside * smoothstep(0.05, 0.14, max(abs(lum(a.rgb) - lum(b.rgb)), abs(lum(c.rgb) - lum(d.rgb))));
  return clamp(max(outer * 1.5, inner * 0.75), 0.0, 1.0);
}

// Bloom around a sprite's silhouette edge: how much alpha changes on two rings around p.
float halo(sampler2D t, vec2 p, float r1, float r2) {
  float c = texture2D(t, p / res).a;
  float s1 = 0.0;
  float s2 = 0.0;
  for (int k = 0; k < 8; k++) {
    float an = float(k) * 0.7853982 + 0.3;
    vec2 u = vec2(cos(an), sin(an));
    s1 += abs(texture2D(t, (p + u * r1) / res).a - c);
    s2 += abs(texture2D(t, (p + u * r2) / res).a - c);
  }
  return s1 / 8.0 * 0.65 + s2 / 8.0 * 0.45;
}

float alphaAt(sampler2D t, vec2 p) { return texture2D(t, p / res).a; }

bool inBox(vec2 p, vec4 b, float m) { return p.x > b.x - m && p.y > b.y - m && p.x < b.z + m && p.y < b.w + m; }

// RGB split: red is drawn this far one way, blue the other (radial plus a twist, so radial
// spikes get fringes on their sides too).
vec2 caOff(vec2 p, vec2 c, float k) {
  vec2 d = p - c;
  float r = length(d);
  vec2 u = r > 0.001 ? d / r : vec2(1.0, 0.0);
  float m = max(res.x, res.y);
  return (u + vec2(-u.y, u.x) * 0.35) * k * (0.35 + 0.65 * min(1.0, r / (0.3 * m)));
}

float urchinAll(vec2 p, float sdA) {
  float m = spiky(p - urcP, uR, uL, uN, uSt, sdA, 0.0);
  for (int i = 0; i < 4; i++) {
    if (float(i) >= nSec) break;
    vec4 s = sec[i];
    m = max(m, spiky(p - s.xy, s.z, s.w, 11.0, 0.3, sdA + float(i), 40.0 + float(i) * 17.0));
  }
  return m;
}

float crossAll(vec2 p, out float glow) {
  vec2 q = p - hitP;
  vec2 h = beam(q, vec2(1.0, 0.0), hLen, beamW);
  vec2 v = beam(q, vec2(0.0, 1.0), vLen, beamW * 1.6);
  float f = spiky(q, flareR, flareR * 2.8, 16.0, 0.6, atan(-bdir.y, -bdir.x), 7.0);
  float cov = max(max(h.x, v.x), f);
  for (int i = 0; i < 3; i++) {
    if (float(i) >= nShard) break;
    cov = max(cov, shardCov(p, shard[i]));
  }
  float r = length(q);
  glow = h.y * 0.7 + v.y * 0.7 + exp(-max(r - flareR, 0.0) / (flareR * 1.1)) * 0.8;
  return cov;
}

float beamAll(vec2 p, out float dist) {
  vec2 q = p - hitP;
  vec2 back = -bdir;
  vec2 bc = q - bdir * blobR * 0.55;
  float blob = spiky(bc, blobR, blobR * 1.45, 22.0, 0.3, atan(bdir.y, bdir.x), 3.0);
  float al = dot(q, back);
  float pr = abs(dot(q, vec2(-back.y, back.x)));
  float aa = 1.0 * px;
  float b1 = al > 0.0 ? smoothstep(bigW + aa, bigW - aa, pr) : 0.0;
  vec2 side = vec2(-back.y, back.x);
  if (side.y > 0.0) side = -side; // the second beam goes down the screen
  float al2 = dot(q, side);
  float pr2 = abs(dot(q, back));
  float w2 = bigW * 0.5 * (1.0 - clamp(al2 / (0.4 * max(res.x, res.y)), 0.0, 1.0));
  float b2 = al2 > 0.0 ? smoothstep(w2 + aa, w2 - aa, pr2) : 0.0;
  dist = min(length(bc) - blobR * 1.15, min(al > 0.0 ? pr - bigW : 1e5, al2 > 0.0 ? pr2 - w2 : 1e5));
  return max(blob, max(b1, b2));
}

void main() {
  vec2 p = gl_FragCoord.xy;
  float grain = (ign(floor(p / max(px, 1.0)) + seed) - 0.5) * 0.8;
  int K = int(kind + 0.5);
  vec3 col = vec3(0.0);
  float aa = 0.75 * px;
  float sdA = atan(-bdir.y, -bdir.x);

  if (K == 0) {
    // glowing white line art on black (or added over the scene)
    vec2 o = caOff(p, hitP, caPx);
    float glow = 0.0;
    vec3 line = vec3(0.0);
    float w = 1.1 * px;
    if (hasSubj > 0.5) {
      line.r = lineArt(tSubj, p + o, w);
      line.g = lineArt(tSubj, p, w);
      line.b = lineArt(tSubj, p - o, w);
      if (inBox(p, sBox, 16.0 * px)) glow += halo(tSubj, p, 3.0 * px, 8.0 * px) * 1.6;
    }
    if (hasTool > 0.5) {
      line.r = max(line.r, lineArt(tTool, p + o, w));
      line.g = max(line.g, lineArt(tTool, p, w));
      line.b = max(line.b, lineArt(tTool, p - o, w));
      glow += halo(tTool, p, 3.0 * px, 8.0 * px) * 1.4;
    }
    vec2 rr = rays(p + o - hitP);
    vec2 rg = rays(p - hitP);
    vec2 rb = rays(p - o - hitP);
    vec2 tr = streak(p - hitP, -bdir, rayL * 1.6, 1.3 * px);
    vec2 tg = streak(p + o - hitP, -bdir, rayL * 1.6, 1.3 * px);
    float rc = length(p - hitP);
    float coreR = 4.0 * px;
    float core = smoothstep(coreR + aa, coreR - aa, rc);
    glow += rg.y + tr.y + exp(-rc / (coreR * 3.0)) * 1.4;
    col = max(line, vec3(rr.x, rg.x, rb.x));
    col = max(col, vec3(tg.x, tr.x, tr.x));
    col = max(col, vec3(core));
    col += mix(vec3(1.0), cGlow, 0.6) * glow * (over > 0.5 ? 0.4 : 0.7);
    if (over < 0.5) col += grain * 0.03;
  } else if (K == 1) {
    // inverted: white ground, dark needle burst, the creature a white hole with a glowing rim
    vec2 o = caOff(p, urcP, caPx);
    float mr = urchinAll(p + o, sdA);
    float mg = urchinAll(p, sdA);
    float mb = urchinAll(p - o, sdA);
    vec3 dark = vec3(0.012, 0.018, 0.022) + cStreak * streaks(p - urcP, uR) * 1.2;
    col = mix(vec3(1.0), dark, vec3(mr, mg, mb));
    if (hasSubj > 0.5) {
      vec2 o2 = o * 0.6;
      float ar = alphaAt(tSubj, p + o2);
      float ag = alphaAt(tSubj, p);
      float ab = alphaAt(tSubj, p - o2);
      col = mix(col, vec3(1.0), vec3(ar, ag, ab));
      if (inBox(p, sBox, 14.0 * px)) col += cRim * halo(tSubj, p, 2.5 * px, 7.0 * px) * (1.0 - ag) * mg * 3.2;
    }
    if (hasTool > 0.5) {
      float t1 = alphaAt(tTool, p + o);
      float t2 = alphaAt(tTool, p);
      float t3 = alphaAt(tTool, p - o);
      col = mix(col, vec3(0.02), vec3(t1, t2, t3));
    }
    col += grain * 0.03;
  } else if (K == 2) {
    // cross flare on black
    vec2 o = caOff(p, hitP, caPx * 1.2);
    float g0;
    float g1;
    float g2;
    float cr = crossAll(p + o, g0);
    float cg = crossAll(p, g1);
    float cb = crossAll(p - o, g2);
    vec3 white = mix(vec3(1.0), cGlow, 0.06);
    col = white * vec3(cr, cg, cb) + mix(vec3(1.0), cGlow, 0.65) * g1 * 0.6;
    col += grain * 0.03;
  } else if (K == 3) {
    // white-out: a huge bright blob and a thick beam along the blow, halo and iridescent petals
    vec2 o = caOff(p, hitP, caPx * 2.2);
    float d0;
    float d1;
    float d2;
    float wr = beamAll(p + o, d0);
    float wg = beamAll(p, d1);
    float wb = beamAll(p - o, d2);
    float minDim = min(res.x, res.y);
    float hal = exp(-max(d1, 0.0) / (0.1 * minDim));
    vec2 q = p - hitP - bdir * blobR * 0.55;
    float pet = spiky(q, blobR * 0.98, blobR * 1.45, 34.0, 0.2, atan(bdir.y, bdir.x), 61.0) * (1.0 - wg);
    float a = atan(q.y, q.x);
    vec3 petal = hue(a * 0.9 + hash(floor((a + PI) * 9.0)) * 0.5) * 0.6 + 0.4;
    col = cGlow * hal * 0.95 + petal * pet * 0.75;
    col = mix(col, vec3(1.0), vec3(wr, wg, wb));
    col += grain * 0.03;
  } else {
    // tinted urchin on white: tinted haze, dark cross, the creature as a hatched silhouette
    vec2 o = caOff(p, urcP, caPx);
    vec2 q = p - urcP;
    float r = length(q);
    vec3 haze = mix(cTint, vec3(1.0), 0.55);
    col = mix(vec3(1.0), haze, exp(-max(r - uR, 0.0) / (uL * 0.3)) * 0.45);
    float mr = urchinAll(p + o, sdA);
    float mg = urchinAll(p, sdA);
    float mb = urchinAll(p - o, sdA);
    vec3 dark = mix(vec3(0.05, 0.03, 0.06), cTint * 0.5, 0.55) + cTint * streaks(q, uR) * 0.6;
    col = mix(col, dark, vec3(mr, mg, mb));
    // a thin dark cross through the burst
    float big = max(res.x, res.y);
    vec2 hb = beam(p - urcP, vec2(1.0, 0.0), big, 2.6 * px);
    vec2 vb = beam(p - urcP, vec2(0.0, 1.0), big, 3.2 * px);
    vec2 hb2 = beam(p + o - urcP, vec2(1.0, 0.0), big, 2.6 * px);
    float cx = max(hb.x, vb.x);
    col = mix(col, vec3(0.08, 0.06, 0.09), vec3(max(cx, hb2.x), cx, cx) * 0.85);
    if (hasSubj > 0.5) {
      vec4 s = texture2D(tSubj, p / res);
      vec3 fill = mix(cTint, vec3(1.0), 0.5);
      float hatch = step(0.6, fract((p.x + p.y) / (4.5 * px))) * (0.35 + 0.65 * (1.0 - lum(s.rgb)));
      float hatch2 = step(0.7, fract((p.x - p.y) / (6.0 * px))) * (1.0 - lum(s.rgb));
      vec3 inner = fill * (1.0 - 0.32 * hatch - 0.25 * hatch2);
      col = mix(col, inner, s.a);
      float la = lineArt(tSubj, p, 0.85 * px);
      col = mix(col, vec3(0.1, 0.06, 0.12), la);
    }
    if (hasTool > 0.5) {
      float t1 = alphaAt(tTool, p + o);
      float t2 = alphaAt(tTool, p);
      float t3 = alphaAt(tTool, p - o);
      col = mix(col, vec3(0.06, 0.04, 0.07), vec3(t1, t2, t3));
    }
    col += grain * 0.03;
  }
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`,J=u.clamp;function de(e){let t=e>>>0;return()=>{t=t+0x6d2b79f5>>>0;let e=t;return e=Math.imul(e^e>>>15,e|1),(((e^=e+Math.imul(e^e>>>7,e|61))^e>>>14)>>>0)/4294967296}}var Y=new m,et=new m,X=new a,tt=class{host;plan=null;level=`full`;reducedMotion;changes=[];frameIdx=-1;seq=0;endListeners=new Set;last=null;count=0;timeScale=1;rt=null;toolTex=null;toolW=0;toolH=0;quadScene=new l;quadCam=new e(-1,1,1,-1,0,1);quad;mat;matOver;uniforms;bufSize=new n;clearCol=new h;hidden=[];subs=new Set;keep=new Set;overlay;g;ow=0;oh=0;odpr=1;drew=!1;scr=new n;constructor(e){this.host=e,this.reducedMotion=typeof matchMedia==`function`&&matchMedia(`(prefers-reduced-motion: reduce)`).matches;let t=()=>({value:new a}),r=()=>({value:new n}),i=(e=0)=>({value:e});this.uniforms={res:{value:new n(1,1)},px:i(1),kind:i(0),over:i(0),seed:i(0),hitP:r(),urcP:r(),bdir:{value:new n(1,0)},tSubj:{value:null},hasSubj:i(0),sBox:{value:new v},tTool:{value:null},hasTool:i(0),cGlow:t(),cRim:t(),cTint:t(),cStreak:t(),uR:i(100),uL:i(200),uN:i(16),uSt:i(.5),sec:{value:[0,1,2,3].map(()=>new v)},nSec:i(0),shard:{value:[0,1,2].map(()=>new v)},nShard:i(0),rayN:i(10),rayL:i(100),hLen:i(300),vLen:i(200),beamW:i(3),flareR:i(20),blobR:i(200),bigW:i(40),caPx:i(2)},this.mat=new C({vertexShader:q,fragmentShader:ue,uniforms:this.uniforms,depthTest:!1,depthWrite:!1}),this.matOver=new C({vertexShader:q,fragmentShader:ue,uniforms:this.uniforms,depthTest:!1,depthWrite:!1,transparent:!0,blending:2}),this.quad=new x(new s(2,2),this.mat),this.quad.frustumCulled=!1,this.quadScene.add(this.quad),this.overlay=document.createElement(`canvas`),this.overlay.className=`snapling-impact`,Object.assign(this.overlay.style,{position:`absolute`,inset:`0`,width:`100%`,height:`100%`,pointerEvents:`none`,zIndex:`2`}),e.container.appendChild(this.overlay),this.g=this.overlay.getContext(`2d`)}prewarm(){let{renderer:e,scene:t,camera:n}=this.host,r=e.getRenderTarget(),i=null;try{this.syncOverlay(),this.ensureTarget(),e.setRenderTarget(this.rt),e.render(t,n),this.uniforms.tSubj.value=this.rt.texture,this.uniforms.tTool.value=this.toolTexture()??this.rt.texture,e.setRenderTarget(null),i=e.getScissorTest(),e.getScissor(this.scissor),e.setScissorTest(!0),e.setScissor(0,0,1,1);for(let t of[this.mat,this.matOver])this.quad.material=t,e.render(this.quadScene,this.quadCam)}catch{}finally{this.quad.material=this.mat,i!==null&&(e.setScissor(this.scissor),e.setScissorTest(i)),e.setRenderTarget(r)}}scissor=new v;knownPrograms=-1;drawnKey=``;overlayKey=``;warmNewPrograms(){(this.host.renderer.info.programs?.length??0)!==this.knownPrograms&&(this.prewarm(),this.knownPrograms=this.host.renderer.info.programs?.length??0)}ensureTarget(){let{renderer:e}=this.host;e.getDrawingBufferSize(this.bufSize);let n=Math.max(1,Math.floor(this.bufSize.x)),r=Math.max(1,Math.floor(this.bufSize.y));return this.rt?(this.rt.width!==n||this.rt.height!==r)&&this.rt.setSize(n,r):(this.rt=new i(n,r,{minFilter:t,magFilter:t,depthBuffer:!0,stencilBuffer:!1}),this.rt.texture.colorSpace=o),{bw:n,bh:r}}toolTexture(){let e=this.host.toolCanvas?.();return e?(this.toolTex&&this.toolTex.image===e&&this.toolW===e.width&&this.toolH===e.height||(this.toolTex?.dispose(),this.toolW=e.width,this.toolH=e.height,this.toolTex=new y(e),this.toolTex.minFilter=p,this.toolTex.magFilter=p,this.toolTex.generateMipmaps=!1),this.toolTex):null}setLevel(e){this.level=e===`calm`?`calm`:`full`}get levelValue(){return this.level}freezing(e){return!!this.plan&&e<this.plan.end}get active(){return!!this.plan&&performance.now()<this.plan.end}hidesTool(e=performance.now()){let t=this.plan;return!t||e>=t.end||this.frameIdx<0?!1:!t.frames[this.frameIdx].over}onEnd(e){return this.endListeners.add(e),()=>{this.endListeners.delete(e)}}trigger(e){let t=J(Number(e.intensity)||0,0,1.5);if(!(t>.01))return!1;let r=e.point;if(!r||!Number.isFinite(r.x)||!Number.isFinite(r.y))return!1;let i=performance.now(),o=this.plan;if(o&&i<o.end){if(t<=o.intensity)return e.word&&!o.word&&(o.word=String(e.word).slice(0,18)),!1;this.finish(i,!1)}let s=e.palette&&G[e.palette]?e.palette:`ink`,c=J(e.hold??1,.3,2)*Math.max(.1,this.timeScale),l=Array.isArray(e.sequence)?e.sequence.filter(e=>z.includes(e)).slice(0,8):se(e.frames??(t<.6?1:t<.8?2:t<1?3:4));l.length||(l=[`lines`]);let u=this.level===`calm`||this.reducedMotion?`calm`:t<H?`subtle`:`full`,d=[`lines`];if(u===`full`){this.changes=this.changes.filter(e=>e>i-1e3);let e=6-this.changes.length,t=ce(l,e);d=t.seq,u=t.mode}let f=u===`calm`||u===`subtle`,p=[],m=de(i*1e3+this.seq++*7919|0),h=(e.direction&&Number.isFinite(e.direction.x)?e.direction.x:1)<0?-1:1,g=Math.min(1,t),_=i;if(f){let e=(40+60*g)*c*(this.level===`calm`?.8:1);p.push({kind:`lines`,start:_,end:_+e,zoom:this.reducedMotion?1:1+.025*g,roll:0,seed:m()*100,over:!0}),_+=e}else{let e=d.length,n=le(e,t,c/Math.max(.1,this.timeScale)).map(e=>e*Math.max(.1,this.timeScale));for(let t=0;t<e;t++){let r=n[t],i=(t+1)/e;p.push({kind:d[t],start:_,end:_+r,zoom:1+(.1+.28*g)*(.65+.35*i)*(t%2==1?.92:1),roll:(.006+.012*g)*(t%2==0?1:-1)*h,seed:m()*100,over:!1}),_+=r}}let v=0;if(!f){let e=[V,...p.map(e=>B[e.kind]),V];for(let t=1;t<e.length;t++)oe(e[t-1],e[t])&&(this.changes.push(t-1<p.length?p[t-1].start:_),v++)}let y=_,b=new n(e.direction?.x??1,e.direction?.y??0);b.lengthSq()<1e-6&&b.set(1,0),b.normalize();let{width:x,height:S}=this.host.viewport(),C=Math.min(x,S),w=Math.max(x,S),T=(e.subjects??[]).filter(e=>!!e&&e.isObject3D===!0),E=u===`calm`||u===`subtle`?0:J(e.crack??0,0,1),D=E>0?nt(m,E,C,w):null,O=e.word?String(e.word).slice(0,18):null,k=f?Math.min(.6,.15+.35*t):Math.min(1,.3+.6*t);return this.plan={opts:e,intensity:t,palette:s,mode:u,frames:p,start:i,end:y,shake:k,point:new a(r.x,r.y,0),dir:b,subjects:T,crack:D,crackUntil:y+(650+400*E)*this.timeScale,word:O,ended:!1},this.frameIdx=-1,this.count++,this.last={at:i,intensity:t,palette:s,mode:u,frames:p.length,kinds:p.map(e=>e.kind),times:p.map(e=>e.start-i),freezeMs:y-i,changes:v,word:O,crack:E},!0}update(e){let t=this.plan;if(!t)this.warmNewPrograms();else{if(e<t.end){let n=0;for(;n<t.frames.length-1&&e>=t.frames[n].end;)n++;if(n!==this.frameIdx){this.frameIdx=n;let e=t.frames[n];(e.zoom>1.001||e.roll!==0)&&this.host.stage.snap(t.point.x,t.point.y,e.zoom,e.over?0:e.roll,e.over?0:.75),this.host.stage.holdShake=!e.over}}else t.ended||this.finish(e,!0);this.plan&&e>=this.plan.end&&e>this.plan.crackUntil&&(this.plan=null)}}finish(e,t){let n=this.plan;if(this.host.stage.clearSnap(),this.host.stage.holdShake=!1,this.frameIdx=-1,n&&(n.ended=!0,t)){this.host.stage.addTrauma(n.shake);let e={word:n.word,point:n.point.clone(),intensity:n.intensity};for(let t of[...this.endListeners])try{t(e)}catch(e){console.error(`[impact] end listener failed`,e)}}}render(e){let t=this.plan;if(!t||e>=t.end||this.frameIdx<0)return!1;let n=t.frames[this.frameIdx],{renderer:r,scene:i,camera:a}=this.host,{bw:o,bh:s}=this.ensureTarget(),c=`${t.start}|${this.frameIdx}|${o}x${s}`;if(c===this.drawnKey)return!0;this.drawnKey=c;let{width:l,height:u}=this.host.viewport(),d=o/Math.max(1,l),f=n.kind===`lines`||n.kind===`urchin`||n.kind===`tint`,p=this.subs,m=this.keep;p.clear(),m.clear(),Y.makeEmpty();let h=n.kind===`urchin`||n.kind===`tint`;for(let e of t.subjects){if(h&&p.size)break;let t=e,n=!0;for(;t&&t!==i;)t.visible||(n=!1),t=t.parent;if(t===i&&n){p.add(e);for(let t=e;t;t=t.parent)m.add(t);if(p.size===1)try{let t=e.userData?.worldBounds;typeof t==`function`?t(et):et.setFromObject(e),et.isEmpty()||Y.copy(et)}catch{}}}let g=f&&p.size>0,_=this.uniforms;this.host.stage.worldToScreen(t.point.x,t.point.y,l,u,this.scr);let v=this.scr.x*d,y=s-this.scr.y*d,b=v,x=y,S=v,C=y,w=p.size>0&&!Y.isEmpty()&&Number.isFinite(Y.min.x);if(w){x=b=1/0,C=S=-1/0;for(let e=0;e<4;e++){X.set(e&1?Y.max.x:Y.min.x,e&2?Y.max.y:Y.min.y,0),this.host.stage.worldToScreen(X.x,X.y,l,u,this.scr);let t=this.scr.x*d,n=s-this.scr.y*d;b=Math.min(b,t),S=Math.max(S,t),x=Math.min(x,n),C=Math.max(C,n)}let e=(S-b)*.2,t=(C-x)*.2;b-=e,S+=e,x-=t,C+=t}if(g){let e=i.background;r.getClearColor(this.clearCol);let t=r.getClearAlpha(),n=this.hidden;n.length=0;try{let e=t=>{for(let r of t.children)r.visible&&!p.has(r)&&(m.has(r)?e(r):(r.visible=!1,n.push(r)))};e(i),i.background=null,r.setClearColor(0,0),r.setRenderTarget(this.rt),r.clear(!0,!0,!1),r.render(i,a)}finally{for(let e of n)e.visible=!0;n.length=0,i.background=e,r.setClearColor(this.clearCol,t),r.setRenderTarget(null)}}let T=f?this.toolTexture():null;T&&(T.needsUpdate=!0);let E=t.intensity,D=Math.min(1,E),O=Math.min(o,s),k=Math.max(o,s),A=de(Math.floor(n.seed*1e3)+17),j=G[t.palette];_.res.value.set(o,s),_.px.value=d,_.kind.value=ie[n.kind],_.over.value=+!!n.over,_.seed.value=n.seed,_.hitP.value.set(v,y),_.bdir.value.copy(t.dir),_.tSubj.value=this.rt.texture,_.hasSubj.value=+!!g,_.sBox.value.set(b,x,S,C),_.tTool.value=T??this.rt.texture,_.hasTool.value=+!!T,K(j.glow,_.cGlow.value),K(j.rim,_.cRim.value),K(j.tint,_.cTint.value),K(j.streak,_.cStreak.value);let M=w?(b+S)/2:v,N=w?(x+C)/2:y;_.urcP.value.set(M,N);let P=J((w?Math.max(S-b,C-x)*.5/1.4:O*.12)*1.1,O*.12,O*.3),F=Math.min(k*.8,Math.max(P*(2.2+.7*E),O*(.36+.12*D)));_.uR.value=P,_.uL.value=F,_.uN.value=Math.round(20+10*E),_.uSt.value=.5+.55*E;let I=n.kind===`urchin`||n.kind===`tint`?E<.7?1:E<1?2:E<1.25?3:4:0;_.nSec.value=I;let L=_.sec.value;for(let e=0;e<4;e++){let t=e/Math.max(1,I)*Math.PI*2+A()*1.4,n=F*(.75+.45*A()),r=P*(.13+.16*A())*(.8+.3*D);L[e].set(M+Math.cos(t)*n,N+Math.sin(t)*n,r,r*(2.2+A()))}_.hLen.value=k*(.3+.12*D)*(.85+.3*A()),_.vLen.value=O*(.22+.14*D),_.beamW.value=Math.max((2.2+2.2*E)*d,O*(.006+.004*E)),_.flareR.value=O*(.04+.03*E);let R=n.kind===`cross`?E>1.1?3:2:0;_.nShard.value=R;let ee=_.shard.value;for(let e=0;e<3;e++){let n=(e%2==0?1:-1)*(e===0&&t.dir.x<0?-1:1)*O*(.1+.16*A()),r=O*(.05+.05*A())*(.8+.4*D);ee[e].set(v+n,y+(A()-.35)*O*.06,A()*Math.PI*2,r)}if(_.rayN.value=Math.round(Math.min(20,7+6*E)),_.rayL.value=O*(.26+.22*D),_.blobR.value=k*(.3+.05*E),_.bigW.value=O*(.14+.05*E),_.caPx.value=(.7+.6*D)*d,n.over){r.render(i,a);let e=r.autoClear;r.autoClear=!1,this.quad.material=this.matOver;try{r.render(this.quadScene,this.quadCam)}finally{r.autoClear=e,this.quad.material=this.mat}}else this.quad.material=this.mat,r.render(this.quadScene,this.quadCam);return!0}drawOverlay(e){let t=this.plan;if(!t||!t.crack||e>=t.crackUntil){this.clearOverlay();return}this.syncOverlay();let n=this.g,r=this.odpr,{width:i,height:a}=this.host.viewport();this.host.stage.worldToScreen(t.point.x,t.point.y,i,a,this.scr);let o=this.scr.x,s=this.scr.y,c=e<t.end,l=c&&this.frameIdx>=0&&!t.frames[this.frameIdx].over?t.frames[this.frameIdx].kind:null,u=c?1:J((t.crackUntil-e)/(300*this.timeScale),0,1),d=`${t.start}|${l}|${Math.round(o)},${Math.round(s)}|${i}x${a}@${r}|${Math.round(u*20)}`;d===this.overlayKey&&this.drew||(this.overlayKey=d,n.setTransform(1,0,0,1,0,0),n.clearRect(0,0,this.overlay.width,this.overlay.height),n.setTransform(r,0,0,r,0,0),this.drew=!0,it(n,o,s,t.crack,u,l?U(l):!1,G[t.palette].glow,l===null))}syncOverlay(){let{width:e,height:t}=this.host.viewport(),n=Math.min(3,Math.max(1,window.devicePixelRatio||1));(e!==this.ow||t!==this.oh||n!==this.odpr)&&(this.ow=e,this.oh=t,this.odpr=n,this.overlay.width=Math.max(1,Math.round(e*n)),this.overlay.height=Math.max(1,Math.round(t*n)))}clearOverlay(){this.drew&&=(this.g.setTransform(1,0,0,1,0,0),this.g.clearRect(0,0,this.overlay.width,this.overlay.height),!1)}dispose(){this.host.stage.clearSnap(),this.host.stage.holdShake=!1,this.rt?.dispose(),this.toolTex?.dispose(),this.mat.dispose(),this.matOver.dispose(),this.quad.geometry.dispose(),this.overlay.remove(),this.endListeners.clear()}};function nt(e,t,n,r){let i=[],a=5+Math.round(5*t),o=[];for(let s=0;s<a;s++){let c=s/a*Math.PI*2+(e()-.5)*.5,l=(.18+.42*t)*r*(.5+.5*e()),u=[0,0],d=0,f=0,p=0;for(;p<l;){let t=12+e()*22;if(c+=(e()-.5)*.5,d+=Math.cos(c)*t,f+=Math.sin(c)*t,p+=t,u.push(d,f),e()<.22&&p>n*.05){let t=c+(e()<.5?-1:1)*(.4+e()*.5),n=d,r=f,a=[n,r],o=(l-p)*(.25+.3*e());for(let i=0;i<o;){let o=10+e()*16;t+=(e()-.5)*.5,n+=Math.cos(t)*o,r+=Math.sin(t)*o,i+=o,a.push(n,r)}a.length>2&&i.push(a)}}i.push(u),o.push({ang:c,pts:u})}let s=t>.45?2:1;for(let r=0;r<s;r++){let a=n*(.07+.08*r+.03*t);for(let t=0;t<o.length;t++){if(e()<.25)continue;let n=rt(o[t].pts,a*(.85+.3*e())),r=rt(o[(t+1)%o.length].pts,a*(.85+.3*e()));if(!n||!r)continue;let s=(n[0]+r[0])/2+(e()-.5)*10,c=(n[1]+r[1])/2+(e()-.5)*10;i.push([n[0],n[1],s,c,r[0],r[1]])}}return{lines:i}}function rt(e,t){for(let n=2;n<e.length;n+=2)if(Math.hypot(e[n],e[n+1])>=t)return[e[n],e[n+1]];return null}function Z(e,t,n=0,r=0){e.beginPath();for(let i of t){e.moveTo(i[0]+n,i[1]+r);for(let t=2;t<i.length;t+=2)e.lineTo(i[t]+n,i[t+1]+r)}e.stroke()}function it(e,t,n,r,i,a,o,s){e.save(),e.translate(t,n),e.globalAlpha=i,e.lineJoin=`miter`,e.lineCap=`butt`;let c=`#${o.toString(16).padStart(6,`0`)}`;a?(e.strokeStyle=`rgba(255,40,60,0.7)`,e.lineWidth=1.6,Z(e,r.lines,-1.2,0),e.strokeStyle=`rgba(0,200,255,0.7)`,Z(e,r.lines,1.2,0),e.strokeStyle=`#0b0a10`,e.lineWidth=1.8,Z(e,r.lines)):(s&&(e.strokeStyle=`rgba(10,8,16,0.55)`,e.lineWidth=3.4,Z(e,r.lines)),e.globalCompositeOperation=s?`source-over`:`lighter`,e.shadowColor=c,e.shadowBlur=8,e.strokeStyle=`rgba(255,60,70,0.75)`,e.lineWidth=1.4,Z(e,r.lines,-1.2,0),e.shadowBlur=0,e.strokeStyle=`rgba(40,210,255,0.75)`,Z(e,r.lines,1.2,0),e.strokeStyle=`#ffffff`,e.lineWidth=1.3,Z(e,r.lines)),e.restore()}var Q=8,at=90,ot=14,st=45,ct=9,lt=(e,t)=>e.timeStamp>0&&Math.abs(e.timeStamp-t)<1e3?e.timeStamp:t,ut=class{pointerWorld=null;host;mode=`idle`;kind=`mouse`;activeId=-1;downX=0;downY=0;downTime=0;lastMoveTime=0;screenX=0;screenY=0;candidate=null;candidateEntity=null;handle=null;grabTarget=new a;rawTarget=new a;sampleT=new Float64Array(Q);sampleP=new Float32Array(16);sampleCount=0;sampleHead=0;slapStates=new Map;lastSweepTime=0;segDir=new a;hoverMouse=!1;lastHoverPick=0;ray=new r(new a,new a(0,0,-1));world=new a;pw=new a;releaseVel=new a;hitPoint=new a;rect=null;rectTime=0;abort=new AbortController;constructor(e){this.host=e;let t=e.canvas,n={signal:this.abort.signal};t.style.touchAction=`none`,t.style.cursor=`none`,t.addEventListener(`pointerdown`,this.onDown,n),t.addEventListener(`pointermove`,this.onMove,n),t.addEventListener(`pointerup`,this.onUp,n),t.addEventListener(`pointercancel`,this.onCancel,n),t.addEventListener(`lostpointercapture`,this.onLostCapture,n),t.addEventListener(`pointerenter`,this.onEnter,n),t.addEventListener(`pointerleave`,this.onLeave,n),t.addEventListener(`contextmenu`,e=>e.preventDefault(),n),t.addEventListener(`gesturestart`,e=>e.preventDefault(),n)}get isGrabbing(){return this.mode===`grab`}update(e,t){this.mode===`pending`&&t-this.downTime>=T.holdToGrabMs&&(this.candidate?this.beginGrab(t):this.enterSwipe()),this.mode===`grab`&&this.handle&&(this.toGrabTarget(this.screenX,this.screenY),this.handle.move(this.grabTarget),this.host.hand.grabTo(this.grabTarget),this.pushSample(t)),this.hoverMouse&&this.mode===`idle`&&t-this.lastHoverPick>150&&this.updateHover(t)}getRect(){let e=performance.now();return(!this.rect||e-this.rectTime>500)&&(this.rect=this.host.canvas.getBoundingClientRect(),this.rectTime=e),this.rect}local(e){let t=this.getRect();this.screenX=e.clientX-t.left,this.screenY=e.clientY-t.top}toWorld(e,t,n){let{width:r,height:i}=this.host.viewport();return this.host.stage.screenToWorld(e,t,r,i,n)}setRay(e,t){return this.toWorld(e,t,this.world),this.ray.origin.set(this.world.x,this.world.y,ct),this.ray.direction.set(0,0,-1),this.ray}feedHand(){this.toWorld(this.screenX,this.screenY,this.world),this.host.hand.setPointer(this.world.x,this.world.y,this.kind),this.pointerWorld=j(this.world.x,this.world.y)?this.pw.copy(this.world):null}pickAt(e,t){let n=this.setRay(e,t).clone(),r=null,i=null,a=this.host.entities;for(let e=0;e<a.length;e++){let t=a[e];if(!t.pick)continue;let o=null;try{o=t.pick(n)}catch(e){console.error(`[engine] pick() failed`,e)}o&&Number.isFinite(o.distance)&&o.distance>=0&&(!r||o.distance<r.distance)&&(r=o,i=t)}return this.candidate=r,this.candidateEntity=i,r!==null}updateHover(e){this.lastHoverPick=e,this.setRay(this.screenX,this.screenY);let t=!1,n=this.host.entities;for(let e=0;e<n.length&&!t;e++)D(n[e],this.ray)!==null&&(t=!0);this.host.hand.setHover(t)}beginGrab(e){let t=this.candidate;if(this.candidate=null,!t)return;let n=null;try{n=t.begin()}catch(e){console.error(`[engine] begin() failed`,e)}if(!n){this.enterSwipe();return}this.handle=n,this.mode=`grab`,this.sampleCount=0;let r=this.toWorld(this.downX,this.downY,new a);this.host.hand.setPressed(!1),this.host.hand.beginGrab(r),this.toGrabTarget(this.screenX,this.screenY),n.move(this.grabTarget),this.host.hand.grabTo(this.grabTarget),this.pushSample(e)}toGrabTarget(e,t){this.toWorld(e,t,this.grabTarget),this.rawTarget.copy(this.grabTarget);let n=N(),r=T.grabMargin;this.grabTarget.set(u.clamp(this.grabTarget.x,n.left+r,n.right-r),u.clamp(this.grabTarget.y,n.floor+.05,n.ceiling-r),0)}pushSample(e){let t=this.sampleHead;this.sampleT[t]=e,this.sampleP[t*2]=this.rawTarget.x,this.sampleP[t*2+1]=this.rawTarget.y,this.sampleHead=(t+1)%Q,this.sampleCount=Math.min(Q,this.sampleCount+1)}computeReleaseVelocity(e){let t=this.releaseVel.set(0,0,0);if(this.sampleCount<2)return t;let n=(this.sampleHead-1+Q)%Q;if(e-this.sampleT[n]>at)return t;let r=n;for(let e=1;e<this.sampleCount;e++){let t=(n-e+Q)%Q;if(this.sampleT[n]-this.sampleT[t]>at)break;r=t}let i=this.sampleT[n]-this.sampleT[r];if(i<8)return t;let a=1e3/i;t.set((this.sampleP[n*2]-this.sampleP[r*2])*a,(this.sampleP[n*2+1]-this.sampleP[r*2+1])*a,0),e-this.lastMoveTime>100&&t.multiplyScalar(.25);let o=t.length();return o>ot&&t.multiplyScalar(ot/o),t}endGrab(e,t){let n=this.handle;if(this.handle=null,!n)return;let r=(t?this.releaseVel.set(0,0,0):this.computeReleaseVelocity(e)).clone();try{n.release(r)}catch(e){console.error(`[engine] release() failed`,e)}this.host.hand.endGrab(r)}enterSwipe(){this.mode=`swipe`,this.candidate=null,this.candidateEntity=null,this.host.hand.setPressed(!1),this.host.hand.setSwipe(!0)}sweep(e,t,n,r,i){let o=this.host.entities,s=Math.max(T.sweepMinDt,(i-this.lastSweepTime)/1e3);if(this.lastSweepTime=i,o.length===0)return;let c=Math.hypot(n-e,r-t),l=Math.max(1,Math.min(64,Math.ceil(c/T.sweepStepPx))),u=i/1e3,d=this.toWorld(e,t,new a),f=this.toWorld(n,r,new a),p=d.distanceTo(f),m=Math.min(T.slapMaxSpeed*1.5,p/s);this.segDir.subVectors(f,d),p>1e-6&&this.segDir.divideScalar(p);for(let e=0;e<o.length;e++){let t=o[e];if(!t.pick)continue;let n=this.slapStates.get(t);n||(n={inside:!1,lastInside:-1,lastSlap:-1},this.slapStates.set(t,n));let r=!1,i=!1;for(let e=1;e<=l;e++){let a=e/l,o=d.x+(f.x-d.x)*a,s=d.y+(f.y-d.y)*a;(i=k(t,o,s))&&(r=!0,!n.inside&&u-n.lastSlap>T.slapMinInterval&&(this.hitPoint.set(o,s,0),this.host.hand.slap(t,this.hitPoint,m,this.segDir)&&(n.inside=!0,n.lastSlap=u)))}r&&(n.lastInside=u),!i&&n.inside&&u-n.lastInside>T.slapExitTime&&(n.inside=!1)}}onEnter=e=>{e.pointerType===`mouse`&&(this.kind=`mouse`,this.hoverMouse=!0,this.local(e),this.feedHand(),this.host.hand.setInside(!0))};onDown=e=>{e.preventDefault();let t=performance.now();this.rect=null;let n=e.pointerType===`mouse`;if(n&&e.button!==0||this.activeId!==-1)return;try{this.host.canvas.setPointerCapture(e.pointerId)}catch{}this.activeId=e.pointerId,this.kind=n||e.pointerType===`pen`?`mouse`:`touch`,this.mode=`pending`,this.local(e),this.downX=this.screenX,this.downY=this.screenY,this.downTime=this.lastMoveTime=t,this.lastSweepTime=lt(e,t);let r=this.pickAt(this.screenX,this.screenY);this.feedHand();let i=this.host.hand;i.setInside(!0),i.setDown(!0),i.setHover(r),i.holdUse?(this.mode=`use`,this.candidate=null,i.setPressed(!1),i.useStart(this.toWorld(this.screenX,this.screenY,new a),this.candidateEntity)):i.setPressed(r)};onMove=e=>{let t=performance.now();if(e.pointerId!==this.activeId){e.pointerType===`mouse`&&this.activeId===-1&&(this.kind=`mouse`,this.hoverMouse=!0,this.local(e),this.feedHand(),this.host.hand.setInside(!0),t-this.lastHoverPick>st&&this.updateHover(t));return}let n=this.screenX,r=this.screenY,i=lt(e,t);this.local(e),this.lastMoveTime=t,this.feedHand(),this.mode===`pending`?Math.hypot(this.screenX-this.downX,this.screenY-this.downY)>T.tapMaxPx&&(this.candidate&&!this.host.hand.dragSwings?this.beginGrab(t):(this.enterSwipe(),this.host.hand.sweeps&&this.sweep(this.downX,this.downY,this.screenX,this.screenY,i))):this.mode===`swipe`?this.host.hand.sweeps&&this.sweep(n,r,this.screenX,this.screenY,i):this.mode===`grab`&&this.handle&&(this.toGrabTarget(this.screenX,this.screenY),this.handle.move(this.grabTarget),this.host.hand.grabTo(this.grabTarget),this.pushSample(t))};finishPointer(e,t){if(e.pointerId!==this.activeId)return;let n=performance.now();this.activeId=-1,this.local(e);let r=this.host.hand;if(this.mode===`pending`){let e=Math.hypot(this.screenX-this.downX,this.screenY-this.downY);if(!t&&e<=T.tapMaxPx&&n-this.downTime<=T.tapMaxMs){let e=this.toWorld(this.screenX,this.screenY,new a),t=this.candidateEntity;if(r.punch(e,t),!t||!t.receiveHit){let e=this.setRay(this.screenX,this.screenY).clone();this.host.emitTap({ray:e,screen:{x:this.screenX,y:this.screenY}})}}}else if(this.mode===`grab`)this.endGrab(n,t);else if(this.mode===`swipe`)r.setSwipe(!1);else if(this.mode===`use`){r.useEnd();let e=Math.hypot(this.screenX-this.downX,this.screenY-this.downY),i=this.candidateEntity;if(!t&&e<=T.tapMaxPx&&n-this.downTime<=T.tapMaxMs&&(!i||!i.receiveHit)){let e=this.setRay(this.screenX,this.screenY).clone();this.host.emitTap({ray:e,screen:{x:this.screenX,y:this.screenY}})}}r.setPressed(!1),r.setDown(!1),this.candidate=null,this.candidateEntity=null,this.mode=`idle`,this.slapStates.clear(),e.pointerType!==`mouse`&&(r.touchLifted(),r.setHover(!1),this.pointerWorld=null)}onUp=e=>this.finishPointer(e,!1);onCancel=e=>this.finishPointer(e,!0);onLostCapture=e=>{e.pointerId===this.activeId&&this.finishPointer(e,!1)};onLeave=e=>{e.pointerType===`mouse`&&this.activeId===-1&&(this.hoverMouse=!1,this.pointerWorld=null,this.host.hand.setInside(!1),this.host.hand.setHover(!1))};cancelGesture(){let e=performance.now(),t=this.host.hand;if(this.mode===`grab`?this.endGrab(e,!0):this.mode===`use`?t.useEnd():this.mode===`swipe`&&t.setSwipe(!1),this.activeId!==-1)try{this.host.canvas.releasePointerCapture(this.activeId)}catch{}this.activeId=-1,this.candidate=null,this.candidateEntity=null,this.mode=`idle`,this.slapStates.clear(),t.setPressed(!1),t.setDown(!1)}cancelAll(){let e=performance.now();if(this.mode===`grab`?this.endGrab(e,!0):this.mode===`use`&&this.host.hand.useEnd(),this.activeId!==-1)try{this.host.canvas.releasePointerCapture(this.activeId)}catch{}this.activeId=-1,this.candidate=null,this.candidateEntity=null,this.mode=`idle`,this.slapStates.clear(),this.pointerWorld=null,this.host.hand.reset(),this.host.hand.setInside(!1)}dispose(){this.cancelAll(),this.abort.abort()}},$=512,dt=0,en=1,tn=2,nn=3,rn=4,an=5,on=6,sn=7,cn=8,ln=9,un=10,dn=0,er=1,tr=2,nr=3,rr=.3;function ir(){let e=document.createElement(`canvas`);e.width=1056,e.height=96;let t=e.getContext(`2d`);t.fillStyle=`#000`,t.fillRect(0,0,e.width,e.height),t.globalCompositeOperation=`lighter`,t.lineJoin=`round`,t.lineCap=`round`;let n=`#ff0000`,r=`#00ff00`,i=(e,n,r,i,a,o=-Math.PI/2,s)=>{t.beginPath();for(let c=0;c<a*2;c++){let l=c/(a*2)*Math.PI*2+o,u=s?s[c%s.length]:1,d=c%2==0?r*u:i,f=e+Math.cos(l)*d,p=n+Math.sin(l)*d;c===0?t.moveTo(f,p):t.lineTo(f,p)}t.closePath()};{let e=t.createRadialGradient(48,48,0,48,48,46.08);e.addColorStop(0,`rgba(255,0,0,1)`),e.addColorStop(.5,`rgba(255,0,0,0.85)`),e.addColorStop(1,`rgba(255,0,0,0)`),t.fillStyle=e,t.fillRect(0,0,96,96)}{let e=t.createRadialGradient(144,48,0,144,48,96*.28);e.addColorStop(0,`rgba(255,0,0,0.8)`),e.addColorStop(1,`rgba(255,0,0,0)`),t.fillStyle=e,t.fillRect(96,0,96,96),i(144,48,45.12,7.68,4),t.fillStyle=n,t.fill()}{let e=50.88;i(240,e,34.56,16.32,5),t.lineWidth=12.48,t.strokeStyle=r,t.stroke(),t.fillStyle=n,i(240,e,34.56,16.32,5),t.fill()}t.beginPath(),t.arc(336,48,96*.4,0,Math.PI*2),t.lineWidth=96*.1,t.strokeStyle=r,t.stroke(),t.lineWidth=5.76,t.strokeStyle=n,t.stroke();{let e=[1,.78,.95,.7,1,.84];i(432,48,96*.4,96*.2,9,.2,e),t.lineWidth=96*.1,t.strokeStyle=r,t.stroke(),i(432,48,96*.4,96*.2,9,.2,e),t.fillStyle=n,t.fill()}t.lineWidth=11.52,t.strokeStyle=r,t.strokeRect(504,24,48,48),t.fillStyle=`rgba(255,0,0,0.82)`,t.fillRect(504,24,48,48),t.fillStyle=`rgba(255,0,0,0.18)`,t.fillRect(504,24,48,12),t.fillRect(504,24,12,48),t.beginPath(),t.moveTo(624-96*.46,48),t.quadraticCurveTo(624,39.36,668.16,48),t.quadraticCurveTo(624,56.64,624-96*.46,48),t.fillStyle=n,t.fill(),t.beginPath(),[[-.44,.06],[-.14,-.16],[-.02,.1],[.2,-.12],[.44,.04]].forEach(([e,n],r)=>r?t.lineTo(720+e*96,48+n*96):t.moveTo(720+e*96,48+n*96)),t.lineWidth=96*.2,t.strokeStyle=r,t.stroke(),t.lineWidth=96*.1,t.strokeStyle=n,t.stroke();{let e=()=>{t.beginPath(),t.moveTo(775.68,48),t.quadraticCurveTo(816-96*.05,48-96*.2,827.52,48-96*.2),t.arc(827.52,48,96*.2,-Math.PI/2,Math.PI/2),t.quadraticCurveTo(816-96*.05,67.2,775.68,48),t.closePath()};e(),t.lineWidth=96*.1,t.strokeStyle=r,t.stroke(),e(),t.fillStyle=`rgba(255,0,0,0.85)`,t.fill(),t.beginPath(),t.arc(831.36,48-96*.07,5.76,0,Math.PI*2),t.fillStyle=n,t.fill()}{let e=()=>{t.beginPath(),t.moveTo(952.32,48),t.bezierCurveTo(931.2,48-96*.2,912-96*.2,30.72,912-96*.3,46.08),t.lineTo(912-96*.3,49.92),t.bezierCurveTo(912-96*.2,63.36,931.2,65.28,952.32,48),t.closePath()};e(),t.lineWidth=8.64,t.strokeStyle=r,t.stroke(),e(),t.fillStyle=`rgba(255,0,0,0.9)`,t.fill(),t.beginPath(),t.moveTo(869.76,48),t.lineTo(946.56,48),t.lineWidth=96*.035,t.strokeStyle=r,t.stroke()}t.beginPath(),t.ellipse(1008,48,42.24,11.52,0,0,Math.PI*2),t.lineWidth=96*.05,t.strokeStyle=r,t.stroke(),t.fillStyle=`rgba(255,0,0,0.7)`,t.fill(),t.beginPath(),t.ellipse(996.48,45.12,96*.14,96*.035,0,0,Math.PI*2),t.fillStyle=n,t.fill();let a=new y(e);return a.colorSpace=``,a.generateMipmaps=!0,a.minFilter=S,a.magFilter=p,a}var ar=`
attribute vec3 aColor;
attribute float aAlpha;
attribute float aSize;
attribute float aCell;
attribute float aRot;
uniform float uScale;
varying vec3 vColor;
varying float vAlpha;
varying float vCell;
varying vec2 vRot;
void main() {
  vColor = aColor;
  vAlpha = aAlpha;
  vCell = aCell;
  vRot = vec2(cos(aRot), sin(aRot));
  if (aSize <= 0.0 || aAlpha <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    gl_PointSize = 0.0;
    return;
  }
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * uScale, 1.0, 256.0);
}
`,or=`
uniform sampler2D uAtlas;
uniform vec3 uOutline;
varying vec3 vColor;
varying float vAlpha;
varying float vCell;
varying vec2 vRot;
void main() {
  vec2 p = gl_PointCoord - 0.5;
  p = vec2(vRot.x * p.x - vRot.y * p.y, vRot.y * p.x + vRot.x * p.y) + 0.5;
  if (p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0) discard;
  vec2 uv = vec2((vCell + p.x) / ${11 .toFixed(1)}, 1.0 - p.y);
  vec4 t = texture2D(uAtlas, uv);
  float m = max(t.r, t.g);
  float a = m * vAlpha;
  if (a < 0.01) discard;
  vec3 col = mix(uOutline, vColor, clamp(t.r / max(1e-3, m), 0.0, 1.0));
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}
`,sr=new h,cr=class{points;material;geometry;pos;col;alpha;size;cell;rot;vel=new Float32Array($*2);age=new Float32Array($);life=new Float32Array($);size0=new Float32Array($);size1=new Float32Array($);spin=new Float32Array($);gravity=new Float32Array($);drag=new Float32Array($);twinkle=new Float32Array($);alpha0=new Float32Array($);bounce=new Uint8Array($);mode=new Uint8Array($);param=new Float32Array($);kind=new Uint8Array($);cursor=0;aliveCount=0;dirty=!1;constructor(){this.pos=new Float32Array($*3),this.col=new Float32Array($*3),this.alpha=new Float32Array($),this.size=new Float32Array($),this.cell=new Float32Array($),this.rot=new Float32Array($);let e=new g,t=(e,t)=>{let n=new f(e,t);return n.setUsage(_),n};e.setAttribute(`position`,t(this.pos,3)),e.setAttribute(`aColor`,t(this.col,3)),e.setAttribute(`aAlpha`,t(this.alpha,1)),e.setAttribute(`aSize`,t(this.size,1)),e.setAttribute(`aCell`,t(this.cell,1)),e.setAttribute(`aRot`,t(this.rot,1)),e.boundingSphere=new d(new a,1e4),this.geometry=e,this.material=new C({uniforms:{uAtlas:{value:ir()},uScale:{value:300},uOutline:{value:new h(4860986)}},vertexShader:ar,fragmentShader:or,transparent:!0,depthWrite:!1,depthTest:!0,blending:1}),this.points=new c(e,this.material),this.points.frustumCulled=!1,this.points.renderOrder=10,this.points.name=`particles`}setPixelsPerMeter(e){this.material.uniforms.uScale.value=e}spawn(e,t,n,r,i,a,o,s,c,l,u,d,f,p,m=Math.random()*Math.PI*2,h=0,g=rr,_=dn,v=0){let y=this.cursor;this.cursor=(this.cursor+1)%$,this.kind[y]===0&&this.aliveCount++,this.kind[y]=1;let b=y*3,x=y*2;this.pos[b]=e,this.pos[b+1]=t,this.pos[b+2]=g+y%64*1e-4,this.vel[x]=n,this.vel[x+1]=r,sr.setHex(i),this.col[b]=sr.r,this.col[b+1]=sr.g,this.col[b+2]=sr.b,this.age[y]=0,this.life[y]=a,this.size0[y]=o,this.size1[y]=s,this.size[y]=o,this.cell[y]=c,this.gravity[y]=l,this.drag[y]=u,this.spin[y]=d,this.rot[y]=m,this.twinkle[y]=f,this.alpha0[y]=p,this.alpha[y]=p,this.bounce[y]=h,this.mode[y]=_,this.param[y]=v,this.dirty=!0}puddle(e,t,n){if(!Number.isFinite(e+t+n))return;let r=Math.random,i=r()<.5?9425919:8177909;this.spawn(e,t,0,0,i,5+r()*3,n*.3,n,un,0,0,0,0,.7,0,0,-.12-r()*.02,nr)}burst(e,t){let n=Math.random,r=t.x,i=t.y;if(e===`dust`)for(let e=0;e<10;e++){let t=e%2?1:-1,a=.6+n()*1.1,o=n()<.5?0xfbf1e6:0xf1e2d3;this.spawn(r+t*(.04+n()*.06),Math.max(.04,i+.02+n()*.04),t*a,.15+n()*.5,o,.5+n()*.35,.08+n()*.05,.2+n()*.12,dt,.5,4.5,(n()-.5)*2,0,.85,void 0,0,.09999999999999998)}else if(e===`sparkle`){let e=[0xfff2a8,0xffb8d9,0xa8ecff,0xffffff,0xc9b8ff];for(let t=0;t<14;t++){let a=t/14*Math.PI*2+n()*.4,o=1+n()*1.4;this.spawn(r,i,Math.cos(a)*o,Math.sin(a)*o*.8+.6,e[t%e.length],.55+n()*.45,.1+n()*.06,.02,en,-2,2.6,(n()-.5)*6,1,1)}}else if(e===`impact`){this.spawn(r,i,0,0,0xffe066,.17,.4,.28,rn,0,0,(n()-.5)*3,0,1,n()*6.28,0,.35),this.spawn(r,i,0,0,0xffffff,.09,.2,.3,rn,0,0,0,0,.95,n()*6.28,0,.36),this.spawn(r,i,0,0,0xfff7d6,.22,.14,.6,nn,0,0,0,0,.75,0,0,.33999999999999997);let e=n()*Math.PI*2;for(let t=0;t<6;t++){let a=e+t/6*Math.PI*2+(n()-.5)*.4,o=3.2+n()*2;this.spawn(r+Math.cos(a)*.12,i+Math.sin(a)*.12,Math.cos(a)*o,Math.sin(a)*o,t%2?0xfff1a8:0xffffff,.14+n()*.06,.2,.08,on,0,6,0,0,1,a,0,.32999999999999996)}}else if(e===`debris`){let e=[0xf4efe6,0xe6dccd,0xd9cbbb,0xfffaf2,0xc9b9a8];for(let t=0;t<9;t++){let a=Math.PI*(.15+.7*n()),o=1.6+n()*2.4;this.spawn(r,i,Math.cos(a)*o,Math.sin(a)*o,e[t%e.length],1+n()*.5,.06+n()*.04,.05,an,-9.8,.4,(n()-.5)*14,0,1,void 0,1)}}else if(e===`spark`){this.spawn(r,i,0,0,0xfffbe0,.1,.34,.12,en,0,0,0,0,1,n()*6.28,0,.35);let e=[0xfff27a,0xffffff,0x9ff3ff,0xffe04a],t=n()*Math.PI*2,a=N();for(let o=0;o<9;o++){let s=t+o/9*Math.PI*2+(n()-.5)*.5,c=2+n()*2.6;this.spawn(r+Math.cos(s)*.03,i+Math.sin(s)*.03,Math.cos(s)*c,Math.sin(s)*c,e[o%e.length],.16+n()*.16,.13+n()*.05,.05,sn,-3,3.5,0,0,1,s,0,.33999999999999997,er,a.floor-.05)}for(let e=0;e<2;e++)this.spawn(r+(n()-.5)*.12,i+(n()-.5)*.12,0,.3,0xffffff,.25+n()*.15,.1,.02,en,0,1,0,1,1)}else if(e===`splash`){this.spawn(r,i,0,0,0xc9ecff,.2,.1,.36,nn,0,0,0,0,.8,0,0,.33999999999999997);let e=[7128831,0x9fdcff,0xd6f2ff,5223413],t=N();for(let a=0;a<10;a++){let o=Math.PI*(.12+.76*n()),s=1.2+n()*1.8;this.spawn(r,i,Math.cos(o)*s,Math.sin(o)*s,e[a%e.length],.5+n()*.35,.06+n()*.04,.05,cn,-9.8,.3,0,0,1,o,0,.32999999999999996,er,t.floor-.03-n()*.1)}}else if(e===`feather`){let e=[0xffffff,0xf3d9ff,0xffd1ea,0xe3c8ff];for(let t=0;t<4;t++){let a=(n()-.5)*1.4;this.spawn(r+(n()-.5)*.08,i+(n()-.5)*.08,(n()-.5)*1.4,.5+n()*.7,e[t%e.length],1.6+n()*.9,.11+n()*.04,.1,ln,-1.2,2.4,0,0,1,a,0,.32,tr,a)}}else{let e=[0xffd84a,0xffe98a,0xffc23d],t=n()*Math.PI*2;for(let a=0;a<6;a++){let o=t+a/6*Math.PI*2,s=.7+n()*.3;this.spawn(r+Math.cos(o)*.06,i+Math.sin(o)*.06,Math.cos(o)*s,Math.sin(o)*s*.6+.6,e[a%e.length],1+n()*.3,.17,.11,tn,-.5,1.8,(n()<.5?-1:1)*(3+n()*3),0,1)}}}update(e,t){if(this.aliveCount===0){this.dirty&&this.flush();return}let n=N(),r=this.pos,i=this.vel;for(let a=0;a<$;a++){if(this.kind[a]===0)continue;let o=this.age[a]+=e,s=this.life[a];if(o>=s){this.kind[a]=0,this.alpha[a]=0,this.size[a]=0,this.aliveCount--;continue}let c=a*3,l=a*2,u=Math.exp(-this.drag[a]*e);i[l]*=u,i[l+1]=i[l+1]*u+this.gravity[a]*e,r[c]+=i[l]*e,r[c+1]+=i[l+1]*e;let d=this.mode[a];d===tr?(i[l]+=Math.cos(o*3.1+a)*2.2*e,this.rot[a]=this.param[a]+Math.sin(o*4.2+a)*.7):d===er&&(this.rot[a]=Math.atan2(i[l+1],i[l]),r[c+1]<this.param[a]&&i[l+1]<0&&(this.age[a]=s));let f=this.size[a]*.3;d!==er&&d!==nr&&r[c+1]<n.floor+f&&i[l+1]<0&&(r[c+1]=n.floor+f,i[l+1]=this.bounce[a]?Math.abs(i[l+1])*.38:0,i[l]*=.65,this.spin[a]*=.5),this.bounce[a]&&(r[c]<n.left+f?(r[c]=n.left+f,i[l]=Math.abs(i[l])*.4):r[c]>n.right-f&&(r[c]=n.right-f,i[l]=-Math.abs(i[l])*.4));let p=o/s,m=this.cell[a];if(d===nr){this.size[a]=this.size0[a]+(this.size1[a]-this.size0[a])*Math.min(1,o/.3),this.alpha[a]=this.alpha0[a]*(p<.7?1:1-(p-.7)/.3);continue}let h=m===nn||m===rn||m===on?1:Math.min(1,o/.08),g=1-(1-p)*(1-p),_=(this.size0[a]+(this.size1[a]-this.size0[a])*g)*(.4+.6*h);m===rn&&p<.25&&(_*=.75+p),this.twinkle[a]>0&&(_*=.75+.25*Math.sin(t*28+a*1.7)),this.size[a]=_;let v=m===nn?1-p:p<.6?1:1-(p-.6)/.4;this.alpha[a]=this.alpha0[a]*v*(m===nn?1:v),m!==on&&d===dn&&(this.rot[a]+=this.spin[a]*e)}this.flush()}flush(){let e=this.geometry.attributes;e.position.needsUpdate=!0,e.aAlpha.needsUpdate=!0,e.aSize.needsUpdate=!0,e.aRot.needsUpdate=!0,this.dirty&&=(e.aColor.needsUpdate=!0,e.aCell.needsUpdate=!0,!1)}dispose(){this.geometry.dispose(),this.material.uniforms.uAtlas.value.dispose(),this.material.dispose()}},lr=1.6,ur=3.4,dr=.34,ei=0,ti=1/60,ni=4,ri=2,ii=2,ai=null;function oi(){return ai||=L().catch(e=>{throw ai=null,e})}async function si(){let e=await oi(),t=new e.JoltSettings;t.mMaxBodies=4096,t.mMaxBodyPairs=16384,t.mMaxContactConstraints=8192;let n=new e.ObjectLayerPairFilterTable(ri);n.EnableCollision(0,1),n.EnableCollision(1,1);let r=new e.BroadPhaseLayer(0),i=new e.BroadPhaseLayer(1),o=new e.BroadPhaseLayerInterfaceTable(ri,ii);o.MapObjectToBroadPhaseLayer(0,r),o.MapObjectToBroadPhaseLayer(1,i),e.destroy(r),e.destroy(i),t.mObjectLayerPairFilter=n,t.mBroadPhaseLayerInterface=o,t.mObjectVsBroadPhaseLayerFilter=new e.ObjectVsBroadPhaseLayerFilterTable(t.mBroadPhaseLayerInterface,ii,t.mObjectLayerPairFilter,ri);let s=new e.JoltInterface(t);e.destroy(t);let c=s.GetPhysicsSystem(),l=c.GetBodyInterface(),u=c.GetPhysicsSettings();u.mNumVelocitySteps=10,u.mNumPositionSteps=2,u.mAllowSleeping=!0,u.mTimeBeforeSleep=.75,u.mSpeculativeContactDistance=.02,u.mPenetrationSlop=.01,c.SetPhysicsSettings(u);let d=new e.Vec3(0,-9.81,0);c.SetGravity(d),e.destroy(d);let f=1,p=new e.BodyIDVector,m=t=>{let n=Number.isFinite(t)?Math.max(-4,Math.min(4,t)):1;if(n===f)return;f=n;let r=new e.Vec3(0,-9.81*n,0);c.SetGravity(r),e.destroy(r),p.clear(),c.GetBodies(p);for(let t=0,n=p.size();t<n;t++){let n=p.at(t);l.GetMotionType(n)===e.EMotionType_Dynamic&&l.ActivateBody(n)}p.clear()},h=[],g=[],_=(e,t)=>(e.push(t),()=>{let n=e.indexOf(t);n>=0&&e.splice(n,1)}),v=[],y=(e,t)=>{let n=e.length;if(n!==0){v.length=n;for(let t=0;t<n;t++)v[t]=e[t];for(let e=0;e<n;e++)try{v[e](t)}catch(e){console.error(`[engine] physics step hook failed`,e)}v.length=0}},b=0,x=0,S=(e,t=1)=>{let n=performance.now(),r=Math.max(.05,Math.min(1,t)),i=ti*r;b+=e*r;let a=0;for(;b>=i-1e-9&&a<4;)y(h,i),s.Step(i,1),y(g,i),b-=i,a++;return b>=i&&(b%=i),x=performance.now()-n,a},C=new e.RRayCast,w=new e.RVec3(0,0,0),T=new e.Vec3(0,0,0),E=new e.RayCastSettings,D=new e.CastRayClosestHitCollisionCollector,O=new e.DefaultBroadPhaseLayerFilter(s.GetObjectVsBroadPhaseLayerFilter(),1),k=new e.DefaultObjectLayerFilter(s.GetObjectLayerPairFilter(),1),A=new e.BodyFilter,j=new e.ShapeFilter,M=new Map,N=(t,n,r)=>{let i=n.length();if(!(i>1e-8)||!(r>0))return null;let o=r/i;if(w.Set(t.x,t.y,t.z),T.Set(n.x*o,n.y*o,n.z*o),C.mOrigin=w,C.mDirection=T,D.Reset(),c.GetNarrowPhaseQuery().CastRay(C,E,D,O,k,A,j),!D.HadHit())return null;let s=D.mHit,l=s.mFraction,u=s.mBodyID.GetIndexAndSequenceNumber(),d=M.get(u);d||(d=new e.BodyID(u),M.set(u,d));let f=l*r;return{bodyId:d,distance:f,point:new a(t.x+n.x/i*f,t.y+n.y/i*f,t.z+n.z/i*f)}},P=new e.BodyIDVector,F=new e.RVec3(0,0,0),I=new e.Vec3(0,0,0);return{Jolt:e,jolt:s,system:c,bodyInterface:l,fixedDt:ti,onPreStep:e=>_(h,e),onPostStep:e=>_(g,e),get gravityScale(){return f},setGravityScale:m,raycast:N,advance:S,keepInside:(t,n,r,i)=>{let a=0;P.clear(),c.GetBodies(P);for(let o=0,s=P.size();o<s;o++){let s=P.at(o);if(l.GetMotionType(s)!==e.EMotionType_Dynamic)continue;let c=l.GetPosition(s),u=c.GetX(),d=c.GetY(),f=c.GetZ(),p=l.GetShape(s).GetLocalBounds(),m=p.mMin,h=p.mMax,g=Math.min(t-m.GetX(),(t+n)/2),_=Math.max(n-h.GetX(),(t+n)/2),v=Math.min(r-m.GetY(),(r+i)/2),y=Math.max(i-h.GetY(),(r+i)/2),b=Math.min(_,Math.max(g,u)),x=Math.min(y,Math.max(v,d));Math.abs(b-u)<1e-4&&Math.abs(x-d)<1e-4||(F.Set(b,x,f),l.SetPosition(s,F,e.EActivation_Activate),l.SetLinearVelocity(s,I),a++)}return P.clear(),a},get lastStepMs(){return x},dispose:()=>{e.destroy(p),e.destroy(P),e.destroy(F),e.destroy(I),h.length=0,g.length=0;for(let t of M.values())e.destroy(t);M.clear(),e.destroy(C),e.destroy(w),e.destroy(T),e.destroy(E),e.destroy(D),e.destroy(O),e.destroy(k),e.destroy(A),e.destroy(j),e.destroy(s)}}}var ci=class{el;frames=0;frameMsSum=0;physMsSum=0;steps=0;lastReport=performance.now();constructor(e){let t=document.createElement(`div`);t.className=`snapling-debug-stats`,Object.assign(t.style,{position:`absolute`,left:`calc(8px + env(safe-area-inset-left, 0px))`,top:`calc(8px + env(safe-area-inset-top, 0px))`,padding:`6px 8px`,font:`600 11px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`,color:`#fff`,background:`rgba(20, 16, 30, 0.62)`,borderRadius:`8px`,pointerEvents:`none`,whiteSpace:`pre`,zIndex:`50`}),t.textContent=`fps …`,e.appendChild(t),this.el=t}frame(e,t,n,r,i,a){this.frames++,this.frameMsSum+=e,this.physMsSum+=t,this.steps+=n;let o=performance.now(),s=o-this.lastReport;if(s<500)return;let c=this.frames*1e3/s,l=r.info;this.el.textContent=`fps ${c.toFixed(0).padStart(3)}  frame ${(this.frameMsSum/this.frames).toFixed(1)}ms
phys ${(this.physMsSum/this.frames).toFixed(2)}ms  steps/s ${(this.steps*1e3/s).toFixed(0)}
draws ${l.render.calls}  tris ${l.render.triangles}
bodies ${i}  dpr ${a.toFixed(2)}`,this.frames=0,this.frameMsSum=0,this.physMsSum=0,this.steps=0,this.lastReport=o}dispose(){this.el.remove()}},li=`snapling.tool`;function ui(){try{let e=localStorage.getItem(li);return O(e)?e:null}catch{return null}}var di=2,ea=9.5,ta=.1,na=async e=>ra(e,await si());function ra(e,t){let n=new URLSearchParams(location.search).has(`debug`),r=new AbortController,i=r.signal;getComputedStyle(e).position===`static`&&(e.style.position=`relative`);let a=document.createElement(`canvas`);a.className=`snapling-canvas`,Object.assign(a.style,{display:`block`,position:`absolute`,inset:`0`,width:`100%`,height:`100%`,touchAction:`none`,userSelect:`none`,webkitUserSelect:`none`,outline:`none`}),a.style.setProperty(`-webkit-tap-highlight-color`,`transparent`),e.appendChild(a);let s=new b({canvas:a,antialias:!0,alpha:!1,stencil:!1,powerPreference:`high-performance`});s.outputColorSpace=o,s.toneMapping=0,s.shadowMap.enabled=!0,s.shadowMap.type=1,s.setClearColor(0xe9a99a,1);let c=Math.max(1,window.devicePixelRatio||1),u=Math.min(di,c),d=Math.min(u,1),f=u,p=u;s.setPixelRatio(f);let m=new l;m.background=new h(0xe9a99a);let g=new re,_=g.camera,v=new cr;m.add(v.points);let y=[],x=[],S=new WeakSet,C=[],T=[],E=0,D=e=>{if(!(e>0))return;let t=performance.now()+Math.min(120,e);t>E&&(E=t)},k=e=>g.addTrauma(e),j=0,F=0,L=1,R=typeof matchMedia==`function`&&matchMedia(`(prefers-reduced-motion: reduce)`).matches,ee=(e,t)=>{!R&&t>0&&e>0&&(j=performance.now(),F=j+Math.min(1500,t),L=Math.max(.05,Math.min(1,e)))},te=e=>{if(e>=F)return 1;let t=(e-j)/(F-j);return t<.6?L:L+(1-L)*((t-.6)/.4)},ne=(e,t,n)=>{!R&&Number.isFinite(e.x)&&Number.isFinite(e.y)&&g.punch(e.x,e.y,t,n/1e3,e)},ie=(e,t)=>{Number.isFinite(t.x)&&Number.isFinite(t.y)&&Number.isFinite(t.z)&&v.burst(e,t)},z=0,B=0,V={top:0,right:0,bottom:0,left:0},ae=()=>({width:Math.max(1,z),height:Math.max(1,B)}),H=null,U=new tt({renderer:s,scene:m,camera:_,stage:g,container:e,viewport:ae,toolCanvas:()=>H?.canvas??null}),oe=e=>{try{return U.trigger(e)}catch(e){return console.error(`[engine] impact frame failed`,e),!1}};H=new w({container:e,stage:g,entities:y,viewport:ae,burst:ie,shake:k,hitStop:D,impactFrame:oe,impactHidesTool:()=>U.hidesTool(),puddle:(e,t,n)=>v.puddle(e,t,n),setGravity:e=>t.setGravityScale?.(e),emitHand(e){for(let t of T.slice())try{t(e)}catch(e){console.error(`[engine] hand listener failed`,e)}}});let W=new ut({canvas:a,stage:g,viewport:ae,entities:y,hand:H,emitTap(e){for(let t of C.slice())try{t(e)}catch(e){console.error(`[engine] tap listener failed`,e)}}}),se=e=>{O(e)&&e!==H.tool&&(W.cancelGesture(),H.setTool(e),function(e){try{localStorage.setItem(li,e)}catch{}}(e))};{let e=ui();e&&H.setTool(e)}window.addEventListener(`keydown`,e=>{if(e.repeat||e.ctrlKey||e.metaKey||e.altKey||q)return;let t=e.target;if(t&&(t.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))return;let n=e.key.length===1?e.key.charCodeAt(0)-48:-1;n===0&&(n=10),n>=1&&n<=10&&n<=A.length&&se(A[n-1].id)},{signal:i});let ce=!1,le=!1,G=0,K=0,q=!1,ue=()=>{q||z===0||(g.update(0),s.render(m,_))},J=()=>{I(z,B,V),g.setView(M()),v.setPixelsPerMeter(N().pxPerMeter*f)},de=P(e=>{try{t.keepInside(e.left,e.right,e.floor,e.ceiling)}catch(e){console.error(`[engine] keepInside failed`,e)}}),Y=(t=!1)=>{if(q)return;let n=Math.max(1,Math.round(e.clientWidth)),r=Math.max(1,Math.round(e.clientHeight));(t||n!==z||r!==B||s.getPixelRatio()!==f)&&(z=n,B=r,s.setPixelRatio(f),s.setSize(n,r,!1),J(),ce||ue())},et=new ResizeObserver(()=>Y());et.observe(e),window.addEventListener(`resize`,()=>Y(),{signal:i}),window.addEventListener(`orientationchange`,()=>{Y(),setTimeout(()=>Y(),300)},{signal:i});let X=n?new ci(e):null,nt=0,rt=0,Z=0,it=0,Q=0,at=e=>{Math.abs(e-f)<.001||(f=e,z=0,Y())},ot=(e,t)=>{if(e<Q||(nt===0&&(nt=e),rt++,Z+=t,e-nt<2e3))return;let n=Z/rt;nt=e,rt=0,Z=0,n>24&&f>d?(p=f,it=0,at(Math.max(d,f-.25))):n<18?++it>=4&&f<p-.001&&(it=0,at(Math.min(f+.25,p))):it=0},st=e=>{if(!ce||G!==0&&e-G<ea)return;let n=G===0?1e3/60:e-G;G=e;let r=Math.min(n/1e3,ta),i=performance.now();W.update(r,i),U.update(i);let a=i<E||U.freezing(i),o=te(i),c=r*o,l=a?0:t.advance(r,o);a||(K+=c);let u=a?0:y.length;x.length=u;for(let e=0;e<u;e++)x[e]=y[e];for(let e=0;e<u;e++){let t=x[e];try{t.update(c,K)}catch(e){S.has(t)||(S.add(t),console.error(`[engine] entity update failed`,e))}}x.length=0,v.update(c,K),g.update(r),H.update(r,a),U.render(i)||s.render(m,_),U.drawOverlay(i),ot(e,n),X&&X.frame(performance.now()-i,t.lastStepMs,l,s,t.system.GetNumBodies(),f)},ct=()=>{let e=!q&&!le&&document.visibilityState!==`hidden`;e!==ce&&((ce=e)?(G=0,Q=performance.now()+2500,nt=0,rt=0,Z=0,s.setAnimationLoop(st)):(s.setAnimationLoop(null),W.cancelAll()))};return document.addEventListener(`visibilitychange`,ct,{signal:i}),a.addEventListener(`webglcontextlost`,e=>e.preventDefault(),{signal:i}),Y(),U.prewarm(),ct(),{scene:m,camera:_,renderer:s,physics:t,canvas:a,get pointerWorld(){return W.pointerWorld},get time(){return K},get isGrabbing(){return W.isGrabbing},get pixelRatio(){return f},hand:H,stage:g,debug:n,tools:A,get tool(){return H.tool},get toolCooldown(){return H.cooldown},toolEffectRect:e=>H.effectRect(e),setTool:se,setGravity:e=>t.setGravityScale?.(e),get roomBounds(){return N()},onRoomBounds:e=>P(e),setViewInsets(e){let t=(e,t)=>e===void 0||!Number.isFinite(e)?t:Math.max(0,e);V.top=t(e.top,V.top),V.right=t(e.right,V.right),V.bottom=t(e.bottom,V.bottom),V.left=t(e.left,V.left),Y(!0)},add(e){y.includes(e)||(y.push(e),e.object3d&&!e.object3d.parent&&m.add(e.object3d))},remove(e){let t=y.indexOf(e);t>=0&&y.splice(t,1),e.object3d&&e.object3d.parent===m&&m.remove(e.object3d)},focus(){},burst:ie,shake:k,hitStop:D,slowMo:ee,zoomPunch:ne,impactFrame:oe,setImpactFrameLevel(e){U.setLevel(e)},get lastImpactFrame(){return U.last},get impactFrameCount(){return U.count},get impactFrameActive(){return U.active},get impactTimeScale(){return U.timeScale},set impactTimeScale(e){U.timeScale=Number.isFinite(e)&&e>0?e:1},onImpactEnd:e=>U.onEnd(e),onHand(e){return T.push(e),()=>{let t=T.indexOf(e);t>=0&&T.splice(t,1)}},onTap(e){return C.push(e),()=>{let t=C.indexOf(e);t>=0&&C.splice(t,1)}},pause(){le=!0,ct()},resume(){le=!1,ct()},dispose(){if(!q){q=!0,ct(),s.setAnimationLoop(null),r.abort(),et.disconnect(),de(),W.dispose();for(let e of y.slice().reverse()){try{e.dispose()}catch(e){console.error(`[engine] entity dispose failed`,e)}e.object3d?.parent&&e.object3d.parent.remove(e.object3d)}y.length=0,C.length=0,T.length=0,H.dispose(),U.dispose(),v.dispose(),X?.dispose(),t.dispose(),s.dispose(),a.remove()}}}}export{ti as FIXED_DT,ei as FLOOR_Y,ni as MAX_SUBSTEPS,dr as ROOM_COVE_RADIUS,lr as ROOM_HALF,ur as ROOM_HEIGHT,A as TOOLS,na as createGame,E as drawToolIcon,I as fitStage,N as getRoomBounds,F as getStageFrame,M as getStageView,j as insideRoom,oi as loadJolt,P as onRoomBoundsChange};