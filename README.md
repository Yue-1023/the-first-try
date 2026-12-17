# 雪夜圣诞 · Snowy Night Christmas Tree

一棵会呼吸的松树，站在雪地里，灯在针叶下面一亮一暗。

改造自 [moleculemmeng020425/christmas-tree](https://github.com/moleculemmeng020425/christmas-tree)（MIT）。
原项目是通用圣诞树 + 手势交互；这一版把它改成了 **「雪夜」主题**：青蓝色的夜、被雪压住的枝、树脚化开的暖光。
预览：`public/preview.png`。

---

## 效果

- **开场**：先是一整片散在空间里的粒子（4.6 万颗碎钻 + 5 千片雪花），然后按四拍来：**跑光**（光带从树脚亮到树顶，跑过的灯珠跟着亮）→ **星点火**（光到顶，星亮起来并向外脉冲）→ **由星重构**（碎钻从脚往顶亮起、光带合拢、礼物/彩球飞回去）→ **静帧**。想再看一次，按右下角 `DISPENSE` 让它散开、`ASSEMBLE` 再聚。
- **树**：五股发光缎带从树脚盘旋缠到顶（每股绕的圈数略有差别，叠出层次），带子中间实、两边虚，上面有一道顺着盘旋方向流动的光；剩下四万六千颗亮片里，一半多贴着光带生长、其余铺在锥面外壳，所以剪影是「光带 + 星尘」的锥，不是通体毛绒的针叶。
- **积雪**：每根针叶带一个 0~1 的积雪值，朝外、靠枝梢的那截先白；片元里按这个值把青绿往雪白里混（最多两成），所以是青绿里透一点白，而不是通体发灰。
- **灯**：灯珠就挂在光带上，跟着带子一起盘旋；自下而上有道追赶波，光会像水一样往树顶跑，带子亮到哪儿灯就亮到哪儿。
- **礼物**：礼物盒外面缠一圈十字丝带、顶上打个蝴蝶结，金色和银白随机撞色；彩球、拐杖糖照旧铺满整棵树。
- **问候**：左上角手写体的 `Merry Christmas`（Segoe Script，Windows 自带），跟参考片一样落在标题下面，窄屏会缩小。
- **雪**：5200 片 GPU 粒子，风一阵一阵地推，整片雪还在极缓地旋，近处淡出。
- **雪沫**：另有 900 颗细粒子绕着树盘旋上升，暖金和冷白混着，到顶就散。
- **星**：五角星挤出几何 + 自发光，始终朝向镜头缓慢摆动。
- **地面**：树脚一层暖光往外晕开；灯串沿地平线镜像下去、压暗，透过雪地的柔光当倒影用，只在桌面端开。
- **景深**：焦点锁在树上，镜头前落下的雪、远处雪地会虚掉；镜头另有一段极慢的呼吸式微推 —— 改的是 fov 不是相机位置，所以不会跟鼠标拖拽抢镜头。
- **散开**：张开手掌（或点 `DISPERSE`）时不是瞬间消失，而是时间轴倒放 1.5 秒 —— 光沿带子退回树脚、灯珠从顶往下熄、碎钻顺着来路飞回散开的星尘云。
- **手势**（可选，模型自带的 7 类全部接上了 —— 后 4 个是试用，留不留由你定）：

  | 手势 | 类别名 | 效果 |
  |---|---|---|
  | 握拳 ✊ | `Closed_Fist` | 从星尘走完四拍聚成树（重播开关）；粒子先被吸到手掌那一侧 |
  | 张开手掌 ✋ | `Open_Palm` | 时间轴倒放 1.5 秒，散回星尘 |
  | 比耶 ✌️ | `Victory` | 许愿：金色粒子从星下炸开，飘 `Merry Christmas · 愿你所愿皆成`（不改变树的聚合状态） |
  | 拇指向上 👍 | `Thumb_Up` | 一次「好事发生」：同样的金色粒子 + 文案 `Merry Christmas · 好事发生` |
  | 拇指向下 👎 | `Thumb_Down` | 熄灯 / 开灯：光带和灯珠一起灭又亮，树顶金星不灭 |
  | 食指向上指 ☝️ | `Pointing_Up` | 视角回正：镜头拉回正面初始机位（`[0, 3, 42]` → 目标 `[0, -3, 0]`） |
  | 🤟 | `ILoveYou` | 大雪 / 小雪：雪的时间流速 ×2.2 并略放大雪片，再比一次恢复 |

  移动手掌 → 转动视角。没有摄像头时，右下角 `ASSEMBLE` / `DISPERSE` 是同一套动作的备用入口，鼠标拖拽、滚轮同样可用。
- **彩蛋**：点树顶的金星，金色粒子从星下炸开，飘一句 `Merry Christmas · 愿你所愿皆成`。
- **背景音乐**：右下角 `♪ MUSIC` 菜单里有 3 首内置音乐盒曲 + 自备的 Last Christmas（`public/audio/last-christmas.mp3`）；菜单底部还有 **「⬆ 上传本地音乐」** 入口，选一个 MP3 / WAV / M4A / OGG / FLAC 文件就会立刻循环播放（按钮变成 `♪ 文件名`，再点一下暂停）。本地文件用 `URL.createObjectURL` 只活在本页，不上传、不写入仓库，刷新后需要重选；在菜单里点内置曲目会切回内置曲，再点「上传本地音乐」选新文件会替换掉上一首本地曲。

## 跑起来

**从零构建（干净副本、没有 `dist/` 时走这条）**

```bash
pnpm install          # 仓库只保留 pnpm-lock.yaml（package-lock.json 已删，别混用两种包管理器）
pnpm run build:dist   # 生成 dist/：esbuild 打包 + 拷 public + 改写 index.html
node serve.mjs        # → http://127.0.0.1:8147/
```

`build:dist` 的实现在 `scripts/build.mjs`，不经过 Vite：产物固定叫 `dist/assets/app.js` / `app.css`，`dist/index.html` 由根目录那份自动改写生成，所以 `serve.mjs` 永远能找到同名入口。

**最快（已构建好）**

```bash
node serve.mjs      # → http://127.0.0.1:8147/
```

`serve.mjs` 同时开两个端口：`8147` 是 http，只绑本机；`8443` 是 https，绑局域网，给手机 / iPad 用。

**开发模式**

```bash
pnpm install
pnpm run dev
```

**在手机 / iPad 上打开（摄像头能用的关键）**

浏览器只在「安全上下文」里给摄像头权限 —— 也就是 `https://` 或 `localhost`。手机访问电脑的 `http://192.168.x.x:8147` 不属于安全上下文，连授权弹窗都不会出现。所以要么套 https，要么用别的办法把页面变成 localhost：

```bash
node make-cert.mjs   # 生成自签证书（覆盖本机所有局域网 IP，只需跑一次）
node serve.mjs       # 手机连同一个 Wi-Fi，打开 https://<电脑IP>:8443/
```

- 手机上第一次打开会提示证书不受信任，点「高级 → 继续前往」就行。想彻底不提示，就把 `certs/cert.pem` 装到手机里并设为信任（iOS：设置 → 已下载描述文件 → 安装 → 关于本机 → 证书信任设置里打开）。
- Windows 防火墙可能拦着 8443：第一次连的时候会弹窗要点「允许访问」，没弹窗就手动给 `node.exe` 开一个入站规则。
- 电脑的 IP 变了就重跑一次 `node make-cert.mjs`。

不想折腾证书的替代方案：用 `cloudflared tunnel --url http://127.0.0.1:8147` 拿一个临时 https 域名，或者直接扔到 GitHub Pages / Vercel 上。

**不想要手势**

删掉 `src/App.tsx` 里 `<GestureController ... />` 那一行，`public/models`、`public/mediapipe` 也可以一起删掉。

## 手势是怎么做的

整条链路不长，四步：

1. `getUserMedia` 拿到摄像头视频流，塞进一个 1px 的隐藏 `<video>`（不打扰画面）。
2. MediaPipe 的 `GestureRecognizer` 对每帧视频跑一次推理：输出 21 个手部关键点 + 一个手势分类（`Closed_Fist` / `Open_Palm` / `Pointing_Up` …）。模型 8MB、wasm 都在 `public/` 里，全程离线，不出网。
3. 分类结果映射到场景（`GESTURE_ACTIONS` / `onAction` 分发，见上表）：`Closed_Fist` → `FORMED`（握拳聚合），`Open_Palm` → `CHAOS`（张手散开），其余 5 类 `Victory` / `Thumb_Up` / `Thumb_Down` / `Pointing_Up` / `ILoveYou` → 各自的小动作（不改树的聚合状态）。为了不抖，同一个手势要**连续两帧**都认到、置信度 > 0.45、且距上次触发超过 300ms 才执行；同一个手势按住不放只触发一次，要等它消失 500ms 或换成别的手势才能再触发。`Victory` 和 `Open_Palm` 都是伸出几根手指，模型偶尔会在两者之间误判，如果觉得太容易触发许愿，可以把 `GestureController` 里 `Victory` 的置信度门槛单独提到 0.6 左右。手指多的手势（`Pointing_Up` / `ILoveYou`）也一样容易被误判，觉得吵就直接从 `GESTURE_ACTIONS` 里删掉那一项。
4. 手掌中心关键点（第 0 号 landmark）的 x 坐标偏离画面中线多少，就换算成相机方位角速度，再指数平滑一次，手往左移视角就往左转。

帧率上做了限制：识别没必要跑满 60 帧，33ms 跑一次就够，省下来的算力留给渲染。

**看不到效果时按顺序查**：

- 右上角的状态胶囊：`AI READY: SHOW HAND` 才是真的在跑；`ERROR:` 开头的，点一下胶囊就会重开摄像头。
- 摄像头必须在 `http://localhost` 或 `https://` 下（浏览器安全上下文要求），`file://` 打开不行。
- 出现权限弹窗要点"允许"；已经被拒绝过的，点地址栏左边的摄像头图标改回来，再点胶囊重试。
- 打开右下角 `DEBUG`，画面右下角会浮出一块小窗，能看到自己和骨架线——有骨架才说明识别到了手。

## 目录

```
public/models/     MediaPipe 手势模型（离线，8MB）
public/mediapipe/  MediaPipe wasm（离线，只保留需要的几个文件）
scripts/build.mjs  生成 dist/：esbuild 打包 src/main.tsx + 拷 public + 改写 index.html
certs/             make-cert.mjs 生成的自签证书（给手机用 https，不进版本库）
make-cert.mjs      生成证书：把本机所有局域网 IP 写进 SAN
serve.mjs          http(8147, 仅本机) + https(8443, 局域网) 静态服务
src/App.tsx        整个场景：树 / 雪 / 灯 / 星 / 手势
```

## 开场四拍怎么调

四拍全部挂在 `src/App.tsx` 顶部的 `INTRO` 上，一个时钟（`ignite` 0→1）推完，没有各自计时：

```ts
const INTRO = {
  mode: 'fast' as 'fast' | 'ceremony' | 'off', // 默认快版；切 'ceremony' 是 2.6s 仪式版；'off' 直接静帧
  auto: false,                                 // 默认不自动播：刷新后停在散开的星尘，握拳（或 ASSEMBLE）才聚成树；想要打开即播改 true
  fast: { total: 1.5, pulse: 0.42, ignite: 0.18, recon: 0.9 },
  ceremony: { total: 2.6, pulse: 0.9, ignite: 0.2, recon: 1.1 },
};
```

- 改 `mode` 就切换两种时长；`auto: false` 适合"让人先看到散开的粒子云、再手动来一下"。
- 逐帧验收：地址后面加 `?introFreeze=0.333`（0–1，0.333 约等于 0.6s），四拍会定格在那一刻，不带参数时完全不生效。
- 手感调校：地址后面加 `?introSlow=0.3`，四拍放慢到 0.3 倍速（0.1–4），用来确认光扫上去、树长出来、礼物落位这几段衔接顺不顺；不带参数就是 1 倍速。
- 两处和原方案不一致、有意为之：① 灯珠是**原地点亮**（不飞向星位再落下）—— 灯串靠电线固定成螺旋，灯珠飞走会显得散架，改成按脉冲扫过逐一通电；② 礼物/彩球/糖果仍是 `ChristmasElements` 原来的 lerp，没有单独为重构计时 —— 它们从散开位置飞回树上，观感上已经够"归位"，再拆一套时序只会增加出错面。

**状态源映射表**（四拍期间每个组件看哪一个源）

| 组件 / 行为 | 看的源 | 说明 |
| --- | --- | --- |
| `Foliage` 针叶生长 | `igniteRef` | 按 `aTargetPos.y` 映射 delay，`localT = smoothstep(delay, delay+duration, uProgress)` |
| `FairyLights` 跑光 + 灯珠通电 | `igniteRef` | 电线 `uPulse`、灯珠 `on = y <= pulseHeight` |
| `SnowDust` / `ChristmasElements` 落位 | `igniteRef` | 按 ignite 结算淡入与自发光 |
| `TopStar` 点火脉冲、`IgniteBurst` | `igniteRef` | 脉冲到 1 触发一次爆发（独立实例） |
| 整体散开 / 聚合、HUD 按钮、手势映射 | `SceneState` | `CHAOS` 散开 / `FORMER` 播放中 / `CONFIGURED` 静帧 |
| 点金星许愿 `WishBurst` | `wishKey` | 与四拍互不影响（换 key 重放） |
| 静帧归属 | `igniteRef = 1` + `CONFIGURED` | 两者同时成立才是"定格" |

`DISPERSE` 在 `FORMER` 期间就能点：按下即 `igniteRef = 0`、`SceneState = CHAOS`，所有按 ignite 结算的量回到初始值，不会留下"长了一半的树"或没烧完的星星。

- 摄像头只在 `localhost` 或 `https` 下可用；直接用 `file://` 打开 `dist/index.html` 时，手势会停用，其余效果正常。
- 右上角胶囊会说明到底卡在哪一层，按它提示做就行：
  - `内置窗口不允许用摄像头` → 页面是在某个客户端（DSH 窗口、微信 / QQ 内置浏览器等）里打开的，这类窗口默认不给摄像头也不弹窗，用 Chrome / Edge 打开 `http://127.0.0.1:8147/` 即可。
  - `需要 https 或 localhost` → 地址不对（如用局域网 IP 走 http、或 `file://`），换成 `http://127.0.0.1:8147/` 或 https 那条。
  - `摄像头被拒绝` → 之前点过「阻止」，浏览器记住了这个站点：地址栏左边图标 → 网站设置 → 摄像头 → 允许，再点胶囊重试。Chrome 也可以在 `chrome://settings/content/camera` 里把 `127.0.0.1:8147` 删掉重来。
  - `摄像头被别的程序占用` → 关掉会议软件 / 相机 App 再点胶囊重试。
- 本机实测过：硬件（Integrated Camera）、系统权限（设置 → 隐私 → 摄像头）、浏览器媒体管线都正常 —— 绕过权限弹窗直接放行时，真摄像头 3 秒内就能到 `AI READY: SHOW HAND`。所以「一直拒绝」只会是权限提示这一层，不是摄像头坏了。
- 移动端会自动加大视野（竖屏把 fov 拉到 78°），并把 HUD 收紧，不会挡树。
- 地面倒影（灯串镜像那一层）和景深（`DepthOfField`）都会让场景多跑一遍，窄屏（< 760px）自动关掉，只在桌面端开；想彻底关掉就删 `Experience` 里那两处 `!compact` / `compact` 分支。
- 倒影：已定**维持现版**（只镜像灯串、不映树体）——早先用 `MeshReflectorMaterial` 的圆盘能映出整棵树，但圆盘半径有限，会在画面中部留一道贯穿左右的硬边；沿地平线镜像灯串后接缝消失，代价是树的倒影没有了。这是和用户确认过的取舍。
- 灯串在 `FairyLights` 上方的 `buildStrand()`（三股、圈数、下垂量）；电线几何在同文件的 `wireGeometries` 里。丝带/蝴蝶结是 `ChristmasElements` 里的 `RIBBON_A_GEO` / `RIBBON_B_GEO` / `BOW_GEO`。
- 树的结构在 `src/App.tsx` 的 `sampleBranch()`（轮生枝）和 `sampleCone()`（冠内针叶）里，两者的比例由 `Foliage` 里的 `Math.random() < 0.38` 决定（约 62% 轮生枝、38% 冠内填充）；两层枝叶的密度、下垂、留缝都在那里调。
- 针叶用自定义 shader 画：顶点里做「从脚往顶长」的入场动画（由 `ignite` 的进度驱动，不是各自计时）、风声摆动；片元里把方形粒子转成椭圆、按 `aSnow` 混白。
- 想调密度就改 `src/App.tsx` 顶部的 `CONFIG.counts`（现在是 `foliage: 46000`、`snow: 5200`），改完 `pnpm run dev` 热更即可。
