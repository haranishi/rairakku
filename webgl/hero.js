// =========================================================
// ライラック — Hero WebGL シーン (v6: REQ-dark-immersive-v6)
//   - Three.js (importmap 経由) の THREE.Points パーティクルフィールド
//   - ダーク背景 (--bg-0) 上で加算合成の発光を主役にする
//   - GLSL シェーダーで揺らぎ・発光・カラーグラデ(lilac glow)
//   - FPSガード / フォールバック / モバイル軽量版
//
//   公開IF: export default initHeroWebGL(options) -> handle
//   いかなる例外も投げず、失敗時は { isFallback:true } を返す。
// =========================================================

import * as THREE from 'three';

// ---- 品質プリセット (FR-001 / FR-005 / FR-008) ----
// v5.1: fillrate 過多によるスクロール重を解消するため、粒子数とサイズを大幅縮小。
// low は加算合成の全画面オーバードローを避けるため NormalBlending。
const PRESETS = {
  high: { count: 18000, dprMax: 1.75, size: 16, bloom: true,  swirl: 1.0 },
  mid:  { count: 10000, dprMax: 1.5,  size: 14, bloom: true,  swirl: 0.9 },
  low:  { count: 6000,  dprMax: 1.5,  size: 12, bloom: false, swirl: 0.75 },
};
const QUALITY_ORDER = ['high', 'mid', 'low'];

const hexToRgb = (hex, fallback) => {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec((hex || '').trim());
  if (!m) return fallback;
  return [parseInt(m[1], 16) / 255, parseInt(m[2], 16) / 255, parseInt(m[3], 16) / 255];
};

// ---- GLSL: 頂点シェーダー ----
// curl 風の多層フロー場で粒子を漂わせ、マウスで反発、スクロールで拡散。
const VERT = /* glsl */ `
  uniform float uTime;
  uniform float uScroll;     // 0..1 スクロール進捗
  uniform float uSwirl;      // 揺らぎ強度
  uniform float uSize;       // 基準ポイントサイズ
  uniform float uPixelRatio;
  uniform vec3  uMouse;      // ワールド近似のマウス座標
  uniform float uMouseForce; // マウス反発の強さ(0..1)
  uniform vec3  uMouseVel;   // マウスの移動速度ベクトル
  uniform float uMouseVelForce; // マウス速度の大きさ

  attribute float aRand;
  attribute float aScale;
  attribute float aLayer;   // v8 FR-008: 0=花弁層(自転) / 1=紙片・光線層(奥へ流れる)

  varying float vColorMix;
  varying float vAlpha;
  varying float vLayer;

  // 重層的な疑似ノイズ(三角関数フロー場)。GPU負荷が低く全機種で安定。
  vec3 flow(vec3 p, float t) {
    float a = sin(p.y * 0.7 + t) + cos(p.z * 0.6 - t * 0.8);
    float b = sin(p.z * 0.8 + t * 1.1) + cos(p.x * 0.5 + t * 0.7);
    float c = sin(p.x * 0.6 - t * 0.9) + cos(p.y * 0.7 + t * 0.6);
    
    // 2層目のノイズを追加してディテールを豊かにする
    a += 0.5 * (sin(p.z * 1.5 - t * 1.3) + cos(p.y * 1.2 + t * 0.9));
    b += 0.5 * (sin(p.x * 1.2 + t * 1.5) + cos(p.z * 1.6 - t * 1.1));
    c += 0.5 * (sin(p.y * 1.6 + t * 1.0) + cos(p.x * 1.4 + t * 1.2));
    
    return vec3(a, b, c);
  }

  void main() {
    vec3 pos = position;

    // --- 漂い (時間ベース) ---
    float t = uTime * 0.22 + aRand * 6.2831853;
    vec3 f = flow(pos * 0.45, t);
    // v8: 紙片・光線層は揺らぎを抑え、直線的に流れる印象にする
    pos += f * (0.22 + aRand * 0.18) * uSwirl * mix(1.0, 0.55, aLayer);

    // ゆるい自転(中心まわりの立体的な螺旋) — v8: 層で自転速度を分ける
    float ang = uTime * 0.035 * (0.5 + aRand * 0.8) * mix(1.0, 0.4, aLayer);
    float s = sin(ang), co = cos(ang);
    pos.xz = mat2(co, -s, s, co) * pos.xz;
    pos.xy = mat2(co, -s, s, co) * pos.xy * 0.98;

    // v8: 紙片層は奥行き方向へゆっくり往復しながら流れる
    pos.z += aLayer * (sin(uTime * 0.16 + aRand * 6.2831853) * 1.6 - 0.4);
    pos.y += aLayer * sin(uTime * 0.12 + aRand * 4.0) * 0.5;

    // --- スクロール拡散 ---
    float disp = uScroll * uScroll;
    pos *= 1.0 + disp * 2.2;
    pos.z -= disp * 4.5;
    pos.y += disp * 1.0;

    // --- マウス反発 ＆ 風圧 (Velocity mapping) ---
    vec3 toM = pos - uMouse;
    float d = length(toM);
    
    // 基本的な反発力
    float push = smoothstep(2.5, 0.0, d) * uMouseForce;
    pos += normalize(toM + 0.0001) * push * 1.3;
    
    // マウスの移動方向（風）の力
    float wind = smoothstep(3.0, 0.0, d) * uMouseVelForce;
    pos += uMouseVel * wind * 3.5 * (0.5 + aRand * 0.5);

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);

    // 色は半径と乱数で lilac600 → lilac400 → cream へ(ライラック寄りにバイアス)
    vColorMix = clamp((length(position) / 3.8 + aRand * 0.3) * 0.85, 0.0, 1.0);
    vLayer = aLayer;
    // スクロール・反発で発光感を上げ、拡散で徐々にフェード(紙片層はわずかに控えめ)
    vAlpha = (0.52 + push * 0.65 + wind * 0.4) * (1.0 - disp * 0.9) * mix(1.0, 0.8, aLayer);

    gl_PointSize = uSize * aScale * uPixelRatio * (1.0 / -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`;

// ---- GLSL: 断片シェーダー ----
const FRAG = /* glsl */ `
  precision mediump float;
  uniform vec3 uColorA; // lilac600 (deep)
  uniform vec3 uColorB; // lilac400 (mid)
  uniform vec3 uColorC; // cream    (light)
  uniform vec3 uColorD; // sky      (v8: 紙片・光線層のブルー)
  uniform float uOpacity;

  varying float vColorMix;
  varying float vAlpha;
  varying float vLayer;

  void main() {
    // ソフトな円形ポイント
    vec2 uv = gl_PointCoord - 0.5;
    float r = length(uv);
    if (r > 0.5) discard;
    float soft = smoothstep(0.5, 0.0, r);

    // 2段階グラデーション
    vec3 col = vColorMix < 0.5
      ? mix(uColorA, uColorB, vColorMix * 2.0)
      : mix(uColorB, uColorC, (vColorMix - 0.5) * 2.0);

    // v8: 紙片・光線層はブルー寄りに寄せて3色系にする
    col = mix(col, uColorD, vLayer * 0.72);

    // 中心ほど明るいコア(光のフレアのような高輝度発光を追加)
    float glow = pow(soft, 4.0) * 0.5 + pow(soft, 1.5) * 0.15;
    col += glow * mix(vec3(1.0), uColorC, 0.4);

    gl_FragColor = vec4(col, soft * vAlpha * uOpacity);
  }
`;

export default function initHeroWebGL(options = {}) {
  const {
    canvas,
    quality: forcedQuality,
    reducedMotion = false,
    colors = {},
  } = options;

  // ---- ガード: reduced-motion / canvas 無し / WebGL 非対応 ----
  if (reducedMotion || !canvas) {
    return { isFallback: true, dispose() {}, pause() {}, resume() {}, setQuality() {} };
  }

  try {
    // WebGL2 サポート判定
    const testCtx = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!testCtx) throw new Error('WebGL unsupported');

    // ---- 品質自動判定 (FR-005 / FR-008) ----
    const isMobile = window.matchMedia('(max-width: 768px), (pointer: coarse)').matches;
    const lowCore = typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency < 4;
    const lowMem = typeof navigator.deviceMemory === 'number' && navigator.deviceMemory < 4;
    const liteDevice = document.body.getAttribute('data-perf') === 'lite'; // v3 FPSガード連携
    let qualityKey = forcedQuality
      || (isMobile || lowCore || lowMem || liteDevice ? 'low' : (navigator.hardwareConcurrency >= 8 ? 'high' : 'mid'));
    let preset = PRESETS[qualityKey];

    // v6: ダーク背景前提の発光カラー (glow / lilac / light-lilac)
    const colA = hexToRgb(colors.lilac600, [0.78, 0.60, 0.84]);
    const colB = hexToRgb(colors.lilac400, [0.73, 0.53, 0.78]);
    const colC = hexToRgb(colors.cream,    [0.90, 0.82, 0.93]);
    const colD = hexToRgb(colors.sky,      [0.50, 0.66, 0.85]); // v8: ブルー層

    // ---- Renderer ----
    const renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: false,
      powerPreference: 'high-performance',
    });
    renderer.setClearColor(0x000000, 0);
    let dpr = Math.min(window.devicePixelRatio || 1, preset.dprMax);
    renderer.setPixelRatio(dpr);

    // ---- Scene / Camera ----
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
    camera.position.set(0, 0, 6.2);

    const group = new THREE.Group();
    scene.add(group);

    // ---- ジオメトリ生成 (花弁状の球殻分布 + 散らし) ----
    let geometry, material, points;
    const buildParticles = (count) => {
      const positions = new Float32Array(count * 3);
      const rand = new Float32Array(count);
      const scale = new Float32Array(count);
      const layer = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        // 球面上に分布させ、花弁状にラジアル変調
        const u = Math.random();
        const v = Math.random();
        const theta = u * Math.PI * 2;
        const phi = Math.acos(2 * v - 1);
        // 花弁(6枚)を想起させる半径変調 + ランダムな厚み
        const petal = 0.78 + 0.22 * Math.abs(Math.sin(theta * 3.0));
        const radius = (1.6 + Math.random() * 2.2) * petal;
        const sx = Math.sin(phi) * Math.cos(theta);
        const sy = Math.cos(phi) * 0.7;          // 縦を少し潰して花らしく
        const sz = Math.sin(phi) * Math.sin(theta);
        positions[i * 3]     = sx * radius;
        positions[i * 3 + 1] = sy * radius;
        positions[i * 3 + 2] = sz * radius;
        rand[i] = Math.random();
        // v8 FR-008: 約22%を「紙片・光線層」に割り当て、層でサイズ傾向も変える
        const isStreak = Math.random() < 0.22;
        layer[i] = isStreak ? 1 : 0;
        scale[i] = isStreak
          ? 0.3 + Math.random() * 0.9                  // 紙片層: 細かい光
          : 0.4 + Math.random() * Math.random() * 1.5; // 花弁層: 一部だけ大粒(上限抑制)
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      g.setAttribute('aRand', new THREE.BufferAttribute(rand, 1));
      g.setAttribute('aScale', new THREE.BufferAttribute(scale, 1));
      g.setAttribute('aLayer', new THREE.BufferAttribute(layer, 1));
      return g;
    };

    const uniforms = {
      uTime:          { value: 0 },
      uScroll:        { value: 0 },
      uSwirl:         { value: preset.swirl },
      uSize:          { value: preset.size },
      uPixelRatio:    { value: dpr },
      uMouse:         { value: new THREE.Vector3(0, 0, 0) },
      uMouseForce:    { value: 0 },
      uMouseVel:      { value: new THREE.Vector3(0, 0, 0) },
      uMouseVelForce: { value: 0 },
      uColorA:        { value: new THREE.Color().fromArray(colA) },
      uColorB:        { value: new THREE.Color().fromArray(colB) },
      uColorC:        { value: new THREE.Color().fromArray(colC) },
      uColorD:        { value: new THREE.Color().fromArray(colD) },
      uOpacity:       { value: 0 }, // フェードインで 0→1
    };

    // v5.1 Fix2: 合成モードはプリセット間で固定(Additive)。ダウングレード時に
    // blending が切替わると明るさがガクッと変わり点滅して見えるため。
    const buildMaterial = () => new THREE.ShaderMaterial({
      uniforms,
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });

    const mountPoints = () => {
      geometry = buildParticles(preset.count);
      material = buildMaterial();
      points = new THREE.Points(geometry, material);
      group.add(points);
    };
    mountPoints();

    // ---- リサイズ + レイアウト値キャッシュ (FR-002: リフロー排除) ----
    // Hero の寸法は resize 時のみ読み取り、スクロール/マウス毎の rect 取得を廃止。
    const heroEl = canvas.closest('.hero') || canvas.parentElement;
    let heroTop = 0;
    let heroHeight = window.innerHeight;
    const resize = () => {
      const w = canvas.clientWidth || canvas.parentElement?.clientWidth || window.innerWidth;
      const h = canvas.clientHeight || canvas.parentElement?.clientHeight || window.innerHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
      if (heroEl) {
        heroTop = heroEl.offsetTop;
        heroHeight = heroEl.offsetHeight || window.innerHeight;
      }
    };
    resize();
    window.addEventListener('resize', resize, { passive: true });

    // ---- マウス / タッチ追従 (FR-002) ----
    const pointerFine = window.matchMedia('(pointer: fine)').matches;
    const targetRot = { x: 0, y: 0 };
    const mouseWorld = new THREE.Vector3(0, 0, 0);
    let mouseForceTarget = 0;
    const mouseRange = isMobile ? 1.2 : 2.4;

    const onPointer = (clientX, clientY) => {
      // FR-002: rect 取得(リフロー)を避け、ビューポート基準で正規化。
      // canvas は Hero 全幅を占めるため近似で十分。
      const nx = clientX / window.innerWidth - 0.5;   // -0.5..0.5
      const ny = clientY / window.innerHeight - 0.5;
      targetRot.y = nx * (isMobile ? 0.25 : 0.5);
      targetRot.x = ny * (isMobile ? 0.18 : 0.35);
      mouseWorld.set(nx * mouseRange * camera.aspect, -ny * mouseRange, 0);
      mouseForceTarget = 1;
    };

    const onMouseMove = (e) => onPointer(e.clientX, e.clientY);
    const onTouchMove = (e) => {
      if (!e.touches || !e.touches.length) return;
      onPointer(e.touches[0].clientX, e.touches[0].clientY);
    };
    if (pointerFine) {
      window.addEventListener('mousemove', onMouseMove, { passive: true });
      window.addEventListener('mouseout', () => { mouseForceTarget = 0; });
    }
    // タッチはスクロールを阻害しないよう window で passive 観測のみ
    // (canvas は pointer-events:none のため window で購読する)
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    window.addEventListener('touchend', () => { mouseForceTarget = 0; }, { passive: true });

    // ---- スクロール連動 (FR-003) ----
    let scrollProgress = 0;
    const computeScroll = () => {
      // FR-002: キャッシュ済み heroTop/heroHeight と scrollY のみ(リフローなし)
      const h = heroHeight || window.innerHeight;
      return Math.min(1, Math.max(0, (window.scrollY - heroTop) / h));
    };
    const onScroll = () => { scrollProgress = computeScroll(); };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();

    // ---- 可視判定で描画停止 (FR-003 省電力) ----
    let visible = true;
    let io = null;
    if ('IntersectionObserver' in window) {
      const hero = canvas.closest('.hero') || canvas;
      io = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        if (visible && !running) start();
      }, { threshold: 0 });
      io.observe(hero);
    }

    // ---- FPS ガード (FR-005) ----
    let fpsAccum = 0, fpsFrames = 0, lowStreak = 0, cooldown = 0;
    const downgrade = () => {
      const idx = QUALITY_ORDER.indexOf(qualityKey);
      if (idx >= QUALITY_ORDER.length - 1) {
        // これ以上下げられない → 解像度を落とす。それでも厳しければ停止。
        if (dpr > 1) {
          dpr = Math.max(1, dpr - 0.25);
          renderer.setPixelRatio(dpr);
          uniforms.uPixelRatio.value = dpr;
          return true;
        }
        return false; // 停止すべき
      }
      qualityKey = QUALITY_ORDER[idx + 1];
      preset = PRESETS[qualityKey];
      // 粒子・素材を作り直し
      group.remove(points);
      geometry.dispose();
      material.dispose();
      uniforms.uSwirl.value = preset.swirl;
      uniforms.uSize.value = preset.size;
      dpr = Math.min(dpr, preset.dprMax);
      renderer.setPixelRatio(dpr);
      uniforms.uPixelRatio.value = dpr;
      mountPoints();
      return true;
    };

    // ---- アニメーションループ ----
    const clock = new THREE.Clock();
    let running = false;
    let rafId = 0;
    let permanentlyStopped = false;

    const frame = () => {
      if (!running) return;
      const dt = clock.getDelta();
      const t = clock.elapsedTime;

      // フェードイン
      if (uniforms.uOpacity.value < 1) {
        uniforms.uOpacity.value = Math.min(1, uniforms.uOpacity.value + dt * 0.8);
      }

      uniforms.uTime.value = t;
      uniforms.uScroll.value += (scrollProgress - uniforms.uScroll.value) * 0.08;
      uniforms.uMouseForce.value += (mouseForceTarget - uniforms.uMouseForce.value) * 0.06;
      // マウス速度の算出と uniforms 更新
      const mouseVel = new THREE.Vector3().subVectors(mouseWorld, uniforms.uMouse.value);
      const velLen = mouseVel.length();
      uniforms.uMouseVel.value.lerp(mouseVel.multiplyScalar(0.4), 0.12);
      uniforms.uMouseVelForce.value += (Math.min(velLen, 2.5) * 0.7 - uniforms.uMouseVelForce.value) * 0.08;

      uniforms.uMouse.value.lerp(mouseWorld, 0.1);

      // マウス追従の緩やかな回転(慣性)
      group.rotation.y += (targetRot.y - group.rotation.y) * 0.04;
      group.rotation.x += (targetRot.x - group.rotation.x) * 0.04;
      // アイドル時のゆっくり自転
      group.rotation.y += 0.0006;

      // スクロールでカメラをわずかに前進
      camera.position.z = 6.2 - uniforms.uScroll.value * 1.6;

      renderer.render(scene, camera);

      // FPS サンプリング (FR-003 + Fix2: ヒステリシスで点滅/スラッシング防止)
      if (dt > 0) { fpsAccum += 1 / dt; fpsFrames++; }
      if (fpsFrames >= 30) {
        const avg = fpsAccum / fpsFrames;
        fpsAccum = 0; fpsFrames = 0;
        if (cooldown > 0) {
          cooldown--;           // ダウングレード直後の再生成コスト窓は判定対象外
        } else if (avg < 32) {
          lowStreak++;
          if (lowStreak >= 3) { // 3窓連続で低FPSの時だけ実際に下げる
            lowStreak = 0;
            cooldown = 2;
            const ok = downgrade();
            if (!ok) { stopPermanently(); return; }
          }
        } else {
          lowStreak = 0;        // 1窓でも回復したらリセット
        }
      }

      rafId = requestAnimationFrame(frame);
    };

    const start = () => {
      if (running || permanentlyStopped) return;
      if (document.body.getAttribute('data-motion') === 'off') return;
      running = true;
      clock.start();
      rafId = requestAnimationFrame(frame);
    };
    const pause = () => {
      running = false;
      if (rafId) cancelAnimationFrame(rafId);
    };

    // 恒久停止 → CSS で静止画にフォールバックさせる
    const stopPermanently = () => {
      permanentlyStopped = true;
      pause();
      canvas.classList.add('is-webgl-failed');
      document.body.setAttribute('data-webgl', 'fallback');
    };

    // 不可視 → 一時停止 (省電力)。可視で再開は IO 側で。
    const onVisibility = () => {
      if (document.hidden) pause();
      else if (visible) start();
    };
    document.addEventListener('visibilitychange', onVisibility);

    // ---- 起動 ----
    canvas.classList.add('is-webgl-ready');
    document.body.setAttribute('data-webgl', 'on');
    start();

    // ---- 公開ハンドル (API-001) ----
    return {
      isFallback: false,
      pause,
      resume: start,
      setQuality(q) {
        if (!PRESETS[q] || q === qualityKey) return;
        qualityKey = q;
        preset = PRESETS[q];
        group.remove(points);
        geometry.dispose();
        material.dispose();
        uniforms.uSwirl.value = preset.swirl;
        uniforms.uSize.value = preset.size;
        dpr = Math.min(window.devicePixelRatio || 1, preset.dprMax);
        renderer.setPixelRatio(dpr);
        uniforms.uPixelRatio.value = dpr;
        mountPoints();
      },
      dispose() {
        pause();
        window.removeEventListener('resize', resize);
        if (pointerFine) window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('touchmove', onTouchMove);
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('scroll', onScroll);
        if (io) io.disconnect();
        geometry?.dispose();
        material?.dispose();
        renderer.dispose();
      },
    };
  } catch (err) {
    // FR-006: いかなる失敗も静止画フォールバックへ
    try {
      canvas.classList.add('is-webgl-failed');
      document.body.setAttribute('data-webgl', 'fallback');
    } catch (_) {}
    return { isFallback: true, dispose() {}, pause() {}, resume() {}, setQuality() {} };
  }
}
