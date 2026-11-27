/*
 * scene.js —— 水墨雪山
 *
 * 取法传统雪景山水的"借地为雪"：不画雪，而是用淡墨染天，把纸的白留给雪。
 * 画面完全由片元着色器生成，没有任何图片素材。
 *
 * 分两层绘制：
 *   远景（天、月、四重远山、松林）计算量大但几乎不变，缓存成一张纹理，
 *     只在积雪程度变化时才重画；
 *   近景（雪地、人家灯火、落雪涟漪、大雪花）每帧绘制。
 */
function Scene(gl, seed) {
  const INKS = `
const vec3 PAPER = vec3(0.925, 0.920, 0.895);   // 宣纸
const vec3 INK = vec3(0.075, 0.090, 0.120);     // 略偏冷的墨色
`;

  const pBack = GLX.program(gl, GLX.NOISE + INKS + `
in vec2 vUv;
out vec4 o;
uniform float uAspect;
uniform float uSeed;
uniform float uSnow;     // 积雪程度 0~1：雪线自山脊向下蔓延
uniform float uSpring;   // 春意 0~1：墨色化为青绿

// 第 fi 重山（0 最远，1 最近）在横坐标 x 处的山脊高度
float ridgeH(float x, float fi) {
  float xx = x * mix(0.9, 2.6, fi) + fi * 53.7 + uSeed * 31.0;
  float n = 0.62 * fbm(vec2(xx, fi * 9.1))
          + 0.38 * (1.0 - abs(2.0 * vnoise(vec2(xx * 1.9 + 3.3, fi * 4.7)) - 1.0));
  return mix(0.56, 0.24, fi) + mix(0.30, 0.16, fi) * (n - 0.5) * 2.0;
}

void main() {
  vec2 uv = vUv;
  vec2 p = vec2(uv.x * uAspect, uv.y);

  // 染天：上浓下淡，墨色不匀
  float wash = mix(0.36, 0.74, smoothstep(0.15, 1.0, uv.y));
  wash += (fbm(p * 1.6 + uSeed * 7.0) - 0.5) * 0.20;
  // 留白为月
  vec2 moon = vec2(uAspect * 0.74, 0.82);
  float md = length(p - moon);
  wash *= 1.0 - 0.45 * exp(-md * 7.0);
  wash *= smoothstep(0.040, 0.046, md) * 0.92 + 0.08;
  wash *= mix(1.0, 0.22, uSpring);                                      // 春来天开
  vec3 col = mix(PAPER, INK, clamp(wash, 0.0, 1.0));
  col = mix(col, col * vec3(1.0, 0.975, 0.90), uSpring);
  vec3 mistCol = mix(PAPER, INK, 0.30);

  for (int i = 0; i < 4; i++) {
    float fi = float(i) / 3.0;
    float ridge = ridgeH(p.x, fi) + (vnoise(p * 90.0) - 0.5) * 0.004;   // 笔触的毛边
    float d = ridge - uv.y;                                             // 在山脊之下多深
    if (d > -0.08) {
      // 坡向取较宽的跨度，并让明暗交界线随深度左右摆动，避免出现笔直的竖缝
      float sx = p.x + (vnoise(vec2(d * 9.0, p.x * 3.0 + fi * 5.0)) - 0.5) * 0.10;
      float slope = (ridgeH(sx + 0.03, fi) - ridgeH(sx - 0.03, fi)) / 0.06;
      float shade = smoothstep(-0.4, 0.5, slope);                       // 背光坡
      float tex = fbm(vec2(p.x * mix(5.0, 9.0, fi) + d * 4.0, d * mix(22.0, 30.0, fi) + fi * 7.0));
      // 皴：顺着坡向的干笔纹理
      float cun = smoothstep(0.62, 0.92,
        1.0 - abs(2.0 * vnoise(vec2(p.x * 22.0 + d * 10.0, d * 14.0 - p.x * 5.0)) - 1.0));
      float ink = 0.34 + 0.85 * shade * tex + 0.70 * cun * tex;
      // 雪从山脊往下盖
      float line = mix(0.0, 0.40, uSnow) * (0.6 + 0.8 * tex);
      ink *= 1.0 - (1.0 - smoothstep(line * 0.6, line, d)) * 0.92;
      // 勾：山脊的轮廓线，粗细浓淡随笔势变化
      float edge = smoothstep(0.006 * (0.5 + vnoise(vec2(p.x * 30.0, fi))), 0.0, d);
      ink = max(ink, edge * 0.75 * (0.5 + 0.5 * vnoise(vec2(p.x * 60.0, fi * 3.0))));
      ink *= mix(0.42, 1.0, fi);                                        // 远山淡
      // 青绿山水：远山石青，近山石绿
      vec3 pigment = mix(INK, mix(vec3(0.17, 0.37, 0.52), vec3(0.20, 0.45, 0.30), fi), uSpring * 0.92);
      vec3 mc = mix(PAPER, pigment, clamp(ink, 0.0, 1.0));
      mc = mix(mc, mistCol, smoothstep(0.10, 0.42, d) * mix(0.85, 0.35, fi));   // 山脚化入雾中
      col = mix(col, mc, smoothstep(-0.0015, 0.0015, d));

      // 近两重山的山脊上点几丛松
      if (i >= 2) {
        float sc = mix(70.0, 40.0, fi);
        float cx = floor(p.x * sc);
        float h = hash21(vec2(cx, fi * 13.0));
        if (h > 0.45 && vnoise(vec2(cx * 0.13, fi * 5.0 + uSeed)) > 0.42) {
          float tx = (fract(p.x * sc) - 0.5) / sc;
          float th = (0.018 + 0.030 * h) * mix(0.7, 1.2, fi);
          float ty = (uv.y - ridgeH((cx + 0.5) / sc, fi) + 0.004) / th;
          float wd = 0.0065 * (1.0 - ty) * (0.6 + 0.4 * sin(ty * 30.0)) * mix(0.7, 1.2, fi);
          float tree = step(0.0, ty) * step(ty, 1.0) * smoothstep(wd, wd * 0.4, abs(tx));
          col = mix(col, mix(INK, vec3(0.07, 0.24, 0.15), uSpring), tree * 0.85 * mix(0.6, 1.0, fi));
        }
      }
    }
  }
  o = vec4(col, 1.0);
}`);

  const pFront = GLX.program(gl, GLX.NOISE + GLX.TERRAIN + INKS + `
in vec2 vUv;
out vec4 o;
uniform sampler2D uBack;
uniform float uTime;
uniform float uSpring;
uniform vec4 uFlakes[10];     // 会发声的大雪花：x, y, 大小, 旋转角
uniform vec3 uRipples[8];     // 落雪涟漪：x, y, 起始时刻

void main() {
  vec2 uv = vUv;
  vec2 p = vec2(uv.x * uAspect, uv.y);
  vec3 col = texture(uBack, uv).rgb;

  // 雪地：大片留白，只在低洼处扫一点淡墨
  float top = groundTop(p.x);
  float gd = top - uv.y;
  if (gd > -0.01) {
    float sh = fbm(vec2(p.x * 2.5, uv.y * 14.0) + 3.0);
    float ink = 0.04 + 0.16 * smoothstep(0.45, 0.80, sh)
              + 0.25 * smoothstep(0.004, 0.0, gd) * vnoise(vec2(p.x * 40.0, 1.0));
    for (int i = 0; i < 8; i++) {
      float age = uTime - uRipples[i].z;
      if (age > 0.0 && age < 4.0) {
        float d = length((p - uRipples[i].xy) * vec2(1.0, 3.2));
        ink += smoothstep(0.006, 0.0, abs(d - age * 0.05)) * exp(-age * 1.1) * 0.30;
      }
    }
    vec3 gc = mix(PAPER * vec3(0.985, 0.995, 1.02), INK, clamp(ink, 0.0, 1.0));
    // 雪化之后，地上泛出草色
    gc = mix(gc, mix(PAPER, vec3(0.40, 0.60, 0.36), 0.30 + 0.50 * sh), uSpring * 0.92);
    col = mix(col, gc, smoothstep(-0.0015, 0.0015, gd));
  }

  // 雪地上的一户人家：整幅画里唯一的暖色
  float hx = uAspect * 0.27;
  vec2 q = p - vec2(hx, groundBase(hx) - 0.012);
  float body = step(abs(q.x), 0.013) * step(abs(q.y - 0.006), 0.007);
  col = mix(col, INK, body * 0.82);
  float roof = step(abs(q.x), 0.020 - (q.y - 0.013) * 1.3) * step(0.013, q.y) * step(q.y, 0.024);
  col = mix(col, PAPER, roof);
  float ld = length((q - vec2(0.0, 0.006)) * vec2(1.0, 1.3));
  float flicker = 0.9 + 0.1 * sin(uTime * 2.3) * sin(uTime * 3.7);
  col += vec3(1.0, 0.58, 0.24) * (smoothstep(0.0045, 0.0030, ld) * 0.9 + exp(-ld * 16.0) * 0.14) * flicker;

  // 大雪花：六重对称的星形
  for (int i = 0; i < 10; i++) {
    vec4 f = uFlakes[i];
    if (f.z > 0.0) {
      vec2 d = (p - f.xy) / f.z;
      float r = length(d);
      if (r < 2.5) {
        float a = mod(atan(d.y, d.x) + f.w, 1.0471976) - 0.5235988;
        vec2 arm = vec2(cos(a), abs(sin(a))) * r;
        float star = smoothstep(0.10, 0.03, arm.y) * smoothstep(1.0, 0.85, arm.x);
        // 每条主枝上两对侧枝
        star = max(star, smoothstep(0.07, 0.02, abs(arm.y - (arm.x - 0.45) * 0.9)) * step(0.45, arm.x) * step(arm.x, 0.70));
        star = max(star, smoothstep(0.07, 0.02, abs(arm.y - (arm.x - 0.70) * 0.9)) * step(0.70, arm.x) * step(arm.x, 0.88));
        col = mix(col, vec3(0.98, 0.99, 1.0), star * 0.95);
        col += vec3(0.85, 0.90, 1.0) * exp(-r * r * 1.8) * 0.16;
      }
    }
  }
  o = vec4(col, 1.0);
}`);

  // 直接呈现到屏幕（第二幕起不再隔着窗）：补上宣纸纤维与暗角
  const pPresent = GLX.program(gl, GLX.NOISE + `
in vec2 vUv;
out vec4 o;
uniform sampler2D uTex;
uniform vec2 uRes;
uniform float uTime;
uniform float uVeil;     // 第三幕把山水推远成淡淡的底，让位给梅枝
void main() {
  vec3 col = texture(uTex, vUv).rgb;
  col = mix(col, vec3(0.925, 0.920, 0.895), uVeil);
  vec2 p = vUv * uRes / uRes.y;
  float fiber = vnoise(p * vec2(260.0, 60.0)) * 0.5 + vnoise(p * vec2(50.0, 300.0)) * 0.5;
  col *= 0.955 + 0.075 * fiber;
  vec2 v = vUv - 0.5;
  col *= 1.0 - dot(v, v) * 0.55;
  col += (hash21(vUv * uRes + fract(uTime) * 100.0) - 0.5) * 0.014;
  o = vec4(col, 1.0);
}`);

  let back = null, rt = null;
  let backSnow = -1, backSpring = -1;

  return {
    resize(w, h) {
      GLX.free(gl, back);
      GLX.free(gl, rt);
      back = GLX.target(gl, w, h, 'u8', { filter: gl.LINEAR });
      rt = GLX.target(gl, w, h, 'u8', { filter: gl.LINEAR, mip: true });
      backSnow = backSpring = -1;
    },
    /*
     * s: { snowLevel, accTex, flakes: Float32Array(40), ripples: Float32Array(24),
     *      drawParticles: 在画面上叠画雪粒子的回调, mip: 是否需要生成 mipmap（隔窗模糊时才要） }
     */
    render(time, s) {
      const aspect = rt.w / rt.h;
      // 远景着色器较重：只在雪线或春意变化累积到肉眼可辨时重画（并保证终值被画到）
      const ended = v => v === 0 || v === 1;
      if (Math.abs(s.snowLevel - backSnow) > 0.01 || Math.abs(s.spring - backSpring) > 0.012
        || (s.snowLevel !== backSnow && ended(s.snowLevel)) || (s.spring !== backSpring && ended(s.spring))) {
        backSnow = s.snowLevel;
        backSpring = s.spring;
        GLX.use(gl, pBack, { uAspect: aspect, uSeed: seed, uSnow: backSnow, uSpring: backSpring });
        GLX.draw(gl, back);
      }
      GLX.use(gl, pFront, {
        uBack: back.tex, uAcc: s.accTex, uAccScale: 1 - s.spring, uAspect: aspect, uSeed: seed,
        uTime: time, uSpring: s.spring, 'uFlakes[0]': s.flakes, 'uRipples[0]': s.ripples
      });
      GLX.draw(gl, rt);
      s.drawParticles(rt.h / 900);
      if (s.mip) {
        gl.bindTexture(gl.TEXTURE_2D, rt.tex);
        gl.generateMipmap(gl.TEXTURE_2D);
      }
    },
    present(time, veil) {
      GLX.use(gl, pPresent, { uTex: rt.tex, uRes: [rt.w, rt.h], uTime: time, uVeil: veil });
      GLX.draw(gl, null);
    },
    get tex() { return rt.tex; }
  };
}
