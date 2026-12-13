import { useState, useMemo, useRef, useEffect, Suspense } from 'react';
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
const WASM_PATH = '/mediapipe/wasm';
const MODEL_PATH = '/models/gesture_recognizer.task';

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

const rnd = (n: number) => (Math.random() - 0.5) * n;

// ---------------------------------------------------------------------------
// 共享几何体
// ---------------------------------------------------------------------------
const GIFT_GEO = new THREE.BoxGeometry(0.72, 0.72, 0.72);
const BALL_GEO = new THREE.SphereGeometry(0.42, 16, 16);
const CANE_GEO = new THREE.CylinderGeometry(0.12, 0.12, 1.15, 8);
const BULB_GEO = new THREE.SphereGeometry(0.7, 8, 8);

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
    uSize: 60,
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

      float t = cubicInOut(uProgress);
      // 松手那一刻，散开的粒子先被吸向手掌的位置，再炸开成树
      vec3 chaos = position + drift;
      chaos = mix(chaos, uOrigin, uGather);
      vec3 p = mix(chaos, aTargetPos + drift * 0.45, t);

      // 风：越靠树顶、越靠枝梢摆得越明显
      float h = clamp((p.y + 11.0) / 22.0, 0.0, 1.0);
      p.x += sin(uTime * 1.05 + p.y * 0.45 + aRandom * 6.2831) * (0.06 + h * 0.30) * t;
      p.z += cos(uTime * 0.88 + p.y * 0.5 + aRandom * 6.2831) * (0.05 + h * 0.24) * t;
      p.y += sin(uTime * 1.7 + aRandom * 25.0) * 0.055 * t;

      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_PointSize = uSize * aSize * (1.0 + aRandom * 0.35) * (0.55 + 0.45 * t) / -mv.z;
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
      vec3 green = mix(uColor * 0.62, uColor * 1.55, vTint);
      // 枝梢先吃雪：越外侧越白
      vec3 col = mix(green, uSnowColor, vSnow * 0.2);
      col += vec3(0.1, 0.16, 0.22) * vTwinkle * 0.28;
      gl_FragColor = vec4(col, edge * (0.7 + 0.3 * vMix) * (0.84 + 0.16 * vTwinkle));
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
  },
  /* glsl */ `
    uniform float uTime;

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
      gl_PointSize = aSize * (140.0 / -mv.z);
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
};

type FoliageMaterialHandle = PointsMaterialHandle & {
  uOrigin: THREE.Vector3;
  uGather: number;
};

const Foliage = ({
  state,
  gatherRef,
}: {
  state: SceneState;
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

      // 近四成填进树冠内部撑起体积，六成多是轮生枝条上的针叶（长出层次）
      const leaf = Math.random() < 0.38 ? sampleCone() : sampleBranch();
      targetPositions[i * 3] = leaf.target[0];
      targetPositions[i * 3 + 1] = leaf.target[1];
      targetPositions[i * 3 + 2] = leaf.target[2];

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
    m.uProgress = MathUtils.damp(m.uProgress, state === 'FORMED' ? 1 : 0, 1.4, delta);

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
        uSize={66}
        transparent
        depthWrite={false}
      />
    </points>
  );
};

// ---------------------------------------------------------------------------
// 枝头积雪：贴着树面的一层白色粒子
// ---------------------------------------------------------------------------
const SnowDust = ({ state }: { state: SceneState }) => {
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

  useFrame((rootState, delta) => {
    const m = materialRef.current;
    if (!m) return;
    m.uTime = rootState.clock.elapsedTime;
    m.uProgress = MathUtils.damp(m.uProgress, state === 'FORMED' ? 1 : 0, 1.2, delta);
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

const ChristmasElements = ({ state }: { state: SceneState }) => {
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

    const formed = state === 'FORMED';
    const time = rootState.clock.elapsedTime;

    group.children.forEach((child, i) => {
      const item = items[i];
      item.currentPos.lerp(formed ? item.targetPos : item.chaosPos, Math.min(1, delta * 1.5));
      child.position.copy(item.currentPos);
      child.rotation.y += delta * (formed ? 0.35 : 1.6) * item.speed;
      child.rotation.x = formed ? Math.sin(time * 0.5 + item.phase) * 0.15 : child.rotation.x + delta * item.speed;
    });
  });

  return (
    <group ref={groupRef}>
      {items.map((item, i) => (
        <group key={i} scale={[item.scale, item.scale, item.scale]} rotation={item.chaosRotation}>
          <mesh geometry={item.type === 0 ? GIFT_GEO : item.type === 1 ? BALL_GEO : CANE_GEO}>
            <meshStandardMaterial
              color={item.color}
              roughness={0.35}
              metalness={item.type === 1 ? 0.75 : 0.2}
              emissive={item.color}
              emissiveIntensity={item.type === 1 ? 0.12 : 0.05}
            />
          </mesh>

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
const LIGHT_STRANDS = 3;

const buildStrand = (index: number, count: number) => {
  const h = CONFIG.tree.height;
  const R = CONFIG.tree.radius;
  const phase = (index / LIGHT_STRANDS) * Math.PI * 2;
  const turns = 5.2 + index * 0.45;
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

const FairyLights = ({ state, ghost = false }: { state: SceneState; ghost?: boolean }) => {
  const groupRef = useRef<THREE.Group>(null);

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

    // 电线往树里收一点点，藏在灯珠后面；线径够粗才看得见
    const wireGeometries = wires.map((points) => {
      const curve = new THREE.CatmullRomCurve3(
        points.map((p) => new THREE.Vector3(p.x * 0.985, p.y + 0.02, p.z * 0.985))
      );
      return new THREE.TubeGeometry(curve, points.length * 3, 0.036, 6, false);
    });

    return { items, wireGeometries };
  }, []);

  const wireRef = useRef<THREE.Group>(null);
  const revealRef = useRef(0);

  useFrame((rootState, delta) => {
    const group = groupRef.current;
    if (!group) return;

    const formed = state === 'FORMED';
    const time = rootState.clock.elapsedTime;

    // 电线跟灯珠同一个进度：散开时线也一起淡掉，不让它悬在空里
    revealRef.current = MathUtils.damp(revealRef.current, formed ? 1 : 0, 2.2, delta);
    const reveal = revealRef.current;
    wireRef.current?.children.forEach((child) => {
      const mesh = child as THREE.Mesh;
      mesh.visible = reveal > 0.015;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (mat) {
        mat.opacity = reveal * 0.45;
        mat.depthWrite = reveal > 0.75;
      }
    });

    group.children.forEach((child, i) => {
      const item = items[i];
      item.currentPos.lerp(formed ? item.targetPos : item.chaosPos, Math.min(1, delta * 1.8));

      const mesh = child as THREE.Mesh;
      mesh.position.copy(item.currentPos);

      const wave = (Math.sin(time * item.speed + item.timeOffset) + 1) / 2;
      // 再叠一道自下而上的追赶波，灯会像水流一样往树顶跑
      const chase = Math.max(0, Math.sin(time * 1.9 - item.targetPos.y * 0.7));
      const mat = mesh.material as THREE.MeshStandardMaterial;
      if (mat) mat.emissiveIntensity = formed ? 0.55 + wave * 1.2 + chase * chase * 1.6 : 0;
    });
  });

  return (
    <group>
      {!ghost && (
        <group ref={wireRef}>
          {wireGeometries.map((geometry, i) => (
            <mesh key={`wire-${i}`} geometry={geometry}>
              <meshStandardMaterial
                color="#39435a"
                emissive="#2a1c0c"
                emissiveIntensity={0.5}
                roughness={0.5}
                metalness={0.5}
                transparent
                opacity={0}
              />
            </mesh>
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
const TopStar = ({ state, onWish }: { state: SceneState; onWish: () => void }) => {
  const groupRef = useRef<THREE.Group>(null);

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
    return new THREE.ExtrudeGeometry(shape, {
      depth: 0.36,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.08,
      bevelSegments: 3,
    });
  }, []);

  useFrame((rootState, delta) => {
    const group = groupRef.current;
    if (!group) return;
    // 星是扁的，让它始终朝向镜头，再叠一点点缓慢摆动，避免某一瞬间看成一根金条
    group.lookAt(rootState.camera.position);
    group.rotation.z = Math.sin(rootState.clock.elapsedTime * 0.6) * 0.12;
    const target = state === 'FORMED' ? 1 : 0;
    // delta 可能因切后台/掉帧变大，lerp 的 t 必须夹住，否则会放大到离谱
    group.scale.lerp(new THREE.Vector3(target, target, target), Math.min(1, delta * 3));
  });

  return (
    <group ref={groupRef} position={[0, CONFIG.tree.height / 2 + 1.6, 0]}>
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
            color={CONFIG.colors.gold}
            emissive={CONFIG.colors.gold}
            emissiveIntensity={1.5}
            roughness={0.3}
            metalness={0.5}
          />
        </mesh>
        <pointLight color={CONFIG.colors.gold} intensity={7} distance={38} />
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
const Snowfall = () => {
  const materialRef = useRef<PointsMaterialHandle | null>(null);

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

  useFrame((rootState) => {
    const m = materialRef.current;
    if (m) m.uTime = rootState.clock.elapsedTime;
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
const WishBurst = ({ trigger }: { trigger: number }) => {
  const uniforms = useMemo(() => ({ uAge: { value: 99 } }), []);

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
    if (uniforms.uAge.value < 3) uniforms.uAge.value += delta;
  });

  return (
    <points position={[0, 9.2, 0]}>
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
          attribute vec3 aDir;
          attribute float aSpeed;

          varying float vAlpha;

          void main() {
            float age = max(uAge, 0.0);
            vec3 p = aDir * aSpeed * age * (1.0 - age * 0.16);
            p.y -= 2.4 * age * age;

            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_PointSize = (46.0 / -mv.z) * (1.0 - smoothstep(1.2, 2.6, age));
            gl_Position = projectionMatrix * mv;

            vAlpha = 1.0 - smoothstep(0.6, 2.6, age);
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
// 主场景
// ---------------------------------------------------------------------------
const Experience = ({
  sceneState,
  speedRef,
  gatherRef,
  wishKey,
  onWish,
  compact,
}: {
  sceneState: SceneState;
  speedRef: { current: number };
  gatherRef: { current: GatherState };
  wishKey: number;
  onWish: () => void;
  compact: boolean;
}) => {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);

  useFrame(() => {
    const controls = controlsRef.current;
    if (!controls) return;
    const drift = sceneState === 'FORMED' ? 0.0018 : 0.0006;
    controls.setAzimuthalAngle(controls.getAzimuthalAngle() + drift + speedRef.current);
    controls.update();
  });

  return (
    <>
      <PerspectiveCamera makeDefault position={[0, 3, 42]} fov={42} />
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
        <Foliage state={sceneState} gatherRef={gatherRef} />
        <SnowDust state={sceneState} />
        <Suspense fallback={null}>
          <ChristmasElements state={sceneState} />
          <FairyLights state={sceneState} />
          {/* 灯串沿地面镜像下去，压暗，透过雪地柔光当"倒影"用；手机上省掉 */}
          {!compact && (
            <group position={[0, -24.8, 0]} scale={[1, -1, 1]}>
              <FairyLights state={sceneState} ghost />
            </group>
          )}
          <TopStar state={sceneState} onWish={onWish} />
        </Suspense>
        <Sparkles count={220} scale={44} size={4} speed={0.9} opacity={0.45} color={CONFIG.colors.snow} />
        <WishBurst trigger={wishKey} />
      </group>

      <Updraft />
      <Snowfall />
      {compact ? (
        <EffectComposer>
          <Bloom luminanceThreshold={0.82} luminanceSmoothing={0.25} intensity={0.95} radius={0.7} mipmapBlur />
          <Vignette eskil={false} offset={0.18} darkness={1.05} />
        </EffectComposer>
      ) : (
        <EffectComposer>
          <Bloom luminanceThreshold={0.82} luminanceSmoothing={0.25} intensity={0.95} radius={0.7} mipmapBlur />
          {/* 焦点锁在树上：树是实的，落到镜头前的雪和远处的雪地会虚掉 */}
          <DepthOfField focusDistance={0.021} focalLength={0.045} bokehScale={0.6} height={480} />
          <Vignette eskil={false} offset={0.18} darkness={1.05} />
        </EffectComposer>
      )}
    </>
  );
};

// ---------------------------------------------------------------------------
// 手势控制器：模型本地加载，离开时彻底释放摄像头
// ---------------------------------------------------------------------------
const GestureController = ({
  onGesture,
  onMove,
  onStatus,
  debug,
  retryKey,
}: {
  onGesture: (state: SceneState, hand: { x: number; y: number }) => void;
  onMove: (speed: number) => void;
  onStatus: (text: string) => void;
  debug: boolean;
  retryKey: number;
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const callbacks = useRef({ onGesture, onMove, onStatus });
  callbacks.current = { onGesture, onMove, onStatus };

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
      const isPalm = gesture?.categoryName === 'Open_Palm' || gesture?.categoryName === 'Closed_Fist';
      // 掌心位置：既用来轻微带一下视角，也让爆开的粒子先从手掌那边聚拢
      const palm = results.landmarks?.[0]?.[0];

      if (gesture && gesture.score > 0.55 && isPalm) {
        if (gesture.categoryName === lastCategory) streak += 1;
        else {
          lastCategory = gesture.categoryName;
          streak = 1;
        }
        if (streak >= 2 && nowMs - lastToggle > 400) {
          lastToggle = nowMs;
          callbacks.current.onGesture(gesture.categoryName === 'Open_Palm' ? 'CHAOS' : 'FORMED', {
            x: palm?.x ?? 0.5,
            y: palm?.y ?? 0.5,
          });
        }
        if (debugRef.current) status(`DETECTED: ${gesture.categoryName}`);
      } else {
        streak = 0;
        lastCategory = '';
      }

      if (palm) {
        const offset = 0.5 - palm.x;
        const raw = Math.abs(offset) > 0.05 ? -offset * 0.13 : 0;
        smooth += (raw - smooth) * 0.18;
        callbacks.current.onMove(smooth);
        if (debugRef.current && !gesture) status('AI READY: NO HAND');
      } else {
        smooth *= 0.85;
        callbacks.current.onMove(smooth);
        if (debugRef.current) status('AI READY: NO HAND');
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

        status('AI READY: SHOW HAND');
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
      <canvas
        ref={canvasRef}
        style={{
          position: 'fixed',
          right: 18,
          bottom: 96,
          width: '200px',
          height: 'auto',
          borderRadius: '10px',
          border: '1px solid rgba(255, 210, 122, 0.35)',
          background: 'rgba(4, 6, 12, 0.6)',
          opacity: debug ? 1 : 0,
          transition: 'opacity 0.25s ease',
          pointerEvents: 'none',
          transform: 'scaleX(-1)',
          zIndex: 30,
        }}
      />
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
// 应用入口
// ---------------------------------------------------------------------------
export default function SnowyChristmasTree() {
  // 开场先散开成粒子云，一秒半后再聚成树——这一下是整段动效的主角
  const [sceneState, setSceneState] = useState<SceneState>('CHAOS');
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

  const handleGesture = (next: SceneState, hand: { x: number; y: number }) => {
    setSceneState(next);
    if (next === 'FORMED') {
      gatherRef.current = {
        x: (0.5 - hand.x) * 16,
        y: 8 - hand.y * 14,
        z: 6,
        strength: 1,
      };
    }
  };

  const wishTimer = useRef<number | undefined>(undefined);

  const handleWish = () => {
    setWishKey((value) => value + 1);
    setWishText('Merry Christmas · 愿你所愿皆成');
    window.clearTimeout(wishTimer.current);
    wishTimer.current = window.setTimeout(() => setWishText(''), 4200);
  };

  // 组件卸载时把还没走完的 toast 计时器清掉，避免 setState on unmounted
  useEffect(() => () => window.clearTimeout(wishTimer.current), []);

  useEffect(() => {
    const timer = window.setTimeout(() => setSceneState('FORMED'), 1500);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const onResize = () => setCompact(window.innerWidth < 760);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const isError = aiStatus.startsWith('ERROR');

  return (
    <div style={{ width: '100vw', height: '100vh', background: '#04060c', position: 'relative', overflow: 'hidden' }}>
      <div style={{ position: 'absolute', inset: 0, zIndex: 1 }}>
        <Canvas
          dpr={compact ? [1, 1.6] : [1, 2]}
          gl={{ antialias: true, toneMapping: THREE.ReinhardToneMapping, toneMappingExposure: 1.05 }}
        >
          <ResponsiveFov />
          <Experience
            sceneState={sceneState}
            speedRef={speedRef}
            gatherRef={gatherRef}
            wishKey={wishKey}
            onWish={handleWish}
            compact={compact}
          />
        </Canvas>
      </div>

      <GestureController
        onGesture={handleGesture}
        onMove={(speed) => {
          speedRef.current = speed;
        }}
        onStatus={setAiStatus}
        debug={debugMode}
        retryKey={aiRetry}
      />

      {/* 标题 */}
      <div style={{ position: 'absolute', top: compact ? 20 : 34, left: compact ? 20 : 42, zIndex: 10, pointerEvents: 'none' }}>
        <p style={{ margin: 0, fontSize: 10, letterSpacing: compact ? 3 : 6, color: 'rgba(215, 228, 255, 0.55)', fontFamily: 'system-ui, sans-serif' }}>
          SNOWY NIGHT · {new Date().getFullYear()}
        </p>
        <h1
          style={{
            margin: '8px 0 0',
            fontSize: compact ? 24 : 30,
            fontWeight: 500,
            letterSpacing: compact ? 5 : 8,
            color: '#f2f6ff',
            fontFamily: '"Songti SC", "Noto Serif SC", serif',
            textShadow: '0 0 24px rgba(215, 228, 255, 0.35)',
          }}
        >
          雪夜圣诞
        </h1>
        <p style={{ margin: '6px 0 0', fontSize: 11, letterSpacing: 2, color: 'rgba(215, 228, 255, 0.35)', fontFamily: 'system-ui, sans-serif' }}>
          一棵树 · 一场雪
        </p>
      </div>

      {/* 点星星许愿时飘一句 */}
      <div
        style={{
          position: 'absolute',
          top: compact ? 96 : 120,
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 12,
          padding: '8px 18px',
          border: '1px solid rgba(255, 210, 122, 0.3)',
          backgroundColor: 'rgba(8, 12, 20, 0.42)',
          color: '#ffe6b0',
          fontSize: compact ? 11 : 13,
          letterSpacing: 3,
          fontFamily: '"Songti SC", "Noto Serif SC", serif',
          opacity: wishText ? 1 : 0,
          transition: 'opacity 0.6s ease',
          pointerEvents: 'none',
          whiteSpace: 'nowrap',
        }}
      >
        {wishText}
      </div>

      {/* 左下角信息 */}
      <div style={{ position: 'absolute', bottom: compact ? 78 : 34, left: compact ? 20 : 42, zIndex: 10, display: 'flex', gap: compact ? 18 : 34, userSelect: 'none' }}>
        <div>
          <p style={{ margin: '0 0 4px', fontSize: 9, letterSpacing: 3, color: 'rgba(215, 228, 255, 0.4)', fontFamily: 'system-ui, sans-serif' }}>
            FOLIAGE
          </p>
          <p style={{ margin: 0, fontSize: 20, color: '#8fd9b0', fontFamily: 'system-ui, sans-serif' }}>
            {(CONFIG.counts.foliage / 1000).toFixed(0)}K
            <span style={{ fontSize: 9, marginLeft: 6, color: 'rgba(215, 228, 255, 0.35)' }}>NEEDLES</span>
          </p>
        </div>
        <div>
          <p style={{ margin: '0 0 4px', fontSize: 9, letterSpacing: 3, color: 'rgba(215, 228, 255, 0.4)', fontFamily: 'system-ui, sans-serif' }}>
            SNOWFLAKES
          </p>
          <p style={{ margin: 0, fontSize: 20, color: CONFIG.colors.snow, fontFamily: 'system-ui, sans-serif' }}>
            {(CONFIG.counts.snow / 1000).toFixed(0)}K
            <span style={{ fontSize: 9, marginLeft: 6, color: 'rgba(215, 228, 255, 0.35)' }}>FALLING</span>
          </p>
        </div>
      </div>

      {/* 右下角按钮 */}
      <div style={{ position: 'absolute', bottom: compact ? 22 : 34, right: compact ? 20 : 42, zIndex: 10, display: 'flex', gap: compact ? 8 : 10 }}>
        <button
          onClick={() => setDebugMode((value) => !value)}
          style={{
            padding: compact ? '10px 10px' : '11px 14px',
            backgroundColor: debugMode ? 'rgba(255, 210, 122, 0.9)' : 'rgba(8, 12, 20, 0.55)',
            border: '1px solid rgba(255, 210, 122, 0.45)',
            borderRadius: 2,
            color: debugMode ? '#08100a' : 'rgba(255, 210, 122, 0.85)',
            fontFamily: 'system-ui, sans-serif',
            fontSize: 11,
            letterSpacing: 2,
            cursor: 'pointer',
            backdropFilter: 'blur(6px)',
          }}
        >
          {debugMode ? 'HIDE DEBUG' : 'DEBUG'}
        </button>
        <button
          onClick={() => setSceneState((current) => (current === 'FORMED' ? 'CHAOS' : 'FORMED'))}
          style={{
            padding: compact ? '10px 16px' : '11px 26px',
            backgroundColor: 'rgba(8, 12, 20, 0.55)',
            border: '1px solid rgba(255, 210, 122, 0.45)',
            borderRadius: 2,
            color: 'rgba(255, 210, 122, 0.95)',
            fontFamily: 'system-ui, sans-serif',
            fontSize: 11,
            letterSpacing: 3,
            cursor: 'pointer',
            backdropFilter: 'blur(6px)',
          }}
        >
          {sceneState === 'FORMED' ? 'DISPENSE' : 'ASSEMBLE'}
        </button>
      </div>

      {/* 手势提示 */}
      <div
        style={{
          position: 'absolute',
          bottom: 24,
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 10,
          fontSize: 11,
          letterSpacing: 2,
          color: 'rgba(226, 236, 255, 0.78)',
          background: 'rgba(4, 6, 12, 0.55)',
          border: '1px solid rgba(180, 205, 255, 0.14)',
          borderRadius: 999,
          padding: '7px 16px',
          backdropFilter: 'blur(6px)',
          textShadow: '0 1px 6px rgba(0, 0, 0, 0.8)',
          fontFamily: 'system-ui, sans-serif',
          userSelect: 'none',
          maxWidth: '88vw',
          textAlign: 'center',
          lineHeight: 1.7,
          display: 'block',
        }}
      >
        {isError
          ? aiStatus.includes('内置窗口')
            ? '这个窗口的浏览器不允许摄像头 · 请用 Chrome / Edge 打开 http://127.0.0.1:8147/'
            : aiStatus.includes('https')
              ? '摄像头只给 https 或 localhost · 换成 http://127.0.0.1:8147/ 再试'
              : '地址栏左侧图标 → 摄像头 → 允许，然后点右上角状态重试'
          : '握拳 → 聚合 · 张开手掌 → 散开 · 移动手掌 → 转动视角'}
      </div>

      {/* AI 状态：出错时可以点一下重开摄像头 */}
      <div
        onClick={() => isError && setAiRetry((value) => value + 1)}
        title={isError ? '点一下重新申请摄像头' : '手势识别状态'}
        style={{
          position: 'absolute',
          top: compact ? 22 : 26,
          right: compact ? 20 : 42,
          zIndex: 10,
          fontSize: 9,
          letterSpacing: 2,
          padding: '5px 9px',
          borderRadius: 2,
          background: 'rgba(8, 12, 20, 0.5)',
          color: isError ? '#ff7d76' : 'rgba(215, 228, 255, 0.45)',
          fontFamily: 'ui-monospace, monospace',
          maxWidth: compact ? '48vw' : 'none',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
          cursor: isError ? 'pointer' : 'default',
          border: isError ? '1px solid rgba(255, 125, 118, 0.35)' : '1px solid transparent',
        }}
      >
        {aiStatus}
        {isError ? '  ↻' : ''}
      </div>
    </div>
  );
}
