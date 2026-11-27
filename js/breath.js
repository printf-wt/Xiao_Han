/*
 * breath.js —— 用麦克风感知"呵气"
 * 对着麦克风呵气时，气流会在话筒上产生很强的宽带噪声，
 * 取时域信号的均方根（RMS）即可判断。声音只在本地实时分析，不录制、不上传。
 * 用户拒绝授权或设备没有麦克风时，作品退回"长按呵气"，功能不受影响。
 */
const Breath = (() => {
  let analyser = null, buf = null, stream = null, ctx = null;
  let level = 0;

  async function enable() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('当前环境不支持麦克风');
    }
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
    });
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    buf = new Float32Array(analyser.fftSize);
    ctx.createMediaStreamSource(stream).connect(analyser);
  }

  function disable() {
    if (stream) stream.getTracks().forEach(t => t.stop());
    if (ctx) ctx.close();
    analyser = stream = ctx = null;
    level = 0;
  }

  // 返回 0~1 的呵气强度（已做平滑）
  function sample() {
    if (!analyser) return 0;
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
    const rms = Math.sqrt(sum / buf.length);
    const target = Math.min(1, Math.max(0, (rms - 0.06) / 0.25));
    level += (target - level) * (target > level ? 0.35 : 0.08);
    return level;
  }

  return { enable, disable, sample, get active() { return !!analyser; } };
})();
