// Generates synthetic, copyright-free "photos" for the photo->voxel pipeline tests.
// Usage: node tests/fixtures/make-fixtures.mjs   (uses the locally installed Chrome via Playwright)
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

const drawAll = () => {
  const out = {};
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
  const rnd = (() => { let s = 1234567; return () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff); })();
  const noise = (ctx, w, h, amt) => {
    const id = ctx.getImageData(0, 0, w, h);
    for (let i = 0; i < id.data.length; i += 4) { const n = (rnd() - 0.5) * amt; id.data[i] += n; id.data[i + 1] += n; id.data[i + 2] += n; }
    ctx.putImageData(id, 0, 0);
  };
  const studio = (ctx, w, h, top, bottom, horizon) => {
    let g = ctx.createLinearGradient(0, 0, 0, h * horizon);
    g.addColorStop(0, top[0]); g.addColorStop(1, top[1]);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h * horizon);
    g = ctx.createLinearGradient(0, h * horizon, 0, h);
    g.addColorStop(0, bottom[0]); g.addColorStop(1, bottom[1]);
    ctx.fillStyle = g; ctx.fillRect(0, h * horizon, w, h);
  };
  const shadow = (ctx, x, y, rx, ry, a = 0.35) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, rx);
    g.addColorStop(0, `rgba(0,0,0,${a})`); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.save(); ctx.translate(x, y); ctx.scale(1, ry / rx); ctx.translate(-x, -y);
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, rx, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  };
  const shade = (ctx, x, y, r, light, dark) => {
    const g = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r * 1.1);
    g.addColorStop(0, light); g.addColorStop(1, dark); return g;
  };

  // 1. Mug (object with a handle) on a table.
  {
    const [c, ctx] = mk(640, 480);
    studio(ctx, 640, 480, ['#e9e4dc', '#d8d1c6'], ['#b98b5e', '#8d6440'], 0.62);
    shadow(ctx, 330, 392, 150, 26, 0.45);
    // handle
    ctx.lineWidth = 34; ctx.strokeStyle = '#2f6fd0';
    ctx.beginPath(); ctx.ellipse(430, 250, 62, 72, 0, -Math.PI / 2, Math.PI / 2); ctx.stroke();
    // body
    const g = ctx.createLinearGradient(200, 0, 430, 0);
    g.addColorStop(0, '#1f4fa0'); g.addColorStop(0.35, '#4f8ff0'); g.addColorStop(0.55, '#3a7ae0'); g.addColorStop(1, '#173d80');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(205, 150); ctx.lineTo(435, 150); ctx.lineTo(425, 370);
    ctx.quadraticCurveTo(320, 400, 215, 370); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#163a78'; ctx.beginPath(); ctx.ellipse(320, 150, 115, 22, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#4a2c18'; ctx.beginPath(); ctx.ellipse(320, 152, 100, 15, 0, 0, Math.PI * 2); ctx.fill();
    // white star decal
    ctx.fillStyle = '#ffffff'; ctx.beginPath();
    for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 22 : 50; ctx.lineTo(310 + Math.cos(a) * r, 260 + Math.sin(a) * r); }
    ctx.fill();
    noise(ctx, 640, 480, 10);
    out.mug = c.toDataURL('image/jpeg', 0.9);
  }

  // 2. Sitting orange cat (animal with a face) on a grey backdrop.
  {
    const [c, ctx] = mk(480, 640);
    studio(ctx, 480, 640, ['#cfd6dc', '#bcc4cb'], ['#aab2ba', '#9aa2aa'], 0.7);
    shadow(ctx, 240, 575, 150, 24, 0.4);
    // tail
    ctx.strokeStyle = '#d9772b'; ctx.lineWidth = 30; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(320, 540); ctx.quadraticCurveTo(420, 520, 400, 420); ctx.stroke();
    // body
    ctx.fillStyle = shade(ctx, 240, 450, 150, '#f6a35a', '#c8621f');
    ctx.beginPath(); ctx.ellipse(240, 455, 125, 130, 0, 0, Math.PI * 2); ctx.fill();
    // belly
    ctx.fillStyle = '#fbe3c4'; ctx.beginPath(); ctx.ellipse(240, 480, 62, 90, 0, 0, Math.PI * 2); ctx.fill();
    // ears
    ctx.fillStyle = '#e07f30';
    ctx.beginPath(); ctx.moveTo(150, 215); ctx.lineTo(165, 110); ctx.lineTo(225, 175); ctx.fill();
    ctx.beginPath(); ctx.moveTo(330, 215); ctx.lineTo(315, 110); ctx.lineTo(255, 175); ctx.fill();
    ctx.fillStyle = '#f7b9a8';
    ctx.beginPath(); ctx.moveTo(168, 195); ctx.lineTo(172, 135); ctx.lineTo(207, 175); ctx.fill();
    ctx.beginPath(); ctx.moveTo(312, 195); ctx.lineTo(308, 135); ctx.lineTo(273, 175); ctx.fill();
    // head
    ctx.fillStyle = shade(ctx, 240, 240, 110, '#f8ad66', '#d06a22');
    ctx.beginPath(); ctx.ellipse(240, 245, 108, 92, 0, 0, Math.PI * 2); ctx.fill();
    // stripes
    ctx.strokeStyle = '#b5561a'; ctx.lineWidth = 9;
    for (const dx of [-24, 0, 24]) { ctx.beginPath(); ctx.moveTo(240 + dx, 160); ctx.lineTo(240 + dx * 0.8, 190); ctx.stroke(); }
    // muzzle, eyes, nose
    ctx.fillStyle = '#fde9d2'; ctx.beginPath(); ctx.ellipse(240, 290, 50, 32, 0, 0, Math.PI * 2); ctx.fill();
    for (const ex of [195, 285]) {
      ctx.fillStyle = '#2a3a12'; ctx.beginPath(); ctx.ellipse(ex, 235, 17, 21, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(ex + 5, 228, 5, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#d4566a'; ctx.beginPath(); ctx.moveTo(228, 275); ctx.lineTo(252, 275); ctx.lineTo(240, 289); ctx.fill();
    // paws
    ctx.fillStyle = '#f6b070';
    ctx.beginPath(); ctx.ellipse(190, 570, 34, 20, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(290, 570, 34, 20, 0, 0, Math.PI * 2); ctx.fill();
    noise(ctx, 480, 640, 12);
    out.cat = c.toDataURL('image/jpeg', 0.9);
  }

  // 3. Potted plant (tall, irregular silhouette) on white.
  {
    const [c, ctx] = mk(480, 640);
    studio(ctx, 480, 640, ['#fafafa', '#f0efed'], ['#e6e4e0', '#dcd9d4'], 0.78);
    shadow(ctx, 240, 600, 120, 18, 0.35);
    // leaves
    const leaf = (x, y, a, len, wid, col) => {
      ctx.save(); ctx.translate(x, y); ctx.rotate(a);
      ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(wid, -len * 0.5, 0, -len); ctx.quadraticCurveTo(-wid, -len * 0.5, 0, 0); ctx.fill();
      ctx.strokeStyle = 'rgba(20,60,20,0.5)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -len * 0.9); ctx.stroke();
      ctx.restore();
    };
    const cols = ['#2f8f3a', '#3fa84a', '#27752f', '#4dbb55'];
    for (let i = 0; i < 11; i++) {
      const a = -1.15 + (i / 10) * 2.3;
      leaf(240 + a * 10, 430, a * 0.9, 190 + (i % 3) * 45, 42, cols[i % 4]);
    }
    // pot
    const g = ctx.createLinearGradient(150, 0, 330, 0);
    g.addColorStop(0, '#a64b26'); g.addColorStop(0.4, '#d9733f'); g.addColorStop(1, '#93401f');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.moveTo(150, 430); ctx.lineTo(330, 430); ctx.lineTo(305, 600); ctx.lineTo(175, 600); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#b8542a'; ctx.fillRect(140, 418, 200, 34);
    noise(ctx, 480, 640, 8);
    out.plant = c.toDataURL('image/jpeg', 0.9);
  }

  // 4. Yellow rubber duck, side view (wide body, head at one end) on a blue backdrop.
  {
    const [c, ctx] = mk(640, 480);
    studio(ctx, 640, 480, ['#9cc8e8', '#7fb3dc'], ['#6d9fc8', '#5b8cb6'], 0.66);
    shadow(ctx, 320, 400, 190, 24, 0.4);
    // body
    ctx.fillStyle = shade(ctx, 330, 320, 190, '#ffe66b', '#e6a90f');
    ctx.beginPath(); ctx.ellipse(330, 320, 190, 90, 0, 0, Math.PI * 2); ctx.fill();
    // tail
    ctx.beginPath(); ctx.moveTo(500, 300); ctx.quadraticCurveTo(560, 230, 545, 210); ctx.quadraticCurveTo(520, 260, 470, 260); ctx.fill();
    // head
    ctx.fillStyle = shade(ctx, 225, 185, 90, '#fff07d', '#e8b015');
    ctx.beginPath(); ctx.arc(225, 185, 88, 0, Math.PI * 2); ctx.fill();
    // beak
    ctx.fillStyle = '#ff7a1a';
    ctx.beginPath(); ctx.ellipse(130, 210, 52, 20, -0.1, 0, Math.PI * 2); ctx.fill();
    // eye
    ctx.fillStyle = '#1a1a1a'; ctx.beginPath(); ctx.arc(205, 165, 13, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(209, 160, 4, 0, Math.PI * 2); ctx.fill();
    // wing
    ctx.fillStyle = '#f2c22a'; ctx.beginPath(); ctx.ellipse(360, 310, 85, 45, -0.2, 0, Math.PI * 2); ctx.fill();
    noise(ctx, 640, 480, 10);
    out.duck = c.toDataURL('image/jpeg', 0.9);
  }
  return out;
};

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
await page.setContent('<html><body></body></html>');
const images = await page.evaluate(drawAll);
for (const [name, url] of Object.entries(images)) {
  const file = join(here, `${name}.jpg`);
  writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
  console.log('wrote', file);
}
await browser.close();
