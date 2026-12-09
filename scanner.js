// Fotoğraftan cevap kağıdını okur: köşe işaretlerini bulur, perspektifi düzeltir, daireleri ölçer.
const Scanner = (() => {
  const MAX_SIDE = 1400;
  const MARK_MIN = 0.18; // boş sayılmayan minimum koyuluk
  const MULTI_RATIO = 0.6; // ikinci daire en iyinin bu oranını geçerse "çoklu işaret"

  function toGray(img) {
    const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
    const w = Math.round(img.width * scale);
    const h = Math.round(img.height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const gray = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      gray[i] = (data[p] * 299 + data[p + 1] * 587 + data[p + 2] * 114) / 1000;
    }
    return { gray, w, h };
  }

  function adaptiveThreshold(gray, w, h) {
    const integral = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) {
        row += gray[y * w + x];
        integral[(y + 1) * (w + 1) + x + 1] = integral[y * (w + 1) + x + 1] + row;
      }
    }
    const half = Math.max(20, Math.round(w / 12));
    const dark = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - half);
      const y1 = Math.min(h, y + half + 1);
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - half);
        const x1 = Math.min(w, x + half + 1);
        const sum =
          integral[y1 * (w + 1) + x1] - integral[y0 * (w + 1) + x1] - integral[y1 * (w + 1) + x0] + integral[y0 * (w + 1) + x0];
        const mean = sum / ((x1 - x0) * (y1 - y0));
        if (gray[y * w + x] < mean * 0.7) dark[y * w + x] = 1;
      }
    }
    return dark;
  }

  function findMarkerCandidates(dark, w, h) {
    const seen = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    const found = [];
    const minSize = w * 0.008;
    const maxSize = w * 0.12;
    for (let start = 0; start < dark.length; start++) {
      if (!dark[start] || seen[start]) continue;
      let sp = 0;
      stack[sp++] = start;
      seen[start] = 1;
      let area = 0, sx = 0, sy = 0, minX = w, maxX = 0, minY = h, maxY = 0;
      while (sp > 0) {
        const p = stack[--sp];
        const x = p % w;
        const y = (p - x) / w;
        area++;
        sx += x;
        sy += y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (x > 0 && dark[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }
        if (x < w - 1 && dark[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }
        if (y > 0 && dark[p - w] && !seen[p - w]) { seen[p - w] = 1; stack[sp++] = p - w; }
        if (y < h - 1 && dark[p + w] && !seen[p + w]) { seen[p + w] = 1; stack[sp++] = p + w; }
      }
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (bw < minSize || bh < minSize || bw > maxSize || bh > maxSize) continue;
      const aspect = bw / bh;
      if (aspect < 0.6 || aspect > 1.6) continue;
      if (area / (bw * bh) < 0.8) continue;
      found.push({ x: sx / area, y: sy / area, size: Math.max(bw, bh) });
    }
    return found;
  }

  function pickCorners(cands, w, h) {
    const corners = [[0, 0], [w, 0], [w, h], [0, h]];
    const picked = [];
    for (const [cx, cy] of corners) {
      let best = null;
      let bestD = Infinity;
      for (const c of cands) {
        if (picked.includes(c)) continue;
        const d = Math.hypot(c.x - cx, c.y - cy);
        if (d < bestD) { bestD = d; best = c; }
      }
      if (!best) return null;
      picked.push(best);
    }
    // Dört köşe makul büyüklükte bir dörtgen oluşturmalı
    let area = 0;
    for (let i = 0; i < 4; i++) {
      const a = picked[i], b = picked[(i + 1) % 4];
      area += a.x * b.y - b.x * a.y;
    }
    if (Math.abs(area) / 2 < w * h * 0.2) return null;
    return picked;
  }

  function solveHomography(src, dst) {
    const A = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i];
      const [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -x * u, -y * u, u]);
      A.push([0, 0, 0, x, y, 1, -x * v, -y * v, v]);
    }
    for (let c = 0; c < 8; c++) {
      let piv = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
      [A[c], A[piv]] = [A[piv], A[c]];
      for (let r = 0; r < 8; r++) {
        if (r === c) continue;
        const f = A[r][c] / A[c][c];
        for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
      }
    }
    const h = A.map((row, i) => row[8] / row[i]);
    return (x, y) => {
      const d = h[6] * x + h[7] * y + 1;
      return [(h[0] * x + h[1] * y + h[2]) / d, (h[3] * x + h[4] * y + h[5]) / d];
    };
  }

  function bubbleMean(gray, w, h, project, b, radius) {
    let sum = 0, n = 0;
    const step = 0.45;
    for (let dy = -radius; dy <= radius; dy += step) {
      for (let dx = -radius; dx <= radius; dx += step) {
        if (dx * dx + dy * dy > radius * radius) continue;
        const [px, py] = project(b.x + dx, b.y + dy);
        const ix = Math.round(px), iy = Math.round(py);
        if (ix < 0 || iy < 0 || ix >= w || iy >= h) continue;
        sum += gray[iy * w + ix];
        n++;
      }
    }
    return n ? sum / n : 255;
  }

  function percentile(values, p) {
    const s = [...values].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor(p * s.length))];
  }

  // Dönen cevap: -1 boş, -2 birden fazla işaret, 0..3 seçenek
  function classify(darkness) {
    let best = 0;
    darkness.forEach((d, i) => { if (d > darkness[best]) best = i; });
    if (darkness[best] < MARK_MIN) return -1;
    const others = darkness.filter((_, i) => i !== best);
    if (others.some((d) => d >= Math.max(MARK_MIN, darkness[best] * MULTI_RATIO))) return -2;
    return best;
  }

  function scan(img) {
    const { gray, w, h } = toGray(img);
    const dark = adaptiveThreshold(gray, w, h);
    const corners = pickCorners(findMarkerCandidates(dark, w, h), w, h);
    if (!corners) {
      return { ok: false, error: 'Köşelerdeki 4 siyah kare bulunamadı. Kâğıdın tamamı, dik ve iyi ışıkta görünsün.' };
    }
    const project = solveHomography(LAYOUT.MARKERS, corners.map((c) => [c.x, c.y]));

    const ref = percentile(
      LAYOUT.questions.flatMap((q) => q.bubbles.map((b) => bubbleMean(gray, w, h, project, b, LAYOUT.Q_RADIUS * 0.65))),
      0.8
    );
    const darknessOf = (b, r) => Math.max(0, 1 - bubbleMean(gray, w, h, project, b, r * 0.65) / ref);

    const answers = LAYOUT.questions.map((q) => classify(q.bubbles.map((b) => darknessOf(b, LAYOUT.Q_RADIUS))));
    const digits = LAYOUT.digitCols.map((col) => classify(col.map((b) => darknessOf(b, LAYOUT.D_RADIUS))));
    const number = digits.every((d) => d >= 0) ? digits.join('') : '';

    return { ok: true, answers, digits, number, project, width: w, height: h };
  }

  return { scan };
})();
