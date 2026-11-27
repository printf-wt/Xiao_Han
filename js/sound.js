/*
 * sound.js —— 全部声音由 Web Audio 实时合成，不使用任何音频文件
 *
 *   风声：白噪声 → 带通滤波，中心频率与音量随风力变化；
 *         隔着窗时再压一道低通，推窗后放开，声音随之"亮"起来。
 *   弦音：Karplus-Strong 拨弦算法 —— 把一小段噪声放进长度为一个周期的延迟线，
 *         循环时不断做相邻平均（低通），高频先衰减，听感即拨弦。
 *         音高取五声音阶（宫商角徵羽），所以怎么落都谐和。
 *   拭窗：带通噪声，音量跟随擦拭速度。
 *   混响：指数衰减的噪声作脉冲响应，卷积出空山的余韵。
 */
const Sound = (() => {
  let ctx = null, master = null, reverb = null;
  let windBand = null, windLow = null, windGain = null, rubGain = null;
  let muted = false;
  const strings = {};

  // D 宫五声音阶，自 D3 起两个八度
  const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
  const BASE = 146.83;

  function noiseBuffer(seconds) {
    const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  function impulse(seconds) {
    const n = ctx.sampleRate * seconds;
    const buf = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2);
    }
    return buf;
  }

  // Karplus-Strong：离线算好一根弦的完整余音
  function pluckBuffer(freq) {
    const sr = ctx.sampleRate;
    const n = Math.floor(sr * 5);
    const N = Math.round(sr / freq);
    const buf = ctx.createBuffer(1, n, sr);
    const d = buf.getChannelData(0);
    // 激励：先把噪声滤软，像指肚而不是拨片
    let lp = 0;
    for (let i = 0; i < N; i++) {
      lp += 0.30 * ((Math.random() * 2 - 1) - lp);
      d[i] = lp;
    }
    const decay = 0.9988;
    for (let i = N + 1; i < n; i++) d[i] = decay * 0.5 * (d[i - N] + d[i - N - 1]);
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(d[i]));
    const fade = sr * 0.5;
    for (let i = 0; i < n; i++) {
      d[i] = d[i] / peak * Math.min(1, i / (sr * 0.003)) * Math.min(1, (n - i) / fade);
    }
    return buf;
  }

  function init() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;                      // 不支持时静默运行，画面不受影响
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);
    reverb = ctx.createConvolver();
    reverb.buffer = impulse(3.5);
    const wet = ctx.createGain();
    wet.gain.value = 0.55;
    reverb.connect(wet).connect(master);

    const noise = noiseBuffer(3);
    const wind = ctx.createBufferSource();
    wind.buffer = noise;
    wind.loop = true;
    windBand = ctx.createBiquadFilter();
    windBand.type = 'bandpass';
    windBand.frequency.value = 300;
    windBand.Q.value = 0.7;
    windLow = ctx.createBiquadFilter();
    windLow.type = 'lowpass';
    windLow.frequency.value = 350;
    windGain = ctx.createGain();
    windGain.gain.value = 0;
    wind.connect(windBand).connect(windLow).connect(windGain).connect(master);
    wind.start();

    const rub = ctx.createBufferSource();
    rub.buffer = noise;
    rub.loop = true;
    const rubBand = ctx.createBiquadFilter();
    rubBand.type = 'bandpass';
    rubBand.frequency.value = 1500;
    rubBand.Q.value = 2.5;
    rubGain = ctx.createGain();
    rubGain.gain.value = 0;
    rub.connect(rubBand).connect(rubGain).connect(master);
    rub.start();
  }

  // strength: 风力 0~1；open: 窗开的程度 0~1
  function setWind(strength, open) {
    if (!ctx) return;
    const t = ctx.currentTime;
    windBand.frequency.setTargetAtTime(260 + 240 * open + 700 * strength, t, 0.4);
    windLow.frequency.setTargetAtTime(350 + 6000 * open, t, 0.6);
    windGain.gain.setTargetAtTime(0.10 + 0.10 * open + 0.55 * strength, t, 0.4);
  }

  function setRub(speed) {
    if (!ctx) return;
    rubGain.gain.setTargetAtTime(Math.min(0.10, speed * 0.05), ctx.currentTime, 0.05);
  }

  // x: 落点的横向位置 0~1（左低右高，同时决定声像）；vel: 力度 0~1
  // delay: 延后多少秒发声（用于琶音）
  function pluck(x, vel, delay) {
    if (!ctx) return;
    const idx = Math.max(0, Math.min(SCALE.length - 1,
      Math.round(x * (SCALE.length - 1) + (Math.random() - 0.5) * 3)));
    const freq = BASE * Math.pow(2, SCALE[idx] / 12);
    if (!strings[idx]) strings[idx] = pluckBuffer(freq);
    const src = ctx.createBufferSource();
    src.buffer = strings[idx];
    const g = ctx.createGain();
    g.gain.value = 0.32 * vel;
    src.connect(g);
    let out = g;
    if (ctx.createStereoPanner) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = Math.max(-1, Math.min(1, (x - 0.5) * 1.6));
      g.connect(pan);
      out = pan;
    }
    out.connect(master);
    out.connect(reverb);
    src.start(ctx.currentTime + (delay || 0));
  }

  // 八十一瓣染尽：自低而高的一串琶音
  function arpeggio() {
    for (let i = 0; i < 9; i++) pluck(i / 8, 0.8, i * 0.16);
  }

  function toggle() {
    if (!ctx) return true;
    muted = !muted;
    master.gain.setTargetAtTime(muted ? 0 : 0.9, ctx.currentTime, 0.1);
    return !muted;
  }

  return { init, setWind, setRub, pluck, arpeggio, toggle };
})();
