import { useState, useMemo, useRef, useEffect, memo, Suspense, type ChangeEvent } from 'react';
import './App.css';
import { Canvas, useFrame, useThree, extend } from '@react-three/fiber';
import {
  OrbitControls,
  PerspectiveCamera,
  shaderMaterial,
  Float,
  Stars,
  Sparkles,
} from '@react-three/drei';
import { EffectComposer, Bloom, Vignette, DepthOfField } from '@react-three/postprocessing';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import * as THREE from 'three';
import { MathUtils } from 'three';
import * as random from 'maath/random';
import { GestureRecognizer, FilesetResolver, DrawingUtils } from '@mediapipe/tasks-vision';

type SceneState = 'CHAOS' | 'FORMED';

// ---------------------------------------------------------------------------
// 素材：本地手势模型 / wasm（离线可用）
// ---------------------------------------------------------------------------
// 资源根：由 vite 的 base 注入（'/' 或 './'），这样 GitHub Pages 子路径也能加载模型 / 音频
const ASSET_BASE = import.meta.env.BASE_URL;
const WASM_PATH = `${ASSET_BASE}mediapipe/wasm`;
const MODEL_PATH = `${ASSET_BASE}models/gesture_recognizer.task`;

// ---------------------------------------------------------------------------
// 配置：雪夜配色
// ---------------------------------------------------------------------------
const CONFIG = {
  colors: {
    pine: '#2a7a52',
    gold: '#ffd27a',
    warm: '#ffbe63',
    snow: '#d7e4ff',
    dust: '#9db8d8',
    horizon: '#151d2b',
    zenith: '#04060c',
    mist: '#0d1626',
    borders: ['#f7f1e3', '#efe3c8', '#e9e4f3', '#f4ddd4', '#dfeee6'],
    gifts: ['#b3352f', '#e0b25c', '#2f5d8a', '#2c6b4f', '#8e5b3a'],
    lights: ['#ffb365', '#ffd79a', '#cfe4ff', '#ff9d8f'],
  },
  counts: {
    foliage: 46000,
    dust: 5200,
    elements: 130,
    lights: 300,
    snow: 5200,
  },
  tree: { height: 22, radius: 9 },
};

// 树顶星的位置（局部坐标；外层 <group position={[0,-6,0]}> 所以世界 y 是 6.6）
const STAR_LOCAL_Y = CONFIG.tree.height / 2 + 1.6;

// ---------------------------------------------------------------------------
// 开场四拍：跑光 → 星点火 → 由星重构 → 静帧
// 时间单位是秒；fast 是默认快版，ceremony 是仪式版，off 直接静帧（截图验收用）
// ---------------------------------------------------------------------------
const INTRO = {
  mode: 'fast' as 'fast' | 'ceremony' | 'off',
  // 默认不自动播：刷新后是已定格的树（CONFIGURED），要手动 DISPERSE → ASSEMBLE 才重放四拍。
  // 想要「打开即播」把这里改成 true。
  auto: false,
  fast: { total: 1.5, pulse: 0.42, ignite: 0.18, recon: 0.9 },
  ceremony: { total: 2.6, pulse: 0.9, ignite: 0.2, recon: 1.1 },
};

// 把秒数归一成 0–1 的相位：跑光结束、点火结束
const INTRO_PLAN = (() => {
  const plan = INTRO.mode === 'ceremony' ? INTRO.ceremony : INTRO.fast;
  return {
    total: plan.total,
    pulseEnd: plan.pulse / plan.total,
    igniteEnd: (plan.pulse + plan.ignite) / plan.total,
    // 散开用多久：不是瞬间归零，而是让光沿带子退回树脚、碎钻再飞出去
    disperse: 1.5,
  };
})();

// 手感调校用：?introSlow=0.3 把四拍放慢到 0.3 倍速，方便看清哪一段不自然（不带参数时 1 倍速）
const INTRO_SLOW: number = (() => {
  if (typeof window === 'undefined') return 1;
  const raw = new URLSearchParams(window.location.search).get('introSlow');
  if (raw === null) return 1;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.min(4, Math.max(0.1, value)) : 1;
})();

// 画质：?dpr=2 手动指定渲染倍率（0.75–3）。不传时按设备像素比走，桌面最高 2 倍
const DPR_OVERRIDE: number | null = (() => {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('dpr');
  if (raw === null) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? Math.min(3, Math.max(0.75, value)) : null;
})();

// 验收抓帧用：?introFreeze=0.33 把四拍定格在那一刻（不带参数时完全不影响运行）
const INTRO_FREEZE: number | null = (() => {
  if (typeof window === 'undefined') return null;
  const raw = new URLSearchParams(window.location.search).get('introFreeze');
  if (raw === null) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null;
})();

const rnd = (n: number) => (Math.random() - 0.5) * n;

// ---------------------------------------------------------------------------
// 共享几何体
// ---------------------------------------------------------------------------
const GIFT_GEO = new THREE.BoxGeometry(0.72, 0.72, 0.72);
const BALL_GEO = new THREE.SphereGeometry(0.42, 20, 20);
const CRYSTAL_GEO = new THREE.OctahedronGeometry(0.32, 0);
const ORNAMENT_CAP_GEO = new THREE.CylinderGeometry(0.11, 0.13, 0.13, 10);
const BULB_GEO = new THREE.SphereGeometry(0.7, 10, 10);

// ---------------------------------------------------------------------------
// 树体形状采样：surface=1 落在圆锥表面，surface<1 填充内部
// ---------------------------------------------------------------------------
// 面积均匀的高度分布：树脚不被挤爆、树尖也不秃
const areaT = () => 1 - Math.sqrt(1 - Math.random());

// 贴着圆锥外壳取点，挂灯、挂礼物都用它，才会真的在树的表面上
const treeShell = (t: number, inner = 0.86): [number, number, number] => {
  const h = CONFIG.tree.height;
  const y = t * h - h / 2;
  const r = CONFIG.tree.radius * (1 - t) * (inner + Math.random() * (1 - inner));
  const theta = Math.random() * Math.PI * 2;
  return [r * Math.cos(theta), y, r * Math.sin(theta)];
};

// ---------------------------------------------------------------------------
// 枝叶采样：不是把点铺在锥面上，而是按真实松树的「轮生枝」长出来。
// 每层枝条从主干伸出向外发散、越靠枝梢越下垂，枝与枝之间留缝，
// 所以剪影有层次，而不是一团毛毡。
// ---------------------------------------------------------------------------
// 树冠内部的针叶：均匀铺在锥体里，让整棵树有厚实的「体」，不至于空成纱
const sampleCone = () => {
  const h = CONFIG.tree.height;
  const t = areaT();
  const y = t * h - h / 2;
  const r = CONFIG.tree.radius * (1 - t) * Math.sqrt(Math.random()) * 0.96;
  const ang = Math.random() * Math.PI * 2;

  return {
    target: [Math.cos(ang) * r, y, Math.sin(ang) * r] as [number, number, number],
    snow: Math.random() * 0.12,
    rot: Math.random() * Math.PI,
    size: 0.55 + Math.random() * 0.5,
    tint: 0.2 + Math.random() * 0.8,
    random: Math.random(),
  };
};

const BRANCH_LAYERS = 12;

const sampleBranch = () => {
  const h = CONFIG.tree.height;
  const R = CONFIG.tree.radius;

  // 层与层之间故意错开、还带一点纵向抖动，否则会看到一圈圈的「年轮」
  const layer = Math.floor(Math.random() * BRANCH_LAYERS);
  const t = THREE.MathUtils.clamp((layer + Math.random() * 1.15) / BRANCH_LAYERS, 0.01, 0.995);
  const y0 = t * h - h / 2 + rnd(0.7);
  const radius = R * (1 - t) * 0.99;

  // 越靠树顶枝越少，枝与枝之间的空隙也跟着变化
  const branches = Math.max(6, Math.round(5 + 12 * (1 - t)));
  const branchAng = (Math.floor(Math.random() * branches) / branches) * Math.PI * 2 + layer * 0.62 + rnd(0.45);

  // u：沿枝条从内到外；偏外一点，针叶更像长在枝梢
  const u = Math.pow(Math.random(), 0.62);
  const droop = radius * (0.19 + Math.random() * 0.12);

  // 一部分针叶缩进树冠内侧，让树有体积、不是空壳
  const solid = Math.random() < 0.55;
  const rr = radius * u * (solid ? 0.32 + Math.random() * 0.58 : 0.97 + Math.random() * 0.1);

  // 针叶在枝条两侧散开，形成小簇，而不是一条线
  const fan = rnd(1.05) * u;
  const ang = branchAng + fan;

  const x = Math.cos(ang) * rr + rnd(0.3);
  const z = Math.sin(ang) * rr + rnd(0.3);
  const y = y0 - droop * Math.pow(u, 1.9) + rnd(0.2) * (0.25 + u);

  // 朝外、朝枝梢的针叶先积雪
  const snow = THREE.MathUtils.clamp(0.02 + u * 0.42 + Math.random() * 0.4 - t * 0.08, 0, 1);

  return {
    target: [x, y, z] as [number, number, number],
    snow,
    rot: Math.random() * Math.PI,
    size: 0.6 + Math.random() * 0.55,
    tint: 0.2 + Math.random() * 0.8,
    random: Math.random(),
  };
};

// ---------------------------------------------------------------------------
// 树体 / 积雪材质：散开态在球体内乱飘，聚合态回到圆锥上
// ---------------------------------------------------------------------------
const TreePointsMaterial = shaderMaterial(
  {
    uTime: 0,
    uProgress: 0,
    uSize: 66,
    uOrigin: new THREE.Vector3(0, 0, 0),
    uGather: 0,
    uColor: new THREE.Color('#2f7f5e'),
    uSnowColor: new THREE.Color('#e8f1ff'),
  },
  /* glsl */ `
    uniform float uTime;
    uniform float uProgress;
    uniform float uSize;
    uniform vec3 uOrigin;
    uniform float uGather;

    attribute vec3 aTargetPos;
    attribute float aRandom;
    attribute float aSnow;
    attribute float aRot;
    attribute float aSize;
    attribute float aTint;

    varying float vMix;
    varying float vTwinkle;
    varying float vSnow;
    varying float vRot;
    varying float vTint;

    float cubicInOut(float t) {
      return t < 0.5 ? 4.0 * t * t * t : 0.5 * pow(2.0 * t - 2.0, 3.0) + 1.0;
    }

    void main() {
      vec3 drift = vec3(
        sin(uTime * 0.9 + position.y * 1.7 + aRandom * 6.2831),
        cos(uTime * 0.6 + position.x * 1.3),
        sin(uTime * 0.7 + position.z * 1.5)
      ) * 0.32;

      // 每根针叶按目标高度排一个延迟：树脚先亮、一层层往树顶长
      float h01 = clamp((aTargetPos.y + 11.0) / 22.0, 0.0, 1.0);
      float delay = pow(h01, 1.15) * 0.66;
      float t = smoothstep(delay, delay + 0.34, uProgress);
      // 松手那一刻，散开的粒子先被吸向手掌的位置，再炸开成树
      vec3 chaos = position + drift;
      chaos = mix(chaos, uOrigin, uGather);
      // 盘旋聚拢：越靠下的粒子多绕一点 Y，落位前把角度收回来，别像一坨直着推过去
      float swirl = (1.9 - h01 * 0.9) * (1.0 - t) * (1.0 - t);
      float cs = cos(swirl);
      float sn = sin(swirl);
      chaos = vec3(chaos.x * cs - chaos.z * sn, chaos.y, chaos.x * sn + chaos.z * cs);
      vec3 p = mix(chaos, aTargetPos + drift * 0.45, t);

      // 风：越靠树顶、越靠枝梢摆得越明显
      float h = clamp((p.y + 11.0) / 22.0, 0.0, 1.0);
      p.x += sin(uTime * 1.05 + p.y * 0.45 + aRandom * 6.2831) * (0.06 + h * 0.30) * t;
      p.z += cos(uTime * 0.88 + p.y * 0.5 + aRandom * 6.2831) * (0.05 + h * 0.24) * t;
      p.y += sin(uTime * 1.7 + aRandom * 25.0) * 0.055 * t;

      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_PointSize = uSize * aSize * (1.0 + aRandom * 0.35) * (0.35 + 0.65 * t) / -mv.z;
      gl_Position = projectionMatrix * mv;

      vMix = t;
      vSnow = aSnow;
      vRot = aRot;
      vTint = aTint;
      vTwinkle = 0.5 + 0.5 * sin(uTime * 2.2 + aRandom * 43.0);
    }
  `,
  /* glsl */ `
    uniform vec3 uColor;
    uniform vec3 uSnowColor;

    varying float vMix;
    varying float vTwinkle;
    varying float vSnow;
    varying float vRot;
    varying float vTint;

    void main() {
      // 把方形粒子转一下，拉成一根细长的针叶，而不是圆点
      vec2 c = gl_PointCoord - vec2(0.5);
      float s = sin(vRot);
      float co = cos(vRot);
      vec2 r = vec2(c.x * co - c.y * s, c.x * s + c.y * co);

      float d = length(vec2(r.x, r.y * 2.5));
      if (d > 0.5) discard;

      float edge = smoothstep(0.5, 0.12, d);
      vec3 green = mix(uColor * 0.84, uColor * 1.98, vTint);
      // 枝梢先吃雪：越外侧越白
      vec3 col = mix(green, uSnowColor, vSnow * 0.2);
      col += vec3(0.12, 0.19, 0.26) * vTwinkle * 0.4;
      gl_FragColor = vec4(col, edge * (0.78 + 0.22 * vMix) * (0.9 + 0.1 * vTwinkle));
    }
  `
);

// ---------------------------------------------------------------------------
// 雪花材质：整片雪花独立于树的形态，一直落下、左右飘
// ---------------------------------------------------------------------------
const SnowMaterial = shaderMaterial(
  {
    uTime: 0,
    uColor: new THREE.Color('#d7e4ff'),
    uSizeMul: 1,
  },
  /* glsl */ `
    uniform float uTime;
    uniform float uSizeMul;

    attribute float aSpeed;
    attribute float aSize;
    attribute float aPhase;

    varying float vAlpha;

    void main() {
      vec3 p = position;
      p.y = mod(p.y - uTime * aSpeed * 2.6 + 60.0, 120.0) - 60.0;
      // 风是一阵一阵的，雪因此斜着飘；整片雪还在极缓慢地旋
      float gust = 0.6 + 0.4 * sin(uTime * 0.23 + aPhase * 0.7);
      p.x += (sin(uTime * 0.35 + aPhase) * 1.4 + sin(uTime * 0.11 + aPhase * 2.3) * 3.4) * gust;
      p.z += cos(uTime * 0.27 + aPhase * 1.7) * 2.2;

      float spin = uTime * 0.05 + aPhase * 0.1;
      float sx = p.x * cos(spin) - p.z * sin(spin);
      p.z = p.x * sin(spin) + p.z * cos(spin);
      p.x = sx;

      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_PointSize = aSize * (140.0 / -mv.z) * uSizeMul;
      gl_Position = projectionMatrix * mv;

      float nearFade = smoothstep(-2.0, -16.0, mv.z);
      vAlpha = clamp(1.0 - abs(mv.z + 26.0) / 120.0, 0.05, 1.0) * nearFade;
    }
  `,
  /* glsl */ `
    uniform vec3 uColor;

    varying float vAlpha;

    void main() {
      vec2 c = gl_PointCoord - vec2(0.5);
      float r = length(c);
      if (r > 0.5) discard;

      float soft = smoothstep(0.5, 0.08, r);
      gl_FragColor = vec4(uColor, soft * vAlpha * 0.9);
    }
  `
);

// ---------------------------------------------------------------------------
// 上升的雪沫：绕着树盘旋往上冲的粒子流
// ---------------------------------------------------------------------------
const UpdraftMaterial = shaderMaterial(
  {
    uTime: 0,
    uColor: new THREE.Color('#ffd9a0'),
    uSnow: new THREE.Color('#dcecff'),
  },
  /* glsl */ `
    uniform float uTime;

    attribute float aPhase;
    attribute float aSpeed;
    attribute float aRadius;
    attribute float aSize;
    attribute float aTint;

    varying float vAlpha;
    varying float vTint;

    void main() {
      // 0 → 1 走一趟，到顶再回到树脚，循环不断
      float life = fract(aPhase + uTime * aSpeed * 0.035);
      float y = mix(-13.0, 13.0, life);
      float r = aRadius * (1.0 - life * 0.42) * (1.0 + 0.14 * sin(uTime * 1.8 + aPhase * 12.0));
      float ang = aPhase * 6.2831 + uTime * (0.22 + aSpeed * 0.1) + life * 3.4;

      vec3 p = vec3(cos(ang) * r, y, sin(ang) * r);
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_PointSize = aSize * (120.0 / -mv.z) * (0.55 + 0.45 * sin(life * 3.1416));
      gl_Position = projectionMatrix * mv;

      vAlpha = sin(life * 3.1416);
      vTint = aTint;
    }
  `,
  /* glsl */ `
    uniform vec3 uColor;
    uniform vec3 uSnow;

    varying float vAlpha;
    varying float vTint;

    void main() {
      float r = distance(gl_PointCoord, vec2(0.5));
      if (r > 0.5) discard;

      float core = smoothstep(0.5, 0.0, r);
      vec3 color = mix(uSnow, uColor, vTint);
      gl_FragColor = vec4(color, core * core * vAlpha * 0.5);
    }
  `
);

extend({ TreePointsMaterial, SnowMaterial, UpdraftMaterial });

// ---------------------------------------------------------------------------
// 树体粒子
// ---------------------------------------------------------------------------
type GatherState = { x: number; y: number; z: number; strength: number };

// 自定义 shader 材质只用到这几个 uniform，ref 就按这个最小接口收着
type PointsMaterialHandle = {
  uTime: number;
  uProgress: number;
  uSizeMul?: number;
};

type FoliageMaterialHandle = PointsMaterialHandle & {
  uOrigin: THREE.Vector3;
  uGather: number;
};

const Foliage = ({
  ignite,
  gatherRef,
}: {
  ignite: { current: number };
  gatherRef: { current: GatherState };
}) => {
  const materialRef = useRef<FoliageMaterialHandle | null>(null);

  const { positions, targetPositions, randoms, snows, rots, sizes, tints } = useMemo(() => {
    const count = CONFIG.counts.foliage;
    const positions = new Float32Array(count * 3);
    const targetPositions = new Float32Array(count * 3);
    const randoms = new Float32Array(count);
    const snows = new Float32Array(count);
    const rots = new Float32Array(count);
    const sizes = new Float32Array(count);
    const tints = new Float32Array(count);
    const sphere = random.inSphere(new Float32Array(count * 3), { radius: 26 }) as Float32Array;

    for (let i = 0; i < count; i++) {
      positions[i * 3] = sphere[i * 3];
      positions[i * 3 + 1] = sphere[i * 3 + 1];
      positions[i * 3 + 2] = sphere[i * 3 + 2];

      // 碎钻层：采样点再投到锥面外的一层薄壳上，像贴在光带周围的亮片
      const leaf = Math.random() < 0.38 ? sampleCone() : sampleBranch();
      let tx = leaf.target[0];
      let ty = leaf.target[1];
      let tz = leaf.target[2];
      if (Math.random() < 0.58) {
        // 贴着光带的碎钻：取一处带子上的点，横向再散一点
        const ribbon = RIBBON_POINTS[Math.floor(Math.random() * RIBBON_POINTS.length)];
        tx = ribbon.x + rnd(0.42);
        ty = ribbon.y + rnd(0.32);
        tz = ribbon.z + rnd(0.42);
      } else {
        const lh01 = MathUtils.clamp((ty + 11) / 22, 0, 1);
        const coneR = CONFIG.tree.radius * (1 - lh01) * 0.98;
        const curR = Math.hypot(tx, tz) || 1e-4;
        const shell = (coneR / curR) * (0.88 + Math.random() * 0.12);
        tx *= shell;
        tz *= shell;
      }
      targetPositions[i * 3] = tx;
      targetPositions[i * 3 + 1] = ty;
      targetPositions[i * 3 + 2] = tz;

      randoms[i] = leaf.random;
      snows[i] = leaf.snow;
      rots[i] = leaf.rot;
      sizes[i] = leaf.size;
      tints[i] = leaf.tint;
    }
    return { positions, targetPositions, randoms, snows, rots, sizes, tints };
  }, []);

  useFrame((rootState, delta) => {
    const m = materialRef.current;
    if (!m) return;
    m.uTime = rootState.clock.elapsedTime;
    // 显式时间轴：点火结束才开始长树，时长可测（不用 damp 的指数逼近）
    const recon = (ignite.current - INTRO_PLAN.igniteEnd) / Math.max(1 - INTRO_PLAN.igniteEnd, 0.001);
    // 起步和收尾都放缓，避免一上来就猛冲、到点又硬停
    m.uProgress = MathUtils.smoothstep(MathUtils.clamp(recon, 0, 1), 0, 1);

    // 手势汇聚：手一握，粒子先被吸到手掌那一侧，再散回球体
    const gather = gatherRef.current;
    if (gather.strength > 0.001) {
      m.uOrigin.set(gather.x, gather.y, gather.z);
      m.uGather = gather.strength;
      gather.strength = Math.max(0, gather.strength - delta * 0.75);
    } else if (m.uGather !== 0) {
      m.uGather = 0;
    }
  });

  return (
    <points>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
        <bufferAttribute attach="attributes-aTargetPos" args={[targetPositions, 3]} />
        <bufferAttribute attach="attributes-aRandom" args={[randoms, 1]} />
        <bufferAttribute attach="attributes-aSnow" args={[snows, 1]} />
        <bufferAttribute attach="attributes-aRot" args={[rots, 1]} />
        <bufferAttribute attach="attributes-aSize" args={[sizes, 1]} />
        <bufferAttribute attach="attributes-aTint" args={[tints, 1]} />
      </bufferGeometry>
      {/* @ts-expect-error 自定义 shader 材质，挂到 three 的 points 上 */}
      <treePointsMaterial
        ref={materialRef}
        uColor={new THREE.Color(CONFIG.colors.pine)}
        uSize={54}
        transparent
        depthWrite={false}
      />
    </points>
  );
};

// ---------------------------------------------------------------------------
// 枝头积雪：贴着树面的一层白色粒子
// ---------------------------------------------------------------------------
const SnowDust = ({ ignite }: { ignite: { current: number } }) => {
  const materialRef = useRef<PointsMaterialHandle | null>(null);

  const { positions, targetPositions, randoms } = useMemo(() => {
    const count = CONFIG.counts.dust;
    const positions = new Float32Array(count * 3);
    const targetPositions = new Float32Array(count * 3);
    const randoms = new Float32Array(count);
    const sphere = random.inSphere(new Float32Array(count * 3), { radius: 24 }) as Float32Array;

    for (let i = 0; i < count; i++) {
      positions[i * 3] = sphere[i * 3];
      positions[i * 3 + 1] = sphere[i * 3 + 1];
      positions[i * 3 + 2] = sphere[i * 3 + 2];

      // 贴在圆锥表面外侧一点点，看起来像挂在枝头
      const h = CONFIG.tree.height;
      const y = Math.random() * h - h / 2;
      const t = (y + h / 2) / h;
      const r = CONFIG.tree.radius * (1 - t) * (0.92 + Math.random() * 0.14);
      const theta = Math.random() * Math.PI * 2;

      targetPositions[i * 3] = r * Math.cos(theta);
      targetPositions[i * 3 + 1] = y + rnd(0.5);
      targetPositions[i * 3 + 2] = r * Math.sin(theta);

      randoms[i] = Math.random();
    }
    return { positions, targetPositions, randoms };
  }, []);

  useFrame((rootState) => {
    const m = materialRef.current;
    if (!m) return;
    m.uTime = rootState.clock.elapsedTime;
    const recon = (ignite.current - INTRO_PLAN.igniteEnd) / Math.max(1 - INTRO_PLAN.igniteEnd, 0.001);
    m.uProgress = MathUtils.clamp(recon, 0, 1);
  });

  return (
    <points>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
        <bufferAttribute attach="attributes-aTargetPos" args={[targetPositions, 3]} />
        <bufferAttribute attach="attributes-aRandom" args={[randoms, 1]} />
      </bufferGeometry>
      {/* @ts-expect-error 自定义 shader 材质，挂到 three 的 points 上 */}
      <treePointsMaterial
        ref={materialRef}
        uColor={new THREE.Color('#8aa6c8')}
        uSize={16}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
      />
    </points>
  );
};

// ---------------------------------------------------------------------------
// 礼物 / 彩球 / 拐杖糖
// ---------------------------------------------------------------------------
const RIBBON_A_GEO = new THREE.BoxGeometry(0.8, 0.8, 0.1);
const RIBBON_B_GEO = new THREE.BoxGeometry(0.8, 0.1, 0.8);
const BOW_GEO = new THREE.TorusGeometry(0.14, 0.05, 8, 18);

const ChristmasElements = ({ ignite }: { ignite: { current: number } }) => {
  const groupRef = useRef<THREE.Group>(null);

  const items = useMemo(
    () =>
      new Array(CONFIG.counts.elements).fill(0).map(() => {
        const type = Math.floor(Math.random() * 3);
        const color =
          type === 2
            ? Math.random() > 0.5
              ? '#c62828'
              : '#e8eef7'
            : CONFIG.colors.gifts[Math.floor(Math.random() * CONFIG.colors.gifts.length)];

        // 按圆锥面积均匀取点，礼物从树下铺到树上，并且贴着外壳
        const targetPos = new THREE.Vector3(...treeShell(areaT() * 0.92, 0.78));

        return {
          chaosPos: new THREE.Vector3(rnd(60), rnd(60), rnd(60)),
          targetPos,
          scale: 0.5 + Math.random() * 0.4,
          color,
          type,
          // 礼物的丝带换一个色，跟包装纸撞开
          ribbon: Math.random() > 0.55 ? '#ffd27a' : '#eef3ff',
          phase: Math.random() * Math.PI * 2,
          speed: 0.6 + Math.random() * 0.8,
          chaosRotation: new THREE.Euler(rnd(Math.PI), rnd(Math.PI), rnd(Math.PI)),
          currentPos: targetPos.clone(),
        };
      }),
    []
  );

  useFrame((rootState, delta) => {
    const group = groupRef.current;
    if (!group) return;

    // 礼物最后落位：重构走完 45% 之后才开始出现
    const elemStart = INTRO_PLAN.igniteEnd + (1 - INTRO_PLAN.igniteEnd) * 0.45;
    const reveal = MathUtils.clamp((ignite.current - elemStart) / Math.max(1 - elemStart, 0.001), 0, 1);
    const time = rootState.clock.elapsedTime;

    group.children.forEach((child, i) => {
      const item = items[i];
      // 落位用 ease-out：最后一下轻轻停住，而不是匀速撞在位置上
      const ease = 1 - Math.pow(1 - reveal, 3);
      child.position.lerpVectors(item.chaosPos, item.targetPos, ease);
      // 散开（ignite=0）时礼物/彩球直接缩没，不留在星尘里当"漂浮的盒子"；落位过程中随 ease 长出来
      const grow = Math.max(MathUtils.smoothstep(ease, 0, 1), 0.0001);
      child.scale.setScalar(item.scale * grow);
      child.rotation.y += delta * (0.35 + (1 - reveal) * 1.25) * item.speed;
      // 旋转从自由翻滚平滑过渡到轻微呼吸，不再在 reveal=0.5 处硬切
      const settle = MathUtils.smoothstep(reveal, 0.35, 0.65);
      const freeSpin = child.rotation.x + delta * item.speed;
      const breathing = Math.sin(time * 0.5 + item.phase) * 0.15;
      child.rotation.x = MathUtils.lerp(freeSpin, breathing, settle);
    });
  });

  return (
    <group ref={groupRef}>
      {items.map((item, i) => (
        <group key={i} scale={[item.scale, item.scale, item.scale]} rotation={item.chaosRotation}>
          <mesh
            geometry={item.type === 0 ? GIFT_GEO : item.type === 1 ? BALL_GEO : CRYSTAL_GEO}
            scale={item.type === 2 ? [0.85, 1.65, 0.85] : [1, 1, 1]}
          >
            <meshStandardMaterial
              color={item.color}
              roughness={item.type === 1 ? 0.2 : item.type === 2 ? 0.18 : 0.35}
              metalness={item.type === 1 ? 0.85 : item.type === 2 ? 0.65 : 0.2}
              emissive={item.color}
              emissiveIntensity={item.type === 0 ? 0.05 : 0.16}
            />
          </mesh>

          {/* 彩球与冰晶顶部加一枚小金扣，挂饰更有精致感 */}
          {item.type !== 0 && (
            <mesh geometry={ORNAMENT_CAP_GEO} position={[0, item.type === 1 ? 0.43 : 0.52, 0]}>
              <meshStandardMaterial color="#ffd27a" roughness={0.25} metalness={0.85} emissive="#ffd27a" emissiveIntensity={0.1} />
            </mesh>
          )}

          {/* 礼物盒：十字丝带 + 顶上的蝴蝶结 */}
          {item.type === 0 && (
            <>
              <mesh geometry={RIBBON_A_GEO}>
                <meshStandardMaterial color={item.ribbon} roughness={0.45} metalness={0.35} emissive={item.ribbon} emissiveIntensity={0.12} />
              </mesh>
              <mesh geometry={RIBBON_B_GEO}>
                <meshStandardMaterial color={item.ribbon} roughness={0.45} metalness={0.35} emissive={item.ribbon} emissiveIntensity={0.12} />
              </mesh>
              <mesh geometry={BOW_GEO} position={[0, 0.44, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <meshStandardMaterial color={item.ribbon} roughness={0.4} metalness={0.4} emissive={item.ribbon} emissiveIntensity={0.18} />
              </mesh>
            </>
          )}
        </group>
      ))}
    </group>
  );
};

// ---------------------------------------------------------------------------
// 彩灯：沿树身绕三圈螺旋灯串，灯挂在线上，线本身也画出来
// ---------------------------------------------------------------------------
const LIGHT_STRANDS = 5;

const buildStrand = (index: number, count: number) => {
  const h = CONFIG.tree.height;
  const R = CONFIG.tree.radius;
  const phase = (index / LIGHT_STRANDS) * Math.PI * 2;
  const turns = 3.5 + index * 0.22;
  const points: THREE.Vector3[] = [];

  for (let i = 0; i < count; i++) {
    const t = 0.12 + (i / (count - 1)) * 0.85;
    const angle = phase + t * turns * Math.PI * 2;
    const r = R * (1 - t) * 0.82;
    // 灯与灯之间垂一点，像真的挂在线上的灯串，而不是钉在锥面上
    const sag = Math.sin(((i % 3) / 3) * Math.PI) * 0.26 * (1 - t * 0.5);
    points.push(new THREE.Vector3(Math.cos(angle) * r, t * h - h / 2 - sag, Math.sin(angle) * r));
  }
  return points;
};

// 把一条螺旋采样线做成一条有宽度的带子（不是圆管）：两侧顶点沿「切线 × 径向」张开
const buildRibbonGeometry = (points: THREE.Vector3[], width: number) => {
  const n = points.length;
  const positions = new Float32Array(n * 2 * 3);
  const uvs = new Float32Array(n * 2 * 2);
  const indices: number[] = [];
  const tangent = new THREE.Vector3();
  const radial = new THREE.Vector3();
  const side = new THREE.Vector3();

  for (let i = 0; i < n; i++) {
    const point = points[i];
    const prev = points[Math.max(0, i - 1)];
    const next = points[Math.min(n - 1, i + 1)];
    tangent.subVectors(next, prev).normalize();
    radial.set(point.x, 0, point.z);
    if (radial.lengthSq() < 1e-6) radial.set(1, 0, 0);
    radial.normalize();
    side.crossVectors(tangent, radial).normalize();
    // 越往树顶越收窄，像真的卷上去的一条缎带
    const t = i / (n - 1);
    const half = (width * (1 - 0.55 * t)) / 2;

    positions[i * 6] = point.x + side.x * half;
    positions[i * 6 + 1] = point.y + side.y * half;
    positions[i * 6 + 2] = point.z + side.z * half;
    positions[i * 6 + 3] = point.x - side.x * half;
    positions[i * 6 + 4] = point.y - side.y * half;
    positions[i * 6 + 5] = point.z - side.z * half;

    uvs[i * 4] = t;
    uvs[i * 4 + 1] = 1;
    uvs[i * 4 + 2] = t;
    uvs[i * 4 + 3] = 0;

    if (i < n - 1) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
};

// 五股光带的采样点（碎钻层要贴着这些点长，不是随便撒在锥面上）
const RIBBON_POINTS: THREE.Vector3[] = Array.from({ length: LIGHT_STRANDS }, (_, s) =>
  buildStrand(s, 90)
).flat();

const FairyLights = ({
  ignite,
  ghost = false,
  lightsRef,
}: {
  ignite: { current: number };
  ghost?: boolean;
  lightsRef: { current: number };
}) => {
  const groupRef = useRef<THREE.Group>(null);

  // 光带材质：加法混合，中间实、两边虚，带一道顺着盘旋方向流动的光斑
  const wireUniforms = useRef({ uPulse: { value: 0 }, uTime: { value: 0 }, uDim: { value: 1 } });
  const wireMaterial = useMemo(() => {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uPulse: wireUniforms.current.uPulse,
        uTime: wireUniforms.current.uTime,
        uDim: wireUniforms.current.uDim,
        uColorA: { value: new THREE.Color('#ffb964') },
        uColorB: { value: new THREE.Color('#fff4de') },
      },
      vertexShader: `
        varying vec2 vUvRibbon;
        void main() {
          vUvRibbon = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform float uPulse;
        uniform float uTime;
        uniform float uDim;
        uniform vec3 uColorA;
        uniform vec3 uColorB;
        varying vec2 vUvRibbon;
        void main() {
          float edge = smoothstep(0.5, 0.12, abs(vUvRibbon.y - 0.5));
          float flow = 0.55 + 0.45 * sin(vUvRibbon.x * 46.0 - uTime * 2.6);
          float lit = 1.0 - smoothstep(uPulse, uPulse + 0.045, vUvRibbon.x);
          float core = edge * (0.45 + 0.55 * flow);
          vec3 col = mix(uColorA, uColorB, edge * 0.55);
          float alpha = edge * lit * (0.5 + 0.5 * flow);
          // 整体压一档亮度，把针叶从光带的白里让出来
          gl_FragColor = vec4(col * core * (0.55 + 1.15 * lit) * 0.66 * uDim, alpha * 0.8 * uDim);
        }
      `,
    });
  }, []);

  const { items, wireGeometries } = useMemo(() => {
    const perStrand = Math.round(CONFIG.counts.lights / LIGHT_STRANDS);
    const items: {
      chaosPos: THREE.Vector3;
      targetPos: THREE.Vector3;
      color: string;
      speed: number;
      timeOffset: number;
      currentPos: THREE.Vector3;
    }[] = [];
    const wires: THREE.Vector3[][] = [];

    for (let s = 0; s < LIGHT_STRANDS; s++) {
      const points = buildStrand(s, perStrand);
      wires.push(points);

      for (let i = 0; i < points.length; i++) {
        const targetPos = points[i];
        items.push({
          chaosPos: new THREE.Vector3(rnd(60), rnd(60), rnd(60)),
          targetPos,
          color: CONFIG.colors.lights[Math.floor(Math.random() * CONFIG.colors.lights.length)],
          speed: 1.2 + Math.random() * 2.4,
          timeOffset: Math.random() * 100,
          currentPos: targetPos.clone(),
        });
      }
    }

    // 光带往树里收一点点，宽度也收窄；每股绕的圈数略不同，叠起来才有层次
    const wireGeometries = wires.map((points, index) =>
      buildRibbonGeometry(
        points.map((p) => new THREE.Vector3(p.x * 0.985, p.y + 0.02, p.z * 0.985)),
        0.26 + index * 0.018
      )
    );

    return { items, wireGeometries };
  }, []);

  const wireRef = useRef<THREE.Group>(null);

  useFrame((rootState, delta) => {
    const group = groupRef.current;
    if (!group) return;

    const t = ignite.current;
    const time = rootState.clock.elapsedTime;
    // 第一拍：光沿电线从树脚跑到树顶
    const pulse = MathUtils.clamp(t / Math.max(INTRO_PLAN.pulseEnd, 0.001), 0, 1);
    wireUniforms.current.uPulse.value = pulse;
    wireUniforms.current.uTime.value = time;
    // 熄灯开关（Thumb_Down）：0 → 光带和灯珠一起灭，星还在
    const dim = lightsRef.current;
    wireUniforms.current.uDim.value = dim;
    // 光走过的位置以上，灯珠还没亮
    const pulseHeight = MathUtils.lerp(-13, 13, pulse);
    const lit = t > 0.0001;

    wireRef.current?.children.forEach((child) => {
      const mesh = child as THREE.Mesh;
      mesh.visible = lit;
    });

    group.children.forEach((child, i) => {
      const item = items[i];
      item.currentPos.lerp(lit ? item.targetPos : item.chaosPos, Math.min(1, delta * 6));

      const mesh = child as THREE.Mesh;
      mesh.position.copy(item.currentPos);

      // 灯珠只亮到光走过的位置，之后各自慢呼吸（过渡带 1.6 个单位，不再一颗颗硬切）
      const rawOn = MathUtils.clamp((pulseHeight - item.targetPos.y) / 1.6, 0, 1);
      const on = MathUtils.smoothstep(rawOn, 0, 1);
      const wave = (Math.sin(time * item.speed * 0.55 + item.timeOffset) + 1) / 2;
      const chase = Math.max(0, Math.sin(time * 0.9 - item.targetPos.y * 0.35));
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (mat) mat.emissiveIntensity = on * (0.8 + wave * 0.5 + chase * 0.45) * dim;
    });
  });

  return (
    <group>
      {!ghost && (
        <group ref={wireRef}>
          {wireGeometries.map((geometry, i) => (
            <mesh key={`wire-${i}`} geometry={geometry} material={wireMaterial} />
          ))}
        </group>
      )}
      <group ref={groupRef}>
        {items.map((item, i) => (
          <mesh key={i} scale={[0.13, 0.13, 0.13]} geometry={BULB_GEO}>
            <meshStandardMaterial
              color={item.color}
              emissive={item.color}
              emissiveIntensity={0}
              toneMapped={false}
              transparent={ghost}
              opacity={ghost ? 0.12 : 1}
            />
          </mesh>
        ))}
      </group>
    </group>
  );
};

// ---------------------------------------------------------------------------
// 树顶金星
// ---------------------------------------------------------------------------
const TopStar = ({ ignite, onWish }: { ignite: { current: number }; onWish: () => void }) => {
  const groupRef = useRef<THREE.Group>(null);
  const starMatRef = useRef<THREE.MeshStandardMaterial>(null);

  const starGeometry = useMemo(() => {
    const shape = new THREE.Shape();
    const outer = 1.25;
    const inner = 0.62;
    for (let i = 0; i < 10; i++) {
      const radius = i % 2 === 0 ? outer : inner;
      const angle = (i / 10) * Math.PI * 2 - Math.PI / 2;
      const x = radius * Math.cos(angle);
      const y = radius * Math.sin(angle);
      if (i === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    }
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: 0.36,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.08,
      bevelSegments: 3,
    });
    geo.center();
    return geo;
  }, []);

  const haloTexture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const grad = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
      grad.addColorStop(0, 'rgba(255, 244, 210, 0.95)');
      grad.addColorStop(0.28, 'rgba(255, 210, 122, 0.45)');
      grad.addColorStop(0.65, 'rgba(255, 190, 99, 0.1)');
      grad.addColorStop(1, 'rgba(255, 190, 99, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 128, 128);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
  }, []);

  useFrame((rootState, delta) => {
    const group = groupRef.current;
    if (!group) return;
    // 星是扁的，让它始终朝向镜头，再叠一点点缓慢摆动，避免某一瞬间看成一根金条
    group.lookAt(rootState.camera.position);
    group.rotation.z = Math.sin(rootState.clock.elapsedTime * 0.6) * 0.12;
    // 第二拍：光到顶，星亮到过曝，缩放再回弹一次
    const t = ignite.current;
    const k = MathUtils.clamp(
      (t - INTRO_PLAN.pulseEnd) / Math.max(INTRO_PLAN.igniteEnd - INTRO_PLAN.pulseEnd, 0.001),
      0,
      1
    );
    const on = t >= INTRO_PLAN.pulseEnd ? 1 : 0;
    const s = on * (1 + 0.15 * Math.sin(Math.PI * k));
    // delta 可能因切后台/掉帧变大，lerp 的 t 必须夹住，否则会放大到离谱
    group.scale.lerp(new THREE.Vector3(s, s, s), Math.min(1, delta * 8));
    if (starMatRef.current) starMatRef.current.emissiveIntensity = 1.5 + Math.sin(Math.PI * k) * 1.6;
  });

  return (
    <group ref={groupRef} position={[0, STAR_LOCAL_Y, 0]}>
      <Float speed={1.6} rotationIntensity={0.15} floatIntensity={0.25}>
        <mesh
          geometry={starGeometry}
          onClick={(e) => {
            e.stopPropagation();
            onWish();
          }}
          onPointerOver={() => {
            document.body.style.cursor = 'pointer';
          }}
          onPointerOut={() => {
            document.body.style.cursor = 'auto';
          }}
        >
          <meshStandardMaterial
            ref={starMatRef}
            color={CONFIG.colors.gold}
            emissive={CONFIG.colors.gold}
            emissiveIntensity={1.5}
            roughness={0.25}
            metalness={0.65}
          />
        </mesh>
        <sprite scale={[5.6, 5.6, 1]} position={[0, 0, -0.25]}>
          <spriteMaterial
            map={haloTexture}
            transparent
            opacity={0.78}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </sprite>
        <pointLight color={CONFIG.colors.gold} intensity={7.5} distance={40} />
      </Float>
    </group>
  );
};

// ---------------------------------------------------------------------------
// 绕树盘旋上升的粒子流（暖金 / 冷白混着来）
// ---------------------------------------------------------------------------
const Updraft = () => {
  const materialRef = useRef<PointsMaterialHandle | null>(null);

  const { positions, phases, speeds, radii, sizes, tints } = useMemo(() => {
    const count = 900;
    const positions = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const speeds = new Float32Array(count);
    const radii = new Float32Array(count);
    const sizes = new Float32Array(count);
    const tints = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      positions[i * 3] = rnd(1);
      positions[i * 3 + 1] = 0;
      positions[i * 3 + 2] = rnd(1);

      phases[i] = Math.random();
      speeds[i] = 0.7 + Math.random() * 1.9;
      radii[i] = 4.5 + Math.pow(Math.random(), 0.55) * 13;
      sizes[i] = 0.45 + Math.random() * 1.0;
      tints[i] = Math.random() > 0.7 ? 1 : 0;
    }
    return { positions, phases, speeds, radii, sizes, tints };
  }, []);

  useFrame((rootState) => {
    const m = materialRef.current;
    if (m) m.uTime = rootState.clock.elapsedTime;
  });

  return (
    <points>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
        <bufferAttribute attach="attributes-aPhase" args={[phases, 1]} />
        <bufferAttribute attach="attributes-aSpeed" args={[speeds, 1]} />
        <bufferAttribute attach="attributes-aRadius" args={[radii, 1]} />
        <bufferAttribute attach="attributes-aSize" args={[sizes, 1]} />
        <bufferAttribute attach="attributes-aTint" args={[tints, 1]} />
      </bufferGeometry>
      {/* @ts-expect-error 自定义 shader 材质，挂到 three 的 points 上 */}
      <updraftMaterial ref={materialRef} transparent depthWrite={false} blending={THREE.AdditiveBlending} />
    </points>
  );
};

// ---------------------------------------------------------------------------
// 全局飘雪
// ---------------------------------------------------------------------------
const Snowfall = ({ boost }: { boost: { current: number } }) => {
  const materialRef = useRef<PointsMaterialHandle | null>(null);
  // 自己的时间：boost 越大雪下得越急（风、旋、下落都是同一个 uTime 驱动的）
  const snowTime = useRef(0);

  const { positions, speeds, sizes, phases } = useMemo(() => {
    const count = CONFIG.counts.snow;
    const positions = new Float32Array(count * 3);
    const speeds = new Float32Array(count);
    const sizes = new Float32Array(count);
    const phases = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      positions[i * 3] = rnd(130);
      positions[i * 3 + 1] = rnd(120);
      positions[i * 3 + 2] = rnd(80) - 14;
      speeds[i] = 1.1 + Math.random() * 2.4;
      sizes[i] = 0.55 + Math.random() * 1.9;
      phases[i] = Math.random() * Math.PI * 2;
    }
    return { positions, speeds, sizes, phases };
  }, []);

  useFrame((_, delta) => {
    const m = materialRef.current;
    if (!m) return;
    snowTime.current += Math.min(delta, 0.05) * boost.current;
    m.uTime = snowTime.current;
    m.uSizeMul = 1 + (boost.current - 1) * 0.45;
  });

  return (
    <points>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
        <bufferAttribute attach="attributes-aSpeed" args={[speeds, 1]} />
        <bufferAttribute attach="attributes-aSize" args={[sizes, 1]} />
        <bufferAttribute attach="attributes-aPhase" args={[phases, 1]} />
      </bufferGeometry>
      {/* @ts-expect-error 自定义 shader 材质，挂到 three 的 points 上 */}
      <snowMaterial
        ref={materialRef}
        uColor={new THREE.Color(CONFIG.colors.snow)}
        transparent
        depthWrite={false}
      />
    </points>
  );
};

// ---------------------------------------------------------------------------
// 雪地：一圈柔和的冷光，给场景一点落地感
// ---------------------------------------------------------------------------
const SnowGround = () => {
  const uniforms = useMemo(
    () => ({
      uInner: { value: new THREE.Color('#33486b') },
      uOuter: { value: new THREE.Color('#05070d') },
    }),
    []
  );

  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -17.8, 0]}>
      <circleGeometry args={[95, 64]} />
      <shaderMaterial
        uniforms={uniforms}
        transparent
        depthWrite={false}
        vertexShader={/* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `}
        fragmentShader={/* glsl */ `
          uniform vec3 uInner;
          uniform vec3 uOuter;
          varying vec2 vUv;
          void main() {
            float d = length(vUv - vec2(0.5)) * 2.0;
            float glow = pow(1.0 - clamp(d, 0.0, 1.0), 2.6);
            vec3 base = mix(uOuter, uInner, glow);
            // 树下的暖光洒在雪地上
            vec3 warm = mix(base, vec3(0.30, 0.22, 0.12), pow(glow, 3.2) * 0.75);
            gl_FragColor = vec4(warm, clamp(glow * 1.05, 0.0, 1.0));
          }
        `}
      />
    </mesh>
  );
};

// ---------------------------------------------------------------------------
// 夜空渐变球
// ---------------------------------------------------------------------------
const Backdrop = () => {
  const uniforms = useMemo(
    () => ({
      uTop: { value: new THREE.Color(CONFIG.colors.zenith) },
      uBottom: { value: new THREE.Color(CONFIG.colors.horizon) },
    }),
    []
  );

  return (
    <mesh scale={[320, 320, 320]}>
      <sphereGeometry args={[1, 32, 24]} />
      <shaderMaterial
        uniforms={uniforms}
        side={THREE.BackSide}
        depthWrite={false}
        vertexShader={/* glsl */ `
          varying vec3 vPos;
          void main() {
            vPos = position;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `}
        fragmentShader={/* glsl */ `
          uniform vec3 uTop;
          uniform vec3 uBottom;
          varying vec3 vPos;
          void main() {
            float h = clamp(normalize(vPos).y * 1.6 + 0.35, 0.0, 1.0);
            gl_FragColor = vec4(mix(uBottom, uTop, h), 1.0);
          }
        `}
      />
    </mesh>
  );
};

// ---------------------------------------------------------------------------
// 点一下树顶的金星，许个愿：金色粒子从星下炸开
// ---------------------------------------------------------------------------
const WishBurst = ({ trigger, duration = 3 }: { trigger: number; duration?: number }) => {
  const uniforms = useMemo(
    () => ({ uAge: { value: 99 }, uDuration: { value: duration } }),
    [duration]
  );

  const { zeros, dirs, speeds } = useMemo(() => {
    const count = 320;
    const zeros = new Float32Array(count * 3);
    const dirs = new Float32Array(count * 3);
    const speeds = new Float32Array(count);
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      v.set(rnd(1), rnd(1), rnd(1)).normalize();
      dirs[i * 3] = v.x * 1.1;
      dirs[i * 3 + 1] = Math.abs(v.y) * 1.5 + 0.25;
      dirs[i * 3 + 2] = v.z * 1.1;
      speeds[i] = 4 + Math.random() * 9;
    }
    return { zeros, dirs, speeds };
  }, []);

  useEffect(() => {
    if (trigger > 0) uniforms.uAge.value = 0;
  }, [trigger, uniforms]);

  useFrame((_, delta) => {
    if (uniforms.uAge.value < uniforms.uDuration.value) uniforms.uAge.value += delta;
  });

  return (
    <points position={[0, STAR_LOCAL_Y, 0]}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[zeros, 3]} />
        <bufferAttribute attach="attributes-aDir" args={[dirs, 3]} />
        <bufferAttribute attach="attributes-aSpeed" args={[speeds, 1]} />
      </bufferGeometry>
      <shaderMaterial
        uniforms={uniforms}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        vertexShader={/* glsl */ `
          uniform float uAge;
          uniform float uDuration;
          attribute vec3 aDir;
          attribute float aSpeed;

          varying float vAlpha;

          void main() {
            float age = max(uAge, 0.0);
            // 归一化年龄：点火那一次只有 0.8s，点星仍是 3s
            float k = clamp(age / max(uDuration, 0.001), 0.0, 1.0);
            vec3 p = aDir * aSpeed * age * (1.0 - age * 0.16);
            p.y -= 2.4 * age * age;

            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_PointSize = (46.0 / -mv.z) * (1.0 - smoothstep(0.4, 0.95, k));
            gl_Position = projectionMatrix * mv;

            vAlpha = 1.0 - smoothstep(0.22, 0.95, k);
          }
        `}
        fragmentShader={/* glsl */ `
          varying float vAlpha;

          void main() {
            float r = distance(gl_PointCoord, vec2(0.5));
            if (r > 0.5) discard;
            float core = smoothstep(0.5, 0.0, r);
            vec3 color = mix(vec3(1.0, 0.72, 0.32), vec3(1.0, 0.96, 0.82), core);
            gl_FragColor = vec4(color, core * core * vAlpha * 0.95);
          }
        `}
      />
    </points>
  );
};

// ---------------------------------------------------------------------------
// 点火那一爆：光到顶时，复用许愿粒子炸一圈（独立实例，不抢点星的触发）
// ---------------------------------------------------------------------------
const IgniteBurst = ({ ignite }: { ignite: { current: number } }) => {
  const [trigger, setTrigger] = useState(0);
  const fired = useRef(false);

  useFrame(() => {
    const t = ignite.current;
    if (t >= INTRO_PLAN.pulseEnd && !fired.current) {
      fired.current = true;
      setTrigger((value) => value + 1);
    }
    if (t <= 0.0001 && fired.current) fired.current = false;
  });

  return <WishBurst trigger={trigger} duration={0.8} />;
};

// ---------------------------------------------------------------------------
// 时间轴：唯一时钟，0→1 走完整段四拍
// ---------------------------------------------------------------------------
const IntroClock = ({
  ignite,
  disperse,
}: {
  ignite: { current: number };
  disperse: { current: boolean };
}) => {
  useFrame((_, delta) => {
    // 验收抓帧用：?introFreeze=0.33 把四拍定格在那一刻，方便逐帧截图
    if (INTRO_FREEZE !== null) {
      ignite.current = INTRO_FREEZE;
      return;
    }
    // 首帧/切后台回来时 delta 可能是好几秒，不夹住的话四拍会被一步跳过，
    // 慢机器上等于没有开场动画。夹到 50ms，保证每一拍都真的被画出来。
    const dt = Math.min(delta, 0.05);

    // 散开：时间轴往回走，光从树顶退回树脚，碎钻顺着来路飞回原位
    if (disperse.current) {
      ignite.current = Math.max(0, ignite.current - dt / (INTRO_PLAN.disperse * INTRO_SLOW));
      if (ignite.current <= 0) disperse.current = false;
      return;
    }

    if (ignite.current <= 0 || ignite.current >= 1) return;
    ignite.current = Math.min(1, ignite.current + dt / (INTRO_PLAN.total * INTRO_SLOW));
  });

  return null;
};

// ---------------------------------------------------------------------------
// 主场景
// ---------------------------------------------------------------------------
const Experience = ({
  sceneState,
  ignite,
  disperse,
  speedRef,
  gatherRef,
  wishKey,
  onWish,
  compact,
  lightsRef,
  snowBoostRef,
  viewResetRef,
}: {
  sceneState: SceneState;
  ignite: { current: number };
  disperse: { current: boolean };
  speedRef: { current: number };
  gatherRef: { current: GatherState };
  wishKey: number;
  onWish: () => void;
  compact: boolean;
  lightsRef: { current: number };
  snowBoostRef: { current: number };
  viewResetRef: { current: number };
}) => {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);

  useFrame(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    // Pointing_Up：把镜头放回正面初始机位
    if (viewResetRef.current > 0) {
      viewResetRef.current = 0;
      controls.object.position.set(0, 3, 42);
      controls.target.set(0, -3, 0);
      controls.update();
    }
    const drift = sceneState === 'FORMED' ? 0.0018 : 0.0006;
    controls.setAzimuthalAngle(controls.getAzimuthalAngle() + drift + speedRef.current);
    controls.update();
  });

  return (
    <>
      <PerspectiveCamera makeDefault position={[0, 3, 42]} fov={42} />
      <IntroClock ignite={ignite} disperse={disperse} />
      <OrbitControls
        ref={controlsRef}
        target={[0, -3, 0]}
        enablePan={false}
        enableZoom
        minDistance={24}
        maxDistance={78}
        enableDamping
        dampingFactor={0.06}
        maxPolarAngle={Math.PI / 1.75}
      />

      <Backdrop />
      <fog attach="fog" args={['#050a14', 40, 165]} />
      <Stars radius={130} depth={60} count={4200} factor={3.4} saturation={0} fade speed={0.6} />

      {/* 雪地：一层柔光当积雪面，倒影只做灯那一层（见树组里的 ghost 灯串） */}
      <SnowGround />

      <ambientLight intensity={0.5} color="#22304a" />
      <hemisphereLight args={['#2a3b57', '#05070c', 0.7]} />
      <pointLight position={[26, 30, 24]} intensity={90} color={CONFIG.colors.warm} distance={120} />
      <pointLight position={[-30, 8, -26]} intensity={45} color="#7f9fd0" distance={110} />
      <pointLight position={[0, -14, 18]} intensity={26} color="#ffffff" distance={80} />

      <group position={[0, -6, 0]}>
        <Foliage ignite={ignite} gatherRef={gatherRef} />
        <SnowDust ignite={ignite} />
        <Suspense fallback={null}>
          <ChristmasElements ignite={ignite} />
          <FairyLights ignite={ignite} lightsRef={lightsRef} />
          {/* 灯串沿地面镜像下去，压暗，透过雪地柔光当"倒影"用；手机上省掉 */}
          {!compact && (
            <group position={[0, -24.8, 0]} scale={[1, -1, 1]}>
              <FairyLights ignite={ignite} ghost lightsRef={lightsRef} />
            </group>
          )}
          <TopStar ignite={ignite} onWish={onWish} />
        </Suspense>
        <Sparkles count={220} scale={44} size={4} speed={0.9} opacity={0.45} color={CONFIG.colors.snow} />
        <WishBurst trigger={wishKey} />
        <IgniteBurst ignite={ignite} />
      </group>

      <Updraft />
      <Snowfall boost={snowBoostRef} />
      {compact ? (
        <EffectComposer>
          <Bloom luminanceThreshold={0.82} luminanceSmoothing={0.25} intensity={0.8} radius={0.7} mipmapBlur />
          <Vignette eskil={false} offset={0.18} darkness={1.05} />
        </EffectComposer>
      ) : (
        <EffectComposer>
          <Bloom luminanceThreshold={0.82} luminanceSmoothing={0.25} intensity={0.8} radius={0.7} mipmapBlur />
          {/* 焦点锁在树上：树是实的，落到镜头前的雪和远处的雪地会虚掉 */}
          <DepthOfField focusDistance={0.021} focalLength={0.045} bokehScale={0.6} height={480} />
          <Vignette eskil={false} offset={0.18} darkness={1.05} />
        </EffectComposer>
      )}
    </>
  );
};

// 模型自带的 7 个手势（labels.txt 顺序：None, Closed_Fist, Open_Palm, Pointing_Up, Thumb_Down, Thumb_Up, Victory, ILoveYou）
const GESTURE_ACTIONS = [
  'Open_Palm',
  'Closed_Fist',
  'Pointing_Up',
  'Thumb_Down',
  'Thumb_Up',
  'Victory',
  'ILoveYou',
];
const GESTURE_LABELS: Record<string, string> = {
  Open_Palm: 'OPEN PALM',
  Closed_Fist: 'CLOSED FIST',
  Pointing_Up: 'POINTING UP',
  Thumb_Down: 'THUMB DOWN',
  Thumb_Up: 'THUMB UP',
  Victory: 'VICTORY',
  ILoveYou: 'I LOVE YOU',
};

// ---------------------------------------------------------------------------
// 手势控制器：模型本地加载，离开时彻底释放摄像头
// ---------------------------------------------------------------------------
const GestureController = ({
  onGesture,
  onMove,
  onStatus,
  onAction,
  debug,
  retryKey,
}: {
  onGesture: (state: SceneState, hand: { x: number; y: number }) => void;
  onMove: (speed: number) => void;
  onStatus: (text: string) => void;
  onAction: (category: string) => void;
  debug: boolean;
  retryKey: number;
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const callbacks = useRef({ onGesture, onMove, onStatus, onAction });
  callbacks.current = { onGesture, onMove, onStatus, onAction };

  // 只在重试时重建识别器；debug 开关不能进依赖，否则每次点 DEBUG 都会重开摄像头
  const debugRef = useRef(debug);
  debugRef.current = debug;

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;

    let recognizer: GestureRecognizer | null = null;
    let stream: MediaStream | null = null;
    let raf = 0;
    let alive = true;
    let lastRun = 0;
    let smooth = 0;
    let lastStatus = '';
    // 手势去抖：同一个手势要连续两帧都认出来、且距上次触发超过 400ms 才生效
    let lastCategory = '';
    let streak = 0;
    let lastToggle = 0;
    // 边沿触发：同一个手势按住不放只算一次，必须松手/换手势后才算下一次
    let firedCategory = '';
    let lastSeen = 0;
    // 推理帧率：写在状态条上，用来判断是模型没抓到还是阈值太严
    let inferFrames = 0;
    let inferFps = 0;
    let inferStatsAt = 0;
    // 进到「AI READY」的时刻，用来判断摄像头是不是一直没画面
    let readyAt = 0;

    const status = (text: string) => {
      if (text !== lastStatus) {
        lastStatus = text;
        callbacks.current.onStatus(text);
      }
    };

    const loop = () => {
      if (!alive) return;
      raf = requestAnimationFrame(loop);

      if (!recognizer || !video || !canvas) return;

      if (video.videoWidth === 0) {
        // 视频一直没出画面：别让状态停在「AI READY」假装就绪
        if (readyAt && performance.now() - readyAt > 5000) {
          readyAt = 0;
          status('ERROR: 摄像头没有画面 · 点这里重试');
        }
        return;
      }

      // 手势识别没必要跑满 60 帧
      const now = performance.now();
      if (now - lastRun < 33) return;
      lastRun = now;

      inferFrames += 1;
      if (now - inferStatsAt > 900) {
        inferFps = Math.round((inferFrames * 1000) / (now - inferStatsAt));
        inferFrames = 0;
        inferStatsAt = now;
      }

      let results: ReturnType<GestureRecognizer['recognizeForVideo']>;
      try {
        results = recognizer.recognizeForVideo(video, now);
      } catch {
        // 推理中途挂掉：停掉这一轮循环，把状态交还给用户点重试
        alive = false;
        cancelAnimationFrame(raf);
        status('ERROR: 手势识别中断 · 点这里重试');
        return;
      }
      const ctx = canvas.getContext('2d');

      if (ctx) {
        if (debugRef.current) {
          if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
            canvas.width = video.videoWidth;
            canvas.height = video.videoHeight;
          }
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          const drawing = new DrawingUtils(ctx);
          for (const landmarks of results.landmarks ?? []) {
            drawing.drawConnectors(landmarks, GestureRecognizer.HAND_CONNECTIONS, {
              color: '#ffd27a',
              lineWidth: 2,
            });
            drawing.drawLandmarks(landmarks, { color: '#ff9d8f', lineWidth: 1 });
          }
        }
      }

      const gesture = results.gestures?.[0]?.[0];
      const nowMs = performance.now();
      // MediaPipe 手势模型自带 7 类：Closed_Fist / Open_Palm / Pointing_Up / Thumb_Down / Thumb_Up / Victory(比耶) / ILoveYou
      const isAction = !!gesture && GESTURE_ACTIONS.includes(gesture.categoryName);
      // 掌心位置：既用来轻微带一下视角，也让爆开的粒子先从手掌那边聚拢
      const palm = results.landmarks?.[0]?.[0];

      if (gesture && gesture.score > 0.45 && isAction) {
        lastSeen = nowMs;
        if (gesture.categoryName === lastCategory) streak += 1;
        else {
          lastCategory = gesture.categoryName;
          streak = 1;
        }
        // 只在「刚认出来」那一下触发：按住不放不会每隔 300ms 重来一次
        if (streak >= 2 && gesture.categoryName !== firedCategory && nowMs - lastToggle > 300) {
          lastToggle = nowMs;
          firedCategory = gesture.categoryName;
          if (gesture.categoryName === 'Open_Palm' || gesture.categoryName === 'Closed_Fist') {
            callbacks.current.onGesture(gesture.categoryName === 'Open_Palm' ? 'CHAOS' : 'FORMED', {
              x: palm?.x ?? 0.5,
              y: palm?.y ?? 0.5,
            });
          } else {
            // 其余 5 个手势只触发各自的小动作，不改树的聚合状态
            callbacks.current.onAction(gesture.categoryName);
          }
        }
        status(
          `DETECTED: ${GESTURE_LABELS[gesture.categoryName] ?? gesture.categoryName} · ${gesture.score.toFixed(2)} · ${inferFps}fps`,
        );
      } else {
        streak = 0;
        lastCategory = '';
        // 手离开画面半秒以上，允许同一个手势再次触发
        if (nowMs - lastSeen > 500) firedCategory = '';
      }

      if (palm) {
        const offset = 0.5 - palm.x;
        const raw = Math.abs(offset) > 0.05 ? -offset * 0.13 : 0;
        smooth += (raw - smooth) * 0.18;
        callbacks.current.onMove(smooth);
        if (!gesture || gesture.score <= 0.45 || !isAction) {
          status('AI READY: HAND TRACKED');
        }
      } else {
        smooth *= 0.85;
        callbacks.current.onMove(smooth);
        status(`AI READY: SHOW HAND · ${inferFps}fps`);
      }
    };

    const setup = async () => {
      try {
        // 先要摄像头、再下模型：权限被拒时没必要白拉 8MB
        if (!navigator.mediaDevices?.getUserMedia) {
          status(
            window.isSecureContext
              ? 'ERROR: 这台设备没有可用的摄像头接口'
              : 'ERROR: 需要 https 或 localhost（当前地址不安全）'
          );
          return;
        }

        status('REQUESTING CAMERA...');
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });
        } catch (error) {
          const name = error instanceof Error ? error.name : 'Error';
          const denied =
            name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError';
          if (denied) {
            // Electron 之类内嵌窗口自己就会拒掉摄像头请求，而且不给弹窗
            const host = /Electron/i.test(navigator.userAgent) ? '内置窗口不允许用摄像头，请用 Chrome / Edge 打开' : '摄像头被拒绝 · 点这里重试';
            status(`ERROR: ${host}`);
          } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
            status('ERROR: 没找到摄像头');
          } else if (name === 'NotReadableError' || name === 'TrackStartError') {
            status('ERROR: 摄像头被别的程序占用');
          } else {
            status(`ERROR: ${error instanceof Error ? error.message : '获取摄像头失败'}`);
          }
          return;
        }

        if (!alive) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        if (video) {
          video.srcObject = stream;
          try {
            await video.play();
          } catch {
            // autoplay 被拦或者解码失败：说清楚，别假装就绪
            status('ERROR: 视频画面没能播放 · 点这里重试');
            stream.getTracks().forEach((track) => track.stop());
            stream = null;
            return;
          }
        }

        status('LOADING GESTURE AI...');
        const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
        const create = (delegate: 'GPU' | 'CPU') =>
          GestureRecognizer.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: MODEL_PATH, delegate },
            runningMode: 'VIDEO',
            numHands: 1,
            // 侧对、逆光、手离得远时默认 0.5 的阈值容易漏检，放宽一点更宽容
            minHandDetectionConfidence: 0.4,
            minHandPresenceConfidence: 0.4,
            minTrackingConfidence: 0.4,
          });

        let created: GestureRecognizer;
        try {
          created = await create('GPU');
        } catch {
          // 没有可用 GPU / 远程桌面里 delegate 起不来时，退回 CPU 再试一次
          created = await create('CPU');
        }
        recognizer = created;
        if (!alive) {
          created.close();
          recognizer = null;
          return;
        }
        readyAt = performance.now();

        status(`AI READY: SHOW HAND · ${inferFps}fps`);
        loop();
      } catch (error) {
        status(`ERROR: ${error instanceof Error ? error.message : 'MODEL FAILED'}`);
      }
    };

    setup();

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((track) => track.stop());
      recognizer?.close();
    };
  }, [retryKey]);

  return (
    <>
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        style={{
          position: 'fixed',
          top: 0,
          right: 0,
          width: '1px',
          height: '1px',
          opacity: 0,
          pointerEvents: 'none',
          zIndex: -1,
          transform: 'scaleX(-1)',
        }}
      />
      {/* 打开 DEBUG 才露出这块小窗：自己的手 + 骨架 + 识别到的手势 */}
      <div className={`debug-panel ${debug ? 'is-open' : ''}`}>
        <div className="debug-panel-header">
          <span>HAND TRACKING</span>
          <span>MIRRORED</span>
        </div>
        <canvas ref={canvasRef} className="debug-canvas" />
        <RenderFpsBadge />
      </div>
    </>
  );
};

// ---------------------------------------------------------------------------
// 竖屏时自动加大视野，别把树裁掉
// ---------------------------------------------------------------------------
const ResponsiveFov = () => {
  const { camera, size } = useThree();
  const baseFov = useRef(42);

  useEffect(() => {
    const aspect = size.width / Math.max(size.height, 1);
    baseFov.current = aspect < 1 ? Math.min(78, 42 / Math.max(aspect, 0.5)) : 42;
  }, [size]);

  useFrame((rootState) => {
    const cam = camera as THREE.PerspectiveCamera;
    // 极慢的呼吸式微推，像镜头在找焦点，而不是死盯着一个画面
    const breathe = Math.sin(rootState.clock.elapsedTime * 0.28) * 1.15;
    cam.fov = baseFov.current + breathe;
    cam.updateProjectionMatrix();
  });

  return null;
};

// ---------------------------------------------------------------------------
// 渲染帧率读数（只给 DEBUG 面板看，用来和识别帧率对照）
// 计数放在 Canvas 内部，数的就是场景真正渲染了多少帧
// ---------------------------------------------------------------------------
const renderFps = { value: 0 };

const RenderFpsCounter = memo(() => {
  const frames = useRef(0);
  const since = useRef(0);

  useFrame(({ clock }) => {
    frames.current += 1;
    const now = clock.elapsedTime;
    if (now - since.current >= 1) {
      renderFps.value = Math.round(frames.current / (now - since.current));
      frames.current = 0;
      since.current = now;
    }
  });

  return null;
});

const RenderFpsBadge = memo(() => {
  const [fps, setFps] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => setFps(renderFps.value), 500);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="debug-panel-footer">
      <span>RENDER</span>
      <span>{fps} FPS</span>
    </div>
  );
});

// ---------------------------------------------------------------------------
// 背景音乐：内置三首音乐盒循环曲（由 scripts/gen-music.py 合成，无版权顾虑）
// + 可选自备的 Last Christmas；点按钮选曲，浏览器要求手势后才能出声
// ---------------------------------------------------------------------------
type MusicTrack = { id: string; title: string; short: string; src: string; hint?: string };
const MUSIC_TRACKS: MusicTrack[] = [
  { id: 'silent-night', title: 'Silent Night · 平安夜', short: 'Silent Night', src: `${ASSET_BASE}audio/silent-night.wav` },
  { id: 'jingle-bells', title: 'Jingle Bells · 铃儿响叮当', short: 'Jingle Bells', src: `${ASSET_BASE}audio/jingle-bells.wav` },
  { id: 'snowy-lullaby', title: 'Snowy Night Lullaby · 雪夜摇篮曲（原创）', short: 'Snowy Lullaby', src: `${ASSET_BASE}audio/snowy-night-lullaby.wav` },
  {
    id: 'last-christmas',
    title: 'Last Christmas（自备音源）',
    short: 'Last Christmas',
    src: `${ASSET_BASE}audio/last-christmas.mp3`,
    hint: '需自备 public/audio/last-christmas.mp3',
  },
];
const MUSIC_VOLUME = 0.3;

// ---------------------------------------------------------------------------
// 应用入口
// ---------------------------------------------------------------------------
export default function SnowyChristmasTree() {
  // 开场先散开成粒子云，四拍动效由 ignite 这一个时钟推进（见 INTRO）
  const [sceneState, setSceneState] = useState<SceneState>('CHAOS');
  const igniteRef = useRef(0);
  // true 时时间轴往回走：散开不再是瞬间消失，而是光退回树脚、碎钻飞回原位
  const disperseRef = useRef(false);
  const [aiStatus, setAiStatus] = useState('AI STANDBY');
  const [debugMode, setDebugMode] = useState(false);
  const [compact, setCompact] = useState(false);
  // 摄像头出错时点一下重试，而不是让人刷新页面
  const [aiRetry, setAiRetry] = useState(0);

  const speedRef = useRef(0);
  // 手势汇聚的落点：手一握，粒子先被吸到手掌对应的位置
  const gatherRef = useRef<GatherState>({ x: 0, y: -2, z: 5, strength: 0 });
  // 点金星许愿：换一个 key 就重新放一次粒子
  const [wishKey, setWishKey] = useState(0);
  const [wishText, setWishText] = useState('');
  // 手势小动作的状态：灯光开关（0 灭 / 1 亮）、大雪倍率、视角回正计数
  const lightsRef = useRef(1);
  const snowBoostRef = useRef(1);
  const viewResetRef = useRef(0);

  const handleGesture = (next: SceneState, hand: { x: number; y: number }) => {
    if (next === 'FORMED') {
      // 每次重放都从头走四拍
      igniteRef.current = 0.0001;
      setSceneState('FORMED');
      gatherRef.current = {
        x: (0.5 - hand.x) * 16,
        y: 8 - hand.y * 14,
        z: 6,
        strength: 1,
      };
    } else {
      // 已经在散开了就别重复触发
      if (igniteRef.current > 0) disperseRef.current = true;
      setSceneState('CHAOS');
    }
  };

  const wishTimer = useRef<number | undefined>(undefined);

  const showToast = (text: string) => {
    setWishText(text);
    window.clearTimeout(wishTimer.current);
    wishTimer.current = window.setTimeout(() => setWishText(''), 4200);
  };

  const handleWish = () => {
    setWishKey((value) => value + 1);
    showToast('Merry Christmas · 愿你所愿皆成');
  };

  // 手势小动作分发：握拳/张掌走 handleGesture，其余 5 类走这里
  const handleGestureAction = (category: string) => {
    if (category === 'Victory') {
      handleWish();
    } else if (category === 'Thumb_Up') {
      setWishKey((value) => value + 1);
      showToast('Merry Christmas · 好事发生');
    } else if (category === 'Pointing_Up') {
      viewResetRef.current += 1;
      showToast('视角已回正');
    } else if (category === 'Thumb_Down') {
      lightsRef.current = lightsRef.current > 0.5 ? 0 : 1;
      showToast(lightsRef.current > 0.5 ? '灯又亮起来了' : '熄灯 · 夜色正好');
    } else if (category === 'ILoveYou') {
      snowBoostRef.current = snowBoostRef.current > 1.5 ? 1 : 2.2;
      showToast(snowBoostRef.current > 1.5 ? 'Love you · 大雪纷飞' : '雪小下来了');
    }
  };

  // 组件卸载时把还没走完的 toast 计时器清掉，避免 setState on unmounted
  useEffect(() => () => window.clearTimeout(wishTimer.current), []);

  // --- 背景音乐：默认关（浏览器禁止自动出声）；点按钮选曲，切后台自动停 ---
  const audioRef = useRef<HTMLAudioElement>(null);
  const [musicOn, setMusicOn] = useState(false);
  const [musicMissing, setMusicMissing] = useState(false);
  const [musicOpen, setMusicOpen] = useState(false);
  const [musicIndex, setMusicIndex] = useState(0);
  // 本地音乐：只活在当前页面里（blob URL），不上传、不落盘
  const [customTrack, setCustomTrack] = useState<MusicTrack | null>(null);
  const customUrlRef = useRef<string | null>(null);
  const fadeRamp = useRef(0);
  const tracks = customTrack ? [...MUSIC_TRACKS, customTrack] : MUSIC_TRACKS;
  const currentTrack = tracks[Math.min(musicIndex, tracks.length - 1)] ?? MUSIC_TRACKS[0];

  const fadeMusicTo = (el: HTMLAudioElement, target: number, ms: number, done?: () => void) => {
    window.cancelAnimationFrame(fadeRamp.current);
    const from = el.volume;
    const start = performance.now();
    const step = (t: number) => {
      const k = Math.min(1, (t - start) / ms);
      el.volume = Math.min(1, Math.max(0, from + (target - from) * k));
      if (k < 1) fadeRamp.current = window.requestAnimationFrame(step);
      else done?.();
    };
    fadeRamp.current = window.requestAnimationFrame(step);
  };

  // 初始把第一首的地址挂到 audio 上；之后换曲全部走 playTrack 手动改 src
  useEffect(() => {
    const el = audioRef.current;
    if (el && !el.getAttribute('src')) el.src = MUSIC_TRACKS[0].src;
  }, []);

  const startTrack = (track: MusicTrack, index: number) => {
    const el = audioRef.current;
    if (!el) return;
    setMusicOpen(false);
    // 同一首（索引和 src 都没变）才算"再点当前曲目 = 暂停"
    const same = index === musicIndex && el.getAttribute('src') === track.src;
    if (same && musicOn) {
      setMusicOn(false);
      fadeMusicTo(el, 0, 400, () => el.pause());
      return;
    }
    setMusicMissing(false);
    if (!same) {
      window.cancelAnimationFrame(fadeRamp.current);
      el.pause();
      el.src = track.src;
      el.load();
      setMusicIndex(index);
    }
    el.volume = 0;
    el.play()
      .then(() => {
        setMusicOn(true);
        fadeMusicTo(el, MUSIC_VOLUME, 700);
      })
      .catch(() => {
        setMusicOn(false);
        setMusicMissing(true);
      });
  };

  const playTrack = (index: number) => {
    startTrack(tracks[index], index);
  };

  // MUSIC 菜单里的「上传本地音乐」：选完立刻循环播放，再选一首会替换掉上一首
  const handleLocalUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const oldUrl = customUrlRef.current;
    const url = URL.createObjectURL(file);
    customUrlRef.current = url;
    if (oldUrl) window.setTimeout(() => URL.revokeObjectURL(oldUrl), 1500);
    const base = file.name.replace(/\.[^.\\/]+$/, '') || '本地音乐';
    const track: MusicTrack = {
      id: 'local',
      title: `${base}（本地）`,
      short: base.length > 16 ? `${base.slice(0, 16)}…` : base,
      src: url,
      hint: '本地文件，仅在本页播放，刷新后需要重新选择',
    };
    setCustomTrack(track);
    startTrack(track, MUSIC_TRACKS.length);
  };

  // 卸载时释放 blob URL
  useEffect(
    () => () => {
      if (customUrlRef.current) URL.revokeObjectURL(customUrlRef.current);
    },
    []
  );

  useEffect(() => {
    const onVisibility = () => {
      const el = audioRef.current;
      if (!el) return;
      if (document.hidden) {
        el.pause();
      } else if (musicOn) {
        el.volume = MUSIC_VOLUME;
        el.play().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [musicOn]);

  // 卸载时停掉还没走完的淡入淡出
  useEffect(() => () => window.cancelAnimationFrame(fadeRamp.current), []);

  // 挂载即起算：没有 1.5s 空等（INTRO.mode = 'off' 时直接静帧，供截图验收）
  useEffect(() => {
    if (INTRO.mode === 'off') {
      igniteRef.current = 1;
      setSceneState('FORMED');
      return;
    }
    if (!INTRO.auto) {
      // 不自动播：首屏停在散开的粒子云，握拳（或点 ASSEMBLE）再从星尘聚成树
      igniteRef.current = 0;
      setSceneState('CHAOS');
      return;
    }
    igniteRef.current = 0.0001;
    setSceneState('FORMED');
  }, []);

  useEffect(() => {
    const onResize = () => setCompact(window.innerWidth < 760);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isError = aiStatus.startsWith('ERROR');
  const isReady = aiStatus.startsWith('AI READY') || aiStatus.startsWith('DETECTED');

  return (
    <div style={{ width: '100vw', height: '100vh', background: '#04060c', position: 'relative', overflow: 'hidden' }}>
      {/* 背景音乐：src 由 playTrack 切换；loop 循环；文件缺失时 onError 会把按钮标成 NO MUSIC */}
      <audio
        ref={audioRef}
        loop
        preload="none"
        onError={() => {
          setMusicOn(false);
          setMusicMissing(true);
        }}
      />
      <div style={{ position: 'absolute', inset: 0, zIndex: 1 }}>
        <Canvas
          dpr={DPR_OVERRIDE ?? (compact ? [1, 1.6] : [1, 2])}
          gl={{ antialias: true, toneMapping: THREE.ReinhardToneMapping, toneMappingExposure: 1.05 }}
        >
          <ResponsiveFov />
          <RenderFpsCounter />
          <Experience
            sceneState={sceneState}
            ignite={igniteRef}
            disperse={disperseRef}
            speedRef={speedRef}
            gatherRef={gatherRef}
            wishKey={wishKey}
            onWish={handleWish}
            compact={compact}
            lightsRef={lightsRef}
            snowBoostRef={snowBoostRef}
            viewResetRef={viewResetRef}
          />
        </Canvas>
      </div>

      <GestureController
        onGesture={handleGesture}
        onMove={(speed) => {
          speedRef.current = speed;
        }}
        onStatus={setAiStatus}
        onAction={handleGestureAction}
        debug={debugMode}
        retryKey={aiRetry}
      />

      <div className="hud-scrim-top" />
      <div className="hud-scrim-bottom" />

      {/* 顶部栏：左侧标题 + 右侧手势识别状态 */}
      <header className="hud-top">
        <div className="hud-title-block">
          <p className="hud-eyebrow">
            <span className="hud-eyebrow-dot" />
            SNOWY NIGHT · {new Date().getFullYear()}
          </p>
          <h1 className="hud-title">雪夜圣诞</h1>
          <div className="hud-subtitle-row">
            <span className="hud-subtitle-line" />
            <p className="hud-subtitle">一棵树 · 一场雪</p>
          </div>
          <p className="hud-merry" aria-hidden>
            <span>Merry</span>
            <span>Christmas</span>
          </p>
        </div>

        <div
          className={`status-pill ${isError ? 'is-error' : ''}`}
          onClick={() => isError && setAiRetry((value) => value + 1)}
          title={isError ? '点一下重新申请摄像头' : '手势识别状态'}
        >
          <span className={`status-dot ${isError ? 'is-error' : isReady ? 'is-ready' : ''}`} />
          <span>
            {aiStatus}
            {isError ? ' ↻' : ''}
          </span>
        </div>
      </header>

      {/* 点星星许愿时飘一句 */}
      <div className={`wish-toast ${wishText ? 'is-visible' : ''}`}>{wishText}</div>

      {/* 底部三栏响应式 HUD：不随屏幕缩窄而相互遮挡 */}
      <footer className="hud-bottom">
        <div className="hud-metrics">
          <div className="metric-item">
            <p className="metric-label">FOLIAGE</p>
            <p className="metric-value" style={{ color: '#8fd9b0' }}>
              {(CONFIG.counts.foliage / 1000).toFixed(0)}K
              <span className="metric-unit">NEEDLES</span>
            </p>
          </div>
          <div className="metric-divider" />
          <div className="metric-item">
            <p className="metric-label">SNOWFLAKES</p>
            <p className="metric-value" style={{ color: CONFIG.colors.snow }}>
              {(CONFIG.counts.snow / 1000).toFixed(0)}K
              <span className="metric-unit">FALLING</span>
            </p>
          </div>
        </div>

        <div className="hud-hint-wrap">
          <div className="hud-hint">
            {isError
              ? aiStatus.includes('内置窗口')
                ? '内置浏览器禁用了摄像头 · 可用鼠标拖拽旋转、滚轮缩放、点金星许愿'
                : aiStatus.includes('https')
                  ? '摄像头需 https 或 localhost · 当前仍可用鼠标拖拽旋转、点金星许愿'
                  : '允许摄像头权限后点击右上角重试 · 亦可用鼠标拖拽旋转、点金星许愿'
              : '握拳聚合 · 张掌散开 · 比耶/👍许愿 · ☝️回正 · 👎熄灯 · 🤟大雪 · 移掌旋转'}
          </div>
        </div>

        <div className="hud-actions">
          <div className="music-menu-wrap">
            <button
              type="button"
              className={`hud-btn ${musicOn ? 'is-active' : ''}`}
              onClick={() => setMusicOpen((value) => !value)}
              aria-expanded={musicOpen}
              title={
                musicMissing
                  ? `当前曲目无法播放：${currentTrack.title}`
                  : `背景音乐：${currentTrack.title}`
              }
            >
              {musicOn
                ? `♪ ${currentTrack.short}`
                : musicMissing
                  ? 'NO MUSIC'
                  : '♪ MUSIC'}
            </button>
            {musicOpen && (
              <>
                <div className="music-menu-backdrop" onClick={() => setMusicOpen(false)} />
                <div className="music-menu" role="menu" aria-label="背景音乐">
                  <div className="music-menu-title">背景音乐 · 点击播放</div>
                  {tracks.map((track, index) => (
                    <button
                      key={track.id}
                      type="button"
                      role="menuitem"
                      className={`music-item ${index === musicIndex && musicOn ? 'is-active' : ''}`}
                      onClick={() => playTrack(index)}
                      title={track.hint}
                    >
                      <span>
                        {index === musicIndex && musicOn ? '❚❚' : '▶'} {track.title}
                      </span>
                      {index === musicIndex && musicMissing && (
                        <span className="music-item-hint">
                          {track.id === 'local'
                            ? '无法播放这个文件（格式不支持或已损坏？）'
                            : '文件缺失，放到 public/audio/ 后重试'}
                        </span>
                      )}
                    </button>
                  ))}
                  <div className="music-menu-sep" />
                  <label className="music-item music-upload">
                    <span>⬆ 上传本地音乐</span>
                    <span className="music-upload-hint">MP3 / WAV / M4A / OGG · 只在本机播放，不上传</span>
                    <input
                      type="file"
                      className="music-upload-input"
                      accept="audio/*,.mp3,.wav,.m4a,.m4b,.aac,.ogg,.opus,.flac"
                      onChange={handleLocalUpload}
                    />
                  </label>
                </div>
              </>
            )}
          </div>
          <button
            type="button"
            className={`hud-btn ${debugMode ? 'is-active' : ''}`}
            onClick={() => setDebugMode((value) => !value)}
          >
            {debugMode ? 'HIDE DEBUG' : 'DEBUG'}
          </button>
          <button
            type="button"
            className="hud-btn is-primary"
            onClick={() => {
              if (sceneState === 'FORMED') {
                // 和张开手掌一样：倒放时间轴，慢慢散开
                if (igniteRef.current > 0) disperseRef.current = true;
                setSceneState('CHAOS');
              } else {
                igniteRef.current = 0.0001;
                disperseRef.current = false;
                setSceneState('FORMED');
              }
            }}
          >
            {sceneState === 'FORMED' ? 'DISPERSE' : 'ASSEMBLE'}
          </button>
        </div>
      </footer>
    </div>
  );
}
