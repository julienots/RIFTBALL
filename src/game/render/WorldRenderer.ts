import { BOOST_FS, sunstone, waterSurface } from './Atoll';
import { getCharacter } from '../../data/characters';
import { getCosmetic } from '../../data/cosmetics';
import { buildPet, animatePet } from './Pets';
import { LobbyScene, type LobbyKind } from './Lobby';
import type { SeasonData } from '../../data/types';
import * as THREE from 'three';
import type { Match } from '../Match';
import type { Hero, MatchEvent, Projectile, RiftEntity, Zone } from '../entities';
import type { Hazard, Wall } from '../../arenas/Arena';
import { QUALITY_PROFILES, type Quality, type QualityProfile } from '../../core/Settings';
import { getMutation } from '../../data/mutations';
import { GLBHero, hasHeroModel, type HeroAnimState } from './HeroGLB';
import { heroGeometry, makeOutlineMaterial, decoGeometry, type DecoKind, makeHeroMaterial, makeHeroOutline, makeHeroDepthMaterial, makeHeroUniforms, type HeroAnimUniforms } from './Models';
import { PostFX, defaultGrade, type GradeOptions } from './PostFX';
import { skyEnvironment, type SkySpec } from './Environment';
import { paint, radialTexture, ringTexture, toon, toonGradient } from './Toon';
import { Particles } from './Particles';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Rng } from '../../core/Rng';
import { cratePieces, paintFloor, wallBlock } from './ArenaArt';

export const WS = 0.01; // world scale: sim units -> three units

/** Skins recolour Tripo models with a light tint of the skin's primary colour (default skin = untouched). */
function glbTint(skinId: string | undefined): string | null {
  if (!skinId || skinId.endsWith('_default')) return null;
  return (getCosmetic(skinId)?.visual as Record<string, string> | undefined)?.primary ?? null;
}
/** Same animation signals as the procedural heroes' vertex shader. */
function glbState(u: HeroAnimUniforms, air = 0, brake = 0): HeroAnimState {
  return { air, brake, time: u.uTime.value, move: u.uMove.value, run: u.uRun.value, walk: u.uWalk.value, atk: u.uAtk.value, cast: u.uCast.value, hit: u.uHit.value, dance: u.uDance.value, style: u.uStyle.value };
}
export const TEAM_COLORS = ['#2f9bff', '#ff3b4e'];

interface HeroView {
  hero: Hero;
  group: THREE.Group;
  fallback: { body: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>; outline: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> } | null;
  u: HeroAnimUniforms;
  ring: THREE.Mesh;
  shadow: THREE.Mesh;
  shield: THREE.Mesh;
  stun: THREE.Group;
  scale: number;
  px: number; py: number;
  wasAlive: boolean;
  skinKey: string;
  crown: THREE.Group | null;
  mythic: boolean;
  avatarK: number;
  pet: THREE.Group | null;
  petKey: string;
  petX: number; petY: number;
  /** render-side walk phase (follows the real displacement) and smoothed bob/lean */
  walk: number; lean: number; airborne: boolean; landing: number;
  /** Tripo-generated rigged model (null = procedural mesh) */
  glb: GLBHero | null;
}

const WARN_FS = `uniform float time; uniform float progress; varying vec2 vUv;
  void main(){
    float d = length(vUv - 0.5) * 2.0;
    if (d > 1.0) discard;
    float edge = smoothstep(0.9, 0.97, d) * (1.0 - smoothstep(0.97, 1.0, d));
    float fill = step(d, progress) * 0.38;
    float front = smoothstep(progress - 0.05, progress, d) * (1.0 - step(progress, d)) * 0.8;
    float stripes = step(0.5, fract((vUv.x + vUv.y) * 9.0 - time * 1.5)) * 0.08;
    float a = max(max(edge, fill + stripes), front) * (0.75 + 0.25 * sin(time * 18.0));
    gl_FragColor = vec4(mix(vec3(1.0, 0.2, 0.3), vec3(1.0, 0.85, 0.3), front), a);
  }`;

interface RiftView { baseR: number; beam: THREE.Mesh | null; xray: THREE.Sprite; rift: RiftEntity; group: THREE.Group; core: THREE.Mesh; eyes: THREE.Group; rings: THREE.Mesh[]; aura: THREE.Sprite; shadow: THREE.Mesh; light: THREE.PointLight | null; px: number; py: number }

const RIFT_VS = `varying vec3 vN; varying vec3 vP; void main(){ vN = normalize(normalMatrix * normal); vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const RIFT_FS = `uniform float time; uniform vec3 c1; uniform vec3 c2; uniform float mood; varying vec3 vN; varying vec3 vP;
  void main(){
    float fres = pow(1.0 - abs(vN.z), 2.2);
    float swirl = sin(vP.y * 9.0 + time * 4.0 + sin(vP.x * 7.0 + time * 2.0) * 1.5) * 0.5 + 0.5;
    float bands = sin((vP.x + vP.z) * 12.0 - time * 6.0) * 0.5 + 0.5;
    vec3 col = mix(c2, c1, swirl * 0.7 + 0.3);
    col += vec3(1.0) * pow(bands, 6.0) * 0.35;
    col = mix(col, vec3(1.0), fres * 0.8);
    col *= 1.0 + mood * 0.25 * sin(time * 20.0);
    gl_FragColor = vec4(col, 1.0);
  }`;

const SWIRL_FS = `uniform float time; uniform vec3 color; uniform float intensity; varying vec2 vUv;
  void main(){ vec2 c = vUv - 0.5; float r = length(c) * 2.0; if (r > 1.0) discard; float a = atan(c.y, c.x);
    float s = sin(a * 3.0 + r * 10.0 - time * 5.0) * 0.5 + 0.5; float edge = (1.0 - smoothstep(0.82, 1.0, r)) * smoothstep(0.0, 0.25, r);
    float ring = (1.0 - smoothstep(0.0, 0.08, abs(r - 0.92)));
    gl_FragColor = vec4(color * (0.6 + s * 0.8) + ring * 0.5, (s * 0.55 + 0.25) * edge * intensity + ring * intensity); }`;
const DISCO_FS = `uniform float time; uniform vec3 color; uniform float intensity; varying vec2 vUv;
  float h(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
  void main(){
    vec2 p = vUv - 0.5; float r = length(p) * 2.0; if (r > 1.0) discard;
    vec2 cell = floor(vUv * 12.0); vec2 f = fract(vUv * 12.0);
    float beat = floor(time * 2.15);
    float on = step(0.55, h(cell + beat));
    vec3 c = 0.5 + 0.5 * cos(6.2831 * (h(cell) + vec3(0.0, 0.33, 0.67)));
    float edge = smoothstep(0.0, 0.08, f.x) * smoothstep(0.0, 0.08, f.y) * (1.0 - smoothstep(0.92, 1.0, f.x)) * (1.0 - smoothstep(0.92, 1.0, f.y));
    gl_FragColor = vec4(c * edge * (0.25 + on * 0.75), (0.18 + on * 0.4) * (1.0 - smoothstep(0.9, 1.0, r)) * intensity);
  }`;
/** Crescent slash (melee swing) & 4-point impact star, drawn once. */
let slashTexC: THREE.Texture | null = null, starTexC: THREE.Texture | null = null, streakTexC: THREE.Texture | null = null;
function slashTex() {
  if (slashTexC) return slashTexC;
  const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!;
  const n = 60;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1), a0 = -1.15 + t * 2.3, a1 = a0 + 2.3 / n + 0.01;
    const w = Math.sin(t * Math.PI); // thick in the middle, sharp tips
    g.strokeStyle = `rgba(255,255,255,${0.15 + w * 0.85})`; g.lineWidth = 4 + w * 30; g.lineCap = 'round';
    g.beginPath(); g.arc(128, 128, 100 - w * 8, a0, a1); g.stroke();
  }
  g.globalCompositeOperation = 'source-atop';
  const grd = g.createRadialGradient(128, 128, 60, 128, 128, 118); grd.addColorStop(0, 'rgba(255,255,255,0.35)'); grd.addColorStop(1, 'rgba(255,255,255,1)');
  g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
  return (slashTexC = new THREE.CanvasTexture(c));
}
function starTex() {
  if (starTexC) return starTexC;
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 34); grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  g.fillStyle = '#ffffff';
  for (const [w, l] of [[9, 62], [5, 40]] as const) for (let k = 0; k < 4; k++) {
    g.save(); g.translate(64, 64); g.rotate((k * Math.PI) / 2 + (l < 50 ? Math.PI / 4 : 0));
    g.beginPath(); g.moveTo(0, -w); g.lineTo(l, 0); g.lineTo(0, w); g.closePath(); g.fill(); g.restore();
  }
  return (starTexC = new THREE.CanvasTexture(c));
}
function streakTex() {
  if (streakTexC) return streakTexC;
  const c = document.createElement('canvas'); c.width = 128; c.height = 32; const g = c.getContext('2d')!;
  const grd = g.createLinearGradient(0, 0, 128, 0); grd.addColorStop(0, 'rgba(255,255,255,0)'); grd.addColorStop(1, 'rgba(255,255,255,1)');
  g.fillStyle = grd; g.beginPath(); g.moveTo(0, 16); g.lineTo(128, 4); g.lineTo(128, 28); g.closePath(); g.fill();
  return (streakTexC = new THREE.CanvasTexture(c));
}
/** Aim line texture: dashed body brightening toward the end. */
let aimLineTexC: THREE.Texture | null = null;
function aimLineTex() {
  if (aimLineTexC) return aimLineTexC;
  const c = document.createElement('canvas'); c.width = 256; c.height = 16; const g = c.getContext('2d')!;
  for (let x = 0; x < 256; x += 16) { const k = 0.35 + 0.65 * (x / 256); g.fillStyle = `rgba(255,255,255,${k})`; g.fillRect(x, 3, 11, 10); }
  g.fillStyle = 'rgba(255,255,255,0.35)'; g.fillRect(0, 0, 256, 2); g.fillRect(0, 14, 256, 2);
  aimLineTexC = new THREE.CanvasTexture(c);
  return aimLineTexC;
}
const SLASH_VS = `varying vec2 vP; void main(){ vP = position.xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const SLASH_FS = `uniform vec3 color; uniform float prog; uniform float opacity; uniform float uHalf; uniform float dir; varying vec2 vP;
  void main(){
    float r = length(vP); float a = atan(vP.y, vP.x) * dir;
    float u = (a + uHalf) / (2.0 * uHalf);              // 0..1 across the arc in swing direction
    float head = prog * 1.25;
    float trail = smoothstep(head - 0.55, head, u) * (1.0 - smoothstep(head, head + 0.04, u));
    float edge = smoothstep(0.55, 0.97, r) * (1.0 - smoothstep(0.97, 1.0, r));
    float body = smoothstep(0.25, 0.9, r) * 0.35;
    vec3 c = mix(color, vec3(1.0), edge * 0.7);
    gl_FragColor = vec4(c, (edge + body) * trail * opacity);
  }`;
const UV_VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;

const LAVA_FS = `uniform float time; uniform float uActive; uniform float warn; varying vec2 vUv;
  void main(){ vec2 p = vUv * 6.0; float n = sin(p.x * 1.7 + time * 1.3) * cos(p.y * 1.9 - time) + sin((p.x + p.y) * 2.3 + time * 2.0) * 0.5;
    vec3 hot = mix(vec3(1.0, 0.25, 0.0), vec3(1.0, 0.85, 0.2), smoothstep(-0.6, 1.0, n));
    vec3 crust = mix(vec3(0.16, 0.08, 0.07), vec3(0.4, 0.12, 0.05), smoothstep(0.3, 1.2, n));
    crust += vec3(0.9, 0.3, 0.0) * warn * (0.5 + 0.5 * sin(time * 18.0));
    vec2 e = min(vUv, 1.0 - vUv); float edge = smoothstep(0.0, 0.06, min(e.x, e.y));
    gl_FragColor = vec4(mix(crust, hot, uActive), 0.95 * edge + 0.05); }`;

const ICE_FS = `uniform float time; varying vec2 vUv;
  void main(){ float s = pow(sin((vUv.x * 3.0 + vUv.y * 2.0) * 6.2831 + time * 0.8) * 0.5 + 0.5, 12.0);
    vec2 e = min(vUv, 1.0 - vUv); float edge = smoothstep(0.0, 0.04, min(e.x, e.y));
    gl_FragColor = vec4(mix(vec3(0.72, 0.9, 1.0), vec3(1.0), s * 0.8), 0.55 * edge); }`;

/** Three.js 2.5D renderer of a Match: pure view, never mutates the simulation. */
export interface AimSpec {
  kind: 'line' | 'point' | 'self' | 'cone' | 'fan';
  dx: number; dy: number; dist: number; color: string;
  /** projectile radius (line width) or target radius bonus for cones */
  width?: number; radius?: number; arc?: number; count?: number;
  /** distance to the first wall along the line (and per fan line) */
  clip?: number; clips?: number[];
  ring?: number; target?: Hero | null;
}

export const DANCE_STYLES: Record<string, number> = { groove: 0, robot: 1, floss: 2, disco: 3 };

export class WorldRenderer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  particles!: Particles;
  private q: QualityProfile;
  private sun: THREE.DirectionalLight;
  private hemi: THREE.HemisphereLight;
  private matchRoot = new THREE.Group();
  private heroViews = new Map<number, HeroView>();
  private riftViews = new Map<number, RiftView>();
  private projViews = new Map<Projectile, THREE.Object3D>();
  private projPool: THREE.Object3D[] = [];
  private zoneViews = new Map<Zone, THREE.Mesh>();
  private zonePool: THREE.Mesh[] = [];
  private wallViews = new Map<Wall, THREE.Mesh>();
  private hazardViews = new Map<Hazard, THREE.Mesh>();
  private bushViews: { rect: { x: number; y: number; w: number; h: number }; mesh: THREE.Mesh }[] = [];
  private shockwaves: { mesh: THREE.Mesh; t: number; dur: number; r0: number; r1: number }[] = [];
  private bolts: { line: THREE.Line; t: number }[] = [];
  /** short-lived action fx (slashes, impact stars, muzzle flashes) */
  private fx: { mesh: THREE.Object3D; mat: THREE.MeshBasicMaterial | THREE.SpriteMaterial | THREE.ShaderMaterial; t: number; dur: number; s0: number; s1: number; spin: number; a?: number }[] = [];
  private beams: { mesh: THREE.Mesh; t: number }[] = [];
  private darkK = 0; private baseHemi = 1.4; private baseSun = 2.2;
  private warnBeams: { mesh: THREE.Mesh; t: number; dur: number }[] = [];
  private warnViews = new Map<object, THREE.Mesh>();
  private warnPool: THREE.Mesh[] = [];
  private pickupViews = new Map<number, THREE.Group>();
  private animated: { mat: THREE.ShaderMaterial }[] = [];
  private portalViews: THREE.Group[] = [];
  private aim: THREE.Group;
  private aimLine: THREE.Mesh;
  private aimCircle: THREE.Mesh;
  /** v1.0.9 precise aim: extra fan lines, end markers, sector (melee/spread), range ring, target reticle */
  private aimLines: THREE.Mesh[] = [];
  private aimEnds: THREE.Mesh[] = [];
  private aimSector!: THREE.Mesh;
  private aimSectorArc = -1;
  private aimRange!: THREE.Mesh;
  private reticle!: THREE.Group;
  private reticleTarget: Hero | null = null;
  private aimLook = new THREE.Vector2();
  private aimLookTarget = new THREE.Vector2();
  private kick = new THREE.Vector2();
  private camTarget = new THREE.Vector3();
  private shake = 0;
  private time = 0;
  match: Match | null = null;
  viewerTeam: 0 | 1 = 0;
  /** image-based lighting: neutral studio sky (portraits) + one procedural HDR sky per arena / lobby */
  envMap!: THREE.Texture;
  private matchEnv: THREE.WebGLRenderTarget | null = null;
  private lobbyEnv: THREE.WebGLRenderTarget | null = null;
  /** v1.5 cinematic pipeline (null on LOW quality: direct render) */
  private post: PostFX | null = null;
  private postFx!: PostFX;
  readonly grade: GradeOptions = defaultGrade();
  readonly lobbyGrade: GradeOptions = defaultGrade();
  private flashK = 0;
  /** Full-screen colour flash through the grade (goals, ultimates, mutations). */
  screenFlash(color: string, k = 0.35) { this.grade.flash.set(color); this.flashK = Math.max(this.flashK, k); }
  /** pooled dynamic point lights for explosions / impacts (cheap: fixed count, intensity animated) */
  private flashLights: { l: THREE.PointLight; t: number; dur: number; i0: number }[] = [];
  private tide: THREE.IUniform<number> | null = null;
  private grass: THREE.InstancedMesh | null = null;
  private grassMat: THREE.ShaderMaterial | null = null;
  /** Light up the surroundings for a moment (explosions, ults, goals). */
  lightFlash(x: number, y: number, color: string, intensity = 8, dur = 0.35, height = 1.2) {
    if (this.quality === 'LOW') return;
    const f = this.flashLights.find(q => q.t >= q.dur) ?? this.flashLights[0];
    f.l.color.set(color); f.l.position.set(x * WS, height, y * WS); f.l.distance = 3 + intensity * 0.5;
    f.t = 0; f.dur = dur; f.i0 = intensity;
  }
  /** offline: fraction of the next simulation step already elapsed (0..1); positions are interpolated */
  simAlpha = 1;
  interpolate = false;
  private lerpPos(x0: number | undefined, x: number, y0: number | undefined, y: number, snap: number): [number, number] {
    if (!this.interpolate || x0 === undefined || y0 === undefined) return [x, y];
    if (Math.abs(x - x0) > snap || Math.abs(y - y0) > snap) return [x, y];
    const a = this.simAlpha;
    return [x0 + (x - x0) * a, y0 + (y - y0) * a];
  }
  focusId = -1;
  private tmpV = new THREE.Vector3();
  private projGeo: Record<string, THREE.BufferGeometry> = {};
  private projMats = new Map<string, THREE.Material>();
  private glowTex = radialTexture();
  private dynWallMat: Record<string, THREE.Material> = {};
  quality: Quality;
  // showcase (menus)
  readonly showcase = new THREE.Scene();
  readonly showcaseCam = new THREE.PerspectiveCamera(30, 1, 0.1, 100);
  private showcaseHero: THREE.Group | null = null;
  private showcaseKeyLight: THREE.DirectionalLight | null = null;
  private showcaseKey = '';
  showcaseActive = false;
  showcaseSpin = 0;

  constructor(public canvas: HTMLCanvasElement, quality: Quality) {
    this.quality = quality;
    this.q = QUALITY_PROFILES[quality];
    // antialiasing is done by the MSAA HDR target of the post pipeline (the canvas itself stays single-sampled)
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', alpha: false, stencil: false });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // filmic tone mapping (applied by the post pipeline; by the renderer itself on LOW) + image-based lighting
    this.renderer.toneMapping = THREE.NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.postFx = new PostFX(this.renderer);
    this.envMap = skyEnvironment(this.renderer, { top: '#8fa6d6', horizon: '#f2efe9', ground: '#6b6672', sun: '#fff1d6', power: 1, level: 1 }).texture;
    this.scene.environment = this.envMap;
    this.scene.environmentIntensity = 0.6;
    this.camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.5, 200);
    this.hemi = new THREE.HemisphereLight('#ffffff', '#5d6b8a', 0.75);
    this.sun = new THREE.DirectionalLight('#fff4dc', 2.6);
    this.sun.position.set(-6, 14, 8);
    this.scene.add(this.hemi, this.sun, this.sun.target, this.matchRoot);
    // Keep the number of point lights constant. Adding them on the first
    // explosions forced Three.js to recompile every lit shader in combat.
    for (let i = 0; i < 4; i++) {
      const l = new THREE.PointLight('#ffffff', 0, 6, 1.8);
      this.scene.add(l);
      this.flashLights.push({ l, t: 1, dur: 1, i0: 0 });
    }
    this.aim = new THREE.Group();
    this.aimLine = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.35, depthWrite: false }));
    this.aimLine.rotation.x = -Math.PI / 2;
    this.aimCircle = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 40), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide }));
    this.aimCircle.rotation.x = -Math.PI / 2;
    this.aim.add(this.aimLine, this.aimCircle);
    const lineTex = aimLineTex();
    for (let i = 0; i < 5; i++) {
      const l = i === 0 ? this.aimLine : new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.35, depthWrite: false }));
      (l.material as THREE.MeshBasicMaterial).map = lineTex; (l.material as THREE.MeshBasicMaterial).opacity = 0.55;
      l.rotation.x = -Math.PI / 2; if (i) this.aim.add(l); this.aimLines.push(l);
      const end = new THREE.Mesh(new THREE.RingGeometry(0.55, 1, 24), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }));
      end.rotation.x = -Math.PI / 2; this.aim.add(end); this.aimEnds.push(end);
    }
    this.aimSector = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }));
    this.aimSector.rotation.x = -Math.PI / 2; this.aim.add(this.aimSector);
    this.aimRange = new THREE.Mesh(new THREE.RingGeometry(0.975, 1, 96), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }));
    this.aimRange.rotation.x = -Math.PI / 2; this.aim.add(this.aimRange);
    this.reticle = new THREE.Group();
    const rmat = new THREE.MeshBasicMaterial({ color: '#ff3b4e', transparent: true, opacity: 0.95, depthWrite: false, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 40, 1, 0, Math.PI * 2), rmat); ring.rotation.x = -Math.PI / 2; this.reticle.add(ring);
    for (let i = 0; i < 4; i++) { const t = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.12), rmat); t.rotation.x = -Math.PI / 2; const a = (i / 4) * Math.PI * 2; t.position.set(Math.cos(a) * 1.15, 0, Math.sin(a) * 1.15); t.rotation.z = -a; this.reticle.add(t); }
    this.reticle.visible = false; this.reticle.renderOrder = 6;
    this.scene.add(this.reticle);
    this.aim.visible = false;
    this.aim.renderOrder = 5;
    this.scene.add(this.aim);
    this.setupProjectileAssets();
    this.setupShowcase();
    this.applyQuality(quality);
    this.resize();
  }

  applyQuality(q: Quality) {
    this.quality = q;
    for (const f of this.flashLights) f.l.visible = q !== 'LOW';
    this.q = QUALITY_PROFILES[q];
    const dpr = Math.min(window.devicePixelRatio || 1, this.q.maxDpr) * this.q.resolutionScale;
    this.renderer.setPixelRatio(dpr);
    this.renderer.shadowMap.enabled = this.q.shadows;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.sun.castShadow = this.q.shadows;
    this.post = this.q.post ? this.postFx : null;
    this.postFx.level = this.q.post === 2 ? 2 : 1;
    if (!this.post) this.postFx.dispose();
    if (this.q.shadows) {
      if (this.sun.shadow.mapSize.x !== this.q.shadowSize) { this.sun.shadow.map?.dispose(); (this.sun.shadow as any).map = null; }
      this.sun.shadow.mapSize.set(this.q.shadowSize, this.q.shadowSize);
      const c = this.sun.shadow.camera;
      c.left = -15; c.right = 15; c.top = 10; c.bottom = -10; c.near = 1; c.far = 40;
      c.updateProjectionMatrix();
      this.sun.shadow.bias = -0.0006; this.sun.shadow.normalBias = 0.035; this.sun.shadow.radius = 2.2;
    }
    if (this.showcaseKeyLight) {
      this.showcaseKeyLight.castShadow = this.q.shadows;
      const sz = Math.min(2048, this.q.shadowSize || 1024);
      if (this.showcaseKeyLight.shadow.mapSize.x !== sz) { this.showcaseKeyLight.shadow.map?.dispose(); (this.showcaseKeyLight.shadow as any).map = null; }
      this.showcaseKeyLight.shadow.mapSize.set(sz, sz);
    }
    if (this.particles) {
      this.scene.remove(this.particles.points);
      this.particles.points.geometry.dispose();
      (this.particles.points.material as THREE.Material).dispose();
    }
    if (this.grass) {
      this.grass.visible = this.q.grass > 0;
      this.grass.count = Math.min(this.grass.instanceMatrix.count, this.q.grass);
    }
    if (this.ambience) this.ambience.pts.visible = !!this.q.post;
    this.particles = new Particles(this.q.maxParticles);
    this.particles.mul = this.q.particleMul;
    this.scene.add(this.particles.points);
    this.resize();
  }

  restoreContext() {
    // GPU-only sky maps lose their contents on context loss. Rebuild them
    // without replacing the match, its input bindings or the simulation.
    this.envMap = skyEnvironment(this.renderer, { top: '#8fa6d6', horizon: '#f2efe9', ground: '#6b6672', sun: '#fff1d6' }).texture;
    this.showcase.environment = this.envMap;
    if (this.lobbyScene) this.updateLobbySky(this.lobbyScene);
    const spec = this.matchSkyKey;
    this.matchSkyKey = '';
    if (spec) this.setMatchSky(JSON.parse(spec) as SkySpec);
    this.applyQuality(this.quality);
  }

  resize() {
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // keep a similar horizontal field of view on every screen ratio
    this.camera.fov = THREE.MathUtils.clamp(36 * (1.9 / Math.max(1.2, w / h)), 30, 52);
    this.camera.updateProjectionMatrix();
    this.showcaseCam.aspect = w / h;
    this.showcaseCam.updateProjectionMatrix();
    this.particles?.setScale(h * this.renderer.getPixelRatio() * 0.9);
    if (this.post) { const ds = this.renderer.getDrawingBufferSize(new THREE.Vector2()); this.post.setSize(ds.x, ds.y, this.q.msaa); }
  }

  // ------------------------------------------------------------------ match setup

  setMatch(m: Match, viewerTeam: 0 | 1, focusId: number) {
    this.clearMatch();
    this.match = m;
    this.viewerTeam = viewerTeam;
    this.focusId = focusId;
    const th = m.arena.data.theme;
    this.scene.background = new THREE.Color(th.border);
    this.scene.fog = new THREE.Fog(th.border, 22, 46);
    this.hemi.color.set(th.light);
    this.hemi.groundColor.set(th.floorA).multiplyScalar(0.55);
    // auto-exposure of the light rig: pale floors (marble, frost) would blow out under the same sun as dark basalt
    const fc = new THREE.Color(th.floorA), fl = fc.r * 0.2126 + fc.g * 0.7152 + fc.b * 0.0722;
    const lk = THREE.MathUtils.clamp(0.66 / (0.3 + fl), 0.5, 1.25);
    this.hemi.intensity = (0.16 + th.ambient * 0.26) * lk;
    this.sun.color.set(th.light);
    this.sun.intensity = 2.5 * lk;
    // the arena's own sky lights it: zenith from the fog colour, horizon from its light, ground bounce from the floor
    const dark = th.ambient < 0.65;
    this.setMatchSky({ top: '#' + new THREE.Color(th.fog).lerp(new THREE.Color(dark ? '#0a0a2a' : '#3f7fe0'), 0.55).getHexString(), horizon: '#' + new THREE.Color(th.fog).lerp(new THREE.Color(th.light), 0.5).getHexString(), ground: '#' + new THREE.Color(th.floorA).multiplyScalar(0.7).getHexString(), sun: th.light, power: dark ? 0.7 : 1, level: 0.35 + th.ambient * 0.75 });
    this.scene.environmentIntensity = (0.5 + th.ambient * 0.25) * lk;
    const g = this.grade;
    g.exposure = dark ? 1.12 : 0.98; g.bloom = dark ? 0.43 : 0.27; g.threshold = dark ? 0.78 : 1.0;
    g.dofMode = 2; g.dof = 0.38; g.focusY = 0.52; g.focusR = 0.27;
    g.vignette = dark ? 0.5 : 0.32; g.saturation = 1.14; g.contrast = 1.07; g.fringe = 0.001;
    g.shadowTint.set(th.fog).lerp(new THREE.Color('#202a55'), 0.6).lerp(new THREE.Color('#808080'), 0.35); g.lightTint.set(th.light).lerp(new THREE.Color('#808080'), 0.55);
    g.rays = 0; g.flashK = 0; this.flashK = 0;
    this.baseHemi = this.hemi.intensity; this.baseSun = this.sun.intensity; this.darkK = 0;
    this.buildArena(m);
    for (const h of m.heroes) this.ensureHero(h);
    const f = m.heroById(focusId) ?? m.heroes[0];
    if (f) this.camTarget.set(f.x * WS, 0, f.y * WS);
    this.updateCamera(1, true);
  }

  private matchSkyKey = '';
  private setMatchSky(spec: SkySpec) {
    const key = JSON.stringify(spec);
    if (key === this.matchSkyKey && this.matchEnv) { this.scene.environment = this.matchEnv.texture; return; }
    this.matchSkyKey = key;
    const prev = this.matchEnv;
    this.matchEnv = skyEnvironment(this.renderer, spec);
    this.scene.environment = this.matchEnv.texture;
    prev?.dispose();
  }

  private releaseTree(root: THREE.Object3D) {
    root.traverse(node => {
      if (node instanceof THREE.InstancedMesh) node.dispose();
      if (node instanceof THREE.Mesh || node instanceof THREE.Points || node instanceof THREE.Line) {
        if (!node.userData.sharedGeo) node.geometry.dispose();
        node.customDepthMaterial?.dispose();
      }
      if (node.userData.ownMat) {
        const mat = (node as THREE.Mesh).material as THREE.MeshStandardMaterial;
        if (mat.userData.cached) return;
        if (node.userData.ownMaps) {
          mat.map?.dispose();
          mat.normalMap?.dispose();
        }
        mat.dispose();
      }
    });
  }

  clearMatch() {
    for (const v of this.heroViews.values()) v.glb?.dispose();
    this.releaseTree(this.matchRoot);
    this.warnBeams = []; this.warnViews.clear(); this.warnPool = [];
    this.grass = this.grassMat = this.tide = null;
    this.aimLook.set(0, 0); this.aimLookTarget.set(0, 0); this.kick.set(0, 0); this.shake = 0;
    for (const f of this.flashLights) { f.l.intensity = 0; f.t = f.dur; }
    this.matchRoot.clear();
    this.heroViews.clear(); this.riftViews.clear(); this.projViews.clear(); this.projPool = [];
    this.zoneViews.clear(); this.zonePool = []; this.wallViews.clear(); this.hazardViews.clear(); this.bushViews = [];
    this.ambience = null; this.shockwaves = []; this.bolts = []; this.fx = []; this.beams = []; this.animated = []; this.portalViews = []; this.pickupViews.clear();
    this.particles?.clear();
    this.match = null;
  }

  private buildArena(m: Match) {
    const a = m.arena, th = a.data.theme;
    const W = a.w * WS, H = a.h * WS;
    // outer ground
    const outer = new THREE.Mesh(new THREE.PlaneGeometry(W + 40, H + 30), toon(th.border));
    outer.rotation.x = -Math.PI / 2; outer.position.set(W / 2, -0.02, H / 2);
    outer.receiveShadow = true;
    this.matchRoot.add(outer);
    // floor texture
    const tex = this.floorTexture(m);
    const atoll = a.data.special === 'atoll';
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ map: tex, normalMap: this.quality === 'LOW' ? null : this.floorNormal(tex), normalScale: new THREE.Vector2(0.9, 0.9), roughness: 0.86, metalness: 0 }));
    if (atoll) {
      floor.material.roughness = 0.54;
      floor.material.color.setRGB(0.73, 0.74, 0.81);
      floor.material.normalScale.setScalar(0.42);
      if (this.q.post) this.tide = waterSurface(floor.material, W, H);
    }
    floor.userData.ownMat = floor.userData.ownMaps = true;
    floor.rotation.x = -Math.PI / 2; floor.position.set(W / 2, 0, H / 2);
    floor.receiveShadow = true;
    this.matchRoot.add(floor);
    // raised rim around the arena
    const rimMat = toon(th.wallSide);
    const rimGeo: THREE.BufferGeometry[] = [];
    const rim = (x: number, z: number, w: number, d: number) => { const g = new THREE.BoxGeometry(w, 0.35, d); g.translate(x + w / 2, 0.175, z + d / 2); rimGeo.push(g); };
    rim(-0.4, -0.4, W + 0.8, 0.4); rim(-0.4, H, W + 0.8, 0.4);
    const p0 = a.portals[0];
    rim(-0.4, 0, 0.4, p0.y * WS); rim(-0.4, (p0.y + p0.h) * WS, 0.4, H - (p0.y + p0.h) * WS);
    rim(W, 0, 0.4, p0.y * WS); rim(W, (p0.y + p0.h) * WS, 0.4, H - (p0.y + p0.h) * WS);
    const rimMesh = new THREE.Mesh(mergeGeometries(rimGeo)!, rimMat);
    rimMesh.receiveShadow = true;
    this.matchRoot.add(rimMesh);
    // static walls merged (vertex colored top/sides)
    const wg: THREE.BufferGeometry[] = [];
    const wr = new Rng(5);
    const jitter = (hex: string, amt: number) => { const c = new THREE.Color(hex); const k = 1 + wr.range(-amt, amt); return '#' + c.multiplyScalar(k).getHexString(); };
    for (const w of a.walls) {
      if (w.dynamic || w.border) continue;
      const nx = Math.max(1, Math.round(w.w / 100)), ny = Math.max(1, Math.round(w.h / 100));
      const cw = w.w / nx, ch = w.h / ny;
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
        const hgt = wr.range(0.84, 1.0);
        // sculpted block: plinth + bevelled body + cap trim
        const dims = [(w.x + i * cw + cw / 2) * WS, (w.y + j * ch + ch / 2) * WS, (cw - 6) * WS, (ch - 6) * WS, hgt] as const;
        if (atoll) wg.push(...sunstone(...dims));
        wg.push(...wallBlock(...dims, jitter(th.wallTop, 0.06), jitter(th.wallSide, 0.05)));
      }
    }
    if (wg.length) {
      const geo = mergeGeometries(wg)!;
      const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.02 }));
      mesh.userData.ownMat = true;
      mesh.castShadow = true; mesh.receiveShadow = true;
      this.matchRoot.add(mesh);
      const ol = new THREE.Mesh(geo, makeOutlineMaterial(0.025));
      ol.userData.sharedGeo = ol.userData.ownMat = true;
      this.matchRoot.add(ol);
    }
    // bushes
    const rng = new Rng(7), leaves = new Rng(31);
    for (const b of a.bushes) {
      const gs: THREE.BufferGeometry[] = [];
      for (let x = b.x + 30; x < b.x + b.w; x += 55) for (let y = b.y + 30; y < b.y + b.h; y += 55) {
        const r = rng.range(0.32, 0.44);
        const g = new THREE.IcosahedronGeometry(r, 1);
        const height = r * rng.range(0.75, 1);
        const bx = x * WS + rng.range(-0.08, 0.08), bz = y * WS + rng.range(-0.08, 0.08);
        g.scale(1, height / r, 1).translate(bx, r * 0.7, bz);
        if (!atoll) { gs.push(g); continue; }
        gs.push(paint(g, leaves.chance(0.5) ? '#128762' : '#0b745b'));
        const flower = leaves.chance(0.16);
        const turn = leaves.range(0, Math.PI);
        for (let k = 0; k < 5; k++) {
          const leaf = new THREE.IcosahedronGeometry(1, 0)
            .scale(0.11, 0.065, flower ? 0.12 : 0.2)
            .rotateX(-0.3).translate(0, 0, flower ? 0.09 : 0.15)
            .rotateY(turn + k * Math.PI * 0.4).translate(bx, r * 0.7 + height, bz);
          gs.push(paint(leaf, flower ? '#ff5269' : k % 2 ? '#40b950' : '#1f9f56'));
        }
        if (flower) gs.push(paint(new THREE.IcosahedronGeometry(0.08).translate(bx, r * 0.7 + height + 0.08, bz), '#ffbf32'));
      }
      if (!gs.length) continue;
      const mat = new THREE.MeshStandardMaterial({ vertexColors: atoll, color: atoll ? '#ffffff' : th.bush ?? '#2f8f3a', roughness: 0.9, transparent: true });
      const mesh = new THREE.Mesh(mergeGeometries(gs)!, mat);
      mesh.userData.ownMat = true;
      mesh.castShadow = true;
      this.matchRoot.add(mesh);
      this.bushViews.push({ rect: b, mesh });
    }
    // portals
    for (const p of a.portals) this.portalViews.push(this.buildPortal(p.x * WS, p.y * WS, p.w * WS, p.h * WS, p.team));
    // power-up altars
    for (const sh of a.shrines) {
      const alt = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.5, 0.12, 20), toon(th.accent));
      alt.position.set(sh.x * WS, 0.06, sh.y * WS);
      this.matchRoot.add(alt);
      const ring = new THREE.Mesh(new THREE.RingGeometry(0.46, 0.56, 32), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.6, side: THREE.DoubleSide }));
      ring.rotation.x = -Math.PI / 2; ring.position.set(sh.x * WS, 0.13, sh.y * WS); ring.userData.ownMat = true;
      this.matchRoot.add(ring);
    }
    // FIESTA PLAZA: light-up dance floor in the centre circle
    if (a.data.special === 'fiesta') {
      const mat = new THREE.ShaderMaterial({ uniforms: { time: { value: 0 }, color: { value: new THREE.Color('#ff4ecd') }, intensity: { value: 1 } }, vertexShader: UV_VS, fragmentShader: DISCO_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      this.animated.push({ mat });
      const r = 260 * WS;
      const disco = new THREE.Mesh(new THREE.PlaneGeometry(r * 2, r * 2), mat);
      disco.rotation.x = -Math.PI / 2; disco.position.set(W / 2, 0.015, H / 2); disco.userData.ownMat = true;
      this.matchRoot.add(disco);
    }
    // decoration around the arena
    this.buildDecor(m);
    this.buildGrass(m);
    this.buildAmbience(m);
  }

  /** v1.5 atmosphere: embers over lava, snow in the lab, fireflies and pollen outdoors, drifting motes elsewhere. */
  private ambience: { pts: THREE.Points; vy: number; sway: number } | null = null;
  private buildAmbience(m: Match) {
    this.ambience = null;
    if (!this.q.post) return;
    const sp = m.arena.data.special, th = m.arena.data.theme;
    const cfg: Record<string, { cols: string[]; vy: number; size: number; add: boolean; sway: number; n: number }> = {
      lava_cycle: { cols: ['#ff6b35', '#ffd166', '#ff3d00'], vy: 0.7, size: 0.085, add: true, sway: 0.5, n: 150 },
      ice: { cols: ['#ffffff', '#dff3ff'], vy: -0.55, size: 0.07, add: false, sway: 0.35, n: 170 },
      none: { cols: ['#fff7c2', '#d8ffb0'], vy: 0.08, size: 0.075, add: true, sway: 0.6, n: 90 },
      jungle: { cols: ['#d4ff7a', '#fff3a0'], vy: 0.1, size: 0.09, add: true, sway: 0.7, n: 110 },
      fiesta: { cols: ['#ff4ecd', '#ffd60a', '#00f5d4', '#4cc9f0'], vy: -0.45, size: 0.08, add: false, sway: 0.5, n: 130 },
      canyon: { cols: ['#ffe2b8', '#e0aaff'], vy: 0.12, size: 0.07, add: true, sway: 0.4, n: 90 },
      sky: { cols: ['#ffffff', '#bae6fd'], vy: 0.15, size: 0.065, add: false, sway: 0.9, n: 90 },
    };
    const c = cfg[sp] ?? { cols: [th.accent, '#ffffff'], vy: 0.1, size: 0.07, add: true, sway: 0.3, n: 100 };
    const n = Math.round(c.n * this.q.particleMul), pos = new Float32Array(n * 3), col = new Float32Array(n * 3), tc = new THREE.Color();
    const rng = new Rng(31);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = rng.range(-11, 11); pos[i * 3 + 1] = rng.range(0.15, 4.2); pos[i * 3 + 2] = rng.range(-7, 7);
      tc.set(c.cols[i % c.cols.length]).multiplyScalar(c.add ? 1.6 : 1); col[i * 3] = tc.r; col[i * 3 + 1] = tc.g; col[i * 3 + 2] = tc.b;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const pts = new THREE.Points(g, new THREE.PointsMaterial({ size: c.size, map: radialTexture(), vertexColors: true, transparent: true, opacity: c.add ? 0.75 : 0.85, depthWrite: false, blending: c.add ? THREE.AdditiveBlending : THREE.NormalBlending, fog: false }));
    pts.frustumCulled = false; pts.userData.ownMat = true; pts.renderOrder = 9;
    this.matchRoot.add(pts);
    this.ambience = { pts, vy: c.vy, sway: c.sway };
  }
  private updateAmbience(dt: number) {
    const a = this.ambience;
    if (!a) return;
    // the cloud is a box that follows the camera: motes wrap around instead of being respawned
    a.pts.position.set(this.camTarget.x, 0, this.camTarget.z);
    const p = a.pts.geometry.attributes.position as THREE.BufferAttribute, arr = p.array as Float32Array, t = this.time;
    for (let i = 0; i < p.count; i++) {
      const k = i * 3;
      arr[k + 1] += a.vy * dt * (0.6 + (i % 7) * 0.1);
      arr[k] += Math.sin(t * 0.7 + i * 1.3) * a.sway * dt; arr[k + 2] += Math.cos(t * 0.5 + i * 2.1) * a.sway * 0.6 * dt;
      if (arr[k + 1] > 4.3) arr[k + 1] = 0.15; else if (arr[k + 1] < 0.1) arr[k + 1] = 4.3;
      if (arr[k] > 11) arr[k] -= 22; else if (arr[k] < -11) arr[k] += 22;
      if (arr[k + 2] > 7) arr[k + 2] -= 14; else if (arr[k + 2] < -7) arr[k + 2] += 14;
    }
    p.needsUpdate = true;
  }

  private wallBox(w: { x: number; y: number; w: number; h: number }, top: string, side: string, height: number) {
    const g = new THREE.BoxGeometry(w.w * WS, height, w.h * WS).toNonIndexed();
    g.translate((w.x + w.w / 2) * WS, height / 2, (w.y + w.h / 2) * WS);
    const n = g.attributes.normal, col = new Float32Array(n.count * 3);
    const ct = new THREE.Color(top), cs = new THREE.Color(side), cd = new THREE.Color(side).multiplyScalar(0.75);
    for (let i = 0; i < n.count; i++) {
      const c = n.getY(i) > 0.5 ? ct : Math.abs(n.getX(i)) > 0.5 ? cd : cs;
      col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.deleteAttribute('uv');
    return g;
  }

  /** Normal map derived from the painted floor (tile bevels, grout, cracks catch the light). */
  private floorNormal(tex: THREE.CanvasTexture) {
    const src = tex.image as HTMLCanvasElement;
    const W = Math.max(2, Math.round(src.width / 2)), H = Math.max(2, Math.round(src.height / 2));
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(src, 0, 0, W, H);
    const img = g.getImageData(0, 0, W, H), d = img.data;
    const hgt = new Float32Array(W * H);
    for (let i = 0; i < W * H; i++) hgt[i] = (d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11) / 255;
    const out = g.createImageData(W, H), o = out.data, k = 2.2;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const xm = hgt[y * W + Math.max(0, x - 1)], xp = hgt[y * W + Math.min(W - 1, x + 1)];
      const ym = hgt[Math.max(0, y - 1) * W + x], yp = hgt[Math.min(H - 1, y + 1) * W + x];
      let nx = (xm - xp) * k, ny = (ym - yp) * k, nz = 1;
      const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
      const i = (y * W + x) * 4;
      o[i] = (nx * 0.5 + 0.5) * 255; o[i + 1] = (ny * 0.5 + 0.5) * 255; o[i + 2] = (nz * 0.5 + 0.5) * 255; o[i + 3] = 255;
    }
    g.putImageData(out, 0, 0);
    const n = new THREE.CanvasTexture(c);
    n.anisotropy = tex.anisotropy;
    return n;
  }

  private floorTexture(m: Match) {
    const limit = this.quality === 'LOW' ? 2048 : this.quality === 'MEDIUM' ? 3072 : 4096;
    const tex = new THREE.CanvasTexture(paintFloor(m, Math.min(this.renderer.capabilities.maxTextureSize, limit)));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
    return tex;
  }

  private buildPortal(x: number, z: number, w: number, d: number, team: 0 | 1) {
    const g = new THREE.Group();
    const col = TEAM_COLORS[team];
    const stone = toon('#e9ecef'), dark = toon('#adb5bd'), glow = toon(col, { emissive: col, emissiveIntensity: 0.7 });
    const cx = team === 0 ? x + w * 0.35 : x + w * 0.65;
    for (const zz of [z - 0.15, z + d + 0.15]) {
      // base, fluted shaft, collar, glowing crystal cap
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.24, 0.7), dark); base.position.set(cx, 0.12, zz); g.add(base);
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.27, 1.9, 12), stone);
      p.position.set(cx, 1.15, zz); p.castShadow = true; g.add(p);
      for (let k = 0; k < 3; k++) { const band = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.035, 6, 18), k === 1 ? glow : dark); band.rotation.x = Math.PI / 2; band.position.set(cx, 0.45 + k * 0.7, zz); g.add(band); }
      const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.26, 0.2, 12), dark); collar.position.set(cx, 2.17, zz); g.add(collar);
      const cap = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), glow);
      cap.position.set(cx, 2.55, zz); cap.scale.y = 1.5; cap.userData.spin = 1; g.add(cap);
    }
    // arch over the goal mouth with team keystone
    const span = d + 0.3;
    const arch = new THREE.Mesh(new THREE.TorusGeometry(span / 2, 0.13, 8, 28, Math.PI), stone);
    arch.position.set(cx, 2.27, z + d / 2); arch.rotation.y = Math.PI / 2; arch.scale.y = 0.32; arch.castShadow = true; g.add(arch);
    const key = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.42, 0.42), glow); key.position.set(cx, 2.27 + (span / 2) * 0.32 + 0.05, z + d / 2); key.rotation.x = Math.PI / 4; g.add(key);
    // team banners hanging inside the posts
    for (const zz of [z + 0.25, z + d - 0.25]) {
      const banner = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 1.0), toon(col)); banner.position.set(cx + (team === 0 ? -0.26 : 0.26), 1.55, zz); banner.rotation.y = team === 0 ? -Math.PI / 2 : Math.PI / 2; g.add(banner);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.25, 0.25, 3), toon(col)); tip.position.set(banner.position.x, 0.95, zz); tip.rotation.set(Math.PI, 0, 0); tip.rotation.y = Math.PI / 2; tip.scale.z = 0.1; g.add(tip);
    }
    const mat = new THREE.ShaderMaterial({ uniforms: { time: { value: 0 }, color: { value: new THREE.Color(col) }, intensity: { value: 1 } }, vertexShader: UV_VS, fragmentShader: SWIRL_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    this.animated.push({ mat });
    const disc = new THREE.Mesh(new THREE.PlaneGeometry(d * 1.05, 1.7), mat);
    disc.userData.ownMat = true;
    disc.position.set(cx, 0.9, z + d / 2); disc.rotation.y = Math.PI / 2;
    g.add(disc);
    const floorGlow = new THREE.Mesh(new THREE.PlaneGeometry(w * 1.6, d), new THREE.MeshBasicMaterial({ map: radialTexture(col + 'cc', col + '00'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    floorGlow.rotation.x = -Math.PI / 2; floorGlow.position.set(x + w / 2, 0.02, z + d / 2);
    floorGlow.userData.ownMat = true;
    g.add(floorGlow);
    this.matchRoot.add(g);
    return g;
  }

  /** Wind-swept grass tufts on natural arenas (one instanced draw call, GPU-animated). */
  private buildGrass(m: Match) {
    this.grass = null; this.grassMat = null;
    const sp = m.arena.data.special;
    if (this.quality === 'LOW' || !(sp === 'none' || sp === 'jungle')) return;
    const a = m.arena, th = a.data.theme;
    const n = this.q.grass;
    const blade = new THREE.BufferGeometry();
    // 3 crossed blades per tuft
    const pos: number[] = [], hgt: number[] = [];
    for (let b = 0; b < 3; b++) {
      const ang = (b / 3) * Math.PI, cx = Math.cos(ang) * 0.035, cz = Math.sin(ang) * 0.035;
      const ox = (b - 1) * 0.03, oz = ((b * 7) % 3 - 1) * 0.03;
      pos.push(ox - cx, 0, oz - cz, ox + cx, 0, oz + cz, ox + cx * 0.6, 0.3 + b * 0.05, oz);
      hgt.push(0, 0, 1);
    }
    blade.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    blade.setAttribute('h', new THREE.Float32BufferAttribute(hgt, 1));
    const c1 = new THREE.Color(th.floorA).multiplyScalar(0.55), c2 = new THREE.Color(th.floorA).lerp(new THREE.Color('#f4ffb0'), 0.45);
    this.grassMat = new THREE.ShaderMaterial({
      uniforms: { time: { value: 0 }, c1: { value: c1 }, c2: { value: c2 } },
      vertexShader: `attribute float h; uniform float time; varying float vH;
        void main(){ vH = h; vec4 w = instanceMatrix * vec4(position, 1.0);
          float s = sin(time * 1.6 + w.x * 0.9 + w.z * 0.6) + 0.5 * sin(time * 2.7 + w.x * 2.1);
          w.x += s * 0.045 * h; w.z += s * 0.02 * h;
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * w; }`,
      fragmentShader: `uniform vec3 c1; uniform vec3 c2; varying float vH;
void main(){
  gl_FragColor = vec4(mix(c1, c2, vH), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.InstancedMesh(blade, this.grassMat, n);
    mesh.userData.ownMat = true;
    const rng = new Rng(21), mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    let k = 0;
    for (let tries = 0; tries < n * 3 && k < n; tries++) {
      const x = rng.range(20, a.w - 20), y = rng.range(20, a.h - 20);
      if (a.pointBlocked(x, y, 18)) continue;
      if (a.hazards.some((hz) => x > hz.x - 10 && x < hz.x + hz.w + 10 && y > hz.y - 10 && y < hz.y + hz.h + 10)) continue;
      if (Math.abs(x - a.w / 2) < 280 && Math.abs(y - a.h / 2) < 280) continue; // keep the centre emblem clean
      if (a.portals.some((pt) => x > pt.x - 260 && x < pt.x + pt.w + 260 && y > pt.y - 80 && y < pt.y + pt.h + 80)) continue;
      q.setFromAxisAngle(up, rng.range(0, Math.PI * 2));
      const s = rng.range(0.7, 1.35);
      sc.set(s, s * rng.range(0.8, 1.3), s);
      p.set(x * WS, 0, y * WS);
      mtx.compose(p, q, sc);
      mesh.setMatrixAt(k++, mtx);
    }
    mesh.count = k;
    mesh.frustumCulled = false;
    this.matchRoot.add(mesh);
    this.grass = mesh;
  }

  private buildDecor(m: Match) {
    const a = m.arena, th = a.data.theme;
    const W = a.w * WS, H = a.h * WS;
    const kinds: Record<string, DecoKind[]> = {
      atoll: ['palm', 'crystal', 'palm', 'ruin'],
      fiesta: ['speaker', 'balloon', 'lamp', 'balloon'],
      none: ['tree', 'tree', 'rock', 'crystal'], lava_cycle: ['lavarock', 'lavarock', 'crystal', 'rock'], ice: ['icepillar', 'icepillar', 'rock', 'crystal'],
      void_portals: ['beacon', 'crystal', 'beacon', 'rock'], jungle: ['palm', 'ruin', 'tree', 'palm'],
      canyon: ['crystal', 'rock', 'crystal', 'rock'], sky: ['pillar', 'pillar', 'crystal', 'tree'], docks: ['beacon', 'rock', 'beacon', 'pillar'],
    };
    const list = kinds[a.data.special] ?? kinds.none;
    const rng = new Rng(11);
    const gs: THREE.BufferGeometry[] = [];
    const place = (x: number, z: number) => {
      const k = rng.pick(list);
      const g = decoGeometry(k, th.accent, k === 'tree' || k === 'palm' ? (th.bush ?? '#2f8f3a') : th.wallSide);
      const s = rng.range(0.8, 1.5);
      g.scale(s, s, s); g.rotateY(rng.range(0, Math.PI * 2)); g.translate(x, 0, z);
      gs.push(g);
    };
    for (let x = -1.5; x < W + 1.5; x += rng.range(1.2, 2.2)) { place(x, -1.2 - rng.range(0, 1.6)); place(x, H + 1.2 + rng.range(0, 1.6)); }
    for (let z = -1; z < H + 1; z += rng.range(1.4, 2.4)) {
      if (Math.abs(z - H / 2) < 2.4) continue;
      place(-1.4 - rng.range(0, 1.4), z); place(W + 1.4 + rng.range(0, 1.4), z);
    }
    const geo = mergeGeometries(gs)!;
    const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.02 }));
    mesh.userData.ownMat = true;
    mesh.castShadow = this.q.shadows;
    this.matchRoot.add(mesh);
  }

  // ------------------------------------------------------------------ heroes

  private ensureHero(h: Hero): HeroView {
    let v = this.heroViews.get(h.id);
    const key = h.def.id + '|' + h.skinId;
    if (v && v.skinKey === key) return v;
    let keepPet: THREE.Group | null = null, keepPetKey = '';
    if (v) { this.matchRoot.remove(v.group); this.releaseTree(v.group); v.glb?.dispose(); keepPet = v.pet; keepPetKey = v.petKey; }

    const isMeHero = h.id === this.focusId;
    const u = makeHeroUniforms(isMeHero ? '#ffe14d' : TEAM_COLORS[h.team]);
    const scale = (h.radius * WS) * (h.pve && h.def.id === 'boss_golem' ? 1.05 : 1.38);
    const inner = new THREE.Group();
    const glb = hasHeroModel(h.def.id) ? new GLBHero(h.def.id, { outline: 0.024, tint: glbTint(h.skinId), signals: u }) : null;
    let fallback: HeroView['fallback'] = null;
    if (glb) inner.add(glb.root);
    else {
      const geo = heroGeometry(h.def.id, h.skinId);
      const mat = makeHeroMaterial(u);
      const body = new THREE.Mesh(geo, mat);
      body.castShadow = this.q.shadows;
      body.customDepthMaterial = makeHeroDepthMaterial(u);
      body.userData.sharedGeo = true; body.userData.ownMat = true;
      const outlineMat = makeHeroOutline(u, h.pve && h.def.id === 'boss_golem' ? 0.03 : 0.036, '#160d2b');
      outlineMat.transparent = true;
      const outline = new THREE.Mesh(geo, outlineMat);
      outline.userData.sharedGeo = true; outline.userData.ownMat = true;
      fallback = { body, outline };
      inner.add(body, outline);
    }
    inner.scale.setScalar(scale);
    const group = new THREE.Group();
    group.add(inner);
    const isMe = h.id === this.focusId;
    const ring = new THREE.Mesh(new THREE.RingGeometry(h.radius * WS * 1.05, h.radius * WS * (isMe ? 1.35 : 1.25), 36), new THREE.MeshBasicMaterial({ color: isMe ? '#ffe14d' : TEAM_COLORS[h.team], transparent: true, opacity: isMe ? 0.95 : 0.8, depthWrite: false, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.03; ring.userData.ownMat = true;
    group.add(ring);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: radialTexture('rgba(0,0,0,0.45)', 'rgba(0,0,0,0)'), transparent: true, depthWrite: false }));
    shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.02; shadow.scale.setScalar(h.radius * WS * 3);
    shadow.userData.ownMat = true;
    group.add(shadow);
    const shield = new THREE.Mesh(new THREE.SphereGeometry(h.radius * WS * 1.6, 20, 14), new THREE.MeshBasicMaterial({ color: '#7fd8ff', transparent: true, opacity: 0.25, depthWrite: false, blending: THREE.AdditiveBlending }));
    shield.position.y = h.radius * WS * 1.2; shield.visible = false; shield.userData.ownMat = true;
    group.add(shield);
    const stun = new THREE.Group();
    for (let i = 0; i < 3; i++) { const s = new THREE.Mesh(new THREE.OctahedronGeometry(0.06), toon('#ffe14d', { emissive: '#ffe14d', emissiveIntensity: 1 })); s.position.set(Math.cos((i / 3) * 6.28) * 0.25, 0, Math.sin((i / 3) * 6.28) * 0.25); stun.add(s); }
    stun.position.y = h.radius * WS * 4.4; stun.visible = false;
    group.add(stun);
    this.matchRoot.add(group);
    const mythic = h.def.rarity === 'MYTHIC' || getCosmetic(h.skinId)?.rarity === 'MYTHIC';
    u.uIri.value = mythic ? 1 : 0;
    if (mythic) {
      // mythic aura: double glowing ring under the hero
      for (const [r0, r1, o] of [[1.45, 1.6, 0.8], [1.75, 1.82, 0.5]] as const) {
        const aura = new THREE.Mesh(new THREE.RingGeometry(h.radius * WS * r0, h.radius * WS * r1, 40), new THREE.MeshBasicMaterial({ color: '#ff3d7f', transparent: true, opacity: o, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
        aura.rotation.x = -Math.PI / 2; aura.position.y = 0.05; aura.userData.ownMat = true; aura.userData.mythicAura = true;
        group.add(aura);
      }
    }
    v = { hero: h, group, fallback, u, ring, shadow, shield, stun, scale, px: h.x, py: h.y, wasAlive: h.alive, skinKey: key, crown: null, mythic, avatarK: 1, pet: keepPet, petKey: keepPetKey, petX: h.x, petY: h.y, walk: 0, lean: 0, airborne: false, landing: 0, glb };
    this.heroViews.set(h.id, v);
    return v;
  }

  // ------------------------------------------------------------------ rift

  private ensureRift(r: RiftEntity): RiftView {
    let v = this.riftViews.get(r.id);
    if (v) return v;
    const group = new THREE.Group();
    const s = r.radius * WS * (r.clone ? 1.5 : 1.75);
    const mat = new THREE.ShaderMaterial({ uniforms: { time: { value: 0 }, c1: { value: new THREE.Color('#b388ff') }, c2: { value: new THREE.Color('#5a189a') }, mood: { value: 0 } }, vertexShader: RIFT_VS, fragmentShader: RIFT_FS });
    const core = new THREE.Mesh(new THREE.SphereGeometry(s, 32, 24), mat);
    core.userData.ownMat = true;
    group.add(core);
    const ol = new THREE.Mesh(new THREE.SphereGeometry(s * 1.08, 24, 16), new THREE.MeshBasicMaterial({ color: '#1a1030', side: THREE.BackSide }));
    ol.userData.ownMat = true;
    group.add(ol);
    // creature eyes
    const eyes = new THREE.Group();
    for (const side of [-1, 1]) {
      const white = new THREE.Mesh(new THREE.SphereGeometry(s * 0.3, 12, 10), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
      white.scale.set(0.5, 1.15, 1); white.position.set(s * 0.82, s * 0.18, side * s * 0.36);
      const pupil = new THREE.Mesh(new THREE.SphereGeometry(s * 0.16, 10, 8), new THREE.MeshBasicMaterial({ color: '#160b2e' }));
      pupil.scale.set(0.5, 1.2, 1); pupil.position.set(s * 0.97, s * 0.2, side * s * 0.36);
      white.userData.ownMat = pupil.userData.ownMat = true;
      eyes.add(white, pupil);
    }
    group.add(eyes);
    const rings: THREE.Mesh[] = [];
    for (let i = 0; i < 2; i++) {
      const rm = new THREE.Mesh(new THREE.TorusGeometry(s * (1.55 + i * 0.35), s * 0.06, 6, 40), new THREE.MeshBasicMaterial({ color: '#e0aaff', transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
      rm.userData.ownMat = true;
      rings.push(rm); group.add(rm);
    }
    const aura = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: '#b388ff', transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending }));
    aura.scale.setScalar(s * 7);
    aura.userData.ownMat = true;
    group.add(aura);
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: radialTexture('rgba(150,90,255,0.75)', 'rgba(150,90,255,0)'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    shadow.rotation.x = -Math.PI / 2; shadow.scale.setScalar(s * 8);
    shadow.userData.ownMat = true;
    this.matchRoot.add(shadow);
    let light: THREE.PointLight | null = null;
    if (this.q.glow && !r.clone) { light = new THREE.PointLight('#b388ff', 6, 5, 1.6); light.position.y = 0.4; group.add(light); }
    // X-ray silhouette: the Rift stays visible behind walls, bushes and players
    const xray = new THREE.Sprite(new THREE.SpriteMaterial({ map: radialTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)'), color: '#d9b8ff', transparent: true, opacity: 0.55, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    xray.scale.setScalar(s * 3.2); xray.renderOrder = 30; xray.userData.ownMat = true;
    group.add(xray);
    // light beam pointing at the main Rift from far away
    let beam: THREE.Mesh | null = null;
    if (!r.clone) {
      const c = document.createElement('canvas'); c.width = 4; c.height = 128;
      const g2 = c.getContext('2d')!; const grd = g2.createLinearGradient(0, 0, 0, 128);
      grd.addColorStop(0, 'rgba(255,255,255,0)'); grd.addColorStop(1, 'rgba(255,255,255,0.9)');
      g2.fillStyle = grd; g2.fillRect(0, 0, 4, 128);
      const tex = new THREE.CanvasTexture(c);
      beam = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.3, 4.5, 16, 1, true), new THREE.MeshBasicMaterial({ map: tex, color: '#c9a5ff', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
      beam.userData.ownMat = beam.userData.ownMaps = true;
      beam.renderOrder = 9;
      this.matchRoot.add(beam);
    }
    this.matchRoot.add(group);
    v = { baseR: r.radius, beam, xray, rift: r, group, core, eyes, rings, aura, shadow, light, px: r.x, py: r.y };
    this.riftViews.set(r.id, v);
    return v;
  }

  // ------------------------------------------------------------------ projectiles / zones / walls / hazards

  private setupProjectileAssets() {
    // elongated energy bolts (oriented along velocity), sized from the real hit radius
    this.projGeo.bolt = new THREE.SphereGeometry(0.13, 12, 8).scale(2.1, 0.8, 0.8);
    this.projGeo.spread = new THREE.SphereGeometry(0.1, 10, 6).scale(1.8, 0.85, 0.85);
    this.projGeo.core = new THREE.SphereGeometry(0.075, 10, 6).scale(2.3, 0.75, 0.75);
    this.projGeo.blades = new THREE.ConeGeometry(0.14, 0.05, 3).rotateX(Math.PI / 2);
    this.projGeo.lob = new THREE.IcosahedronGeometry(0.18, 0);
    this.projGeo.shell = new THREE.IcosahedronGeometry(0.2, 0);
    this.projGeo.boomerang = new THREE.TorusGeometry(0.16, 0.06, 6, 12);
    this.projGeo.wave = new THREE.TorusGeometry(0.28, 0.06, 6, 16, Math.PI);
    this.projGeo.boss = new THREE.SphereGeometry(0.2, 10, 8);
  }

  private projMat(color: string) {
    let m = this.projMats.get(color);
    if (!m) { m = new THREE.MeshBasicMaterial({ color }); this.projMats.set(color, m); }
    return m;
  }

  private acquireProj(p: Projectile): THREE.Object3D {
    let o = this.projPool.pop();
    if (!o) {
      o = new THREE.Group();
      const mesh = new THREE.Mesh(this.projGeo.bolt, this.projMat('#fff'));
      mesh.userData.sharedGeo = true;
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      glow.userData.ownMat = true;
      glow.scale.setScalar(0.7);
      const sh = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.4), new THREE.MeshBasicMaterial({ map: radialTexture('rgba(0,0,0,0.4)', 'rgba(0,0,0,0)'), transparent: true, depthWrite: false }));
      sh.rotation.x = -Math.PI / 2; sh.userData.ownMat = true;
      // motion streak behind the projectile
      const tg = new THREE.PlaneGeometry(1.1, 0.26); tg.translate(-0.55, 0, 0);
      const tail = new THREE.Mesh(tg, new THREE.MeshBasicMaterial({ map: streakTex(), transparent: true, opacity: 0.75, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
      tail.rotation.order = 'YXZ'; tail.userData.ownMat = true;
      const core = new THREE.Mesh(this.projGeo.core, this.projMat('#ffffff'));
      core.userData.sharedGeo = true;
      // landing telegraph for lobbed shots (read where it will hit, then dodge)
      const land = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 40), new THREE.MeshBasicMaterial({ color: '#ff3b4e', transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide }));
      land.rotation.x = -Math.PI / 2; land.userData.ownMat = true;
      const fill = new THREE.Mesh(new THREE.CircleGeometry(1, 40), new THREE.MeshBasicMaterial({ color: '#ff3b4e', transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }));
      fill.rotation.x = -Math.PI / 2; fill.userData.ownMat = true;
      o.add(mesh, glow, sh, tail, core, land, fill);
      this.matchRoot.add(o);
    }
    const mesh = o.children[0] as THREE.Mesh, glow = o.children[1] as THREE.Sprite;
    const kind = p.kind === 'spread' ? 'spread' : p.kind;
    mesh.geometry = this.projGeo[kind] ?? this.projGeo.bolt;
    mesh.material = this.projMat(p.kind === 'boss' ? '#ff4d6d' : p.color);
    (glow.material as THREE.SpriteMaterial).color.set(p.kind === 'boss' ? '#ff4d6d' : p.color);
    glow.scale.setScalar(p.kind === 'lob' || p.kind === 'shell' ? 0.9 : p.kind === 'wave' ? 1.1 : 0.7);
    glow.visible = this.q.glow || p.kind === 'boss';
    const tail = o.children[3] as THREE.Mesh;
    (tail.material as THREE.MeshBasicMaterial).color.set(p.kind === 'boss' ? '#ff4d6d' : p.color);
    tail.visible = p.kind !== 'lob' && p.kind !== 'shell' && p.kind !== 'wave';
    tail.scale.set(p.kind === 'boss' ? 0.8 : 1, p.kind === 'spread' ? 0.8 : 1, 1);
    // visual size follows the real collision radius (what can actually hit you)
    const base = ({ bolt: 13, spread: 10, boss: 20 } as Record<string, number>)[p.kind] ?? 0;
    const sc = base ? Math.max(0.7, Math.min(2.2, p.radius / base)) : 1;
    mesh.scale.setScalar(sc);
    tail.scale.y *= sc;
    const core = o.children[4] as THREE.Mesh;
    core.visible = p.kind === 'bolt' || p.kind === 'spread' || p.kind === 'boss';
    core.scale.setScalar(sc * (p.kind === 'spread' ? 0.8 : 1));
    const lob = p.kind === 'lob' || p.kind === 'shell';
    const enemy = p.team !== this.viewerTeam;
    for (const k of [5, 6]) { const c = o.children[k] as THREE.Mesh; c.visible = lob; (c.material as THREE.MeshBasicMaterial).color.set(enemy ? '#ff3b4e' : TEAM_COLORS[p.team]); }
    o.visible = true;
    return o;
  }

  private acquireZone(z: Zone): THREE.Mesh {
    let mesh = this.zonePool.pop();
    if (!mesh) {
      const mat = new THREE.ShaderMaterial({ uniforms: { time: { value: 0 }, color: { value: new THREE.Color() }, intensity: { value: 1 } }, vertexShader: UV_VS, fragmentShader: SWIRL_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
      mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
      mesh.userData.ownMat = true;
      mesh.rotation.x = -Math.PI / 2;
      this.matchRoot.add(mesh);
    }
    const col: Record<string, string> = { magnet_field: '#ff4d6d', storm: '#ffe600', heal: '#5cff9d', slow: '#4cc9f0', black_hole: '#7b2ff7', fire: '#ff6b35', eruption: '#ff3d00', electric_trail: '#00f0ff', lava_burst: '#ff5400', mine: '#ffd23f', ice_floor: '#bde0fe', blizzard: '#e0fbfc',
      vines: '#52b788', smoke: '#6c757d', eclipse: '#7b2cbf', sanctuary: '#ffe66d', moon_well: '#e0aaff', oil: '#fcbf49', gravity_well: '#ff00a0', dance_floor: '#ff4ecd', whirlpool: '#00b4d8' };
    const mat = mesh.material as THREE.ShaderMaterial;
    mat.uniforms.color.value.set(col[z.kind] ?? '#ffffff');
    mesh.scale.setScalar(z.radius * WS);
    mesh.position.set(z.x * WS, 0.04, z.y * WS);
    mesh.visible = true;
    return mesh;
  }

  private syncWalls(m: Match) {
    for (const w of m.arena.walls) {
      if (!w.dynamic || this.wallViews.has(w)) continue;
      const team = w.team as number;
      const crateTop = m.arena.data.special === 'canyon' ? '#e0aaff' : m.arena.data.special === 'docks' ? '#f472b6' : '#e6b980';
      const crateSide = m.arena.data.special === 'canyon' ? '#9d4edd' : m.arena.data.special === 'docks' ? '#9d174d' : '#9c6b3c';
      const top = w.crate ? crateTop : team === 0 ? '#7cc4ff' : team === 1 ? '#ff8a96' : '#ffb347';
      const side = w.crate ? crateSide : team === 0 ? '#2f6fd1' : team === 1 ? '#c22f45' : '#c46b12';
      const geo = w.crate
        ? mergeGeometries(cratePieces(w.w * WS, w.h * WS, top, side))!
        : this.wallBox({ x: -w.w / 2, y: -w.h / 2, w: w.w, h: w.h }, top, side, 0.75);
      const key = top;
      if (!this.dynWallMat[key]) this.dynWallMat[key] = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.02 });
      const mesh = new THREE.Mesh(geo, this.dynWallMat[key]);
      mesh.position.set((w.x + w.w / 2) * WS, 0, (w.y + w.h / 2) * WS);
      mesh.scale.y = w.crate ? 1 : 0.01;
      mesh.castShadow = this.q.shadows;
      this.matchRoot.add(mesh);
      this.wallViews.set(w, mesh);
    }
    for (const [w, mesh] of this.wallViews) {
      if (!m.arena.walls.includes(w)) {
        this.matchRoot.remove(mesh); mesh.geometry.dispose(); this.wallViews.delete(w);
        this.particles.burst(mesh.position.x, 0.4, mesh.position.z, 18, '#d9c7a5', 3, 0.25, 0.7, 2.5, -9);
        continue;
      }
      mesh.scale.y = Math.min(1, mesh.scale.y + 0.12);
      const dmg = w.maxHp > 0 ? w.hp / w.maxHp : 1;
      mesh.scale.x = mesh.scale.z = 0.92 + 0.08 * dmg;
    }
  }

  private syncPickups(m: Match) {
    const colors: Record<string, string> = { speed: '#4cc9f0', shield: '#7fd8ff', power: '#ff4d6d', ult: '#ffd23f' };
    const seen = new Set<number>();
    for (const p of m.pickups) {
      if (!p.alive) continue;
      seen.add(p.id);
      let g = this.pickupViews.get(p.id);
      if (!g) {
        g = new THREE.Group();
        const col = colors[p.kind];
        const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), toon(col, { emissive: col, emissiveIntensity: 0.6 }));
        gem.scale.set(1, 1.4, 1);
        const ol = new THREE.Mesh(gem.geometry, makeOutlineMaterial(0.03));
        ol.scale.copy(gem.scale); ol.userData.sharedGeo = ol.userData.ownMat = true;
        const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowTex, color: col, transparent: true, opacity: 0.8, depthWrite: false, blending: THREE.AdditiveBlending }));
        glow.scale.setScalar(1.1); glow.userData.ownMat = true;
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.38, 28), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
        ring.rotation.x = -Math.PI / 2; ring.position.y = -0.48; ring.userData.ownMat = true;
        g.add(gem, ol, glow, ring);
        this.matchRoot.add(g);
        this.pickupViews.set(p.id, g);
        this.particles.burst(p.x * WS, 0.5, p.y * WS, 16, col, 2.5, 0.25, 0.6, 2, -3);
      }
      g.position.set(p.x * WS, 0.55 + Math.sin(this.time * 3 + p.id) * 0.08, p.y * WS);
      g.children[0].rotation.y += 0.04; g.children[1].rotation.y = g.children[0].rotation.y;
    }
    for (const [id, g] of this.pickupViews) if (!seen.has(id)) { this.matchRoot.remove(g); this.releaseTree(g); this.pickupViews.delete(id); }
  }

  private syncHazards(m: Match) {
    for (const h of m.arena.hazards) {
      let mesh = this.hazardViews.get(h);
      if (!mesh) {
        let mat: THREE.Material;
        if (h.kind === 'boost') {
          const direction = h.x + h.w / 2 > m.arena.center.x ? -1 : 1;
          mat = new THREE.ShaderMaterial({ uniforms: { time: { value: 0 }, direction: { value: direction } },
            vertexShader: UV_VS, fragmentShader: BOOST_FS, transparent: true, depthWrite: false });
        }
        else if (h.kind === 'lava') mat = new THREE.ShaderMaterial({ uniforms: { time: { value: 0 }, uActive: { value: 1 }, warn: { value: 0 } }, vertexShader: UV_VS, fragmentShader: LAVA_FS, transparent: true, depthWrite: false });
        else if (h.kind === 'ice') mat = new THREE.ShaderMaterial({ uniforms: { time: { value: 0 } }, vertexShader: UV_VS, fragmentShader: ICE_FS, transparent: true, depthWrite: false });
        else mat = new THREE.ShaderMaterial({ uniforms: { time: { value: 0 }, color: { value: new THREE.Color(h.kind === 'jump' ? '#ff7b00' : h.pair % 2 ? '#4cc9f0' : '#f72585') }, intensity: { value: 1 } }, vertexShader: UV_VS, fragmentShader: SWIRL_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
        if (mat instanceof THREE.ShaderMaterial) this.animated.push({ mat });
        const w = h.w * WS, d = h.h * WS;
        mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
        mesh.userData.ownMat = true;
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set((h.x + h.w / 2) * WS, 0.015 + (h.kind === 'teleport' ? 0.01 : 0), (h.y + h.h / 2) * WS);
        mesh.renderOrder = 1;
        this.matchRoot.add(mesh);
        this.hazardViews.set(h, mesh);
        if (h.temporary) this.particles.burst(mesh.position.x, 0.2, mesh.position.z, 24, h.kind === 'lava' ? '#ff6b35' : '#9be7ff', 3, 0.3, 0.8);
      }
      const mat = mesh.material as THREE.ShaderMaterial;
      if (h.kind === 'lava') {
        mat.uniforms.uActive.value += ((h.active ? 1 : 0) - mat.uniforms.uActive.value) * 0.2;
        mat.uniforms.warn.value = m.arena.lavaWarning(h, m.time) ? 1 : 0;
        if (h.active && Math.random() < 0.3 * this.q.particleMul) this.particles.emit((h.x + Math.random() * h.w) * WS, 0.05, (h.y + Math.random() * h.h) * WS, 0, 1.5 + Math.random(), 0, '#ff9e00', 0.18, 0.6, -1);
      }
    }
    for (const [h, mesh] of this.hazardViews) {
      if (!m.arena.hazards.includes(h)) {
        this.matchRoot.remove(mesh); mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose();
        this.animated = this.animated.filter((a) => a.mat !== mesh.material);
        this.hazardViews.delete(h);
      }
    }
  }

  // ------------------------------------------------------------------ per-frame

  /** alpha: interpolation factor between the previous and current simulation step. */
  update(dt: number) {
    this.time += dt;
    if (dt > 0) this.lastDt = dt;
    const m = this.match;
    if (!m) return;
    const mutColor = getMutation(m.mutation).color;
    this.darkK += ((m.mutation === 'BLACKOUT' ? 1 : 0) - this.darkK) * Math.min(1, dt * 2);
    this.hemi.intensity = this.baseHemi * (1 - 0.72 * this.darkK); this.sun.intensity = this.baseSun * (1 - 0.8 * this.darkK);
    for (const a of this.animated) a.mat.uniforms.time.value = this.time;
    this.updateAmbience(dt);

    // heroes
    const seen = new Set<number>();
    for (const h of m.heroes) {
      seen.add(h.id);
      const v = this.ensureHero(h);
      this.updateHero(v, m, dt);
    }
    for (const [id, v] of this.heroViews) if (!seen.has(id)) { this.matchRoot.remove(v.group); this.releaseTree(v.group); v.glb?.dispose(); if (v.pet) { this.matchRoot.remove(v.pet); this.releaseTree(v.pet); } this.heroViews.delete(id); }

    // rifts
    const rseen = new Set<number>();
    for (const r of m.rifts) {
      if (!r.alive) continue;
      rseen.add(r.id);
      this.updateRift(this.ensureRift(r), m, dt, mutColor);
    }
    for (const [id, v] of this.riftViews) if (!rseen.has(id)) {
      for (const node of [v.group, v.shadow, v.beam]) if (node) {
        this.matchRoot.remove(node);
        this.releaseTree(node);
      }
      this.particles.burst(v.group.position.x, 0.5, v.group.position.z, 30, '#00f5d4', 4, 0.3, 0.6);
      this.riftViews.delete(id);
    }

    // projectiles
    for (const p of m.projectiles) {
      let o = this.projViews.get(p);
      if (!p.active) { if (o) { o.visible = false; this.projPool.push(o); this.projViews.delete(p); } continue; }
      if (!o) { o = this.acquireProj(p); this.projViews.set(p, o); }
      const mesh = o.children[0], shadow = o.children[2];
      let y = 0.55;
      if (p.kind === 'lob' || p.kind === 'shell') { const k = Math.min(1, p.t / p.dur); y = 0.4 + Math.sin(k * Math.PI) * (p.kind === 'shell' ? 3.2 : 1.9); }
      const [ppx, ppy] = p.kind === 'lob' || p.kind === 'shell' ? [p.x, p.y] : this.lerpPos(p.px0, p.x, p.py0, p.y, 200);
      o.position.set(ppx * WS, y, ppy * WS);
      shadow.position.y = -y + 0.02;
      mesh.rotation.y = -Math.atan2(p.vy, p.vx);
      const tail = o.children[3]; tail.rotation.set(-Math.PI / 2, -Math.atan2(p.vy, p.vx), 0);
      o.children[4].rotation.y = mesh.rotation.y;
      if (p.kind === 'lob' || p.kind === 'shell') {
        const k = Math.min(1, p.t / Math.max(0.01, p.dur)), r = Math.max(0.2, p.areaRadius * WS);
        const land = o.children[5], fill = o.children[6];
        land.position.set(p.tx * WS - o.position.x, -y + 0.035, p.ty * WS - o.position.z); land.scale.setScalar(r);
        fill.position.copy(land.position); fill.position.y -= 0.004; fill.scale.setScalar(r * Math.max(0.05, k));
        ((fill as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = 0.12 + k * 0.22;
      }
      if (p.kind === 'blades' || p.kind === 'boomerang' || p.kind === 'lob' || p.kind === 'shell') { mesh.rotation.x += dt * 14; mesh.rotation.y += dt * 9; }
      if (p.kind === 'wave') { mesh.rotation.x = -Math.PI / 2; mesh.rotation.z = Math.atan2(p.vy, p.vx) - Math.PI / 2; }
      if (this.q.particleMul > 0.5 && Math.random() < 0.5) this.particles.emit(o.position.x, y, o.position.z, 0, 0, 0, p.kind === 'boss' ? '#ff4d6d' : p.color, 0.16, 0.25, 0, 0);
    }

    // zones
    for (const z of m.zones) {
      if (z.kind === 'boss_warn') {
        let w = this.warnViews.get(z);
        if (!z.active) { if (w) { w.visible = false; this.warnPool.push(w); this.warnViews.delete(z); } continue; }
        if (!w) {
          w = this.warnPool.pop() ?? (() => {
            const mm = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: { time: { value: 0 }, progress: { value: 0 } }, vertexShader: UV_VS, fragmentShader: WARN_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
            mm.rotation.x = -Math.PI / 2; mm.userData.ownMat = true; this.matchRoot.add(mm); return mm;
          })();
          this.warnViews.set(z, w);
        }
        w.visible = true;
        w.scale.setScalar(z.radius * WS); w.position.set(z.x * WS, 0.07, z.y * WS);
        const wm = w.material as THREE.ShaderMaterial;
        wm.uniforms.time.value = this.time;
        wm.uniforms.progress.value = Math.min(1, (m.time - z.born) / Math.max(0.01, z.until - z.born));
        continue;
      }
      let mesh = this.zoneViews.get(z);
      if (!z.active) { if (mesh) { mesh.visible = false; this.zonePool.push(mesh); this.zoneViews.delete(z); } continue; }
      if (!mesh) { mesh = this.acquireZone(z); this.zoneViews.set(z, mesh); }
      const mat = mesh.material as THREE.ShaderMaterial;
      mat.uniforms.time.value = this.time * (z.kind === 'black_hole' || z.kind === 'magnet_field' ? -2 : 1);
      const life = (z.until - m.time) / Math.max(0.01, z.until - z.born);
      mat.uniforms.intensity.value = Math.min(1, life * 4) * (z.kind === 'eruption' && z.delay > 0 ? 0.5 + 0.5 * Math.sin(this.time * 30) : 1);
      if (z.kind === 'storm' && Math.random() < 0.25) this.particles.emit((z.x + (Math.random() - 0.5) * z.radius * 1.6) * WS, 2.5, (z.y + (Math.random() - 0.5) * z.radius * 1.6) * WS, 0, -9, 0, '#fff59d', 0.3, 0.3, 0, 0);
      if ((z.kind === 'fire' || z.kind === 'eruption') && Math.random() < 0.5 * this.q.particleMul) this.particles.emit((z.x + (Math.random() - 0.5) * z.radius) * WS, 0.1, (z.y + (Math.random() - 0.5) * z.radius) * WS, 0, 2, 0, Math.random() < 0.5 ? '#ff6b35' : '#ffd166', 0.25, 0.5, 0.5);
      if ((z.kind === 'sanctuary' || z.kind === 'moon_well') && Math.random() < 0.35) this.particles.emit((z.x + (Math.random() - 0.5) * z.radius) * WS, 0.1, (z.y + (Math.random() - 0.5) * z.radius) * WS, 0, 1.8, 0, z.kind === 'sanctuary' ? '#ffe66d' : '#e0aaff', 0.2, 0.8, 0);
      if (z.kind === 'smoke' && Math.random() < 0.6 * this.q.particleMul) this.particles.emit((z.x + (Math.random() - 0.5) * z.radius * 1.4) * WS, 0.2 + Math.random() * 0.8, (z.y + (Math.random() - 0.5) * z.radius * 1.4) * WS, 0, 0.3, 0, Math.random() < 0.5 ? '#adb5bd' : '#6c757d', 0.6, 1.1, 0);
      if (z.kind === 'vines' && Math.random() < 0.3) this.particles.emit((z.x + (Math.random() - 0.5) * z.radius) * WS, 0.1, (z.y + (Math.random() - 0.5) * z.radius) * WS, 0, 1.2, 0, '#52b788', 0.22, 0.6, 0);
      if (z.kind === 'eclipse' && Math.random() < 0.4) this.particles.emit((z.x + (Math.random() - 0.5) * z.radius) * WS, 0.1, (z.y + (Math.random() - 0.5) * z.radius) * WS, 0, 1, 0, '#3c096c', 0.3, 0.8, 0);
      if (z.kind === 'heal' && Math.random() < 0.3) this.particles.emit((z.x + (Math.random() - 0.5) * z.radius) * WS, 0.1, (z.y + (Math.random() - 0.5) * z.radius) * WS, 0, 1.4, 0, '#5cff9d', 0.2, 0.7, 0);
    }

    this.syncWalls(m);
    this.syncHazards(m);
    this.syncPickups(m);
    for (let i = this.warnBeams.length - 1; i >= 0; i--) {
      const b = this.warnBeams[i];
      b.t += dt;
      const k = b.t / b.dur;
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = (0.25 + 0.35 * k) * (0.7 + 0.3 * Math.sin(this.time * 24));
      b.mesh.scale.z = 0.3 + 0.7 * Math.min(1, k * 1.5);
      if (k >= 1) { this.matchRoot.remove(b.mesh); b.mesh.geometry.dispose(); (b.mesh.material as THREE.Material).dispose(); this.warnBeams.splice(i, 1); }
    }
    for (let i = this.beams.length - 1; i >= 0; i--) {
      const b = this.beams[i];
      b.t -= dt;
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, b.t / 0.45);
      b.mesh.scale.y = b.mesh.scale.z = 1 + (0.45 - b.t) * 2;
      if (b.t <= 0) { this.matchRoot.remove(b.mesh); b.mesh.geometry.dispose(); (b.mesh.material as THREE.Material).dispose(); this.beams.splice(i, 1); }
    }

    // bushes: transparent when the viewer's team stands inside
    for (const b of this.bushViews) {
      let inside = false;
      for (const h of m.heroes) if (h.alive && h.team === this.viewerTeam && h.x >= b.rect.x && h.x <= b.rect.x + b.rect.w && h.y >= b.rect.y && h.y <= b.rect.y + b.rect.h) inside = true;
      const mat = b.mesh.material as THREE.MeshStandardMaterial;
      mat.opacity += ((inside ? 0.45 : 1) - mat.opacity) * 0.2;
    }

    // portals pulse when a carrier is close
    for (let i = 0; i < this.portalViews.length; i++) {
      const g = this.portalViews[i];
      for (const c of g.children) if (c.userData.spin) { c.rotation.y = this.time * 1.5; c.position.y = 2.55 + Math.sin(this.time * 3 + c.position.z) * 0.08; }
    }

    // fx
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const s = this.shockwaves[i];
      s.t += dt;
      const k = s.t / s.dur;
      if (k >= 1) { this.matchRoot.remove(s.mesh); this.releaseTree(s.mesh); this.shockwaves.splice(i, 1); continue; }
      s.mesh.scale.setScalar(s.r0 + (s.r1 - s.r0) * (1 - Math.pow(1 - k, 3)));
      (s.mesh.material as THREE.MeshBasicMaterial).opacity = 1 - k;
    }
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.t -= dt;
      (b.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, b.t / 0.18);
      if (b.t <= 0) { this.matchRoot.remove(b.line); b.line.geometry.dispose(); (b.line.material as THREE.Material).dispose(); this.bolts.splice(i, 1); }
    }
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.t += dt;
      const k = f.t / f.dur;
      if (k >= 1) { this.matchRoot.remove(f.mesh); f.mat.dispose(); if (f.mesh instanceof THREE.Mesh) f.mesh.geometry.dispose(); this.fx.splice(i, 1); continue; }
      const e = 1 - Math.pow(1 - k, 3);
      f.mesh.scale.setScalar(f.s0 + (f.s1 - f.s0) * e);
      if (f.spin) f.mesh.rotation.z += f.spin * dt;
      const op = (k < 0.25 ? 1 : 1 - (k - 0.25) / 0.75) * (f.a ?? 1);
      if (f.mat instanceof THREE.ShaderMaterial) { f.mat.uniforms.prog.value = k; f.mat.uniforms.opacity.value = op; }
      else f.mat.opacity = op;
    }
    for (const f of this.flashLights) { f.t += dt; const k = Math.min(1, f.t / f.dur); f.l.intensity = f.i0 * (1 - k) * (1 - k); }
    if (this.grassMat) this.grassMat.uniforms.time.value = this.time;
    if (this.tide) this.tide.value = this.time;
    this.particles.update(dt);
    this.updateCamera(dt);
  }

  private updateHero(v: HeroView, m: Match, dt: number) {
    const h = v.hero;
    const visible = h.alive && m.isVisibleTo(h, this.viewerTeam);
    if (!h.alive && v.wasAlive) {
      this.particles.burst(h.x * WS, 0.6, h.y * WS, 40, h.def.palette.primary, 4, 0.35, 0.9, 3, -8);
      this.particles.burst(h.x * WS, 0.6, h.y * WS, 20, '#ffffff', 3, 0.25, 0.6, 2, -6);
      this.addShockwave(h.x, h.y, 0.3, 1.6, h.team === 0 ? TEAM_COLORS[0] : TEAM_COLORS[1], 0.5);
    }
    if (h.alive && !v.wasAlive) {
      v.px = h.x; v.py = h.y;
      this.particles.burst(h.x * WS, 0.3, h.y * WS, 30, TEAM_COLORS[h.team], 3, 0.3, 0.8, 4, -4);
    }
    v.wasAlive = h.alive;
    v.group.visible = visible || (h.alive && h.team === this.viewerTeam);
    if (v.pet) v.pet.visible = v.group.visible;
    if (!v.group.visible) { v.airborne = false; v.landing = 0; return; }
    const ox = v.px, oy = v.py;
    if (this.interpolate) {
      // offline: exact interpolation between the last two simulation steps (no stutter at 90/120 Hz)
      [v.px, v.py] = this.lerpPos(h.px0, h.x, h.py0, h.y, 120);
    } else {
      // online: smooth toward the latest (predicted / dead-reckoned) state
      const k = Math.min(1, dt * 22);
      v.px += (h.x - v.px) * k; v.py += (h.y - v.py) * k;
    }
    if (Math.abs(h.x - v.px) > 120 || Math.abs(h.y - v.py) > 120) { v.px = h.x; v.py = h.y; } // teleports
    const stepLen = Math.hypot(v.px - ox, v.py - oy);
    if (this.tide && stepLen < 60 && !h.leap && !v.airborne &&
        Math.floor(v.walk / Math.PI) !== Math.floor((v.walk + stepLen * 0.03) / Math.PI)) {
      this.addShockwave(v.px, v.py, 0.09, 0.42, '#6fe9eb', 0.32);
    }
    if (stepLen < 60) v.walk += stepLen * 0.03; // legs follow what you actually see moving (no skating, no running in place)
    let y = 0;
    if (h.leap) { const t = Math.min(1, h.leap.t / h.leap.dur); y = Math.sin(t * Math.PI) * 1.6; }
    if (v.airborne && !h.leap) {
      v.landing = 0.24;
      this.addShockwave(v.px, v.py, 0.15, 1.25, h.def.palette.accent, 0.28);
      this.particles.burst(v.px * WS, 0.08, v.py * WS, 16, '#c6fff7', 2.5, 0.16, 0.4, 1.9, -7);
    }
    v.airborne = !!h.leap;
    v.landing = Math.max(0, v.landing - dt);
    const brake = Math.sin(Math.PI * (v.landing / 0.24) ** 2);
    v.group.position.set(v.px * WS, y, v.py * WS);
    v.shadow.position.y = 0.02 - y;
    v.ring.position.y = 0.03 - y;
    const inner = v.group.children[0];
    // facing (smooth)
    const target = -h.facing;
    let diff = target - inner.rotation.y;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    inner.rotation.y += diff * Math.min(1, dt * 16);
    // squash & stretch animation
    const moving = Math.hypot(h.vx, h.vy) > 30 && stepLen > 0.05;
    const u = v.u;
    u.uMove.value += ((moving ? 1 : 0) - u.uMove.value) * Math.min(1, dt * 10);
    const mv = u.uMove.value;
    const bob = (1 - mv) * Math.sin(this.time * 2.5 + h.id) * 0.02; // walking bounce is now in the skeleton shader
    // run intensity from the displayed speed (0 walk .. 1 sprint)
    const spd = dt > 0 ? stepLen / dt : 0;
    u.uRun.value += (Math.min(1, Math.max(0, (spd - 220) / 260)) - u.uRun.value) * Math.min(1, dt * 6);
    u.uHit.value = h.anim.hitT > 0 ? Math.sin(Math.min(1, h.anim.hitT / 0.18) * Math.PI) : Math.max(0, u.uHit.value - dt * 8);
    const atk = h.anim.attackT > 0 ? Math.sin((h.anim.attackT / 0.25) * Math.PI) * 0.12 : 0;
    const cast = h.anim.castT > 0 ? Math.sin((h.anim.castT / 0.35) * Math.PI) * 0.18 : 0;
    inner.position.y = v.glb ? 0 : bob * v.scale * 4;
    // RIFTBORN avatar: giant form
    v.avatarK += ((h.avatarUntil > m.time ? 1.4 : 1) - v.avatarK) * Math.min(1, dt * 6);
    const S0 = v.scale * v.avatarK;
    inner.scale.set(S0 * (1 + atk * 0.25 + cast * 0.2), S0 * (1 - atk * 0.15 + cast * 0.4), S0 * (1 + atk * 0.25 + cast * 0.2));
    inner.scale.y *= 1 + y * 0.055 - brake * 0.15;
    inner.scale.x *= 1 + brake * 0.08;
    inner.scale.z *= 1 + brake * 0.08;
    v.lean += ((moving ? -0.05 : 0) - v.lean) * Math.min(1, dt * 8);
    inner.rotation.z = v.lean; // slight whole-body lean; torso/head lean is in the shader
    // limb animation (vertex shader) + hit flash
    u.uWalk.value = v.walk * 0.9;
    u.uAtk.value = h.anim.attackT > 0 ? Math.sin((h.anim.attackT / 0.25) * Math.PI) : 0;
    u.uCast.value = h.anim.castT > 0 ? Math.sin((h.anim.castT / 0.35) * Math.PI) : 0;
    u.uTime.value = this.time + h.id;
    u.uFlash.value = h.anim.hitT > 0 ? 0.55 : 0;
    // dance emotes: blend in while idle, cancelled by moving / attacking
    const dancing = h.anim.emote.startsWith('dance:') && h.anim.emoteT > 0 && !moving && h.anim.attackT <= 0 && h.alive;
    if (!dancing && h.anim.emote.startsWith('dance:') && (moving || h.anim.attackT > 0)) h.anim.emoteT = 0;
    if (dancing) u.uStyle.value = DANCE_STYLES[h.anim.emote.slice(6)] ?? 0;
    u.uDance.value += ((dancing ? 1 : 0) - u.uDance.value) * Math.min(1, dt * 8);
    // ghosting (phase / invisible / bush for allies)
    const ghost = h.phaseUntil > m.time || h.invisUntil > m.time || (h.inBush && h.revealedUntil <= m.time);
    const op = ghost ? 0.45 : 1;
    if (v.fallback) {
      const { body, outline } = v.fallback;
      body.material.opacity = op; outline.material.uniforms.opacity.value = op;
      outline.visible = body.material.depthWrite = op >= 1;
    }
    if (v.glb) {
      v.glb.setOpacity(op);
      v.glb.setFlash(u.uFlash.value);
      v.glb.update(dt, glbState(u, y / 1.6, brake));
    }
    v.shield.visible = h.shield > 0 && h.shieldUntil > m.time;
    if (v.shield.visible) v.shield.scale.setScalar(1 + Math.sin(this.time * 6) * 0.04);
    v.stun.visible = h.stunUntil > m.time;
    if (v.stun.visible) v.stun.rotation.y += dt * 6;
    v.shadow.scale.setScalar(h.radius * WS * 3 * (1 - y * 0.25));
    (v.ring.material as THREE.MeshBasicMaterial).opacity = h.id === this.focusId ? 0.95 : 0.75;
    // dash trail / speed buff sparkles
    if ((h.dash || h.speedBuffUntil > m.time || h.carrying) && Math.random() < 0.6 * this.q.particleMul) {
      this.particles.emit(v.px * WS, 0.3 + Math.random() * 0.4, v.py * WS, 0, 0.3, 0, h.carrying ? '#c77dff' : h.def.palette.accent, 0.22, 0.45, 0, 0);
    }
    if (h.powerUntil > m.time && Math.random() < 0.35) this.particles.emit(v.px * WS, 0.2 + Math.random() * 0.8, v.py * WS, 0, 1, 0, '#ff4d6d', 0.16, 0.5, 0);
    if (h.blazeUntil > m.time && Math.random() < 0.6) this.particles.emit(v.px * WS, 0.15, v.py * WS, 0, 1.6, 0, Math.random() < 0.5 ? '#ff6b35' : '#ffd166', 0.26, 0.5, 0.5);
    if (h.overdriveUntil > m.time && Math.random() < 0.3) this.particles.emit(v.px * WS, 0.1, v.py * WS, 0, 1.6, 0, '#ff70a6', 0.18, 0.6, 0);
    // status visuals
    const u2 = v.u;
    const stopped = h.stunUntil > m.time + 0.9; // time stop / long freeze
    u2.uTintK.value = h.silenceUntil > m.time ? 0.25 : stopped ? 0.35 : h.avatarUntil > m.time ? 0.12 : 0;
    u2.uTint.value.set(h.silenceUntil > m.time ? '#3c096c' : stopped ? '#4cc9f0' : '#c77dff');
    if (h.silenceUntil > m.time && Math.random() < 0.3) this.particles.emit(v.px * WS + (Math.random() - 0.5) * 0.6, 1.6, v.py * WS + (Math.random() - 0.5) * 0.6, 0, 0.5, 0, '#7b2cbf', 0.2, 0.6, 0);
    if (h.avatarUntil > m.time && Math.random() < 0.7 * this.q.particleMul) this.particles.emit(v.px * WS + (Math.random() - 0.5), 0.2 + Math.random() * 2, v.py * WS + (Math.random() - 0.5), 0, 1.2, 0, Math.random() < 0.5 ? '#9b5de5' : '#00f5d4', 0.22, 0.6, 0);
    if (h.dmgReductionUntil > m.time && Math.random() < 0.25) this.particles.emit(v.px * WS, 0.3 + Math.random(), v.py * WS, 0, 0.4, 0, '#e9c46a', 0.18, 0.5, 0);
    if (v.mythic) {
      const hue = (this.time * 0.15 + h.id * 0.1) % 1;
      for (const c of v.group.children) if (c.userData.mythicAura) { ((c as THREE.Mesh).material as THREE.MeshBasicMaterial).color.setHSL(hue, 0.9, 0.6); c.rotation.z = this.time * (c === v.group.children[v.group.children.length - 1] ? -0.8 : 0.6); }
      if (Math.random() < 0.18 * this.q.particleMul) { const a = Math.random() * 6.28, rr = h.radius * WS * 1.6; this.particles.emit(v.px * WS + Math.cos(a) * rr, 0.1, v.py * WS + Math.sin(a) * rr, 0, 1.5, 0, this.tmpColor.setHSL(hue, 0.9, 0.65).getStyle(), 0.14, 0.8, 0); }
    }
    // equipped trail (cosmetic)
    if (h.trail && moving && Math.random() < 0.7 * this.q.particleMul) {
      const fx = getCosmetic(h.trail);
      const col = fx?.visual.color ?? '#ffffff';
      const c = col === 'rainbow' ? this.tmpColor.setHSL((this.time * 0.5) % 1, 0.9, 0.6).getStyle()
        : col === 'galaxy' ? (Math.random() < 0.5 ? '#7209b7' : Math.random() < 0.5 ? '#ffffff' : '#4cc9f0')
        : col === 'fifi' ? ['#ff4ecd', '#ffd60a', '#00f5d4'][Math.floor(Math.random() * 3)]
        : col === 'stardust' ? (Math.random() < 0.6 ? '#ffffff' : Math.random() < 0.5 ? '#ffd166' : '#a2d2ff')
        : col === 'confetti' ? ['#ff4ecd', '#ffd60a', '#00f5d4', '#4cc9f0', '#ffffff'][Math.floor(Math.random() * 5)] : col;
      this.particles.emit(v.px * WS + (Math.random() - 0.5) * 0.3, 0.12 + Math.random() * 0.25, v.py * WS + (Math.random() - 0.5) * 0.3, 0, 0.35, 0, c, 0.2, 0.55, 0);
    }
    // companion
    if (h.pet !== v.petKey) {
      if (v.pet) { this.matchRoot.remove(v.pet); this.releaseTree(v.pet); }
      v.pet = null; v.petKey = h.pet;
      const pc = h.pet ? getCosmetic(h.pet) : undefined;
      if (pc) { v.pet = buildPet(pc.visual.model, pc.visual.color, pc.visual.accent); v.pet.scale.setScalar(h.radius * WS * 0.9); this.matchRoot.add(v.pet); }
    }
    if (v.pet) {
      v.pet.visible = v.group.visible;
      const side = h.facing + Math.PI * 0.75;
      const tx = h.x + Math.cos(side) * h.radius * 2.2, ty = h.y + Math.sin(side) * h.radius * 2.2;
      const kk = Math.min(1, dt * 5);
      v.petX += (tx - v.petX) * kk; v.petY += (ty - v.petY) * kk;
      if (Math.abs(v.petX - h.x) > 300 || Math.abs(v.petY - h.y) > 300) { v.petX = tx; v.petY = ty; }
      v.pet.position.set(v.petX * WS, h.radius * WS * 3.2 + Math.sin(this.time * 3 + h.id) * 0.1 + y, v.petY * WS);
      v.pet.rotation.y = -h.facing;
      animatePet(v.pet, this.time + h.id);
    }
    // RIFT KING crown
    if (h.king && !v.crown) {
      const crown = new THREE.Group();
      const gold = toon('#ffd60a', { emissive: '#ffb703', emissiveIntensity: 0.6 });
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.22, 18, 1, true), gold); band.userData.ownMat = true;
      crown.add(band);
      for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; const sp = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.3, 6), gold); sp.position.set(Math.cos(a) * 0.42, 0.25, Math.sin(a) * 0.42); crown.add(sp); }
      crown.position.y = h.radius * WS * 5.6;
      v.group.add(crown);
      v.crown = crown;
    }
    if (v.crown) {
      v.crown.visible = h.king;
      v.crown.rotation.y += dt * 1.5;
      v.crown.position.y = h.radius * WS * 5.6 * v.avatarK + Math.sin(this.time * 4) * 0.08;
      if (h.king && Math.random() < 0.4) this.particles.emit(v.px * WS, h.radius * WS * 5.6, v.py * WS, (Math.random() - 0.5), 0.5, (Math.random() - 0.5), '#ffd60a', 0.16, 0.6, 0);
    }
  }

  private updateRift(v: RiftView, m: Match, dt: number, mutColor: string) {
    const r = v.rift;
    if (this.interpolate) [v.px, v.py] = this.lerpPos(r.px0, r.x, r.py0, r.y, 150);
    else { const k = Math.min(1, dt * 20); v.px += (r.x - v.px) * k; v.py += (r.y - v.py) * k; }
    if (Math.abs(r.x - v.px) > 150 || Math.abs(r.y - v.py) > 150) { v.px = r.x; v.py = r.y; }
    const carrier = r.carrier >= 0 ? m.heroById(r.carrier) : null;
    // the Rift is ALWAYS visible (it is the focus of the game), even when its carrier hides in a bush
    v.group.visible = true; v.shadow.visible = true;
    const bob = Math.sin(this.time * 3 + r.id) * 0.08;
    let y = carrier ? (carrier.radius * WS) * 5.0 : 0.55 + bob;
    let x = v.px * WS, z = v.py * WS;
    if (carrier) { x = (this.heroViews.get(carrier.id)?.px ?? carrier.x) * WS; z = (this.heroViews.get(carrier.id)?.py ?? carrier.y) * WS; }
    if (r.state === 'PORTAL') y = 0.6 + Math.sin(this.time * 12) * 0.05;
    v.group.position.set(x, y, z);
    v.shadow.position.set(x, 0.03, z);
    if (v.beam) {
      v.beam.position.set(x, y + 2.25, z);
      (v.beam.material as THREE.MeshBasicMaterial).opacity = r.state === 'PORTAL' ? 0 : 0.22 + Math.sin(this.time * 4) * 0.06;
    }
    (v.xray.material as THREE.SpriteMaterial).opacity = 0.23 + Math.sin(this.time * 5) * 0.08;
    const isMut = r.state === 'MUTATING' || r.state === 'CLONING';
    const frozen = !!r.frozenUntil && r.frozenUntil > m.time;
    const base = frozen ? '#caf0f8' : r.charged ? '#ffd23f' : r.clone ? '#00f5d4' : m.mutation !== 'NORMAL' ? mutColor : '#b388ff';
    if (frozen && Math.random() < 0.4) this.particles.emit(x + (Math.random() - 0.5), y, z + (Math.random() - 0.5), 0, 0.2, 0, '#ffffff', 0.15, 0.5, 0);
    const mat = v.core.material as THREE.ShaderMaterial;
    mat.uniforms.time.value = this.time * (r.state === 'FRENZY' ? 2.5 : 1);
    (mat.uniforms.c1.value as THREE.Color).lerp(this.tmpColor.set(isMut ? (Math.sin(this.time * 25) > 0 ? '#ffffff' : '#ff3df5') : base), 0.15);
    (mat.uniforms.c2.value as THREE.Color).lerp(this.tmpColor.set(isMut ? '#ff3df5' : r.clone ? '#006d77' : '#3c096c'), 0.15);
    mat.uniforms.mood.value = r.mood;
    const pulse = isMut ? 1 + Math.sin(this.time * 30) * 0.12 + 0.15 : r.state === 'PORTAL' ? Math.max(0.2, 1 - r.stateTime) : 1;
    v.core.scale.setScalar(pulse);
    v.group.children[1].scale.setScalar(pulse);
    // GIANT mutation
    const big = r.radius / v.baseR;
    v.group.scale.setScalar(v.group.scale.x + (big - v.group.scale.x) * Math.min(1, dt * 4));
    // eyes look at the nearest player; squint when angry, wide when scared
    v.eyes.rotation.y = -r.look;
    v.eyes.scale.set(1, r.mood > 0.3 ? 0.6 : r.mood < -0.3 ? 1.25 : 1, 1);
    const blink = (Math.floor(this.time * 10 + r.id * 7) % 37) === 0;
    if (blink) v.eyes.scale.y = 0.1;
    v.rings[0].rotation.set(this.time * 1.7, this.time * 0.6, 0);
    v.rings[1].rotation.set(-this.time * 1.1, 0, this.time * 1.3);
    for (const ring of v.rings) (ring.material as THREE.MeshBasicMaterial).color.set(base);
    (v.aura.material as THREE.SpriteMaterial).color.set(base);
    (v.xray.material as THREE.SpriteMaterial).color.set(base);
    if (v.beam) (v.beam.material as THREE.MeshBasicMaterial).color.set(base);
    v.aura.scale.setScalar(r.radius * WS * 1.25 * (7 + Math.sin(this.time * 4) * 0.8) * (isMut ? 1.6 : 1));
    if (v.light) { v.light.color.set(base); v.light.intensity = 2.2 + Math.sin(this.time * 5) * 0.55 + (isMut ? 3 : 0); }
    // trail & orbiting sparks
    const pm = this.q.particleMul;
    const speed = Math.hypot(r.vx, r.vy);
    if (Math.random() < (0.5 + Math.min(1, speed / 300)) * pm) this.particles.emit(x + (Math.random() - 0.5) * 0.2, y + (Math.random() - 0.5) * 0.2, z + (Math.random() - 0.5) * 0.2, -r.vx * WS * 0.2, 0.2, -r.vy * WS * 0.2, base, r.clone ? 0.2 : 0.32, 0.55, 0, 2);
    if (Math.random() < 0.4 * pm) {
      const a = Math.random() * Math.PI * 2;
      this.particles.emit(x + Math.cos(a) * 0.45, y, z + Math.sin(a) * 0.45, -Math.sin(a) * 1.2, 0.6, Math.cos(a) * 1.2, '#ffffff', 0.12, 0.5, 0, 1);
    }
    if (m.mutation === 'ELECTRIC' && !r.clone && Math.random() < 0.3) this.particles.emit(x + (Math.random() - 0.5), y, z + (Math.random() - 0.5), 0, 0, 0, '#ffe600', 0.25, 0.15, 0, 0);
  }
  private tmpColor = new THREE.Color();

  private updateCamera(dt: number, snap = false) {
    const m = this.match;
    if (!m) return;
    const f = m.heroById(this.focusId);
    let tx = m.arena.center.x, ty = m.arena.center.y;
    if (f) {
      const v = this.heroViews.get(f.id);
      tx = v ? v.px : f.x; ty = v ? v.py : f.y;
      // look slightly ahead toward the action (the Rift)
      const r = m.mainRift();
      if (r) {
        const dx = r.x - tx, dy = r.y - ty;
        const look = Math.min(0.12, 168 / Math.max(1, Math.hypot(dx, dy)));
        tx += dx * look; ty += dy * look;
      }
    } else {
      const r = m.mainRift();
      if (r) { tx = r.x; ty = r.y; }
    }
    // Leave room for the character and the aim offset at the field edges.
    tx = THREE.MathUtils.clamp(tx, 405, m.arena.w - 405);
    ty = THREE.MathUtils.clamp(ty, 205, m.arena.h - 240);
    const lag = Math.hypot(tx * WS - this.camTarget.x, ty * WS - this.camTarget.z);
    const k = snap || lag > 8 ? 1 : 1 - Math.exp(-dt * (lag > 2.2 ? 14 : 7));
    this.aimLook.lerp(this.aimLookTarget, Math.min(1, dt * 5));
    this.kick.multiplyScalar(Math.max(0, 1 - dt * 14));
    this.camTarget.x += (tx * WS + this.aimLook.x + this.kick.x - this.camTarget.x) * k;
    this.camTarget.z += (ty * WS + this.aimLook.y + this.kick.y - this.camTarget.z) * k;
    if (this.reticle.visible && this.reticleTarget) {
      const v = this.heroViews.get(this.reticleTarget.id);
      this.reticle.position.set((v ? v.px : this.reticleTarget.x) * WS, 0.07, (v ? v.py : this.reticleTarget.y) * WS);
      this.reticle.rotation.y = this.time * 2.2;
      const pulse = 1 + Math.sin(this.time * 10) * 0.06;
      this.reticle.children[0].scale.setScalar(pulse);
    }
    const sx = this.shake > 0 ? (Math.random() - 0.5) * this.shake : 0, sz = this.shake > 0 ? (Math.random() - 0.5) * this.shake : 0;
    this.shake = Math.max(0, this.shake - dt * 1.8);
    this.camera.position.set(this.camTarget.x + sx, 9.6, this.camTarget.z + 9.4 + sz);
    this.camera.lookAt(this.camTarget.x + sx, 0, this.camTarget.z + 1.1 + sz);
    if (this.q.shadows) {
      this.sun.position.set(this.camTarget.x - 6, 14, this.camTarget.z + 8);
      this.sun.target.position.set(this.camTarget.x, 0, this.camTarget.z);
    }
  }

  addShake(a: number) { this.shake = Math.min(0.5, this.shake + a); }

  addShockwave(x: number, y: number, r0: number, r1: number, color: string, dur = 0.45) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial({ map: ringTexture(), color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x * WS, 0.06, y * WS);
    mesh.userData.ownMat = true;
    mesh.scale.setScalar(r0);
    this.matchRoot.add(mesh);
    this.shockwaves.push({ mesh, t: 0, dur, r0, r1 });
  }

  /** Melee swing: a crescent that sweeps exactly over the hit cone (arc + reach). */
  private slashDir = 1;
  addSlash(x: number, y: number, angle: number, range: number, color: string, arcDeg = 100) {
    const arc = (Math.min(200, arcDeg) * Math.PI) / 180;
    this.slashDir = -this.slashDir; // alternate swings left/right
    const mat = new THREE.ShaderMaterial({ uniforms: { color: { value: new THREE.Color(color) }, prog: { value: 0 }, opacity: { value: 1 }, uHalf: { value: arc / 2 }, dir: { value: this.slashDir } }, vertexShader: SLASH_VS, fragmentShader: SLASH_FS, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const r = Math.max(0.5, (range + 25) * WS);
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.25, 1, 36, 2, -arc / 2, arc), mat);
    mesh.rotation.x = -Math.PI / 2; mesh.rotation.z = -angle;
    mesh.position.set(x * WS, 0.5, y * WS);
    this.matchRoot.add(mesh);
    this.fx.push({ mesh, mat, t: 0, dur: 0.2, s0: r * 0.92, s1: r, spin: 0 });
  }

  /** Scorch / impact mark on the ground, fades out. */
  addDecal(x: number, y: number, radius: number, color = '#000000', opacity = 0.42, dur = 1.6) {
    const mat = new THREE.MeshBasicMaterial({ map: radialTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)'), color, transparent: true, opacity, depthWrite: false });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    mesh.rotation.x = -Math.PI / 2; mesh.rotation.z = Math.random() * 6.28;
    mesh.position.set(x * WS, 0.012 + Math.random() * 0.004, y * WS);
    this.matchRoot.add(mesh);
    const r = Math.max(0.25, radius * WS);
    this.fx.push({ mesh, mat, t: 0, dur, s0: r * 0.85, s1: r, spin: 0, a: opacity });
  }

  /** Impact star (billboard). */
  addFlash(x: number, y: number, h: number, color: string, size: number, dur = 0.14) {
    const mat = new THREE.SpriteMaterial({ map: starTex(), color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, rotation: Math.random() * Math.PI });
    const sp = new THREE.Sprite(mat);
    sp.position.set(x * WS, h, y * WS);
    this.matchRoot.add(sp);
    this.fx.push({ mesh: sp, mat, t: 0, dur, s0: size * 0.5, s1: size, spin: 0 });
  }

  /** Muzzle streak in the shot direction. */
  addMuzzle(x: number, y: number, angle: number, color: string) {
    const mat = new THREE.MeshBasicMaterial({ map: streakTex(), color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const g = new THREE.PlaneGeometry(1, 0.3); g.translate(0.5, 0, 0);
    const mesh = new THREE.Mesh(g, mat);
    mesh.rotation.x = -Math.PI / 2; mesh.rotation.z = -angle;
    mesh.position.set(x * WS, 0.6, y * WS);
    this.matchRoot.add(mesh);
    this.fx.push({ mesh, mat, t: 0, dur: 0.09, s0: 0.5, s1: 0.9, spin: 0 });
  }

  private addBolt(points: number[], color: string) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i < points.length - 2; i += 2) {
      const ax = points[i] * WS, az = points[i + 1] * WS, bx = points[i + 2] * WS, bz = points[i + 3] * WS;
      for (let s = 0; s <= 6; s++) {
        const t = s / 6, j = s === 0 || s === 6 ? 0 : 0.15;
        pts.push(new THREE.Vector3(ax + (bx - ax) * t + (Math.random() - 0.5) * j, 0.6 + (Math.random() - 0.5) * j, az + (bz - az) * t + (Math.random() - 0.5) * j));
      }
    }
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color, transparent: true, linewidth: 2 }));
    this.matchRoot.add(line);
    this.bolts.push({ line, t: 0.18 });
  }

  /** Visual reaction to simulation events. Returns nothing; audio/HUD handled by GameView. */
  onEvent(e: MatchEvent) {
    const m = this.match;
    if (!m) return;
    const P = this.particles;
    switch (e.t) {
      case 'hit': {
        const t = m.heroById(e.target);
        const src = m.heroById(e.source);
        const big = !!e.crit || !!e.tag;
        P.burst(e.x * WS, 0.6, e.y * WS, big ? 12 : 7, t ? (t.team === 0 ? '#9fd3ff' : '#ffb3bd') : '#fff', big ? 3.5 : 2.5, 0.18, 0.35, 1.5, -6);
        // directional sparks away from the attacker + impact star
        if (src && this.q.particleMul > 0.4) {
          const a = Math.atan2(e.y - src.y, e.x - src.x);
          for (let i = 0; i < (big ? 7 : 4); i++) { const b = a + (Math.random() - 0.5) * 1.2, sp = 3 + Math.random() * 3; P.emit(e.x * WS, 0.65, e.y * WS, Math.cos(b) * sp, 1 + Math.random() * 2, Math.sin(b) * sp, big ? '#ffe14d' : '#ffffff', 0.12, 0.22, -6); }
        }
        this.addFlash(e.x, e.y, 0.7, big ? '#ffe14d' : (src?.def.palette.accent ?? '#ffffff'), big ? 1.5 : 0.95);
        if (e.target === this.focusId) this.addShake(0.06);
        else if (e.source === this.focusId && big) this.addShake(0.03);
        break;
      }
      case 'explosion':
        this.lightFlash(e.x, e.y, e.color, Math.min(14, 4 + e.radius / 25), 0.3 + Math.min(0.4, e.radius / 600));
        P.burst(e.x * WS, 0.3, e.y * WS, Math.min(60, 10 + e.radius / 6), e.color, Math.max(2, e.radius * WS * 4), 0.35, 0.6, 2.5, -6);
        this.addShockwave(e.x, e.y, 0.2, Math.max(0.5, e.radius * WS), e.color, 0.4);
        this.addDecal(e.x, e.y, Math.max(30, e.radius * 0.9), '#1a0f0a', e.radius > 60 ? 0.45 : 0.3, e.radius > 60 ? 2.2 : 1.1);
        if (e.radius > 60) this.addFlash(e.x, e.y, 0.5, e.color, Math.min(3, e.radius * WS * 2.2), 0.18);
        if (e.radius > 150) this.addShake(0.12);
        break;
      case 'chain': this.addBolt(e.points, '#9ff3ff'); break;
      case 'zap': this.addBolt([e.x, e.y, e.tx, e.ty], '#ffe600'); break;
      case 'melee': {
        const h = m.heroById(e.hero);
        if (!h) break;
        this.addSlash(h.x, h.y, e.angle, e.range, h.def.palette.accent, e.arc ?? h.def.attack.spreadDeg ?? 100);
        for (let i = 0; i < 10 * this.q.particleMul + 3; i++) {
          const a = e.angle + (Math.random() - 0.5) * 1.6, d = e.range * WS * (0.5 + Math.random() * 0.5);
          P.emit(h.x * WS + Math.cos(a) * d, 0.5, h.y * WS + Math.sin(a) * d, Math.cos(a), 0.5, Math.sin(a), '#ffffff', 0.25, 0.25, 0);
        }
        break;
      }
      case 'shot': {
        const h = m.heroById(e.hero);
        P.burst(e.x * WS, 0.55, e.y * WS, 4, '#ffffff', 1.5, 0.15, 0.2, 0.5, 0);
        if (h && !h.pve) { this.addMuzzle(e.x, e.y, e.angle, h.def.palette.accent); this.addFlash(e.x, e.y, 0.6, '#ffffff', 0.6, 0.08); }
        break;
      }
      case 'teleport':
        P.burst(e.fx * WS, 0.6, e.fy * WS, 24, '#9ff3ff', 3, 0.25, 0.5, 1, 0);
        P.burst(e.x * WS, 0.6, e.y * WS, 24, '#ffffff', 3, 0.25, 0.5, 1, 0);
        break;
      case 'capture': { const r = m.rifts.find((x) => x.id === e.rift); if (r) { P.burst(r.x * WS, 0.8, r.y * WS, 30, '#e0aaff', 3.5, 0.3, 0.6, 2, -3); this.addShockwave(r.x, r.y, 0.3, 1.5, '#e0aaff', 0.4); } break; }
      case 'throw': { const r = m.rifts.find((x) => x.id === e.rift); if (r) P.burst(r.x * WS, 0.7, r.y * WS, 16, '#ffffff', 2.5, 0.25, 0.4, 1, 0); break; }
      case 'goal': {
        const c = TEAM_COLORS[e.team];
        this.lightFlash(e.x, e.y, c, 22, 1.1, 1.8);
        for (let i = 0; i < 3; i++) this.addShockwave(e.x, e.y, 0.3, 3 + i * 1.5, i === 1 ? '#ffffff' : c, 0.6 + i * 0.25);
        P.burst(e.x * WS, 1, e.y * WS, 120, c, 7, 0.45, 1.4, 6, -7);
        P.burst(e.x * WS, 1, e.y * WS, 80, '#ffe14d', 6, 0.35, 1.4, 7, -8);
        this.addShake(0.4);
        this.screenFlash(c, 0.28);
        break;
      }
      case 'ability': {
        const h = m.heroById(e.hero);
        if (!h) break;
        P.burst(h.x * WS, 0.5, h.y * WS, e.ult ? 50 : 18, e.ult ? '#ffe14d' : h.def.palette.accent, e.ult ? 5 : 3, 0.3, 0.6, 2, -4);
        if (e.ult) { this.addShockwave(h.x, h.y, 0.3, 2.5, '#ffe14d', 0.5); this.addShake(0.15); this.lightFlash(h.x, h.y, h.def.palette.accent, 10, 0.5); if (h.id === this.focusId) this.screenFlash(h.def.palette.accent, 0.14); }
        break;
      }
      case 'wall': P.burst((e.x + e.w / 2) * WS, 0.2, (e.y + e.h / 2) * WS, 20, '#d9c7a5', 2.5, 0.3, 0.6, 2, -6); break;
      case 'mutation_warn': { const r = m.mainRift(); if (r) this.addShockwave(r.x, r.y, 0.5, 6, '#ff3df5', 1.2); break; }
      case 'mutation_start': {
        const r = m.mainRift();
        const c = getMutation(e.mutation).color;
        if (r) { this.addShockwave(r.x, r.y, 0.5, 10, c, 1); P.burst(r.x * WS, 0.8, r.y * WS, 140, c, 8, 0.45, 1.2, 4, -4); }
        this.addShake(0.3);
        this.screenFlash(c, 0.2);
        break;
      }
      case 'emote': {
        const h = m.heroById(e.hero);
        if (h && e.emote.startsWith('dance:')) { h.anim.emote = e.emote; h.anim.emoteT = 4.2; P.burst(h.x * WS, 1.6, h.y * WS, 18, '#ff6bd6', 2.2, 0.25, 0.7, 1.5, -2); }
        break;
      }
      case 'kill': break;
      case 'respawn': break;
      case 'roll': { const h = m.heroById(e.hero); if (h) P.burst(h.x * WS, 0.25, h.y * WS, 14, '#e2e8f0', 2, 0.28, 0.45, 0.6, -2); break; }
      case 'jump': P.burst(e.x * WS, 0.2, e.y * WS, 30, '#ff9f1c', 3.5, 0.3, 0.6, 4, -6); this.addShockwave(e.x, e.y, 0.3, 1.6, '#ff9f1c', 0.4); break;
      case 'crate_break': P.burst(e.x * WS, 0.4, e.y * WS, 30, '#c8915a', 4, 0.32, 0.8, 4, -9); this.addShake(0.08); break;
      case 'pickup': { const col = ({ speed: '#4cc9f0', shield: '#7fd8ff', power: '#ff4d6d', ult: '#ffd23f' } as Record<string, string>)[e.kind]; P.burst(e.x * WS, 0.6, e.y * WS, 28, col, 3, 0.3, 0.6, 3, -4); this.addShockwave(e.x, e.y, 0.2, 1.2, col, 0.35); break; }
      case 'rift_charged': { const r = m.rifts.find((x) => x.id === e.rift); if (r) { this.addShockwave(r.x, r.y, 0.3, 3.5, '#ffd23f', 0.7); P.burst(r.x * WS, 1.2, r.y * WS, 60, '#ffd23f', 4, 0.35, 0.9, 3, -3); } break; }
      case 'bounty': { const h = m.heroById(e.hero); if (h) P.burst(h.x * WS, 1.4, h.y * WS, 30, '#ffd23f', 2.5, 0.3, 0.8, 3, -2); break; }
      case 'gadget': { const h = m.heroById(e.hero); if (h) { P.burst(h.x * WS, 0.6, h.y * WS, 24, '#3ddc84', 3, 0.28, 0.6, 2, -3); this.addShockwave(h.x, h.y, 0.2, 1.4, '#3ddc84', 0.35); } break; }
      case 'beam_warn': {
        const len = Math.hypot(e.tx - e.x, e.ty - e.y) * WS;
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(len, 0.05, e.width * 2 * WS), new THREE.MeshBasicMaterial({ color: '#ff2e63', transparent: true, opacity: 0.3, depthWrite: false }));
        mesh.geometry.translate(len / 2, 0, 0);
        mesh.position.set(e.x * WS, 0.08, e.y * WS);
        mesh.rotation.y = -Math.atan2(e.ty - e.y, e.tx - e.x);
        this.matchRoot.add(mesh);
        this.warnBeams.push({ mesh, t: 0, dur: e.dur });
        break;
      }
      case 'time_stop':
        this.addShockwave(e.x, e.y, 0.5, e.radius * WS, '#4cc9f0', 0.7);
        this.addShockwave(e.x, e.y, 0.3, e.radius * WS * 0.6, '#ffffff', 0.5);
        P.burst(e.x * WS, 1, e.y * WS, 60, '#4cc9f0', 6, 0.3, 1, 1, 0);
        this.addShake(0.2);
        break;
      case 'revive':
      case 'avatar': {
        const hh = m.heroById(e.hero);
        if (hh) { this.addShockwave(hh.x, hh.y, 0.3, 3, e.t === 'revive' ? '#ffe66d' : '#9b5de5', 0.6); P.burst(hh.x * WS, 1, hh.y * WS, 50, e.t === 'revive' ? '#ffe66d' : '#00f5d4', 5, 0.3, 0.9, 3, -3); }
        break;
      }
      case 'king': {
        const hh = m.heroById(e.hero);
        if (hh) this.addShockwave(hh.x, hh.y, 0.3, 2.6, '#ffd60a', 0.5);
        break;
      }
      case 'boss_phase': this.addShake(0.5); break;
      case 'perfect':
        P.burst(e.x * WS, 0.8, e.y * WS, 30, '#00f5d4', 4, 0.22, 0.6, 2, -2);
        this.addShockwave(e.x, e.y, 0.2, 1.4, '#00f5d4', 0.35);
        break;
      case 'wall_slam':
        P.burst(e.x * WS, 0.6, e.y * WS, 36, '#ffd166', 5, 0.3, 0.6, 3, -8);
        this.addShockwave(e.x, e.y, 0.2, 1.8, '#ff6b35', 0.4);
        this.addShake(0.18);
        break;
      case 'laser': {
        const len = Math.hypot(e.tx - e.x, e.ty - e.y) * WS;
        const col = e.team === 0 ? '#9fd3ff' : '#ffb3bd';
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(len, 0.28, 0.28), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false }));
        mesh.position.set(((e.x + e.tx) / 2) * WS, 0.65, ((e.y + e.ty) / 2) * WS);
        mesh.rotation.y = -Math.atan2(e.ty - e.y, e.tx - e.x);
        this.matchRoot.add(mesh);
        this.beams.push({ mesh, t: 0.45 });
        for (let i = 0; i < 40 * this.q.particleMul; i++) { const k = Math.random(); P.emit((e.x + (e.tx - e.x) * k) * WS, 0.65, (e.y + (e.ty - e.y) * k) * WS, (Math.random() - 0.5), 1, (Math.random() - 0.5), '#ffffff', 0.25, 0.5, 0); }
        break;
      }
    }
  }

  // ------------------------------------------------------------------ aim indicator

  setAim(visible: boolean, hero?: Hero, o?: AimSpec) {
    this.aim.visible = visible && !!hero && !!o;
    this.reticle.visible = false; this.reticleTarget = null;
    this.aimLookTarget.set(0, 0);
    if (!this.aim.visible || !hero || !o) return;
    const x = hero.x * WS, z = hero.y * WS;
    const ang = Math.atan2(o.dy, o.dx);
    for (const mm of [...this.aimLines, ...this.aimEnds, this.aimCircle, this.aimSector, this.aimRange]) { mm.visible = false; (mm.material as THREE.MeshBasicMaterial).color.set(o.color); }
    // camera leans toward where you aim (see further in that direction)
    if (o.kind !== 'self') this.aimLookTarget.set(o.dx * Math.min(1.6, o.dist * WS * 0.22), o.dy * Math.min(1.6, o.dist * WS * 0.22));
    const line = (i: number, a: number, len: number, w: number, end: boolean, blocked: boolean) => {
      const l = this.aimLines[i];
      l.visible = true;
      l.scale.set(len, w, 1);
      l.position.set(x + Math.cos(a) * len / 2, 0.05, z + Math.sin(a) * len / 2);
      l.rotation.z = -a;
      if (end) {
        const e = this.aimEnds[i];
        e.visible = true; e.scale.setScalar(Math.max(0.1, w * 0.6));
        e.position.set(x + Math.cos(a) * len, 0.055, z + Math.sin(a) * len);
        (e.material as THREE.MeshBasicMaterial).color.set(blocked ? '#ff6b7a' : o.color);
      }
    };
    if (o.ring) { this.aimRange.visible = true; this.aimRange.position.set(x, 0.04, z); this.aimRange.scale.setScalar(o.ring * WS); }
    if (o.target && o.target.alive) {
      this.reticleTarget = o.target; this.reticle.visible = true;
      this.reticle.scale.setScalar(o.target.radius * WS * 1.5);
    }
    const width = Math.max(0.12, (o.width ?? 8) * 2 * WS);
    switch (o.kind) {
      case 'line': {
        const len = Math.min(o.dist, o.clip ?? o.dist) * WS;
        line(0, ang, len, width, true, (o.clip ?? Infinity) < o.dist - 1);
        break;
      }
      case 'fan': {
        const n = Math.max(1, Math.min(5, o.count ?? 3)), spread = ((o.arc ?? 20) * Math.PI) / 180;
        const clips = o.clips ?? [];
        for (let i = 0; i < n; i++) {
          const a = ang + (n === 1 ? 0 : -spread / 2 + (spread * i) / (n - 1));
          const d = Math.min(o.dist, clips[i] ?? o.dist);
          line(i, a, d * WS, width, true, d < o.dist - 1);
        }
        this.showSector(x, z, ang, o.arc ?? 20, o.dist * WS, 0.1);
        break;
      }
      case 'cone':
        this.showSector(x, z, ang, o.arc ?? 90, (o.dist + (o.width ?? 0)) * WS, 0.28);
        break;
      case 'point': {
        const len = o.dist * WS;
        line(0, ang, len, 0.08, false, false);
        this.aimCircle.visible = true;
        this.aimCircle.position.set(x + o.dx * len, 0.05, z + o.dy * len);
        this.aimCircle.scale.setScalar(Math.max(0.3, (o.radius ?? 100) * WS));
        break;
      }
      case 'self':
        this.aimCircle.visible = true;
        this.aimCircle.position.set(x, 0.05, z);
        this.aimCircle.scale.setScalar(Math.max(0.3, (o.radius ?? 100) * WS));
        break;
    }
  }

  private showSector(x: number, z: number, ang: number, arcDeg: number, r: number, opacity: number) {
    if (arcDeg !== this.aimSectorArc) {
      const arc = (arcDeg * Math.PI) / 180;
      this.aimSector.geometry.dispose();
      this.aimSector.geometry = new THREE.CircleGeometry(1, 40, -arc / 2, arc);
      this.aimSectorArc = arcDeg;
    }
    this.aimSector.visible = true;
    (this.aimSector.material as THREE.MeshBasicMaterial).opacity = opacity;
    this.aimSector.position.set(x, 0.045, z);
    this.aimSector.scale.setScalar(r);
    this.aimSector.rotation.z = -ang;
  }

  /** Small camera recoil opposite to the shot (local player). */
  addKick(dx: number, dy: number, k = 0.12) { this.kick.x -= dx * k; this.kick.y -= dy * k; }

  // ------------------------------------------------------------------ projection for DOM HUD

  toScreen(x: number, y: number, height: number, out: { x: number; y: number; visible: boolean }) {
    this.tmpV.set(x * WS, height, y * WS).project(this.camera);
    out.x = (this.tmpV.x * 0.5 + 0.5) * window.innerWidth;
    out.y = (-this.tmpV.y * 0.5 + 0.5) * window.innerHeight;
    out.visible = this.tmpV.z < 1;
    return out;
  }

  private ray = new THREE.Raycaster();
  private ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  /** Screen pixel -> simulation coordinates on the ground plane. */
  screenToGround(sx: number, sy: number): { x: number; y: number } | null {
    const ndc = new THREE.Vector2((sx / window.innerWidth) * 2 - 1, -(sy / window.innerHeight) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera);
    const p = new THREE.Vector3();
    if (!this.ray.ray.intersectPlane(this.ground, p)) return null;
    return { x: p.x / WS, y: p.z / WS };
  }

  heroScreenHeight(h: Hero) { const v = this.heroViews.get(h.id); return (h.radius * WS) * (h.pve && h.def.id === 'boss_golem' ? 3.6 : 4.4) + (v ? v.group.position.y : 0); }
  heroRenderPos(h: Hero) { const v = this.heroViews.get(h.id); return v ? { x: v.px, y: v.py } : { x: h.x, y: h.y }; }

  // ------------------------------------------------------------------ menu showcase

  private setupShowcase() {
    const s = this.showcase;
    s.background = new THREE.Color('#2a1a5e');
    s.environment = this.envMap; s.environmentIntensity = 0.75;
    this.showcaseHemi = new THREE.HemisphereLight('#ffffff', '#6b5bd6', 0.7); s.add(this.showcaseHemi);
    // three-point lighting: warm key (casts the hero's shadow on the stage), season-coloured rim, soft fill
    const key = new THREE.DirectionalLight('#fff2de', 2.9); key.position.set(3.2, 6.5, 5.5); s.add(key, key.target);
    key.target.position.set(0, 0.6, 0);
    const sc = key.shadow.camera; sc.left = -3.4; sc.right = 3.4; sc.top = 4; sc.bottom = -1.6; sc.near = 1; sc.far = 22; sc.updateProjectionMatrix();
    key.shadow.bias = -0.0005; key.shadow.normalBias = 0.03; key.shadow.radius = 3;
    this.showcaseKeyLight = key;
    this.showcaseRim = new THREE.DirectionalLight('#b388ff', 2.0); this.showcaseRim.position.set(-4, 3.5, -5); s.add(this.showcaseRim);
    const rim2 = new THREE.DirectionalLight('#ffffff', 1.1); rim2.position.set(4.5, 2.5, -4.5); s.add(rim2);
    this.showcaseRim2 = rim2;
    // pedestal: open metal drum, glass top (the hero's mirror image shows through it), glowing lip, base tier
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.4, 0.4, 56, 1, true), toon('#ffd166', { roughness: 0.3, metalness: 0.55 }).clone()); // recoloured per season: own material
    ped.position.y = -0.2; ped.castShadow = true; ped.receiveShadow = true; s.add(ped);
    const inner = new THREE.Mesh(new THREE.CylinderGeometry(1.24, 1.24, 3, 40, 1, true), new THREE.MeshBasicMaterial({ color: '#07040f', side: THREE.BackSide, fog: false }));
    inner.position.y = -1.5; s.add(inner);
    const well = new THREE.Mesh(new THREE.CircleGeometry(1.24, 40), new THREE.MeshBasicMaterial({ color: '#07040f', fog: false })); well.rotation.x = -Math.PI / 2; well.position.y = -3; s.add(well);
    const top = new THREE.Mesh(new THREE.CircleGeometry(1.25, 56), new THREE.MeshStandardMaterial({ color: '#ffd166', roughness: 0.12, metalness: 0.35, transparent: true, opacity: 0.74 }));
    top.rotation.x = -Math.PI / 2; top.position.y = 0; top.receiveShadow = true; top.renderOrder = 2; s.add(top);
    const lip = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.035, 8, 72), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
    lip.rotation.x = Math.PI / 2; lip.position.y = 0.005; s.add(lip);
    const ped2 = new THREE.Mesh(new THREE.CylinderGeometry(1.5, 1.62, 0.2, 56), toon('#7b61ff', { roughness: 0.35, metalness: 0.6 }).clone());
    ped2.position.y = -0.3; ped2.receiveShadow = true; ped2.castShadow = true; s.add(ped2);
    // rotating rune ring hovering around the pedestal
    const runeTex = (() => {
      const c = document.createElement('canvas'); c.width = 512; c.height = 32; const g = c.getContext('2d')!;
      g.fillStyle = '#fff';
      for (let i = 0; i < 32; i++) { const x = i * 16; if (i % 4 === 3) { g.beginPath(); g.moveTo(x + 8, 4); g.lineTo(x + 14, 16); g.lineTo(x + 8, 28); g.lineTo(x + 2, 16); g.fill(); } else g.fillRect(x + 2, 12 + (i % 2) * 2, 12 - (i % 3) * 3, 6); }
      const t = new THREE.CanvasTexture(c); t.wrapS = THREE.RepeatWrapping; t.repeat.set(3, 1); return t;
    })();
    const rune = new THREE.Mesh(new THREE.CylinderGeometry(1.72, 1.72, 0.16, 64, 1, true), new THREE.MeshBasicMaterial({ map: runeTex, color: '#ffffff', transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }));
    rune.position.y = 0.12; s.add(rune);
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(7, 7), new THREE.MeshBasicMaterial({ map: radialTexture('rgba(179,136,255,0.7)', 'rgba(179,136,255,0)'), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    glow.rotation.x = -Math.PI / 2; glow.position.y = -0.33; s.add(glow);
    this.lobby = { ped, ped2, glow, top, lip, rune, fx: null, kind: '' };
    this.showcaseCam.position.set(0, 1.75, 7.6);
    this.showcaseCam.lookAt(0, 0.95, 0);
    this.showcaseBase.set(0, 1.75, 7.6); this.showcaseLook.set(0, 0.95, 0);
    const lg = this.lobbyGrade;
    lg.exposure = 0.93; lg.bloom = 0.42; lg.threshold = 1.15; lg.dofMode = 1; lg.dof = 1; lg.focusR = 0.25;
    lg.vignette = 0.5; lg.saturation = 1.12; lg.contrast = 1.05; lg.fringe = 0.004; lg.rays = 0.22;
  }
  private showcaseHemi!: THREE.HemisphereLight;
  private showcaseRim!: THREE.DirectionalLight;
  private showcaseRim2!: THREE.DirectionalLight;
  private showcaseMirror: THREE.Group | null = null;
  setShowcase(heroId: string, skinId: string, offsetX = 0) {
    const key = heroId + '|' + skinId;
    this.showcaseCam.position.set(-offsetX, 1.75, 7.6);
    this.showcaseCam.lookAt(-offsetX, 0.95, 0);
    this.showcaseBase.set(-offsetX, 1.75, 7.6); this.showcaseLook.set(-offsetX, 0.95, 0);
    if (key === this.showcaseKey) return;
    this.showcaseKey = key;
    this.showcaseYaw = 0; this.showcaseYawVel = 0; // a new hero starts facing the camera again
    const drop = (o: THREE.Object3D | null) => { if (!o) return; this.showcase.remove(o); o.traverse((c: any) => { c.material?.dispose?.(); c.customDepthMaterial?.dispose(); }); };
    if (this.showcaseGLB && this.showcaseHero) this.showcase.remove(this.showcaseHero);
    else drop(this.showcaseHero);
    drop(this.showcaseMirror);
    const g = new THREE.Group();
    this.showcaseU = makeHeroUniforms(this.showcaseRimColor);
    this.showcaseU.uIri.value = getCharacter(heroId).rarity === 'MYTHIC' || getCosmetic(skinId)?.rarity === 'MYTHIC' ? 1 : 0;
    this.showcaseGLB?.dispose();
    this.showcaseGLB = hasHeroModel(heroId) ? new GLBHero(heroId, { outline: 0.021, tint: glbTint(skinId), signals: this.showcaseU }) : null;
    if (this.showcaseGLB) { this.showcaseGLB.root.scale.setScalar(0.9); g.add(this.showcaseGLB.root); }
    else {
      const geo = heroGeometry(heroId, skinId);
      const body = new THREE.Mesh(geo, makeHeroMaterial(this.showcaseU));
      body.castShadow = true; body.customDepthMaterial = makeHeroDepthMaterial(this.showcaseU); body.renderOrder = 3;
      const ol = new THREE.Mesh(geo, makeHeroOutline(this.showcaseU, 0.022, '#160d2b')); ol.renderOrder = 3;
      g.add(body, ol);
    }
    g.scale.setScalar(0.7);
    g.rotation.y = -Math.PI / 2 + 0.5;
    this.showcase.add(g);
    this.showcaseHero = g;
    // mirror image under the glass top of the pedestal (same uniforms: it moves with the hero)
    this.showcaseMirror = null;
    if (!this.showcaseGLB) {
      const mirror = new THREE.Group();
      const mb = new THREE.Mesh(heroGeometry(heroId, skinId), makeHeroMaterial(this.showcaseU)); mb.renderOrder = 1;
      mirror.add(mb); mirror.scale.set(0.7, -0.7, 0.7);
      this.showcase.add(mirror);
      this.showcaseMirror = mirror;
    }
    this.showcasePop = 0.35;
  }
  private showcasePop = 0;
  private lobby: { ped: THREE.Mesh; ped2: THREE.Mesh; glow: THREE.Mesh; top: THREE.Mesh; lip: THREE.Mesh; rune: THREE.Mesh; fx: THREE.Points | null; kind: string } | null = null;
  private showcaseRimColor = '#c9a5ff';
  private showcasePet: THREE.Group | null = null; private showcasePetKey = '';
  private lobbyScene: LobbyScene | null = null;

  /** Season lobby backdrop: sky colour, pedestal, glow and ambient particles (embers, snow, leaves, neon, stars). */
  setLobbyTheme(l: SeasonData['lobby']) {
    if (!l || !this.lobby) return;
    const s = this.showcase;
    s.background = new THREE.Color(l.sky);
    s.fog = new THREE.Fog(l.sky, 18, 55);
    ((this.lobby.ped.material as THREE.MeshStandardMaterial).color).set(l.pedestal);
    ((this.lobby.ped2.material as THREE.MeshStandardMaterial).color).set(l.ring);
    (this.lobby.glow.material as THREE.MeshBasicMaterial).map = radialTexture(l.glow, l.glow.replace(/[\d.]+\)$/, '0)'));
    (this.lobby.glow.material as THREE.MeshBasicMaterial).needsUpdate = true;
    ((this.lobby.top.material as THREE.MeshStandardMaterial).color).set(l.pedestal).multiplyScalar(0.55);
    ((this.lobby.lip.material as THREE.MeshBasicMaterial).color).set(l.ring).multiplyScalar(2.2);
    ((this.lobby.rune.material as THREE.MeshBasicMaterial).color).set(l.ring).lerp(new THREE.Color('#ffffff'), 0.35).multiplyScalar(1.1);
    if (this.lobby.kind === l.particle) return;
    if (this.lobby.fx) {
      s.remove(this.lobby.fx);
      this.lobby.fx.geometry.dispose();
      (this.lobby.fx.material as THREE.Material).dispose();
    }
    // full 3D backdrop for the season
    if (this.lobbyScene) { s.remove(this.lobbyScene.group); this.lobbyScene.dispose(); }
    this.lobbyScene = new LobbyScene(l.particle as LobbyKind);
    s.add(this.lobbyScene.group);
    // the season sky lights the hero: reflections, ambient, rim colour and the colour grade all follow it
    this.updateLobbySky(this.lobbyScene);
    const n = 160, pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
    const palette: Record<string, string[]> = { embers: ['#ff6b35', '#ffd166', '#ff3d00'], snow: ['#ffffff', '#caf0f8'], leaves: ['#52b788', '#95d5b2', '#d4a373'], neon: ['#f72585', '#4cc9f0', '#b5179e'], stars: ['#ffffff', '#b388ff'], fiesta: ['#ff4ecd', '#ffd60a', '#00f5d4', '#4cc9f0', '#ffffff'] };
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 16; pos[i * 3 + 1] = Math.random() * 7 - 0.5; pos[i * 3 + 2] = -Math.random() * 8 + 1.5;
      c.set(palette[l.particle][i % palette[l.particle].length]); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const fx = new THREE.Points(g, new THREE.PointsMaterial({ size: l.particle === 'leaves' ? 0.14 : l.particle === 'fiesta' ? 0.12 : l.particle === 'snow' ? 0.09 : 0.07, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false, blending: l.particle === 'leaves' || l.particle === 'fiesta' ? THREE.NormalBlending : THREE.AdditiveBlending }));
    s.add(fx);
    this.lobby.fx = fx; this.lobby.kind = l.particle;
  }

  private updateLobbySky(lobby: LobbyScene) {
    const T = lobby.theme, s = this.showcase;
    const prevEnv = this.lobbyEnv;
    this.lobbyEnv = skyEnvironment(this.renderer, { top: T.mid, horizon: '#' + new THREE.Color(T.low).lerp(new THREE.Color('#ffffff'), 0.45).getHexString(), ground: T.ground, sun: '#' + new THREE.Color(T.portal1).lerp(new THREE.Color('#ffffff'), 0.7).getHexString(), power: 1.0, level: 1.0 }, new THREE.Vector3(3.2, 6.5, 5.5));
    s.environment = this.lobbyEnv.texture; s.environmentIntensity = 0.9;
    prevEnv?.dispose();
    this.showcaseRimColor = '#' + new THREE.Color(T.portal1).lerp(new THREE.Color('#ffffff'), 0.5).getHexString();
    this.showcaseRim.color.set(T.portal1).lerp(new THREE.Color('#ffffff'), 0.45); this.showcaseRim2.color.set(T.crystal).lerp(new THREE.Color('#ffffff'), 0.5);
    this.showcaseHemi.color.set(T.low).lerp(new THREE.Color('#ffffff'), 0.8); this.showcaseHemi.groundColor.set(T.ground);
    this.showcaseU?.uRim.value.set(this.showcaseRimColor);
    this.lobbyGrade.shadowTint.set(T.mid).lerp(new THREE.Color('#808080'), 0.45);
    this.lobbyGrade.lightTint.set(T.portal1).lerp(new THREE.Color('#808080'), 0.6);
  }

  setShowcasePet(id: string) {
    if (id === this.showcasePetKey) return;
    this.showcasePetKey = id;
    if (this.showcasePet) { this.showcase.remove(this.showcasePet); this.releaseTree(this.showcasePet); }
    this.showcasePet = null;
    const pc = id ? getCosmetic(id) : undefined;
    if (!pc) return;
    this.showcasePet = buildPet(pc.visual.model, pc.visual.color, pc.visual.accent);
    this.showcasePet.scale.setScalar(0.55);
    this.showcase.add(this.showcasePet);
  }
  private showcaseU: HeroAnimUniforms | null = null;
  private showcaseGLB: GLBHero | null = null;
  private showcaseDanceT = 0;
  private showcaseBase = new THREE.Vector3();
  private showcaseLook = new THREE.Vector3();
  /** Lobby: the showcased hero dances for a few seconds (style: groove | robot | floss | disco). */
  // ---- finger interaction with the lobby hero
  private showcaseYaw = 0; private showcaseYawVel = 0; private showcaseTouchT = 99; private showcaseDragging = false; private showcaseFlourish = 0;
  /** Is this screen point (CSS px) on the lobby hero? (generous box around its projected silhouette) */
  showcaseHit(x: number, y: number): boolean {
    const g = this.showcaseHero;
    if (!g) return false;
    const c = this.renderer.domElement.getBoundingClientRect();
    const toScreen = (wy: number) => { const v = new THREE.Vector3(g.position.x, wy, g.position.z).project(this.showcaseCam); return { x: c.left + (v.x + 1) / 2 * c.width, y: c.top + (1 - v.y) / 2 * c.height }; };
    const feet = toScreen(g.position.y), head = toScreen(g.position.y + 2.4 * g.scale.y);
    const hgt = Math.abs(feet.y - head.y), half = Math.max(60, hgt * 0.45);
    return x > feet.x - half && x < feet.x + half && y > head.y - hgt * 0.1 && y < feet.y + hgt * 0.08;
  }
  showcaseDragStart() { this.showcaseDragging = true; this.showcaseYawVel = 0; this.showcaseTouchT = 0; }
  /** dx in CSS pixels; a full screen-width swipe is ~1.5 turns */
  showcaseDrag(dx: number, dt: number) {
    const w = Math.max(320, this.renderer.domElement.clientWidth);
    const d = (dx / w) * Math.PI * 3;
    this.showcaseYaw += d;
    if (dt > 0) this.showcaseYawVel = this.showcaseYawVel * 0.6 + (d / dt) * 0.4;
    this.showcaseTouchT = 0;
  }
  showcaseDragEnd() { this.showcaseDragging = false; this.showcaseTouchT = 0; this.showcaseYawVel = Math.max(-12, Math.min(12, this.showcaseYawVel)); }
  /** quick tap on the hero: a little reaction (pop + raised arms) */
  showcaseTap() { if (this.showcaseFlourish <= 0) { this.showcaseFlourish = 0.9; this.showcasePop = 0.35; } this.showcaseTouchT = 0; }
  showcaseDance(style: string) { if (this.showcaseU) this.showcaseU.uStyle.value = DANCE_STYLES[style] ?? 0; this.showcaseDanceT = 5.5; }

  renderShowcase(dt: number) {
    this.time += dt;
    // slow cinematic breathing of the lobby camera
    const bx = this.showcaseBase.x, by = this.showcaseBase.y, bz = this.showcaseBase.z;
    if (this.showcaseBase.lengthSq() > 0) { this.showcaseCam.position.set(bx + Math.sin(this.time * 0.25) * 0.18, by + Math.sin(this.time * 0.37) * 0.06, bz + Math.sin(this.time * 0.19) * 0.12); this.showcaseCam.lookAt(this.showcaseLook); }
    if (this.showcaseHero) {
      const dancing = this.showcaseDanceT > 0;
      this.showcaseDanceT = Math.max(0, this.showcaseDanceT - dt);
      this.showcaseSpin += dt * (dancing ? 0 : 0.5);
      // finger rotation: the hero follows the drag, keeps spinning a little (inertia), and the idle sway
      // only comes back a few seconds after the last touch
      this.showcaseTouchT += dt;
      if (!this.showcaseDragging) {
        this.showcaseYaw += this.showcaseYawVel * dt;
        this.showcaseYawVel *= Math.max(0, 1 - dt * 3.5);
      }
      const sway = Math.min(1, Math.max(0, (this.showcaseTouchT - 4) / 2));
      const face = Math.PI / 2 + Math.sin(this.showcaseSpin) * 0.55 * sway - Math.PI + this.showcaseYaw;
      const target = dancing ? -Math.PI / 2 + this.showcaseYaw : face;
      this.showcaseHero.rotation.y += (target - this.showcaseHero.rotation.y) * Math.min(1, dt * (this.showcaseDragging ? 18 : 6));
      this.showcaseHero.position.y = 0; // feet stay planted on the pedestal
      if (this.showcaseU) {
        // idle: breathing + an occasional flourish (cast pose)
        this.showcaseU.uTime.value = this.time;
        const cyc = this.time % 6;
        this.showcaseFlourish = Math.max(0, this.showcaseFlourish - dt);
        const tapPose = this.showcaseFlourish > 0 ? Math.sin((1 - this.showcaseFlourish / 0.9) * Math.PI) : 0;
        this.showcaseU.uCast.value = Math.max(tapPose, !dancing && cyc > 4.6 && cyc < 5.6 ? Math.sin(((cyc - 4.6) / 1.0) * Math.PI) * 0.7 : 0);
        this.showcaseU.uDance.value += ((dancing ? 1 : 0) - this.showcaseU.uDance.value) * Math.min(1, dt * 6);
        this.showcaseGLB?.update(dt, glbState(this.showcaseU));
      }
      if (this.showcasePop > 0) { this.showcasePop -= dt; const k = 1 + Math.sin((this.showcasePop / 0.35) * Math.PI) * 0.15; this.showcaseHero.scale.set(0.7 / k, 0.7 * k, 0.7 / k); }
      else this.showcaseHero.scale.setScalar(0.7);
      if (this.showcaseMirror) {
        const h = this.showcaseHero, m = this.showcaseMirror;
        m.visible = !!this.post; m.rotation.y = h.rotation.y; m.position.set(h.position.x, -h.position.y, h.position.z); m.scale.set(h.scale.x, -h.scale.y, h.scale.z);
      }
    }
    if (this.lobby) { this.lobby.rune.rotation.y = this.time * 0.25; this.lobby.rune.position.y = 0.14 + Math.sin(this.time * 1.4) * 0.04; }
    this.lobbyScene?.update(this.time, dt);
    if (this.lobby?.fx) {
      const a = this.lobby.fx.geometry.attributes.position as THREE.BufferAttribute;
      const kind = this.lobby.kind, arr = a.array as Float32Array;
      for (let i = 0; i < a.count; i++) {
        const vy = kind === 'embers' || kind === 'neon' ? 0.45 : kind === 'stars' ? 0.05 : kind === 'fiesta' ? -0.8 : -0.5;
        arr[i * 3 + 1] += vy * dt; arr[i * 3] += Math.sin(this.time + i) * 0.12 * dt;
        if (arr[i * 3 + 1] > 6.5) arr[i * 3 + 1] = -0.5; if (arr[i * 3 + 1] < -0.6) arr[i * 3 + 1] = 6.5;
      }
      a.needsUpdate = true;
    }
    if (this.showcasePet) {
      const off = this.showcaseBase.x;
      this.showcasePet.position.set(off + 1.05, 1.25 + Math.sin(this.time * 2.2) * 0.1, 0.4);
      this.showcasePet.rotation.y = -0.5 + Math.sin(this.time * 0.8) * 0.4;
      animatePet(this.showcasePet, this.time);
    }
    this.drawShowcase(dt);
  }

  private drawShowcase(dt: number) {
    if (!this.post) { this.renderer.render(this.showcase, this.showcaseCam); return; }
    const g = this.lobbyGrade;
    // keep the hero in focus wherever the menu puts them on screen; the portal feeds the light shafts
    this.tmpV.set(this.showcaseLook.x, 1.05, 0).project(this.showcaseCam);
    g.focusX = this.tmpV.x * 0.5 + 0.5; g.focusY = this.tmpV.y * 0.5 + 0.5;
    this.tmpV.set(0, 6.1, -18).project(this.showcaseCam);
    g.raysX = this.tmpV.x * 0.5 + 0.5; g.raysY = this.tmpV.y * 0.5 + 0.5;
    this.post.render(this.showcase, this.showcaseCam, g, dt);
  }

  private lastDt = 1 / 60;
  render() {
    if (!this.post) { this.renderer.render(this.scene, this.camera); return; }
    this.flashK = Math.max(0, this.flashK - this.lastDt * 1.6);
    this.grade.flashK = this.flashK;
    this.post.render(this.scene, this.camera, this.grade, this.lastDt);
  }

  /** Offscreen portrait of a hero (data URL) for UI cards. */
  portrait(heroId: string, skinId: string, size = 256): string {
    const scene = new THREE.Scene();
    scene.environment = this.envMap; scene.environmentIntensity = 0.7;
    scene.add(new THREE.HemisphereLight('#ffffff', '#555577', 0.9));
    const d = new THREE.DirectionalLight('#ffffff', 2.4); d.position.set(2, 3, 4); scene.add(d);
    const rimL = new THREE.DirectionalLight('#b8a6ff', 1.4); rimL.position.set(-3, 2, -3); scene.add(rimL);
    const g = new THREE.Group();
    const pu = makeHeroUniforms('#ffffff');
    pu.uCast.value = 0.25;
    const pglb = hasHeroModel(heroId) ? new GLBHero(heroId, { outline: 0.027, tint: glbTint(skinId), signals: pu }) : null;
    if (pglb) { pglb.update(0, glbState(pu)); g.add(pglb.root); }
    else {
      const geo = heroGeometry(heroId, skinId);
      g.add(new THREE.Mesh(geo, makeHeroMaterial(pu)), new THREE.Mesh(geo, makeHeroOutline(pu, 0.03, '#160d2b')));
    }
    g.rotation.y = -Math.PI / 2 + 0.45;
    scene.add(g);
    const big = heroId === 'boss_golem';
    const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
    cam.position.set(0, big ? 2.6 : 2.3, big ? 9 : 6.6);
    cam.lookAt(0, big ? 1.8 : 1.6, 0);
    const rt = new THREE.WebGLRenderTarget(size, size, { samples: this.quality === 'LOW' ? 0 : Math.min(4, this.renderer.capabilities.maxSamples) });
    rt.texture.colorSpace = THREE.SRGBColorSpace;
    this.renderer.setRenderTarget(rt);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.clear();
    this.renderer.render(scene, cam);
    const buf = new Uint8Array(size * size * 4);
    this.renderer.readRenderTargetPixels(rt, 0, 0, size, size, buf);
    this.renderer.setRenderTarget(null);
    this.renderer.setClearColor(0x000000, 1);
    rt.dispose();
    if (pglb) pglb.dispose();
    else for (const mesh of g.children) ((mesh as THREE.Mesh).material as THREE.Material).dispose();
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(size, size);
    // flip Y + linear->sRGB already handled by render target colorSpace
    for (let y = 0; y < size; y++) img.data.set(buf.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4);
    ctx.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
  }

  get drawCalls() { return this.renderer.info.render.calls; }
  get triangles() { return this.renderer.info.render.triangles; }
}
