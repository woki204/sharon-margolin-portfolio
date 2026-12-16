/* ==========================================================
   Sharon Margolin – Digital Business Card
   Vanilla JS: WebGL character compositing, idle/talking
   switching, social icon intro, vCard download.
   ========================================================== */
(() => {
  'use strict';

  /* ---------------- Configuration ---------------- */
  const CONFIG = {
    // How transparency is obtained from the videos:
    //  'packed' – each video is side-by-side: left half = colour, right half = alpha matte (white = person).
    //             Works on every browser incl. iOS Safari. (The included videos use this.)
    //  'chroma' – plain videos on a solid neutral background; the background is keyed out live.
    alphaMode: 'packed',
    chroma: {               // used only when alphaMode === 'chroma'
      sampleCorners: true,  // auto-sample the key colour from the frame corners
      keyColor: [0.86, 0.86, 0.85],
      threshold: 0.10,      // distance below which pixels are fully transparent
      softness: 0.10,       // feather width
    },
    edgeFeather: 1.0,       // px radius for matte softening (0 = off)
    crossfadeMs: 380,       // idle <-> talking blend time (no flicker, no hard cut)
    // talking.mp4 is built from the idle loop, so when it ends we resume idle at the matching frame.
    resumeIdleInPhase: true,
    savePulseAt: 6.0,       // seconds into talking.mp4 to highlight "Save Contact"
    contact: {
      first: 'Sharon',
      last: 'Margolin',
      fullName: 'Sharon Margolin (שרון מרגולין)',
      title: 'מרצה לבינה מלאכותית לבתי ספר | ווקי שרון מרגולין',
      phone: '+972526673667',
      url: 'https://woki204.github.io/sharon-margolin-portfolio/',
      photo: 'assets/avatar.jpg',
      fileName: 'Sharon_Margolin.vcf',
    },
  };

  /* ---------------- Elements ---------------- */
  const $ = (s) => document.querySelector(s);
  const canvas = $('#character');
  const idle = $('#idle');
  const talking = $('#talking');
  const hearBtn = $('#hear');
  const hearLabel = hearBtn.querySelector('.hear-label');
  const saveBtn = $('#save');
  const figure = $('.figure');

  /* ---------------- Social icons rise from the disc ---------------- */
  function placeIconOrigins() {
    const r = { width: figure.offsetWidth || 1, height: figure.offsetHeight || 1 }; // unscaled box
    document.querySelectorAll('.social').forEach((el) => {
      const left = parseFloat(getComputedStyle(el).left) / r.width;
      const top = parseFloat(getComputedStyle(el).top) / r.height;
      el.style.setProperty('--fromX', `${(0.5 - left) * r.width}px`);
      el.style.setProperty('--fromY', `${(0.955 - top) * r.height}px`);
    });
  }
  placeIconOrigins();

  /* ---------------- WebGL compositor ---------------- */
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false })
          || canvas.getContext('experimental-webgl', { premultipliedAlpha: true, alpha: true });

  let renderer = null;

  const VERT = `
    attribute vec2 aPos;
    varying vec2 vUv;
    void main() {
      vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
      gl_Position = vec4(aPos, 0.0, 1.0);
    }`;

  const FRAG = `
    precision mediump float;
    varying vec2 vUv;
    uniform sampler2D uA;      // idle
    uniform sampler2D uB;      // talking
    uniform float uMix;        // 0 = idle, 1 = talking
    uniform float uPacked;     // 1 = side-by-side colour|alpha
    uniform vec2  uTexel;      // 1/texture size (of the colour half)
    uniform float uFeather;
    uniform vec3  uKeyA;
    uniform vec3  uKeyB;
    uniform float uThr;
    uniform float uSoft;

    vec2 colUv(vec2 uv) { return uPacked > 0.5 ? vec2(uv.x * 0.5, uv.y) : uv; }
    vec2 alpUv(vec2 uv) { return vec2(0.5 + uv.x * 0.5, uv.y); }

    float matte(sampler2D t, vec2 uv, vec3 key) {
      if (uPacked > 0.5) {
        vec2 d = uTexel * uFeather * vec2(0.5, 1.0);
        float a = texture2D(t, alpUv(uv)).r * 0.4;
        a += texture2D(t, alpUv(uv + vec2( d.x, 0.0))).r * 0.15;
        a += texture2D(t, alpUv(uv + vec2(-d.x, 0.0))).r * 0.15;
        a += texture2D(t, alpUv(uv + vec2(0.0,  d.y))).r * 0.15;
        a += texture2D(t, alpUv(uv + vec2(0.0, -d.y))).r * 0.15;
        return smoothstep(0.04, 0.96, a);
      }
      vec3 c = texture2D(t, uv).rgb;
      float dist = distance(c, key);
      return smoothstep(uThr, uThr + uSoft, dist);
    }

    vec4 layer(sampler2D t, vec2 uv, vec3 key) {
      vec3 c = texture2D(t, colUv(uv)).rgb;
      float a = matte(t, uv, key);
      if (uPacked < 0.5) {
        // de-spill the neutral background from soft edges
        c = clamp((c - (1.0 - a) * key) / max(a, 0.08), 0.0, 1.0);
      }
      return vec4(c * a, a);   // premultiplied
    }

    void main() {
      vec4 a = layer(uA, vUv, uKeyA);
      vec4 b = layer(uB, vUv, uKeyB);
      gl_FragColor = mix(a, b, uMix);
    }`;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  }

  function makeTex() {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    return t;
  }

  function initGL() {
    if (!gl) return null;
    try {
      const prog = gl.createProgram();
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
      gl.useProgram(prog);

      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(prog, 'aPos');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

      const u = (n) => gl.getUniformLocation(prog, n);
      const texA = makeTex(), texB = makeTex();
      gl.uniform1i(u('uA'), 0);
      gl.uniform1i(u('uB'), 1);
      gl.uniform1f(u('uPacked'), CONFIG.alphaMode === 'packed' ? 1 : 0);
      gl.uniform1f(u('uFeather'), CONFIG.edgeFeather);
      gl.uniform1f(u('uThr'), CONFIG.chroma.threshold);
      gl.uniform1f(u('uSoft'), CONFIG.chroma.softness);
      gl.uniform3fv(u('uKeyA'), CONFIG.chroma.keyColor);
      gl.uniform3fv(u('uKeyB'), CONFIG.chroma.keyColor);
      gl.clearColor(0, 0, 0, 0);
      return { prog, texA, texB, u };
    } catch (e) {
      console.warn('WebGL unavailable, falling back to 2D:', e);
      return null;
    }
  }

  renderer = initGL();
  const ctx2d = renderer ? null : canvas.getContext('2d');

  function upload(tex, unit, video) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (video.readyState >= 2) {
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video); } catch (e) { /* frame not ready */ }
    }
  }

  // Sample the corners of a plain video to find its neutral background colour (chroma mode only)
  function sampleKey(video) {
    const w = 64, h = 112, c = document.createElement('canvas');
    c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(video, 0, 0, w, h);
    const pts = [[2, 2], [w - 3, 2], [2, Math.floor(h * 0.4)], [w - 3, Math.floor(h * 0.4)]];
    let r = 0, gg = 0, b = 0;
    pts.forEach(([x, y]) => { const d = g.getImageData(x, y, 1, 1).data; r += d[0]; gg += d[1]; b += d[2]; });
    return [r / 1020, gg / 1020, b / 1020];
  }

  /* ---------------- Playback state ---------------- */
  let mix = 0;            // current blend 0..1
  let target = 0;         // 0 = idle, 1 = talking
  let lastT = performance.now();
  let pulseDone = false;
  let shown = false;

  function sizeCanvas() {
    const v = idle.videoWidth ? idle : null;
    if (!v) return;
    const w = CONFIG.alphaMode === 'packed' ? v.videoWidth / 2 : v.videoWidth;
    const h = v.videoHeight;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w; canvas.height = h;
      if (renderer) {
        gl.viewport(0, 0, w, h);
        gl.uniform2f(renderer.u('uTexel'), 1 / w, 1 / h);
      }
    }
  }

  function frame(now) {
    const dt = Math.min(64, now - lastT);
    lastT = now;
    const step = dt / CONFIG.crossfadeMs;
    mix = target > mix ? Math.min(target, mix + step) : Math.max(target, mix - step);

    if (idle.readyState >= 2) {
      sizeCanvas();
      if (renderer) {
        upload(renderer.texA, 0, idle);
        if (mix > 0 || target > 0) upload(renderer.texB, 1, talking);
        gl.uniform1f(renderer.u('uMix'), mix);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      } else if (ctx2d) {
        draw2D();
      }
      if (!shown) { shown = true; canvas.classList.add('ready'); }
    }

    // highlight "Save Contact" when the greeting reaches the gesture
    if (target === 1 && !pulseDone && talking.currentTime >= CONFIG.savePulseAt) {
      pulseDone = true;
      saveBtn.classList.remove('highlight');
      void saveBtn.offsetWidth;
      saveBtn.classList.add('highlight');
    }
    requestAnimationFrame(frame);
  }

  // 2D fallback (no WebGL): draws the colour half with the matte via compositing
  const tmp = document.createElement('canvas');
  function draw2D() {
    const v = mix > 0.5 ? talking : idle;
    const W = canvas.width, H = canvas.height;
    ctx2d.clearRect(0, 0, W, H);
    if (CONFIG.alphaMode === 'packed') {
      tmp.width = W; tmp.height = H;
      const t = tmp.getContext('2d');
      t.globalCompositeOperation = 'copy';
      t.drawImage(v, W, 0, W, H, 0, 0, W, H);            // matte
      const img = t.getImageData(0, 0, W, H), d = img.data;
      for (let i = 0; i < d.length; i += 4) { d[i + 3] = d[i]; }
      t.putImageData(img, 0, 0);
      t.globalCompositeOperation = 'source-in';
      t.drawImage(v, 0, 0, W, H, 0, 0, W, H);            // colour
      ctx2d.drawImage(tmp, 0, 0);
    } else {
      ctx2d.drawImage(v, 0, 0, W, H);
    }
  }

  /* ---------------- Idle loop ---------------- */
  function startIdle() {
    idle.muted = true;
    const p = idle.play();
    if (p && p.catch) p.catch(() => {
      // Autoplay blocked (e.g. Low Power Mode): start on first touch
      const go = () => { idle.play().catch(() => {}); window.removeEventListener('pointerdown', go); };
      window.addEventListener('pointerdown', go, { once: true });
    });
  }

  idle.addEventListener('loadeddata', () => {
    if (CONFIG.alphaMode === 'chroma' && CONFIG.chroma.sampleCorners && renderer) {
      try { gl.uniform3fv(renderer.u('uKeyA'), sampleKey(idle)); } catch (e) {}
    }
  });
  talking.addEventListener('loadeddata', () => {
    if (CONFIG.alphaMode === 'chroma' && CONFIG.chroma.sampleCorners && renderer) {
      try { gl.uniform3fv(renderer.u('uKeyB'), sampleKey(talking)); } catch (e) {}
    }
  });

  /* ---------------- Talking ---------------- */
  let isTalking = false;

  function setHearState(state) {
    hearBtn.classList.toggle('playing', state === 'playing');
    hearBtn.classList.toggle('loading', state === 'loading');
    hearLabel.textContent = state === 'playing' ? 'Tap to Stop' : 'Tap to Hear Me';
  }

  async function playTalking() {
    isTalking = true;
    pulseDone = false;
    setHearState('loading');
    talking.currentTime = 0;
    talking.muted = false;
    talking.volume = 1;
    try {
      await talking.play();             // called inside the tap gesture → sound allowed
    } catch (e) {
      isTalking = false;
      setHearState('idle');
      toast('לא ניתן להפעיל את הסרטון כרגע');
      return;
    }
    // switch only once the first talking frame is decoded → no flash
    const begin = () => { if (isTalking) { target = 1; setHearState('playing'); } };
    if ('requestVideoFrameCallback' in talking) talking.requestVideoFrameCallback(begin);
    else talking.addEventListener('playing', begin, { once: true });
  }

  function backToIdle() {
    if (CONFIG.resumeIdleInPhase && idle.duration && talking.currentTime) {
      // talking.mp4 is the idle loop repeated, so resuming at the same phase keeps the motion continuous
      idle.currentTime = (talking.currentTime % idle.duration);
    }
    if (idle.paused) idle.play().catch(() => {});
    target = 0;
    isTalking = false;
    setHearState('idle');
    // let the crossfade finish before pausing the hidden talking video
    setTimeout(() => { if (!isTalking) talking.pause(); }, CONFIG.crossfadeMs + 60);
  }

  talking.addEventListener('ended', backToIdle);

  hearBtn.addEventListener('click', () => {
    if (isTalking) backToIdle();
    else playTalking();
  });

  /* ---------------- vCard ---------------- */
  const enc = new TextEncoder();

  // RFC 6350/2426 line folding at 75 octets without splitting UTF-8 characters
  function fold(line) {
    const out = [];
    let cur = '', curBytes = 0, limit = 75;
    for (const ch of line) {
      const b = enc.encode(ch).length;
      if (curBytes + b > limit) {
        out.push(cur);
        cur = ' ' + ch; curBytes = 1 + b; limit = 75;
      } else { cur += ch; curBytes += b; }
    }
    out.push(cur);
    return out.join('\r\n');
  }

  const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/,/g, '\\,').replace(/;/g, '\\;').replace(/\n/g, '\\n');

  async function photoBase64(src) {
    try {
      const res = await fetch(src, { cache: 'force-cache' });
      if (!res.ok) return null;
      const buf = new Uint8Array(await res.arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      return btoa(bin);
    } catch (e) { return null; }
  }

  async function buildVCard() {
    const c = CONFIG.contact;
    const lines = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `N;CHARSET=UTF-8:${esc(c.last)};${esc(c.first)};;;`,
      `FN;CHARSET=UTF-8:${esc(c.fullName)}`,
      `TITLE;CHARSET=UTF-8:${esc(c.title)}`,
      `TEL;TYPE=CELL,VOICE,pref:${c.phone}`,
      `URL;TYPE=WORK:${c.url}`,
      `X-SOCIALPROFILE;TYPE=instagram:https://www.instagram.com/woki2004/`,
      `X-SOCIALPROFILE;TYPE=youtube:https://www.youtube.com/@wokispower`,
      `NOTE;CHARSET=UTF-8:WhatsApp: https://wa.me/${c.phone.replace(/\D/g, '')}`,
    ];
    const b64 = await photoBase64(c.photo);
    if (b64) lines.push(`PHOTO;ENCODING=b;TYPE=JPEG:${b64}`);
    lines.push(`REV:${new Date().toISOString().replace(/[-:]/g, '').split('.')[0]}Z`);
    lines.push('END:VCARD');
    return lines.map(fold).join('\r\n') + '\r\n';
  }

  async function saveContact() {
    saveBtn.disabled = true;
    try {
      const text = await buildVCard();
      const blob = new Blob([text], { type: 'text/vcard;charset=utf-8' });
      // When previewed inside Claude, file saving goes through the host's download capability
      if (window.claude && typeof window.claude.use === 'function') {
        const dl = await window.claude.use('downloads').catch(() => null);
        if (dl) {
          await dl.save({ filename: CONFIG.contact.fileName, data: blob });
          saveBtn.classList.add('done');
          toast('איש הקשר מוכן לשמירה ✓');
          setTimeout(() => saveBtn.classList.remove('done'), 2500);
          return;
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = CONFIG.contact.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      saveBtn.classList.add('done');
      toast('איש הקשר מוכן לשמירה ✓');
      setTimeout(() => saveBtn.classList.remove('done'), 2500);
    } catch (e) {
      toast('השמירה נכשלה, נסו שוב');
    } finally {
      saveBtn.disabled = false;
    }
  }
  saveBtn.addEventListener('click', saveContact);

  /* ---------------- Toast ---------------- */
  let toastEl, toastTimer;
  function toast(msg) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'toast';
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('aria-live', 'polite');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }


  /* ---------------- AR camera mode ---------------- */
  const cam = $('#cam');
  const arBtn = $('#arBtn');
  const arUi = $('#arUi');
  const arExit = $('#arExit');
  const arLock = $('#arLock');
  const arUnlock = $('#arUnlock');
  const arScale = $('#arScale');
  const arScaleVal = $('#arScaleVal');
  const arMsg = $('#arMsg');
  const arMsgText = $('#arMsgText');
  const arMsgClose = $('#arMsgClose');
  const body = document.body;

  const AR = { stream: null, x: 0, y: 0, s: 1, locked: false, drag: null };

  function arApply() {
    figure.style.setProperty('--ar-x', `${AR.x}px`);
    figure.style.setProperty('--ar-y', `${AR.y}px`);
    figure.style.setProperty('--ar-s', AR.s.toFixed(3));
    arScaleVal.textContent = `${AR.s.toFixed(1)}×`;
  }

  // keep the feet point on screen (a little of the character may leave the edge, the feet may not)
  function arClamp() {
    const vw = window.innerWidth, vh = window.innerHeight;
    AR.x = Math.min(vw - 12, Math.max(12, AR.x));
    AR.y = Math.min(vh - 8, Math.max(80, AR.y));
  }

  function showArMessage(text) {
    arMsgText.textContent = text;
    arMsg.hidden = false;
    arMsgClose.focus();
  }
  arMsgClose.addEventListener('click', () => { arMsg.hidden = true; arBtn.focus(); });

  function cameraErrorText(err) {
    const name = err && err.name;
    if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError')
      return 'הגישה למצלמה נחסמה. כדי לראות אותי בחדר שלך, אשרו גישה למצלמה בהגדרות הדפדפן ונסו שוב.';
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError')
      return 'לא נמצאה מצלמה במכשיר הזה. מצב AR עובד הכי טוב בטלפון עם מצלמה אחורית.';
    if (name === 'NotReadableError' || name === 'TrackStartError')
      return 'המצלמה בשימוש של אפליקציה אחרת. סגרו אותה ונסו שוב.';
    return 'לא הצלחנו לפתוח את המצלמה בדפדפן הזה. נסו לפתוח את הכרטיס בטלפון, ב-Safari או ב-Chrome.';
  }

  async function enterAR() {
    if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showArMessage('מצב AR צריך דפדפן שתומך במצלמה ובחיבור מאובטח (HTTPS). פתחו את הכרטיס בטלפון, ב-Safari או ב-Chrome.');
      return;
    }
    arBtn.disabled = true;
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    } catch (err) {
      arBtn.disabled = false;
      showArMessage(cameraErrorText(err));
      return;
    }
    AR.stream = stream;
    cam.srcObject = stream;
    const pp = cam.play(); if (pp && pp.catch) pp.catch(() => {}); // muted inline video; don't block the UI on it

    // start centred, feet a little below the middle of the screen
    AR.x = window.innerWidth / 2;
    AR.y = window.innerHeight * 0.72;
    AR.s = 1;
    arScale.value = '1';
    arClamp();
    arApply();

    body.classList.add('ar', 'ar-unlocked');
    AR.locked = false;
    arUi.hidden = false;
    // stand above the control panel so the feet and the floor disc stay visible
    const panelTop = arUi.querySelector('.ar-panel').getBoundingClientRect().top;
    if (panelTop > 0) AR.y = Math.min(AR.y, panelTop - 28);
    arClamp();
    arApply();
    arBtn.disabled = false;
    replayIconRise();
    if (idle.paused) idle.play().catch(() => {});
    toast('גררו אותי למקום ושנו גודל, ואז נעלו');
  }

  function exitAR() {
    if (AR.stream) AR.stream.getTracks().forEach((t) => t.stop());
    AR.stream = null;
    cam.pause();
    cam.srcObject = null;
    body.classList.remove('ar', 'ar-unlocked');
    arUi.hidden = true;
    ['--ar-x', '--ar-y', '--ar-s'].forEach((p) => figure.style.removeProperty(p));
    figure.classList.remove('dragging');
    AR.drag = null;
    placeIconOrigins();
    arBtn.focus();
  }

  function setLocked(locked) {
    AR.locked = locked;
    body.classList.toggle('ar-unlocked', !locked);
    if (locked) { toast('ננעלתי כאן ✓'); hearBtn.focus({ preventScroll: true }); }
    else arLock.focus({ preventScroll: true });
  }

  function replayIconRise() {
    placeIconOrigins();
    document.querySelectorAll('.social').forEach((el) => {
      el.style.animation = 'none';
      void el.offsetWidth;
      el.style.animation = '';
    });
  }

  // Drag to move: Pointer Events cover touch, pen and mouse; touch events are a fallback for old browsers
  function dragStart(x, y) {
    if (!body.classList.contains('ar') || AR.locked) return false;
    AR.drag = { sx: x, sy: y, ox: AR.x, oy: AR.y };
    figure.classList.add('dragging');
    return true;
  }
  function dragMove(x, y) {
    if (!AR.drag) return;
    AR.x = AR.drag.ox + (x - AR.drag.sx);
    AR.y = AR.drag.oy + (y - AR.drag.sy);
    arClamp();
    arApply();
  }
  function dragEnd() {
    AR.drag = null;
    figure.classList.remove('dragging');
  }

  if (window.PointerEvent) {
    figure.addEventListener('pointerdown', (e) => {
      if (!dragStart(e.clientX, e.clientY)) return;
      e.preventDefault();
      try { figure.setPointerCapture(e.pointerId); } catch (_) {}
    });
    figure.addEventListener('pointermove', (e) => { if (AR.drag) { e.preventDefault(); dragMove(e.clientX, e.clientY); } });
    figure.addEventListener('pointerup', dragEnd);
    figure.addEventListener('pointercancel', dragEnd);
  } else {
    figure.addEventListener('touchstart', (e) => {
      const t = e.touches[0];
      if (t && dragStart(t.clientX, t.clientY)) e.preventDefault();
    }, { passive: false });
    figure.addEventListener('touchmove', (e) => {
      const t = e.touches[0];
      if (t && AR.drag) { e.preventDefault(); dragMove(t.clientX, t.clientY); }
    }, { passive: false });
    figure.addEventListener('touchend', dragEnd);
    figure.addEventListener('touchcancel', dragEnd);
    figure.addEventListener('mousedown', (e) => {
      if (!dragStart(e.clientX, e.clientY)) return;
      e.preventDefault();
      const mm = (ev) => dragMove(ev.clientX, ev.clientY);
      const mu = () => { dragEnd(); window.removeEventListener('mousemove', mm); window.removeEventListener('mouseup', mu); };
      window.addEventListener('mousemove', mm);
      window.addEventListener('mouseup', mu);
    });
  }

  // Resize slider 0.4x – 1.8x
  arScale.addEventListener('input', () => {
    AR.s = Math.min(1.8, Math.max(0.4, parseFloat(arScale.value) || 1));
    arApply();
  });

  arBtn.addEventListener('click', enterAR);
  arExit.addEventListener('click', exitAR);
  arLock.addEventListener('click', () => setLocked(true));
  arUnlock.addEventListener('click', () => setLocked(false));
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!arMsg.hidden) arMsg.hidden = true;
    else if (body.classList.contains('ar')) exitAR();
  });
  window.addEventListener('resize', () => { if (body.classList.contains('ar')) { arClamp(); arApply(); } });

  /* ---------------- Boot ---------------- */
  window.addEventListener('resize', placeIconOrigins);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (isTalking) backToIdle(); }
    else if (AR.stream && cam.paused) cam.play().catch(() => {});
    else if (idle.paused) idle.play().catch(() => {});
  });
  startIdle();
  requestAnimationFrame(frame);
})();
