/*
 * frost.js —— 第一幕「凝」：一扇会结霜的窗
 *
 * 冰晶生长采用 Reiter 六角元胞自动机（C. A. Reiter, 2005,
 * "A local cellular model for snow crystal growth"）：
 *   - 每个六角格存一个含水量 s，s >= 1 即为冰；
 *   - 冰格及其邻格称为"接收格"，接收格里的水不再流动，只累积；
 *   - 其余格子里的水汽在六个邻格之间扩散；
 *   - 水汽流到冰的尖端更快，尖端于是越长越快 —— 枝晶由此而来。
 *
 * 六角网格用"轴坐标"存进普通矩形纹理：格 (q, r) 的六个邻居是
 * (±1,0) (0,±1) (1,-1) (-1,1)，它在屏幕上的位置是 (q + r/2, r·√3/2)。
 * 纹理首尾相接成环面，恰好不重不漏地铺满整个屏幕。
 *
 * 每一步模拟拆成两遍绘制：
 *   A：判断接收格，把 s 拆成 (流动的 u, 冻住的 v)
 *   B：u 做扩散，再合成新的 s；同时处理擦拭与呵气
 */
function Frost(gl) {
  const HEX = `
const float SQ3 = 0.8660254;
uniform ivec2 uSim;
ivec2 wrap(ivec2 c) { return ((c % uSim) + uSim) % uSim; }
`;
  const SEG = `
float segDist(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h);
}
`;

  // 初始化：边缘湿、中央干；沿窗框撒下凝结核
  const pInit = GLX.program(gl, GLX.NOISE + HEX + `
out vec4 o;
uniform vec2 uCells;
uniform float uSeed;
uniform float uBeta;
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec2 pos = vec2(mod(float(c.x) + 0.5 * float(c.y), uCells.x), float(c.y) * SQ3);
  vec2 e2 = min(pos, uCells - pos) / min(uCells.x, uCells.y);
  float e = min(e2.x, e2.y);
  float damp = fbm(pos * 0.012 + uSeed * 91.0);
  float s = uBeta * mix(1.0, 0.55, smoothstep(0.0, 0.5, e)) * (0.72 + 0.56 * damp);
  float rnd = hash21(vec2(c) + uSeed * 513.0);
  float pSeed = 0.030 * (1.0 - smoothstep(0.0, 0.035, e)) + 0.00003;
  if (rnd < pSeed) s = 1.0;
  o = vec4(s, 0.0, 0.0, 1.0);
}`);

  // A：拆分 s → (u, v)
  const pA = GLX.program(gl, HEX + `
out vec4 o;
uniform sampler2D uState;
uniform float uGamma;
float S(ivec2 c) { return texelFetch(uState, wrap(c), 0).r; }
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  float s = S(c);
  float m = max(max(max(S(c + ivec2(1, 0)), S(c + ivec2(-1, 0))),
                    max(S(c + ivec2(0, 1)), S(c + ivec2(0, -1)))),
                max(S(c + ivec2(1, -1)), S(c + ivec2(-1, 1))));
  bool receptive = max(s, m) >= 1.0;
  o = receptive ? vec4(0.0, s + uGamma, 0.0, 1.0) : vec4(s, 0.0, 0.0, 1.0);
}`);

  // B：扩散 + 合成 + 交互
  const pB = GLX.program(gl, GLX.NOISE + HEX + SEG + `
out vec4 o;
uniform sampler2D uSplit;
uniform vec2 uCells;
uniform float uAlpha;
uniform float uTime;
uniform vec2 uA, uB;        // 擦拭线段的两端（格坐标）
uniform float uWipe;        // 是否正在擦
uniform float uWipeR;
uniform vec2 uBreathPos;
uniform float uBreath;      // 呵气强度
uniform float uBreathR;
vec2 T(ivec2 c) { return texelFetch(uSplit, wrap(c), 0).rg; }
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  vec2 t = T(c);
  float avg = (T(c + ivec2(1, 0)).r + T(c + ivec2(-1, 0)).r + T(c + ivec2(0, 1)).r
             + T(c + ivec2(0, -1)).r + T(c + ivec2(1, -1)).r + T(c + ivec2(-1, 1)).r) / 6.0;
  float u = t.r + uAlpha * 0.5 * (avg - t.r);
  float s = min(u + t.g, 2.5);

  vec2 pos = vec2(mod(float(c.x) + 0.5 * float(c.y), uCells.x), float(c.y) * SQ3);

  // 擦拭：手指带走冰与水
  if (uWipe > 0.0) {
    float d = segDist(pos, uA, uB);
    float edge = uWipeR * (0.85 + 0.3 * vnoise(pos * 0.35));
    s = mix(s, 0.0, smoothstep(edge, edge * 0.6, d) * uWipe);
  }

  // 呵气：补充水汽，并偶尔生出新的凝结核
  if (uBreath > 0.0) {
    float d = length(pos - uBreathPos) / uBreathR;
    float m = exp(-d * d) * uBreath;
    if (s < 1.0) {
      s = min(s + m * 0.012, max(s, 0.62));
      if (hash21(vec2(c) + fract(uTime) * 311.7) < m * 0.00012) s = 1.0;
    }
  }
  o = vec4(s, 0.0, 0.0, 1.0);
}`);

  // 雾气层：独立于冰晶的一张屏幕空间纹理
  const pFog = GLX.program(gl, GLX.NOISE + SEG + `
in vec2 vUv;
out vec4 o;
uniform sampler2D uFog;
uniform float uAspect;
uniform float uDt;
uniform vec2 uA, uB;
uniform float uWipe;
uniform float uWipeR;
uniform vec2 uBreathPos;
uniform float uBreath;
uniform float uBreathR;
void main() {
  float f = texture(uFog, vUv).r;
  vec2 asp = vec2(uAspect, 1.0);
  vec2 p = vUv * asp;
  // 屋里暖，雾会极慢地回来
  f += (1.0 - f) * 0.012 * uDt;
  if (uWipe > 0.0) {
    float d = segDist(p, uA * asp, uB * asp);
    float edge = uWipeR * (0.8 + 0.4 * vnoise(p * 60.0));
    f *= 1.0 - smoothstep(edge, edge * 0.55, d) * uWipe * (0.9 + 0.1 * vnoise(p * 300.0));
  }
  if (uBreath > 0.0) {
    float d = length(p - uBreathPos * asp) / uBreathR;
    f = min(1.0, f + exp(-d * d) * uBreath * uDt * 2.2);
  }
  o = vec4(f, 0.0, 0.0, 1.0);
}`);

  // 合成：隔着雾与冰看窗外
  const pShow = GLX.program(gl, GLX.NOISE + HEX + `
in vec2 vUv;
out vec4 o;
uniform sampler2D uState;
uniform sampler2D uFog;
uniform sampler2D uScene;
uniform vec2 uCells;
uniform vec2 uRes;
uniform float uTime;
uniform float uOpen;

float S(ivec2 c) { return texelFetch(uState, wrap(c), 0).r; }
// 屏幕位置 → 六角轴坐标，并做双线性插值
float sAt(vec2 pos) {
  float r = pos.y / SQ3;
  vec2 g = vec2(pos.x - 0.5 * r, r);
  vec2 i = floor(g), f = g - i;
  ivec2 c = ivec2(i);
  return mix(mix(S(c), S(c + ivec2(1, 0)), f.x),
             mix(S(c + ivec2(0, 1)), S(c + ivec2(1, 1)), f.x), f.y);
}
// 冰的"厚度"：结冰后 s 仍会缓慢增加，于是越老的冰越厚
float height(vec2 pos) {
  float s = sAt(pos);
  return smoothstep(0.80, 1.0, s) * (1.0 + 0.9 * clamp(s - 1.0, 0.0, 1.5));
}
// 借 mipmap 做廉价的大半径模糊
vec3 blurScene(vec2 uv, float lod) {
  vec2 px = exp2(lod) / uRes * 0.75;
  vec3 c = textureLod(uScene, uv, lod).rgb * 0.36;
  c += textureLod(uScene, uv + vec2(px.x, px.y), lod).rgb * 0.16;
  c += textureLod(uScene, uv + vec2(-px.x, px.y), lod).rgb * 0.16;
  c += textureLod(uScene, uv + vec2(px.x, -px.y), lod).rgb * 0.16;
  c += textureLod(uScene, uv + vec2(-px.x, -px.y), lod).rgb * 0.16;
  return c;
}

void main() {
  vec2 uv = vUv;
  vec2 pos = uv * uCells;
  float s = sAt(pos);
  float ice = smoothstep(0.80, 1.0, s);
  float e = 0.8;
  vec2 grad = vec2(height(pos + vec2(e, 0.0)) - height(pos - vec2(e, 0.0)),
                   height(pos + vec2(0.0, e)) - height(pos - vec2(0.0, e)));

  float fog = texture(uFog, uv).r;
  fog *= 0.88 + 0.12 * fbm(uv * vec2(uRes.x / uRes.y, 1.0) * 5.0);

  // 推窗：雾散冰消
  float shut = 1.0 - uOpen;
  fog *= shut;
  ice *= shut;
  grad *= shut;

  // 冰面把窗外的光折向别处
  vec3 col = blurScene(uv + grad * 0.010, fog * 5.6 + ice * 2.5);

  // 雾：一层冷白的薄纱
  col = mix(col, vec3(0.60, 0.67, 0.76), fog * 0.52);
  // 隔着玻璃，窗外偏冷偏暗；推开后还原为纸墨本色
  col *= mix(vec3(0.62, 0.70, 0.82), vec3(1.0), uOpen);

  // 冰：按厚度的梯度算法线，受月光照亮
  vec3 n = normalize(vec3(-grad * 1.6, 1.0));
  vec3 L = normalize(vec3(0.45, 0.60, 0.66));
  float dif = clamp(dot(n, L), 0.0, 1.0);
  float spec = pow(clamp(reflect(-L, n).z, 0.0, 1.0), 48.0);
  vec3 iceCol = mix(vec3(0.50, 0.62, 0.78), vec3(0.96, 0.98, 1.0), dif);
  col = mix(col, iceCol, ice * (0.30 + 0.45 * dif));
  col += vec3(0.9, 0.95, 1.0) * spec * ice * 0.55;

  // 冰晶上零星的闪光
  float tw = hash21(floor(pos));
  float glint = step(0.988, tw) * (0.5 + 0.5 * sin(uTime * (1.5 + tw * 4.0) + tw * 60.0));
  col += vec3(1.0) * glint * ice * 0.55;

  // 暗角与细微颗粒
  vec2 v = uv - 0.5;
  col *= 1.0 - dot(v, v) * 0.75;
  col += (hash21(uv * uRes + fract(uTime) * 100.0) - 0.5) * 0.018;
  o = vec4(col, 1.0);
}`);

  // 可调参数（Reiter 模型的 α、β、γ）
  const params = { alpha: 1.0, beta: 0.36, gamma: 0.0001, steps: 6, cellsAcross: 640 };

  let state = null, split = null, fogA = null, fogB = null;
  let cells = [1, 1], res = [1, 1];

  function reset(seed) {
    GLX.use(gl, pInit, { uSim: [state.w, state.h], uCells: cells, uSeed: seed, uBeta: params.beta });
    GLX.draw(gl, state);
    for (const f of [fogA, fogB]) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, f.fbo);
      gl.clearColor(1, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
  }

  return {
    params,
    resize(w, h, seed) {
      res = [w, h];
      // 横向 W 格、纵向 H 行（行距 √3/2），H 取偶数以保证环面首尾相接
      const W = Math.min(params.cellsAcross, w);
      let H = Math.round(W * h / w / 0.8660254);
      H += H & 1;
      cells = [W, H * 0.8660254];
      for (const t of [state, split, fogA, fogB]) GLX.free(gl, t);
      state = GLX.target(gl, W, H, 'f32');
      split = GLX.target(gl, W, H, 'f32');
      const fw = Math.ceil(w / 2), fh = Math.ceil(h / 2);
      fogA = GLX.target(gl, fw, fh, 'f16', { filter: gl.LINEAR });
      fogB = GLX.target(gl, fw, fh, 'f16', { filter: gl.LINEAR });
      reset(seed);
    },
    reset,
    /*
     * input: { a, b: 擦拭线段两端(uv), wipe: 0|1,
     *          breath: 0~1, breathPos: uv, breathR: 以屏高为 1 的半径 }
     */
    update(dt, time, input) {
      const sim = [state.w, state.h];
      const toCell = p => [p[0] * cells[0], p[1] * cells[1]];
      for (let i = 0; i < params.steps; i++) {
        GLX.use(gl, pA, { uState: state.tex, uSim: sim, uGamma: params.gamma });
        GLX.draw(gl, split);
        GLX.use(gl, pB, {
          uSplit: split.tex, uSim: sim, uCells: cells, uAlpha: params.alpha, uTime: time + i * 0.137,
          uA: toCell(input.a), uB: toCell(input.b), uWipe: input.wipe, uWipeR: 0.034 * cells[1],
          uBreathPos: toCell(input.breathPos), uBreath: input.breath, uBreathR: input.breathR * cells[1]
        });
        GLX.draw(gl, state);
      }
      GLX.use(gl, pFog, {
        uFog: fogA.tex, uAspect: res[0] / res[1], uDt: dt,
        uA: input.a, uB: input.b, uWipe: input.wipe, uWipeR: 0.040,
        uBreathPos: input.breathPos, uBreath: input.breath, uBreathR: input.breathR * 1.25
      });
      GLX.draw(gl, fogB);
      [fogA, fogB] = [fogB, fogA];
    },
    // open: 窗开的程度，0 为紧闭，1 为雾散冰消
    render(time, sceneTex, open) {
      GLX.use(gl, pShow, {
        uState: state.tex, uFog: fogA.tex, uScene: sceneTex,
        uSim: [state.w, state.h], uCells: cells, uRes: res, uTime: time, uOpen: open
      });
      GLX.draw(gl, null);
    }
  };
}
