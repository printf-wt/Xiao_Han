/*
 * fallback.js —— 降级方案
 * 浏览器不支持 WebGL2（或浮点渲染目标）时，冰晶窗与 GPU 雪景无法运行，
 * 改用 Canvas 2D 画一幅简化的雪景作底，直接进入第三幕画梅。
 * 可在地址后加 ?lite=1 强制进入此模式查看。
 */
function Fallback(canvas) {
  const ctx = canvas.getContext('2d');
  const flakes = Array.from({ length: 260 }, () => ({
    x: Math.random(), y: Math.random(), z: Math.random(), p: Math.random() * 6.28
  }));
  // 用几组正弦叠出山脊
  const ridge = (x, k) =>
    0.5 - 0.11 * k + 0.09 * Math.sin(x * (2.1 + k) + k * 2.3) + 0.05 * Math.sin(x * (5.3 + k * 1.7) + k) + 0.02 * Math.sin(x * 13.1 + k * 5.0);
  const lerp = (a, b, t) => Math.round(a + (b - a) * t);

  return {
    resize(w, h) { canvas.width = w; canvas.height = h; },
    draw(time, dt, spring) {
      const W = canvas.width, H = canvas.height;
      const sky = ctx.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, `rgb(${lerp(72, 205, spring)},${lerp(76, 212, spring)},${lerp(84, 200, spring)})`);
      sky.addColorStop(0.7, `rgb(${lerp(168, 232, spring)},${lerp(170, 232, spring)},${lerp(172, 218, spring)})`);
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = 'rgba(236,235,228,0.95)';
      ctx.beginPath();
      ctx.arc(W * 0.74, H * 0.18, H * 0.042, 0, 6.2832);
      ctx.fill();
      for (let k = 0; k < 3; k++) {
        const t = k / 2;
        // 冬为雪色，春为青绿
        ctx.fillStyle = `rgb(${lerp(lerp(205, 232, t), lerp(96, 120, t), spring)},${lerp(lerp(207, 232, t), lerp(140, 165, t), spring)},${lerp(lerp(210, 228, t), lerp(150, 120, t), spring)})`;
        ctx.strokeStyle = 'rgba(30,34,42,0.55)';
        ctx.lineWidth = Math.max(1, H / 600);
        ctx.beginPath();
        ctx.moveTo(0, H);
        for (let i = 0; i <= 80; i++) ctx.lineTo(i / 80 * W, (1 - ridge(i / 80 * W / H, k)) * H);
        ctx.lineTo(W, H);
        ctx.fill();
        ctx.stroke();
      }
      ctx.fillStyle = `rgb(${lerp(240, 170, spring)},${lerp(240, 200, spring)},${lerp(236, 150, spring)})`;
      ctx.fillRect(0, H * 0.87, W, H * 0.13);
      ctx.fillStyle = `rgba(250,250,252,${0.9 * (1 - spring)})`;
      for (const f of flakes) {
        f.y += (0.05 + 0.10 * f.z) * dt;
        f.x += (0.02 + 0.02 * Math.sin(time * 0.8 + f.p)) * dt;
        if (f.y > 1.02) { f.y = -0.02; f.x = Math.random(); }
        if (f.x > 1.02) f.x -= 1.04;
        ctx.beginPath();
        ctx.arc(f.x * W, f.y * H, (0.8 + 2.2 * f.z) * H / 800, 0, 6.2832);
        ctx.fill();
      }
    }
  };
}
