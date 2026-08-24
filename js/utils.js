/* Small math helpers and the spatial hash used for collision / food lookups. */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const randInt = (a, b) => Math.floor(rand(a, b + 1));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

/* Shortest signed angular difference, in (-PI, PI]. */
function angleDiff(target, current) {
  let d = (target - current) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

/* Uniformly distributed point inside a circle. */
function randomPointInCircle(radius) {
  const a = Math.random() * TAU;
  const r = radius * Math.sqrt(Math.random());
  return { x: Math.cos(a) * r, y: Math.sin(a) * r };
}

/* Uniform grid bucketing points into cells; rebuilt from scratch each frame. */
class SpatialGrid {
  constructor(cell) {
    this.cell = cell;
    this.cells = new Map();
    this.pool = [];
    this.used = 0;
  }

  clear() {
    for (const bucket of this.cells.values()) bucket.length = 0;
    this.cells.clear();
    this.used = 0;
  }

  /* Collision-free for |cx|,|cy| < 4096, which the arena never exceeds. */
  key(cx, cy) {
    return (cx + 4096) * 8192 + (cy + 4096);
  }

  insert(x, y, payload) {
    const cx = Math.floor(x / this.cell);
    const cy = Math.floor(y / this.cell);
    const k = this.key(cx, cy);
    let bucket = this.cells.get(k);
    if (!bucket) {
      bucket = this.used < this.pool.length ? this.pool[this.used] : (this.pool[this.used] = []);
      bucket.length = 0;
      this.used++;
      this.cells.set(k, bucket);
    }
    bucket.push(payload);
  }

  /* Calls fn(payload) for every entry in cells overlapping the query circle. */
  query(x, y, radius, fn) {
    const c = this.cell;
    const x0 = Math.floor((x - radius) / c);
    const x1 = Math.floor((x + radius) / c);
    const y0 = Math.floor((y - radius) / c);
    const y1 = Math.floor((y + radius) / c);
    for (let cy = y0; cy <= y1; cy++) {
      for (let cx = x0; cx <= x1; cx++) {
        const bucket = this.cells.get(this.key(cx, cy));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) fn(bucket[i]);
      }
    }
  }
}
