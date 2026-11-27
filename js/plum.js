/*
 * plum.js —— 第三幕「消」：一枝素梅，九朵八十一瓣
 *
 * 枝干用"空间殖民算法"生成（Runions 等, 2007,
 * "Modeling Trees with a Space Colonization Algorithm"）：
 *   1. 在想让枝条伸展到的区域里撒一批"吸引点"；
 *   2. 每个吸引点只吸引离它最近的那个枝节；
 *   3. 每个被吸引的枝节朝着所有吸引它的点的平均方向长出一小段；
 *   4. 枝条靠近后，吸引点被"占领"而消失；
 *   5. 重复，直到没有吸引点。
 * 枝条因此会像真树那样彼此避让、分头去占空间。
 *
 * 枝的粗细用"管道模型"：父枝截面 = 各子枝截面之和（指数取 2.4）。
 *
 * 坐标系与画面着色器一致：x ∈ [0, 宽高比]，y ∈ [0, 1] 且向上为正。
 * 绘制在叠于 WebGL 画布之上的一层 Canvas 2D 上。
 */
function Plum(canvas) {
  const ctx = canvas.getContext('2d');
  const PETALS = 9, BLOSSOMS = 9;
  const GROW_SPEED = 0.34;                 // 枝条每秒生长的长度

  let nodes = [], blossoms = [], buds = [];
  let aspect0 = 1, flowerR = 0.04, maxDepth = 1;
  let t0 = -1, dyed = 0;
  let stale = true, lastDye = -1e9, lastMelt = -1;   // 用于判断是否需要重绘
  let onDye = null;

  // 可复现的随机数（mulberry32），同一个种子永远长出同一枝梅
  function rng(seed) {
    let a = (seed * 4294967296) >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function generate(seed, aspect) {
    const rnd = rng(seed);
    const A = aspect;
    aspect0 = A;
    const scale = Math.max(0.62, Math.min(1, A / 1.3));
    flowerR = 0.043 * scale;

    // 吸引点：画面中部偏左的一片斜椭圆，枝从右下角伸入 —— 折枝构图
    const attractors = [];
    while (attractors.length < 230) {
      const u = rnd() * 2 - 1, v = rnd() * 2 - 1;
      if (u * u + v * v > 1) continue;
      attractors.push({ x: A * 0.55 + u * A * 0.40, y: 0.57 + v * 0.31 - u * 0.07 });
    }

    const STEP = 0.013, KILL = 0.036, REACH = 0.30;
    nodes = [{ x: A + 0.03, y: 0.20, parent: -1, kids: [], depth: 0, r: 0 }];
    for (let iter = 0; iter < 400 && attractors.length; iter++) {
      const pull = new Map();
      for (let k = attractors.length - 1; k >= 0; k--) {
        const a = attractors[k];
        let best = -1, bd = 1e9;
        for (let i = 0; i < nodes.length; i++) {
          const dx = a.x - nodes[i].x, dy = a.y - nodes[i].y, d = dx * dx + dy * dy;
          if (d < bd) { bd = d; best = i; }
        }
        bd = Math.sqrt(bd);
        if (bd < KILL) { attractors.splice(k, 1); continue; }
        // 主干还没伸进吸引点的范围时，不限距离，先把主干引过去
        if (bd > REACH && nodes.length > 45) continue;
        const p = pull.get(best) || [0, 0];
        p[0] += (a.x - nodes[best].x) / bd;
        p[1] += (a.y - nodes[best].y) / bd;
        pull.set(best, p);
      }
      if (!pull.size) break;
      let grew = false;
      for (const [i, p] of pull) {
        const n = nodes[i];
        // 加一点随机，让枝条带上梅枝的拗折感
        let dx = p[0] + (rnd() - 0.5) * 0.9, dy = p[1] + (rnd() - 0.5) * 0.9;
        const len = Math.hypot(dx, dy) || 1;
        const x = n.x + dx / len * STEP, y = n.y + dy / len * STEP;
        // 避免在同一处反复长出重合的子枝
        if (n.kids.some(k => Math.hypot(nodes[k].x - x, nodes[k].y - y) < STEP * 0.45)) continue;
        n.kids.push(nodes.length);
        nodes.push({ x, y, parent: i, kids: [], depth: n.depth + STEP, r: 0 });
        grew = true;
      }
      if (!grew) break;
    }

    // 管道模型：自梢向根累加粗细（子节点的下标总大于父节点，倒序遍历即可）
    const E = 2.4, TIP = 0.0021;
    const area = new Float64Array(nodes.length);
    for (let i = nodes.length - 1; i >= 0; i--) {
      if (!nodes[i].kids.length) area[i] = Math.pow(TIP, E);
      nodes[i].r = Math.min(0.021, Math.pow(area[i], 1 / E));
      if (nodes[i].parent >= 0) area[nodes[i].parent] += area[i];
    }
    maxDepth = nodes.reduce((m, n) => Math.max(m, n.depth), 0);

    // 在细枝上选九处开花，彼此保持距离
    const thin = nodes.filter(n => n.r < 0.0042 && n.x > A * 0.07 && n.x < A * 0.93 && n.y > 0.17 && n.y < 0.91);
    for (let i = thin.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [thin[i], thin[j]] = [thin[j], thin[i]];
    }
    let picked = [];
    for (let gap = flowerR * 4.6; picked.length < BLOSSOMS && gap > flowerR * 1.2; gap *= 0.86) {
      picked = [];
      for (const n of thin) {
        if (picked.every(p => Math.hypot(p.x - n.x, p.y - n.y) > gap)) picked.push(n);
        if (picked.length === BLOSSOMS) break;
      }
    }
    blossoms = picked.map(n => ({
      x: n.x, y: n.y, depth: n.depth, angle: rnd() * 6.283,
      petals: Array.from({ length: PETALS }, () => ({ at: -1 }))   // at: 被点染的时刻，-1 为未染
    }));
    // 再点些花苞
    buds = [];
    for (const n of thin) {
      if (buds.length >= 16) break;
      if (blossoms.every(b => Math.hypot(b.x - n.x, b.y - n.y) > flowerR * 1.7)
        && buds.every(b => Math.hypot(b.x - n.x, b.y - n.y) > flowerR * 0.9)) {
        buds.push({ x: n.x, y: n.y, depth: n.depth, r: flowerR * (0.13 + rnd() * 0.08) });
      }
    }
    dyed = 0;
  }

  // 花瓣中心（第 j 瓣）
  function petalPos(b, j, k) {
    const a = b.angle + j * 6.283185 / PETALS;
    return [b.x + Math.cos(a) * flowerR * 0.60 * k, b.y + Math.sin(a) * flowerR * 0.60 * k, a];
  }

  function dye(bi, j, now, silent) {
    const p = blossoms[bi] && blossoms[bi].petals[j];
    if (!p || p.at >= 0) return false;
    p.at = now;
    lastDye = Math.max(lastDye, now);
    dyed++;
    if (!silent && onDye) onDye(bi * PETALS + j, blossoms[bi].x / aspect0, dyed);
    return true;
  }

  // 指针落在哪一瓣上（传入页面坐标）
  function touch(clientX, clientY, now) {
    if (t0 < 0) return false;
    const rect = canvas.getBoundingClientRect();
    const hpx = rect.height;
    const x = aspect0 - (rect.right - clientX) / hpx;
    const y = 1 - (clientY - rect.top) / hpx;
    const grown = (now - t0) / 1000 * GROW_SPEED;
    let hit = false;
    blossoms.forEach((b, bi) => {
      if (b.depth > grown) return;
      if (Math.hypot(b.x - x, b.y - y) > flowerR * 1.15) return;
      for (let j = 0; j < PETALS; j++) {
        const [px, py] = petalPos(b, j, 1);
        if (Math.hypot(px - x, py - y) < flowerR * 0.40) hit = dye(bi, j, now) || hit;
      }
    });
    return hit;
  }

  // spring: 0~1，春来时枝上的雪化去
  function draw(now, spring) {
    if (t0 < 0) return;
    const W = canvas.width, H = canvas.height;
    const grown = (now - t0) / 1000 * GROW_SPEED;
    const melt = Math.round(Math.min(1, spring * 2.5) * 24) / 24;   // 分档，化雪期间不必帧帧重绘
    // 枝已长成、没有花瓣正在晕染、雪也没在化时，画面不变，沿用上一帧，省下整幅重绘
    const busy = grown < maxDepth + 0.2 || now - lastDye < 700 || melt !== lastMelt;
    if (!busy && !stale) return;
    stale = busy;
    lastMelt = melt;
    ctx.clearRect(0, 0, W, H);
    const X = x => W - (aspect0 - x) * H, Y = y => (1 - y) * H;

    // 枝：墨线，粗细随管道模型
    ctx.lineCap = 'round';
    for (let i = 1; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.depth > grown) continue;
      const p = nodes[n.parent];
      ctx.strokeStyle = n.r > 0.004 ? '#17191f' : '#2b2e37';
      ctx.lineWidth = Math.max(1.2, n.r * 2 * H);
      ctx.beginPath();
      ctx.moveTo(X(p.x), Y(p.y));
      ctx.lineTo(X(n.x), Y(n.y));
      ctx.stroke();
    }
    // 雪压梅枝：粗枝朝上的一侧积着雪
    // 化雪时让雪线变细而不是变透明：各段线帽相互重叠，半透明会露出一节一节的接缝
    if (melt < 1) {
      ctx.strokeStyle = 'rgba(250,250,246,0.95)';
      for (let i = 1; i < nodes.length; i++) {
        const n = nodes[i];
        if (n.depth > grown || n.r < 0.0046) continue;
        const p = nodes[n.parent];
        const off = n.r * 0.62 * H;
        ctx.lineWidth = n.r * 0.95 * H * (1 - melt);
        ctx.beginPath();
        ctx.moveTo(X(p.x), Y(p.y) - off);
        ctx.lineTo(X(n.x), Y(n.y) - off);
        ctx.stroke();
      }
    }

    // 花苞
    for (const b of buds) {
      if (b.depth > grown) continue;
      const k = Math.min(1, (grown - b.depth) / 0.06);
      ctx.fillStyle = '#b3303b';
      ctx.beginPath();
      ctx.arc(X(b.x), Y(b.y), b.r * k * H, 0, 6.2832);
      ctx.fill();
      ctx.fillStyle = '#1b1d24';
      ctx.beginPath();
      ctx.arc(X(b.x) + b.r * 0.5 * H, Y(b.y) + b.r * 0.6 * H, b.r * 0.45 * k * H, 0, 6.2832);
      ctx.fill();
    }

    // 花：未染者双钩留白，已染者胭脂晕开
    const line = Math.max(1, H / 760);
    for (const b of blossoms) {
      if (b.depth > grown) continue;
      let k = Math.min(1, (grown - b.depth) / 0.09);
      k = k * k * (3 - 2 * k);
      const cx = X(b.x), cy = Y(b.y), R = flowerR * H;
      for (let j = 0; j < PETALS; j++) {
        const [px, py, a] = petalPos(b, j, k);
        const sx = X(px), sy = Y(py);
        ctx.beginPath();
        ctx.ellipse(sx, sy, R * 0.40 * k, R * 0.30 * k, -a, 0, 6.2832);
        ctx.fillStyle = 'rgba(248,247,241,0.94)';
        ctx.fill();
        const at = b.petals[j].at;
        if (at >= 0) {
          const t = Math.min(1, (now - at) / 650);
          const e = 1 - (1 - t) * (1 - t);
          const g = ctx.createRadialGradient(cx, cy, R * 0.1, cx, cy, R * 1.05);
          g.addColorStop(0, '#c22f40');
          g.addColorStop(1, '#ea8a93');
          ctx.save();
          ctx.clip();
          ctx.globalAlpha = 0.25 + 0.75 * e;
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(sx, sy, R * 0.45 * (0.25 + 0.75 * e), 0, 6.2832);
          ctx.fill();
          ctx.restore();
          ctx.strokeStyle = 'rgba(150,34,48,0.75)';
        } else {
          ctx.strokeStyle = 'rgba(34,37,46,0.62)';
        }
        ctx.lineWidth = line;
        ctx.beginPath();
        ctx.ellipse(sx, sy, R * 0.40 * k, R * 0.30 * k, -a, 0, 6.2832);
        ctx.stroke();
      }
      // 花蕊
      ctx.strokeStyle = 'rgba(40,36,30,0.7)';
      ctx.fillStyle = '#e9bf52';
      for (let s = 0; s < 7; s++) {
        const a = b.angle * 2 + s * 0.8976;
        const ex = cx + Math.cos(a) * R * 0.27 * k, ey = cy + Math.sin(a) * R * 0.27 * k;
        ctx.lineWidth = line * 0.8;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(ex, ey);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(ex, ey, line * 1.5, 0, 6.2832);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(cx, cy, R * 0.09 * k, 0, 6.2832);
      ctx.fill();
    }
  }

  return {
    generate, touch, draw,
    start(now) { t0 = now; stale = true; },
    // 恢复上次已染的花瓣
    restore(list, now) { for (const i of list) dye(Math.floor(i / PETALS), i % PETALS, now - 1000, true); },
    dyeNext(now) {
      for (let bi = 0; bi < blossoms.length; bi++)
        for (let j = 0; j < PETALS; j++) if (dye(bi, j, now)) return true;
      return false;
    },
    resize(w, h) { canvas.width = w; canvas.height = h; stale = true; },
    set onDye(f) { onDye = f; },
    get dyed() { return dyed; },
    get total() { return blossoms.length * PETALS; },
    get growTime() { return maxDepth / GROW_SPEED; },
    get started() { return t0 >= 0; }
  };
}
