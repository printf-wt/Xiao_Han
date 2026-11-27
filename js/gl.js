/*
 * gl.js —— 极简 WebGL2 工具层
 * 绝大部分渲染都用"一个覆盖全屏的三角形 + 片元着色器"完成，
 * 所以这里只需要：编译程序、创建离屏渲染目标、设置 uniform、绘制。
 */
const GLX = (() => {
  const HEAD = '#version 300 es\nprecision highp float;\nprecision highp sampler2D;\n';

  // 默认顶点着色器：用 gl_VertexID 直接生成全屏三角形，不需要任何顶点缓冲
  const VS = `
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

  function init(canvas) {
    const gl = canvas.getContext('webgl2', {
      antialias: false, alpha: false, powerPreference: 'high-performance'
    });
    if (!gl) return null;
    // 冰晶与雪粒子的模拟都需要把浮点纹理当作渲染目标
    if (!gl.getExtension('EXT_color_buffer_float')) return null;
    gl.bindVertexArray(gl.createVertexArray());
    return gl;
  }

  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh);
      console.error(log + '\n' + src.split('\n').map((l, i) => (i + 1) + ': ' + l).join('\n'));
      throw new Error('着色器编译失败: ' + log);
    }
    return sh;
  }

  // 编译着色器并收集它的全部 uniform；vsSrc 省略时使用全屏三角形
  function program(gl, fsSrc, vsSrc) {
    const prog = gl.createProgram();
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, HEAD + (vsSrc || VS)));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, HEAD + fsSrc));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error('着色器链接失败: ' + gl.getProgramInfoLog(prog));
    }
    const u = {};
    const n = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(prog, i);
      u[info.name] = { loc: gl.getUniformLocation(prog, info.name), type: info.type };
    }
    return { prog, u };
  }

  // 启用程序并按类型写入 uniform；纹理自动分配纹理单元
  // 数组 uniform 用 'name[0]' 作键，传入拍平的 Float32Array
  function use(gl, p, vals) {
    gl.useProgram(p.prog);
    let unit = 0;
    for (const k in vals) {
      const u = p.u[k];
      if (!u) continue;
      const v = vals[k];
      switch (u.type) {
        case gl.FLOAT: gl.uniform1f(u.loc, v); break;
        case gl.FLOAT_VEC2: gl.uniform2fv(u.loc, v); break;
        case gl.FLOAT_VEC3: gl.uniform3fv(u.loc, v); break;
        case gl.FLOAT_VEC4: gl.uniform4fv(u.loc, v); break;
        case gl.INT: gl.uniform1i(u.loc, v); break;
        case gl.INT_VEC2: gl.uniform2iv(u.loc, v); break;
        case gl.SAMPLER_2D:
          gl.activeTexture(gl.TEXTURE0 + unit);
          gl.bindTexture(gl.TEXTURE_2D, v);
          gl.uniform1i(u.loc, unit++);
          break;
      }
    }
  }

  // 创建离屏渲染目标（纹理 + 帧缓冲）
  // kind: 'f32' 32位浮点 | 'f16' 16位浮点 | 'u8' 普通8位
  function target(gl, w, h, kind, opt = {}) {
    const fmt = {
      f32: [gl.RGBA32F, gl.FLOAT],
      f16: [gl.RGBA16F, gl.HALF_FLOAT],
      u8: [gl.RGBA8, gl.UNSIGNED_BYTE]
    }[kind];
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, fmt[0], w, h, 0, gl.RGBA, fmt[1], null);
    const filter = opt.filter || gl.NEAREST;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, opt.mip ? gl.LINEAR_MIPMAP_LINEAR : filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, opt.wrap || gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, opt.wrap || gl.CLAMP_TO_EDGE);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fbo, w, h };
  }

  function free(gl, t) {
    if (!t) return;
    gl.deleteTexture(t.tex);
    gl.deleteFramebuffer(t.fbo);
  }

  // 绑定绘制目标（target 为 null 时是屏幕）
  function bind(gl, t) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fbo : null);
    gl.viewport(0, 0, t ? t.w : gl.drawingBufferWidth, t ? t.h : gl.drawingBufferHeight);
  }

  // 用全屏三角形绘制到目标
  function draw(gl, t) {
    bind(gl, t);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // 各着色器共用的噪声函数
  const NOISE = `
// 基于整数位运算的哈希：对整数格点坐标也不会出现周期性条纹
float hash21(vec2 p) {
  uint h = floatBitsToUint(p.x) * 0x9E3779B1u ^ floatBitsToUint(p.y) * 0x85EBCA6Bu;
  h ^= h >> 15; h *= 0x2C1B3C6Du;
  h ^= h >> 12; h *= 0x297A2D39u;
  h ^= h >> 15;
  return float(h >> 8) / 16777216.0;
}
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x),
             mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.7; a *= 0.5; }
  return s;
}
`;

  // 雪地的地形：画面着色器与雪粒子着色器共用同一份，保证"看到的地面"就是"雪落到的地面"
  // uAcc 是一条 512×1 的积雪厚度纹理
  const TERRAIN = `
uniform sampler2D uAcc;
uniform float uAspect;
uniform float uSeed;
uniform float uAccScale;    // 春来雪融时逐渐归零
float accAt(float x) {
  float fx = clamp(x / uAspect, 0.0, 1.0) * 512.0 - 0.5;
  float i = floor(fx);
  int a = clamp(int(i), 0, 511), b = clamp(int(i) + 1, 0, 511);
  return mix(texelFetch(uAcc, ivec2(a, 0), 0).r, texelFetch(uAcc, ivec2(b, 0), 0).r, fx - i);
}
float groundBase(float x) {
  return 0.13 + 0.04 * vnoise(vec2(x * 1.3 + uSeed * 9.0, 2.0)) + 0.012 * vnoise(vec2(x * 5.0, 7.0));
}
float groundTop(float x) { return groundBase(x) + accAt(x) * uAccScale; }
`;

  return { init, program, use, target, free, bind, draw, NOISE, TERRAIN };
})();
