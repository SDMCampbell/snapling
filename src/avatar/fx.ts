/** Small avatar-owned effects: floating "Z"s while sleeping, stars orbiting the head when KO. */
import * as THREE from 'three';

let zTexture: THREE.Texture | null = null;
function getZTexture(): THREE.Texture {
  if (zTexture) return zTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.font = 'bold 52px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 8;
  g.strokeStyle = '#ffffff';
  g.strokeText('Z', 32, 34);
  g.fillStyle = '#6a5acd';
  g.fillText('Z', 32, 34);
  zTexture = new THREE.CanvasTexture(c);
  zTexture.colorSpace = THREE.SRGBColorSpace;
  return zTexture;
}

export class SleepZs {
  readonly group = new THREE.Group();
  private readonly sprites: THREE.Sprite[] = [];
  private readonly ages: number[] = [];
  private readonly mat: THREE.SpriteMaterial;
  private spawnT = 0;
  private next = 0;
  active = false;

  private readonly size: number;

  constructor(size: number) {
    this.size = size;
    this.mat = new THREE.SpriteMaterial({ map: getZTexture(), transparent: true, depthWrite: false });
    for (let i = 0; i < 3; i++) {
      const s = new THREE.Sprite(this.mat.clone());
      s.visible = false;
      this.sprites.push(s);
      this.ages.push(-1);
      this.group.add(s);
    }
  }

  update(dt: number, head: THREE.Vector3): void {
    this.spawnT -= dt;
    if (this.active && this.spawnT <= 0) {
      this.spawnT = 1.1;
      const i = this.next++ % this.sprites.length;
      this.ages[i] = 0;
      this.sprites[i].position.copy(head);
      this.sprites[i].visible = true;
    }
    for (let i = 0; i < this.sprites.length; i++) {
      if (this.ages[i] < 0) continue;
      const a = (this.ages[i] += dt);
      const s = this.sprites[i];
      const life = 3;
      if (a > life) { this.ages[i] = -1; s.visible = false; continue; }
      s.position.y += dt * 0.18;
      s.position.x += Math.sin(a * 3 + i) * dt * 0.08;
      const k = a / life;
      s.scale.setScalar(this.size * (0.5 + k * 0.9));
      (s.material as THREE.SpriteMaterial).opacity = Math.min(1, a * 3) * (1 - k);
    }
  }

  dispose(): void {
    for (const s of this.sprites) (s.material as THREE.Material).dispose();
    this.mat.dispose();
  }
}

let starTexture: THREE.Texture | null = null;
function getStarTexture(): THREE.Texture {
  if (starTexture) return starTexture;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? 28 : 12;
    g.lineTo(32 + Math.cos(a) * r, 33 + Math.sin(a) * r);
  }
  g.closePath();
  g.lineJoin = 'round';
  g.lineWidth = 6;
  g.strokeStyle = '#ffffff';
  g.stroke();
  g.fillStyle = '#ffc93c';
  g.fill();
  starTexture = new THREE.CanvasTexture(c);
  starTexture.colorSpace = THREE.SRGBColorSpace;
  return starTexture;
}

/** Cartoon "seeing stars": a ring of stars circling above the head (KO). */
export class OrbitStars {
  readonly group = new THREE.Group();
  private readonly sprites: THREE.Sprite[] = [];
  private readonly mat: THREE.SpriteMaterial;
  private fade = 0;
  private t = 0;
  active = false;
  private readonly radius: number;
  private readonly size: number;

  constructor(radius: number, size: number, count = 5) {
    this.radius = radius;
    this.size = size;
    this.mat = new THREE.SpriteMaterial({ map: getStarTexture(), transparent: true, depthWrite: false });
    for (let i = 0; i < count; i++) {
      const s = new THREE.Sprite(this.mat);
      this.sprites.push(s);
      this.group.add(s);
    }
    this.group.visible = false;
  }

  update(dt: number, head: THREE.Vector3): void {
    this.fade += ((this.active ? 1 : 0) - this.fade) * Math.min(1, dt * 4);
    this.group.visible = this.fade > 0.02;
    if (!this.group.visible) return;
    this.t += dt;
    this.mat.opacity = this.fade;
    const n = this.sprites.length;
    for (let i = 0; i < n; i++) {
      const a = this.t * 2.6 + (i / n) * Math.PI * 2;
      const s = this.sprites[i];
      // 2D: a flattened ellipse above the head (front half drawn over the body, back half behind)
      s.position.set(head.x + Math.cos(a) * this.radius, head.y + Math.sin(a) * this.radius * 0.28, Math.sin(a) < 0 ? 0.05 : -0.01);
      s.scale.setScalar(this.size * (0.8 + 0.25 * Math.sin(this.t * 7 + i)) * this.fade);
    }
  }

  dispose(): void {
    this.mat.dispose();
  }
}
