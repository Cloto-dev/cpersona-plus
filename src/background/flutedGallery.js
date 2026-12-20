// The faint background drawn behind the side list: an 18 px vertical fluted
// glass over a pale gallery wall, from the design prototype. It mounts a canvas
// layer inside the element it is given and returns controls to change its
// appearance or remove it. Kept as the prototype wrote it, so the formatter and
// the linter leave it alone.

export function mountFlutedGallery(paneElement, { dark = false, reduced = false, follow = true, strength = 1 } = {}) {
  let isDark = Boolean(dark);
  let lightK = strength; // how strong the pattern is in light mode (1 = as designed)
  let destroyed = false;
  let rafId = 0;

  if (getComputedStyle(paneElement).position === 'static') {
    paneElement.style.position = 'relative';
  }

  const layer = document.createElement('div');
  layer.style.cssText =
    'position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:0;';

  const mainCanvas = document.createElement('canvas');
  mainCanvas.style.cssText =
    'position:absolute;inset:0;width:100%;height:100%;display:block;';
  layer.appendChild(mainCanvas);
  paneElement.insertBefore(layer, paneElement.firstChild);

  const mainCtx = mainCanvas.getContext('2d', { alpha: false });
  const sceneCanvas = document.createElement('canvas');
  const sceneCtx = sceneCanvas.getContext('2d', { alpha: false });
  const bevelCanvas = document.createElement('canvas');
  const bevelCtx = bevelCanvas.getContext('2d');
  const frostCanvas = document.createElement('canvas');
  const frostCtx = frostCanvas.getContext('2d');

  const FLUTE_PX = 18;
  const SCENE_SCALE = 0.5;
  const SCENE_PAD = 14; // horizontal bleed so edge flutes refract cleanly

  let paneW = Math.max(1, paneElement.clientWidth || 360);
  let paneH = Math.max(1, paneElement.clientHeight || 642);
  let dpr = Math.min(2, window.devicePixelRatio || 1);
  let sceneW = 180;
  let sceneH = 321;

  // Gentle daylight drift + damped pointer parallax state
  let targetPx = 0;
  let targetPy = 0;
  let curPx = 0;
  let curPy = 0;
  let startTime = performance.now();
  let lastDraw = 0;

  function buildBevelOverlay() {
    bevelCanvas.width = Math.round(paneW * dpr);
    bevelCanvas.height = Math.round(paneH * dpr);
    bevelCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    bevelCtx.clearRect(0, 0, paneW, paneH);

    const fluteCount = Math.ceil(paneW / FLUTE_PX);
    for (let i = 0; i < fluteCount; i++) {
      const x0 = i * FLUTE_PX;
      /* no dark stops at the flute's edges (no shadow between the flutes); a thin light at its left edge */
      const grad = bevelCtx.createLinearGradient(x0, 0, x0 + FLUTE_PX, 0);
      const hl = isDark ? '229, 232, 236' : '255, 255, 255';
      grad.addColorStop(0.00, 'rgba(' + hl + ', 0)');
      grad.addColorStop(0.035, 'rgba(' + hl + ', ' + (isDark ? 0.10 : 0.75) + ')');
      grad.addColorStop(0.09, 'rgba(' + hl + ', 0)');
      grad.addColorStop(1.00, 'rgba(' + hl + ', 0)');
      bevelCtx.fillStyle = grad;
      bevelCtx.fillRect(x0, 0, FLUTE_PX, paneH);
    }
  }

  function buildFrostOverlay() {
    frostCanvas.width = Math.round(paneW * dpr);
    frostCanvas.height = Math.round(paneH * dpr);
    frostCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    frostCtx.clearRect(0, 0, paneW, paneH);

    const gRgb = isDark ? '18, 20, 23' : '247, 248, 250';
    const isWide = (paneW / paneH) > 1.15;

    // Acid-etched satin clarity veil over text-bearing zone
    frostCtx.save();
    if (isWide) {
      // Wide empty screen: centered satin oval behind the heading and its button
      frostCtx.translate(paneW * 0.50, paneH * 0.50);
      frostCtx.scale(paneW * 0.36, paneH * 0.42);
    } else {
      // Narrow setup pane: satin clarity over step list (x: 105..345, y: 35..275)
      frostCtx.translate(paneW * 0.64, paneH * 0.22);
      frostCtx.scale(paneW * 0.56, paneH * 0.30);
    }
    const rad = frostCtx.createRadialGradient(0, 0, 0.08, 0, 0, 1.0);
    rad.addColorStop(0.00, 'rgba(' + gRgb + ', 0.82)');
    rad.addColorStop(0.52, 'rgba(' + gRgb + ', 0.56)');
    rad.addColorStop(1.00, 'rgba(' + gRgb + ', 0.00)');
    frostCtx.fillStyle = rad;
    frostCtx.beginPath();
    frostCtx.arc(0, 0, 1.0, 0, Math.PI * 2);
    frostCtx.fill();
    frostCtx.restore();

    if (!isWide) {
      // Soft footnote readability band
      const fg = frostCtx.createLinearGradient(0, paneH * 0.80, 0, paneH);
      fg.addColorStop(0, 'rgba(' + gRgb + ', 0.00)');
      fg.addColorStop(1, 'rgba(' + gRgb + ', 0.58)');
      frostCtx.fillStyle = fg;
      frostCtx.fillRect(0, paneH * 0.80, paneW, paneH * 0.20);

      /* Clean transition into the white right pane along the right seam, in light mode only. In dark mode it faded
         to the wall (#121417), darker than the right pane (#1a1d21), and read as a shadow, so in dark mode the glass
         meets the right pane directly, with no fade and no border line */
      if (!isDark) {
        const rg = frostCtx.createLinearGradient(paneW - 34, 0, paneW, 0);
        rg.addColorStop(0, 'rgba(' + gRgb + ', 0.00)');
        rg.addColorStop(1, 'rgba(' + gRgb + ', 0.72)');
        frostCtx.fillStyle = rg;
        frostCtx.fillRect(paneW - 34, 0, 34, paneH);
      }
      paneElement.style.borderRightStyle = isDark ? 'none' : '';
    }
  }

  function drawBehindScene(driftX, driftY) {
    const ctx = sceneCtx;
    ctx.save();

    // Base exhibition room wall
    ctx.fillStyle = isDark ? '#121417' : '#f7f8fa';
    ctx.fillRect(0, 0, sceneW, sceneH);

    // Oblique architectural tile courses (-23 deg gallery perspective)
    ctx.translate(sceneW * 0.5 + driftX * SCENE_SCALE, sceneH * 0.5 + driftY * SCENE_SCALE);
    ctx.rotate(-0.40);

    const tileW = 54;
    const tileH = 38;
    const diag = Math.hypot(sceneW, sceneH) * 0.75;
    const cols = Math.ceil(diag / tileW) + 2;
    const rows = Math.ceil(diag / tileH) + 2;

    // light mode: each tile's distance from the wall (#f7f8fa) is multiplied by lightK
    const lightTones = [[255, 255, 255], [245, 246, 248], [236, 238, 241], [247, 248, 250], [223, 226, 230]].map(t =>
      'rgb(' + t.map((v, j) => Math.max(0, Math.min(255, Math.round([247, 248, 250][j] + (v - [247, 248, 250][j]) * lightK)))).join(',') + ')');
    const darkTones  = ['#1a1d21', '#121417', '#0d0f11', '#1a1d21', '#2b3036'];
    const tones = isDark ? darkTones : lightTones;

    for (let r = -rows; r <= rows; r++) {
      const rowShift = (r & 1) ? tileW * 0.42 : 0;
      const y = r * tileH;
      for (let c = -cols; c <= cols; c++) {
        // Deterministic quiet architectural checkerboard variation
        const h = Math.abs(Math.imul(c + 17, 73856093) ^ Math.imul(r + 31, 19349663)) % 11;
        let toneIdx = 1;
        if (h < 3) toneIdx = 0;       // raised tile
        else if (h === 5 || h === 6) toneIdx = 2; // recessed tile
        else if (h === 9) toneIdx = 4; // subtle deeper architectural tile
        const x = c * tileW + rowShift;

        ctx.fillStyle = tones[toneIdx];
        ctx.fillRect(x, y, tileW - 1, tileH - 1);
      }
    }

    // Subtle architectural mortar hairlines
    ctx.strokeStyle = isDark ? 'rgba(162, 170, 179, 0.07)' : 'rgba(89, 97, 107, ' + 0.08 * lightK + ')';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    for (let r = -rows; r <= rows; r++) {
      const y = r * tileH;
      ctx.moveTo(-diag, y);
      ctx.lineTo(diag, y);
    }
    ctx.stroke();

    // Broad oblique daylight shafts & whisper-pale reflected fluorite bands
    const bands = isDark
      ? [ /* the coloured bands a little weaker in dark, 0.14 -> 0.09 */
          [-diag * 0.42, 74, 'rgba(132, 184, 228, 0.09)'],
          [-diag * 0.04, 88, 'rgba(229, 232, 236, 0.075)'],
          [ diag * 0.24, 82, 'rgba(79, 158, 142, 0.09)'],
          [ diag * 0.50, 76, 'rgba(122, 104, 192, 0.09)']
        ]
      : [
          [-diag * 0.42, 74, 'rgba(132, 184, 228, ' + 0.19 * lightK + ')'],
          [-diag * 0.05, 92, 'rgba(255, 255, 255, 0.52)'],
          [ diag * 0.24, 84, 'rgba(110, 186, 170, ' + 0.17 * lightK + ')'],
          [ diag * 0.50, 78, 'rgba(154, 136, 214, ' + 0.16 * lightK + ')']
        ];

    for (let b = 0; b < bands.length; b++) {
      const [bx, bw, col] = bands[b];
      const g = ctx.createLinearGradient(bx - bw, 0, bx + bw, 0);
      /* the ends are the band's own colour at zero alpha: canvas mixes the stops unpremultiplied, so 'rgba(0,0,0,0)' greyed
         every light band toward black, which read as silver in light mode */
      const clear = col.replace(/,\s*[\d.]+\)$/, ', 0)');
      g.addColorStop(0.0, clear);
      g.addColorStop(0.5, col);
      g.addColorStop(1.0, clear);
      ctx.fillStyle = g;
      ctx.fillRect(bx - bw, -diag, bw * 2, diag * 2);
    }

    ctx.restore();
  }

  function renderFrame(elapsedMs) {
    // Ultra-slow 90s gallery solar drift + smooth damped pointer viewing angle
    const solar = reduced ? 0.28 : Math.sin((elapsedMs / 90000) * Math.PI * 2);
    const driftX = solar * 20 + curPx;
    const driftY = Math.cos((elapsedMs / 90000) * Math.PI * 2) * (reduced ? 0 : 6) + curPy;

    drawBehindScene(driftX, driftY);

    mainCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    mainCtx.imageSmoothingEnabled = true;

    const fluteCount = Math.ceil(paneW / FLUTE_PX);
    const slices = fluteCount > 32 ? 3 : 4;
    const subW = FLUTE_PX / slices;
    // Snell-like cylindrical lens horizontal displacement profile per flute
    const offsets = slices === 4
      ? [5.4, 1.8, -1.8, -5.4]
      : [5.0, 0.0, -5.0];
    const mag = slices === 4
      ? [0.75, 1.15, 1.15, 0.75]
      : [0.80, 1.25, 0.80];

    const viewAngleShift = curPx * 0.14;

    for (let i = 0; i < fluteCount; i++) {
      const fx = i * FLUTE_PX;
      for (let s = 0; s < slices; s++) {
        const dx = fx + s * subW;
        const dw = Math.min(subW + 0.35, paneW - dx);
        if (dw <= 0) continue;

        const sw = Math.max(1, subW * SCENE_SCALE * mag[s]);
        const rawSx = SCENE_PAD + (dx + offsets[s] + viewAngleShift) * SCENE_SCALE;
        const sx = Math.max(0, Math.min(sceneW - sw, rawSx));

        mainCtx.drawImage(sceneCanvas, sx, 0, sw, sceneH, dx, 0, dw, paneH);
      }
    }

    // Composite cached fluted glass bevels + satin-etched clarity veil (2 fast blits)
    mainCtx.drawImage(bevelCanvas, 0, 0, paneW, paneH);
    mainCtx.drawImage(frostCanvas, 0, 0, paneW, paneH);
  }

  function resize() {
    paneW = Math.max(1, paneElement.clientWidth || 360);
    paneH = Math.max(1, paneElement.clientHeight || 642);
    dpr = Math.min(2, window.devicePixelRatio || 1);

    mainCanvas.width = Math.round(paneW * dpr);
    mainCanvas.height = Math.round(paneH * dpr);

    sceneW = Math.ceil(paneW * SCENE_SCALE) + SCENE_PAD * 2;
    sceneH = Math.ceil(paneH * SCENE_SCALE);
    sceneCanvas.width = sceneW;
    sceneCanvas.height = sceneH;

    buildBevelOverlay();
    buildFrostOverlay();
    renderFrame(performance.now() - startTime);
  }

  function onPointerMove(e) {
    if (destroyed || reduced || !follow) return;
    const rect = paneElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    targetPx = Math.max(-1, Math.min(1, nx)) * 13;
    targetPy = Math.max(-1, Math.min(1, ny)) * 5;
  }

  function onPointerLeave() {
    targetPx = 0;
    targetPy = 0;
  }

  function tick(now) {
    if (destroyed) return;
    rafId = requestAnimationFrame(tick);

    const dx = targetPx - curPx;
    const dy = targetPy - curPy;
    const settling = Math.abs(dx) > 0.06 || Math.abs(dy) > 0.06;

    // Throttle to ~18 fps at idle; smooth 60 fps briefly while pointer parallax damps
    const minInterval = settling ? 16 : 55;
    if (now - lastDraw < minInterval) return;
    lastDraw = now;

    curPx += dx * 0.065;
    curPy += dy * 0.065;
    renderFrame(now - startTime);
  }

  resize();

  let ro = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver((entries) => {
      if (destroyed) return;
      const rect = entries[0].contentRect;
      const nw = Math.max(1, Math.round(rect.width));
      const nh = Math.max(1, Math.round(rect.height));
      if (Math.abs(nw - paneW) > 3 || Math.abs(nh - paneH) > 3) {
        resize();
      }
    });
    ro.observe(paneElement);
  }

  if (!reduced) {
    paneElement.addEventListener('pointermove', onPointerMove, { passive: true });
    paneElement.addEventListener('pointerleave', onPointerLeave, { passive: true });
    rafId = requestAnimationFrame(tick);
  }

  return {
    setStrength(k) {
      if (destroyed || k === lightK) return;
      lightK = k;
      if (!isDark) renderFrame(performance.now() - startTime);
    },
    setDark(nextDark) {
      if (destroyed) return;
      const val = Boolean(nextDark);
      if (val === isDark) return;
      isDark = val;
      buildBevelOverlay();
      buildFrostOverlay();
      renderFrame(performance.now() - startTime);
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (rafId) cancelAnimationFrame(rafId);
      paneElement.removeEventListener('pointermove', onPointerMove);
      paneElement.removeEventListener('pointerleave', onPointerLeave);
      if (ro) ro.disconnect();
      if (layer.parentNode) layer.parentNode.removeChild(layer);
    }
  };
}
