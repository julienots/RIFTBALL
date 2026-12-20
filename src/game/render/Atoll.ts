// Atoll solaire • sunlit sandstone over a tidal lagoon.
// Warm key, cool bounce. Jade #20988f, reef #08658c, foam #a6fff4,
// sandstone #ffcb78, coral #ab5142, brass #ffb638, sapphire #164781.
import * as THREE from 'three';
import { Rng } from '../../core/Rng';
import { paint } from './Toon';

/** Inlaid, concentric compass rose, wave borders and gold fish under the water. */
export function paintLagoon(g: CanvasRenderingContext2D, unit: number) {
  const { width, height } = g.canvas;
  const rng = new Rng(53);
  g.save();
  g.translate(width / 2, height / 2);
  g.scale(unit, unit);
  const x = width / (2 * unit), y = height / (2 * unit);
  const wash = g.createRadialGradient(0, 0, 2, 0, 0, x);
  wash.addColorStop(0, '#56d5bf'); wash.addColorStop(0.55, '#21989a'); wash.addColorStop(1, '#15658b');
  g.fillStyle = wash; g.fillRect(-x, -y, 2 * x, 2 * y);
  for (let i = 0; i < 260; i++) {
    g.save(); g.translate(rng.range(-x, x), rng.range(-y, y)); g.rotate(rng.range(-0.4, 0.4));
    g.fillStyle = rng.chance(0.5) ? '#064b7c15' : '#9dfff420';
    g.beginPath(); g.ellipse(0, 0, rng.range(0.4, 1.8), rng.range(0.15, 0.55), 0, 0, 7); g.fill();
    g.restore();
  }
  for (let k = 0; k < 34; k++) {
    g.save(); g.translate(rng.range(-x, x), rng.range(-y, y)); g.rotate(rng.range(0, 6.28));
    g.fillStyle = '#04497550';
    for (let i = 0; i < 4; i++) {
      g.translate(rng.range(-0.6, 0.6), 0.25);
      g.beginPath(); g.ellipse(0, 0, 0.15, 0.057, 0, 0, 7); g.fill();
      g.beginPath(); g.moveTo(-0.1, 0); g.lineTo(-0.22, -0.06); g.lineTo(-0.22, 0.06); g.fill();
    }
    g.restore();
  }
  for (let side = 0; side < 2; side++) {
    g.rotate(Math.PI);
    g.strokeStyle = '#ffeda9a0'; g.lineWidth = 0.035;
    for (let j = 0; j < 3; j++) {
      g.beginPath();
      for (let i = -x; i <= x; i += 0.08) g.lineTo(i, y - 0.52 - j * 0.1 + 0.14 * Math.cos(i * 3));
      g.stroke();
    }
  }
  const tau = 2 * Math.PI;
  for (const [radius, band, color] of [
    [3.05, 0.15, '#103f6f'], [2.98, 0.06, '#ffde83'], [2.79, 0.32, '#17648a'],
    [2.6, 0.1, '#ffd275'], [2.39, 0.3, '#14517588'], [1.73, 0.04, '#fff3ae'],
  ] as const) {
    g.strokeStyle = color; g.lineWidth = band;
    g.beginPath(); g.arc(0, 0, radius, 0, tau); g.stroke();
  }
  for (let i = 0; i < 48; i++) {
    g.rotate(tau / 48);
    g.fillStyle = i % 3 ? '#70dfde' : '#ffcb78';
    g.fillRect(-0.035, 2.67, 0.07, i % 3 ? 0.1 : 0.23);
    if (i % 3) continue;
    const r = i % 6 ? 1.35 : 2.18;
    for (const side of [-1, 1]) {
      g.fillStyle = side < 0 ? '#ffe19fca' : '#126489c0';
      g.beginPath(); g.moveTo(0, r); g.lineTo(side * 0.22, 0.85); g.lineTo(0, 0.56); g.fill();
    }
  }
  g.restore();
}

/** Shallow caustics drift over the painted floor before PBR lighting and shadowing. */
export function waterSurface(mat: THREE.MeshStandardMaterial, width: number, height: number) {
  const clock = { value: 0 };
  mat.onBeforeCompile = shader => {
    shader.uniforms.uTide = clock;
    shader.uniforms.uBasin = { value: new THREE.Vector2(width, height) };
    shader.fragmentShader = 'uniform float uTide; uniform vec2 uBasin;\n' + shader.fragmentShader.replace(
      '#include <map_fragment>', `#include <map_fragment>
      vec2 p = (vMapUv - 0.5) * uBasin;
      float t = uTide * 0.72;
      vec2 q = p * 3.2 + sin(p.yx * 2.4 + t) * 0.68 + sin(p.xy * 1.6 - t * 1.3) * 0.5;
      float wave = sin(q.x + t) + sin(q.y - t * 0.8) + sin(q.x + q.y + t * 0.4);
      float vein = 1.0 - smoothstep(0.04, 0.24, abs(wave - 0.32));
      float sun = 0.5 + 0.5 * sin(p.x + p.y * 1.5 + t);
      float surf = 1.0 - smoothstep(0.10, 0.46, min(uBasin.x * 0.5 - abs(p.x), uBasin.y * 0.5 - abs(p.y)) + 0.08 * wave);
      diffuseColor.rgb += vec3(0.46, 1.0, 0.92) * (vein * (0.035 + sun * 0.085) + 0.48 * surf) * smoothstep(2.8, 3.3, length(p));
      diffuseColor.rgb *= 0.97 + 0.06 * sun;`);
  };
  mat.customProgramCacheKey = () => 'atoll-water';
  return clock;
}

/** All masonry details join the existing static wall draw call. */
export function sunstone(x: number, z: number, w: number, d: number, height: number) {
  const out: THREE.BufferGeometry[] = [];
  function piece(geo: THREE.BufferGeometry, color: string, y: number) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.deleteAttribute('uv');
    out.push(paint(g.translate(x, y, z), color));
  }
  piece(new THREE.BoxGeometry(w + 0.025, 0.16, d + 0.025), '#204281', height - 0.27);
  piece(new THREE.BoxGeometry(w + 0.045, 0.04, d + 0.045), '#ffb638', height - 0.37);
  const radius = Math.min(w, d) * 0.26;
  piece(new THREE.CylinderGeometry(radius, radius, 0.03, 4), '#bb613c', height + 0.045);
  piece(new THREE.CylinderGeometry(radius * 0.7, radius * 0.81, 0.04, 4), '#ffd460', height + 0.07);
  piece(new THREE.OctahedronGeometry(radius * 0.58).scale(1, 0.52, 1), '#0ceac7', height + 0.09);
  return out;
}

export const BOOST_FS = `
  uniform float time;
  uniform float direction;
  varying vec2 vUv;
  void main() {
    float z = abs(vUv.y - 0.5) * 2.0;
    float x = vUv.x * direction;
    float arrow = abs(fract(7.0 * x + z * 0.42 - time * 1.65) - 0.5);
    float shape = (1.0 - smoothstep(0.11, 0.14, arrow)) * (1.0 - smoothstep(0.55, 0.62, z));
    float edge = smoothstep(0.85, 0.92, z);
    vec3 col = mix(vec3(0.93,0.31,0.02), vec3(1.35,1.05,0.39), max(shape, edge));
    gl_FragColor = vec4(col, 0.26 + 0.6 * max(shape, edge));
    #include <colorspace_fragment>
  }`;
