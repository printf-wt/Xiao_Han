/*
 * snow.js —— 第二幕「落」：GPU 雪粒子与积雪
 *
 * 65536 片雪的位置存在一张 256×256 的浮点纹理里（每个像素是一片雪），
 * 每帧由片元着色器整体更新，再由顶点着色器把每个像素画成一个点。
 * 全程数据不离开显卡，所以数万片雪也只需要两次绘制调用。
 *
 * 风场 = 基础风 + 旋度噪声（curl noise）+ 鼠标带起的阵风。
 * 旋度噪声对一个标量噪声场取旋度，得到的速度场天然无散度，
 * 雪片会像在真实气流里那样打旋，而不会凭空聚成一团或散开。
 *
 * 积雪：落地的雪片先被"点画"到一条 512×1 的计数纹理上，
 * 再累加进积雪厚度纹理，同时做一点扩散，让雪堆自然塌平。
 */
function Snow(gl, seed) {
  const N = 256;          // 粒子纹理边长，粒子总数 N×N
  const ACC_W = 512;      // 积雪纹理宽度

  // 粒子状态：xy = 位置（x ∈ [0, 宽高比]，y ∈ [0, 1]），z = 远近（0 远 1 近），
  //          w = 本帧若落地则记录 100 + 落点 x，否则为 0
  const pUpdate = GLX.program(gl, GLX.NOISE + GLX.TERRAIN + `
out vec4 o;
uniform sampler2D uPos;
uniform float uDt;
uniform float uTime;
uniform float uInit;
uniform vec2 uBase;       // 基础风
uniform vec2 uGust;       // 全场阵风
uniform vec2 uMouse;      // 指针位置
uniform vec2 uMouseVel;   // 指针速度

float psi(vec2 p) {
  return vnoise(p * 2.2 + vec2(0.0, uTime * 0.15)) + 0.5 * vnoise(p * 4.7 - uTime * 0.2);
}
vec2 curl(vec2 p) {
  float e = 0.05;
  return vec2(psi(p + vec2(0.0, e)) - psi(p - vec2(0.0, e)),
              psi(p - vec2(e, 0.0)) - psi(p + vec2(e, 0.0))) / (2.0 * e);
}

void main() {
  ivec2 c = ivec2(gl_FragCoord.xy);
  float h1 = hash21(vec2(c) + 1.7), h2 = hash21(vec2(c) + 51.3), h3 = hash21(vec2(c) + 97.1);
  if (uInit > 0.5) {
    o = vec4(h1 * (uAspect + 0.3) - 0.15, h2 * 1.25, h3 * h3 * h3, 0.0);
    return;
  }
  vec4 s = texelFetch(uPos, c, 0);
  vec2 p = s.xy;
  float z = s.z;

  vec2 md = p - uMouse;
  vec2 v = uBase + uGust
         + curl(p + z * 3.0) * 0.055 * (0.5 + z)
         + uMouseVel * exp(-dot(md, md) / 0.02) * 0.8
         + vec2(sin(uTime * (1.0 + h1 * 2.0) + h2 * 40.0) * 0.012, 0.0);
  v *= 0.45 + 0.75 * z;                       // 远处的雪看起来动得慢
  v.y -= 0.045 + 0.11 * z * z;                // 下落
  p += v * uDt;

  if (p.x < -0.15) p.x += uAspect + 0.3;
  if (p.x > uAspect + 0.15) p.x -= uAspect + 0.3;

  // 近处的雪落在雪地靠下（靠近观者）的位置，远处的雪落在雪线上
  float land = groundTop(p.x) * (1.0 - 0.85 * z);
  float w = 0.0;
  if (p.y < land) {
    w = 100.0 + p.x;
    float r1 = hash21(vec2(c) + fract(uTime) * 91.7), r2 = hash21(vec2(c) + fract(uTime) * 37.3 + 5.0);
    p = vec2(r1 * (uAspect + 0.3) - 0.15, 1.03 + r2 * 0.15);
    z = h3 * h3 * h3;
  }
  if (p.y > 1.4) p.y = 1.4;
  o = vec4(p, z, w);
}`);

  // 把每个粒子画成一个柔边圆点
  const pPoints = GLX.program(gl, `
in float vAlpha;
out vec4 o;
void main() {
  float d = length(gl_PointCoord - 0.5) * 2.0;
  o = vec4(0.97, 0.98, 1.0, smoothstep(1.0, 0.25, d) * vAlpha);
}`, `
uniform sampler2D uPos;
uniform float uAspect;
uniform float uPx;
uniform float uFade;
out float vAlpha;
void main() {
  ivec2 c = ivec2(gl_VertexID % ${N}, gl_VertexID / ${N});
  vec4 s = texelFetch(uPos, c, 0);
  gl_Position = vec4(s.x / uAspect * 2.0 - 1.0, s.y * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = mix(1.2, 5.5, s.z) * uPx;
  vAlpha = mix(0.22, 0.95, s.z) * uFade;
}`);

  // 落地计数：只有本帧落地的粒子才会被画到积雪纹理对应的横坐标上
  const pCount = GLX.program(gl, `
out vec4 o;
void main() { o = vec4(1.0 / 255.0); }`, `
uniform sampler2D uPos;
uniform float uAspect;
void main() {
  ivec2 c = ivec2(gl_VertexID % ${N}, gl_VertexID / ${N});
  float w = texelFetch(uPos, c, 0).w;
  gl_PointSize = 3.0;
  gl_Position = w > 50.0 ? vec4((w - 100.0) / uAspect * 2.0 - 1.0, 0.0, 0.0, 1.0)
                         : vec4(2.0, 2.0, 2.0, 1.0);
}`);

  // 积雪：扩散（雪堆塌平）+ 累加本帧落雪
  const pAcc = GLX.program(gl, `
out vec4 o;
uniform sampler2D uPrev;
uniform sampler2D uCount;
uniform float uAdd;
void main() {
  int x = int(gl_FragCoord.x);
  float a = texelFetch(uPrev, ivec2(x, 0), 0).r;
  float l = texelFetch(uPrev, ivec2(max(x - 1, 0), 0), 0).r;
  float r = texelFetch(uPrev, ivec2(min(x + 1, ${ACC_W - 1}), 0), 0).r;
  a += 0.05 * (0.5 * (l + r) - a);
  a += texelFetch(uCount, ivec2(x, 0), 0).r * 255.0 * uAdd;
  o = vec4(min(a, 0.075), 0.0, 0.0, 1.0);
}`);

  let posA = GLX.target(gl, N, N, 'f32');
  let posB = GLX.target(gl, N, N, 'f32');
  const count = GLX.target(gl, ACC_W, 1, 'u8');
  let accA = GLX.target(gl, ACC_W, 1, 'f32');
  let accB = GLX.target(gl, ACC_W, 1, 'f32');
  let aspect = 1, inited = false;
  let active = N * N;     // 实际绘制的粒子数，性能不足时会减少

  return {
    get accTex() { return accA.tex; },
    get active() { return active; },
    set active(n) { active = Math.max(8192, Math.min(N * N, n | 0)); },
    setAspect(a) { aspect = a; },

    // wind: { base, gust, mouse, mouseVel }，均为"以屏高为 1"的坐标；addRate 为每片雪贡献的积雪厚度
    // accScale 为积雪的保留比例（春来时由 1 降到 0）
    update(dt, time, wind, addRate, accScale) {
      const terrain = { uAcc: accA.tex, uAspect: aspect, uSeed: seed, uAccScale: accScale };
      GLX.use(gl, pUpdate, Object.assign({
        uPos: posA.tex, uDt: dt, uTime: time, uInit: inited ? 0 : 1,
        uBase: wind.base, uGust: wind.gust, uMouse: wind.mouse, uMouseVel: wind.mouseVel
      }, terrain));
      GLX.draw(gl, posB);
      [posA, posB] = [posB, posA];
      inited = true;

      // 落地计数（加法混合）
      GLX.bind(gl, count);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      GLX.use(gl, pCount, { uPos: posA.tex, uAspect: aspect });
      gl.drawArrays(gl.POINTS, 0, active);
      gl.disable(gl.BLEND);

      GLX.use(gl, pAcc, { uPrev: accA.tex, uCount: count.tex, uAdd: addRate });
      GLX.draw(gl, accB);
      [accA, accB] = [accB, accA];
    },

    // 画到当前已绑定的目标上
    drawPoints(pixelScale, fade) {
      if (fade <= 0) return;
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      GLX.use(gl, pPoints, { uPos: posA.tex, uAspect: aspect, uPx: pixelScale, uFade: fade });
      gl.drawArrays(gl.POINTS, 0, active);
      gl.disable(gl.BLEND);
    }
  };
}
