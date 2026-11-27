/*
 * main.js —— 入口：画布尺寸、指针输入、幕次切换、主循环
 *
 * 幕次：0 扉页 → 1 凝（冰晶窗）→ 2 落（水墨雪山）→ 3 消（九九消寒图）→ 春
 */
(() => {
  const $ = id => document.getElementById(id);
  const query = new URLSearchParams(location.search);

  // WebGL2 不可用（或用 ?lite=1 强制）时走 Canvas 2D 降级版
  let canvas = $('stage');
  const gl = query.get('lite') ? null : GLX.init(canvas);
  const lite = !gl;
  if (lite) {
    // 一张画布只能绑定一种上下文，换一张干净的给 2D 用
    const fresh = canvas.cloneNode();
    canvas.replaceWith(fresh);
    canvas = fresh;
  }

  // 每次打开都是不同的霜花与山形；也可用 ?seed=0.123 复现某一次
  const seed = parseFloat(query.get('seed')) || Math.random();

  const scene = lite ? null : Scene(gl, seed);
  const snow = lite ? null : Snow(gl, seed);
  const frost = lite ? null : Frost(gl);
  const simple = lite ? Fallback(canvas) : null;
  const plum = Plum($('plum'));

  // ---------- 状态 ----------
  let act = 0;
  let opening = false;      // 正在推窗
  let open = lite ? 1 : 0;  // 窗开的程度 0~1
  let snowLevel = 0.10;     // 山上的积雪程度
  let wipeTotal = 0;        // 累计擦拭的长度（以屏高为 1）
  let actStart = 0;
  let aspect = 1;
  let quality = 1.5;        // 画布像素比上限，性能不足时下调
  let veil = 0;             // 第三幕里山水退为淡底的程度
  let springOn = false;     // 八十一瓣染尽
  let spring = 0;           // 春意 0~1

  function resize(force) {
    const dpr = Math.min(window.devicePixelRatio || 1, quality);
    const w = Math.max(2, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(2, Math.round(canvas.clientHeight * dpr));
    if (!force && w === canvas.width && h === canvas.height) return;
    canvas.width = w;
    canvas.height = h;
    aspect = w / h;
    plum.resize(w, h);
    if (lite) return;
    scene.resize(w, h);
    snow.setAspect(aspect);
    snow.active = w * h / 60;                 // 雪的疏密随画面大小而定
    if (open < 1) frost.resize(w, h, seed);   // 窗已推开后不再需要冰晶
  }
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(resize, 200);
  });
  resize(true);

  // ---------- 指针 ----------
  // 第一幕：拖动为"拭"，按住不动为"呵"；第二幕：移动即成风；第三幕：点或拖过花瓣即染
  const ptr = { down: false, cur: [0.5, 0.5], prev: [0.5, 0.5], anchor: [0, 0], stillSince: 0 };
  const toUv = e => {
    const r = canvas.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height];
  };
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId);
    ptr.down = true;
    ptr.cur = ptr.prev = toUv(e);
    ptr.anchor = [e.clientX, e.clientY];
    ptr.stillSince = performance.now();
    if (act === 3) plum.touch(e.clientX, e.clientY, performance.now());
  });
  canvas.addEventListener('pointermove', e => {
    ptr.cur = toUv(e);
    if (!ptr.down) return;
    if (act === 3) plum.touch(e.clientX, e.clientY, performance.now());
    if (Math.hypot(e.clientX - ptr.anchor[0], e.clientY - ptr.anchor[1]) > 6) {
      ptr.anchor = [e.clientX, e.clientY];
      ptr.stillSince = performance.now();
    }
  });
  const release = () => { ptr.down = false; };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  // ---------- 数九 ----------
  // 中文数字（0~999）
  function cn(n) {
    const d = '零一二三四五六七八九';
    if (n < 10) return d[n];
    if (n < 20) return '十' + (n % 10 ? d[n % 10] : '');
    if (n < 100) return d[Math.floor(n / 10)] + '十' + (n % 10 ? d[n % 10] : '');
    const rest = n % 100;
    return d[Math.floor(n / 100)] + '百' + (rest === 0 ? '' : rest < 10 ? '零' + d[rest] : rest < 20 ? '一' + cn(rest) : cn(rest));
  }
  // 冬至日（北京时间），"寿星公式"，适用于 2000~2099 年
  function solstice(year) {
    const y = year % 100;
    let day = Math.floor(y * 0.2422 + 21.94) - Math.floor(y / 4);
    if (year === 2021) day -= 1;
    return new Date(year, 11, day);
  }
  // 冬至前显示还有几日；冬至起八十一天内显示"几九第几天"
  function solsticeText() {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const days = (a, b) => Math.round((a - b) / 86400000);
    for (const y of [today.getFullYear(), today.getFullYear() - 1]) {
      const n = days(today, solstice(y));
      if (n >= 0 && n < 81) return n === 0 ? '今日冬至 · 一九第一天' : cn(Math.floor(n / 9) + 1) + '九第' + cn(n % 9 + 1) + '天';
    }
    const left = days(solstice(today.getFullYear()), today);
    return left > 0 ? '距冬至还有' + cn(left) + '日' : '九尽春深';
  }

  // ---------- 存档：记住这一枝梅和已染的花瓣 ----------
  const SAVE_KEY = 'xiaohan.plum';
  const store = {
    load() { try { return JSON.parse(localStorage.getItem(SAVE_KEY)); } catch (e) { return null; } },
    save(v) { try { localStorage.setItem(SAVE_KEY, JSON.stringify(v)); } catch (e) { /* 本地存储不可用时不影响体验 */ } },
    clear() { try { localStorage.removeItem(SAVE_KEY); } catch (e) { /* 同上 */ } }
  };
  let saved = null;

  // ---------- 界面 ----------
  const show = (id, on) => $(id).classList.toggle('hidden', !on);
  let hintTimer = 0;
  function setAct(n, num, name, hint) {
    act = n;
    actStart = performance.now();
    document.body.classList.toggle('ink', n >= 2);
    $('act').querySelector('.num').textContent = num;
    $('act').querySelector('.name').textContent = name;
    $('hint').textContent = hint;
    show('act', true);
    show('hint', true);
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => show('hint', false), 12000);
  }
  const updateCount = () => { $('count').textContent = '已染' + cn(plum.dyed) + '瓣 · 共八十一瓣'; };

  function startAct3() {
    const now = performance.now();
    const old = store.load();
    // 有未染完的旧梅就接着染；否则新生一枝
    const resume = old && typeof old.seed === 'number' && Array.isArray(old.dyed) && old.dyed.length < 81;
    saved = resume ? old : { seed: Math.random(), dyed: [] };
    plum.generate(saved.seed, aspect);
    plum.restore(saved.dyed, now);
    plum.start(now);
    setAct(3, '三', '消', '点染梅瓣 · 九九八十一');
    $('solstice').textContent = solsticeText();
    updateCount();
    show('info', true);
    if (plum.dyed >= plum.total) finish();
  }

  plum.onDye = (index, x, count) => {
    Sound.pluck(x, 0.6);
    saved.dyed.push(index);
    store.save(saved);
    updateCount();
    if (count >= plum.total) finish();
  };

  function finish() {
    if (springOn) return;
    springOn = true;
    store.clear();
    Sound.arpeggio();
    show('hint', false);
    show('act', false);
    show('info', false);
    setTimeout(() => show('spring', true), 7000);
  }

  $('enter').addEventListener('click', () => {
    Sound.init();
    show('intro', false);
    show('tools', true);
    if (lite) {
      $('mic').style.display = 'none';
      show('fallback', true);
      setTimeout(() => show('fallback', false), 8000);
      startAct3();
    } else {
      setAct(1, '一', '凝', '以指拭窗 · 长按呵气');
    }
  });
  $('next').addEventListener('click', () => {
    show('next', false);
    if (act === 1) {
      opening = true;
      show('act', false);
      show('hint', false);
    } else if (act === 2) {
      startAct3();
    }
  });
  $('again').addEventListener('click', () => location.reload());
  $('snd').addEventListener('click', () => {
    $('snd').textContent = Sound.toggle() ? '声 · 开' : '声 · 关';
  });
  $('mic').addEventListener('click', async () => {
    const btn = $('mic');
    if (Breath.active) {
      Breath.disable();
      btn.classList.remove('on');
      btn.textContent = '麦克风呵气 · 关';
      return;
    }
    try {
      await Breath.enable();
      btn.classList.add('on');
      btn.textContent = '麦克风呵气 · 开';
    } catch (err) {
      // 降级：没有麦克风或被拒绝时，长按呵气照常可用
      btn.textContent = '麦克风不可用 · 请长按呵气';
    }
  });

  // ---------- 会发声的大雪花（在 CPU 上模拟，落地时拨一声弦） ----------
  const FLAKES = 10, RIPPLES = 8;
  const flakes = [];
  const flakeData = new Float32Array(FLAKES * 4);
  const rippleData = new Float32Array(RIPPLES * 3).fill(-100);
  let rippleIdx = 0;
  function spawn(f, first) {
    f.x = Math.random() * aspect;
    f.y = 1.06 + Math.random() * (first ? 1.3 : 0.35);
    f.size = 0.011 + Math.random() * 0.012;
    f.rot = Math.random() * 6.28;
    f.spin = (Math.random() - 0.5) * 1.2;
    f.land = 0.03 + Math.random() * 0.08;
    f.phase = Math.random() * 10;
  }
  for (let i = 0; i < FLAKES; i++) { flakes.push({}); spawn(flakes[i], true); }

  function updateFlakes(dt, time, wind) {
    for (let i = 0; i < FLAKES; i++) {
      const f = flakes[i];
      const dx = f.x - wind.mouse[0], dy = f.y - wind.mouse[1];
      const local = Math.exp(-(dx * dx + dy * dy) / 0.02) * 0.8;
      f.x += (wind.base[0] + wind.gust[0] + wind.mouseVel[0] * local + Math.sin(time * 0.7 + f.phase) * 0.025) * dt;
      f.y += (wind.gust[1] + wind.mouseVel[1] * local - 0.060 - f.size * 2.2) * dt;
      f.rot += f.spin * dt;
      if (f.x < -0.1) f.x += aspect + 0.2;
      if (f.x > aspect + 0.1) f.x -= aspect + 0.2;
      if (f.y > 1.5) f.y = 1.5;
      if (f.y < f.land) {
        if (springOn) { f.size = 0; }         // 春来，不再落雪
        else {
          rippleData.set([f.x, f.y, time], rippleIdx * 3);
          rippleIdx = (rippleIdx + 1) % RIPPLES;
          // 第三幕里弦音让位给点染花瓣的声音
          Sound.pluck(f.x / aspect, (act === 3 ? 0.25 : 0.55) + f.size * 20);
          spawn(f, false);
        }
      }
      flakeData.set([f.x, f.y, f.size, f.rot], i * 4);
    }
  }

  // ---------- 主循环 ----------
  let last = performance.now();
  let pressBreath = 0;
  const mouseVel = [0, 0], gust = [0, 0];
  let slowFrames = 0, frames = 0;

  function frame(now) {
    const rawDt = (now - last) / 1000;
    const dt = Math.min(rawDt, 0.05);
    last = now;
    const time = now / 1000;
    const micBreath = Breath.sample();

    // ----- 第三幕与春 -----
    if (act === 3) veil += ((springOn ? 0.12 : 0.34) - veil) * Math.min(1, dt * 0.8);
    if (springOn) {
      spring = Math.min(1, spring + dt / 14);
      snowLevel = Math.max(0, snowLevel - dt / 9);
    }
    const springE = spring * spring * (3 - 2 * spring);

    if (lite) {
      simple.draw(time, dt, springE);
      plum.draw(now, springE);
      Sound.setWind(0, 1 - 0.7 * springE);
      requestAnimationFrame(frame);
      return;
    }

    // 指针速度 → 风
    const cur = [ptr.cur[0] * aspect, ptr.cur[1]];
    const seg = [(ptr.cur[0] - ptr.prev[0]) * aspect, ptr.cur[1] - ptr.prev[1]];
    const segLen = Math.hypot(seg[0], seg[1]);
    const windOn = open > 0.5;
    for (let k = 0; k < 2; k++) {
      let v = windOn ? seg[k] / Math.max(dt, 0.004) : 0;
      v = Math.max(-2.5, Math.min(2.5, v));
      mouseVel[k] += (v - mouseVel[k]) * Math.min(1, dt * 8);
      gust[k] += (mouseVel[k] * 0.22 - gust[k]) * Math.min(1, dt * 1.2);
    }
    // 第二幕里对着麦克风呵气：把雪吹起
    if (windOn) gust[1] += micBreath * 0.6 * dt * 4;
    const wind = {
      base: [0.035 + 0.045 * Math.sin(time * 0.11), 0],
      gust, mouse: cur, mouseVel
    };
    const windStrength = Math.min(1, Math.hypot(gust[0], gust[1]) * 2.2 + Math.hypot(mouseVel[0], mouseVel[1]) * 0.12);

    // ----- 第一幕：窗 -----
    if (open < 1) {
      const still = ptr.down && now - ptr.stillSince > 320;
      pressBreath += ((still ? 1 : 0) - pressBreath) * Math.min(1, dt * 5);
      const wiping = act === 1 && ptr.down && !still;
      if (wiping) wipeTotal += segLen;
      Sound.setRub(wiping ? segLen / Math.max(dt, 0.004) : 0);
      frost.update(dt, time, {
        a: ptr.prev, b: ptr.cur,
        wipe: wiping ? 1 : 0,
        breath: act === 1 ? Math.max(pressBreath, micBreath) : 0,
        breathPos: ptr.cur,
        // 麦克风呵出的是一大团，长按呵出的是一小团
        breathR: micBreath > pressBreath ? 0.30 : 0.13
      });
      // 擦得够多或看得够久，便可以推窗
      if (act === 1 && !opening && (wipeTotal > 2.2 || now - actStart > 50000)) show('next', true);
    }
    ptr.prev = ptr.cur;

    // ----- 推窗转场 -----
    if (opening) {
      open = Math.min(1, open + dt / 4.5);
      if (open >= 1) {
        opening = false;
        setAct(2, '二', '落', '挥袖成风 · 听雪落弦上');
      }
    }
    const eased = open * open * (3 - 2 * open);

    // ----- 第二幕：雪 -----
    if (act >= 2 && !springOn) snowLevel = Math.min(1, snowLevel + dt / 110);
    if (act === 2 && now - actStart > 40000 && $('next').classList.contains('hidden')) {
      $('next').textContent = '写 梅';
      show('next', true);
    }
    // 每片雪贡献的厚度与粒子总数成反比，保证不同画质下积雪速度一致
    snow.update(dt, time, wind, act >= 2 && !springOn ? 0.1 / snow.active : 0, 1 - springE);
    if (windOn) updateFlakes(dt, time, wind);
    Sound.setWind(windStrength * (1 - springE), eased * (1 - 0.7 * springE));

    scene.render(time, {
      snowLevel, spring: springE, accTex: snow.accTex, flakes: flakeData, ripples: rippleData,
      drawParticles: px => snow.drawPoints(px, 1 - Math.min(1, spring * 2.5)),
      mip: open < 1
    });
    if (open < 1) frost.render(time, scene.tex, eased);
    else scene.present(time, veil);
    plum.draw(now, springE);

    // ----- 自适应画质：持续掉帧时先减粒子，再降分辨率 -----
    frames++;
    if (rawDt > 1 / 38) slowFrames++;
    if (frames >= 120) {
      if (slowFrames > 80) {
        if (snow.active > 20000) snow.active = snow.active / 2;
        else if (quality > 1 && open >= 1) { quality = 1; resize(true); }
      }
      frames = slowFrames = 0;
    }

    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // 便于调试与调参
  window.__xh = {
    gl, frost, scene, snow, plum, seed,
    get state() { return { act, open, snowLevel, wipeTotal, quality, spring, dyed: plum.dyed, lite }; },
    // 直接跳到第 n 幕
    skip(n) {
      if (act === 0) $('enter').click();
      if (lite) return;
      if (n >= 2 && open < 1) { open = 1; setAct(2, '二', '落', '挥袖成风 · 听雪落弦上'); show('next', false); }
      if (n >= 3 && act < 3) startAct3();
    },
    dyeAll(keep) { const now = performance.now(); while (plum.dyed < plum.total - (keep || 0) && plum.dyeNext(now)); }
  };
})();
