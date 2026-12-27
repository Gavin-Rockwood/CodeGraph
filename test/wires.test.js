// Wire geometry: what the canvas draws and what a click hits.
const test = require('node:test'), assert = require('node:assert');
require('../languages/index.js');
const CG = require('../views.js');

const at = ([a, b, c, d], t) => { const u = 1 - t, f = k => u * u * u * a[k] + 3 * u * u * t * b[k] + 3 * u * t * t * c[k] + t * t * t * d[k]; return { x: f('x'), y: f('y') }; };
const off = (pts, t, d) => { const p = at(pts, t), q = at(pts, t + 1e-4), l = Math.hypot(q.x - p.x, q.y - p.y); return { x: p.x - (q.y - p.y) / l * d, y: p.y + (q.x - p.x) / l * d }; };
const CASES = { forward: [{ x: 0, y: 0 }, { x: 400, y: 200 }], flipped: [{ x: 400, y: 0 }, { x: 0, y: 200 }], far: [{ x: 0, y: 0 }, { x: 6000, y: 900 }] };

test('control points', () => {
  assert.deepEqual(CG.curvePts({ x: 0, y: 1 }, { x: 40, y: 2 }), [{ x: 0, y: 1 }, { x: 50, y: 1 }, { x: -10, y: 2 }, { x: 40, y: 2 }]);
  assert.equal(CG.curvePts({ x: 400, y: 0 }, { x: 0, y: 0 })[1].x, 600);
});
for (const [name, [a, b]] of Object.entries(CASES)) test(`distance and box: ${name}`, () => {
  const pts = CG.curvePts(a, b), box = CG.curveBox(pts);
  for (let i = 0; i <= 100; i++) {
    const t = i / 100, p = at(pts, t);
    assert.ok(CG.curveDist(pts, p) < .5, `on the curve at ${t}`);
    assert.ok(p.x >= box.x0 && p.x <= box.x1 && p.y >= box.y0 && p.y <= box.y1);
  }
  for (const t of [.2, .5, .8]) for (const s of [1, -1]) {
    assert.ok(CG.curveDist(pts, off(pts, t, 8 * s)) < 9, `8 off at ${t}`);
    assert.ok(CG.curveDist(pts, off(pts, t, 10 * s)) > 9, `10 off at ${t}`);
  }
});
