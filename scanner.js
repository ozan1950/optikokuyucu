// Fotoğraftan cevap kağıdını okur: köşe işaretlerini bulur, perspektifi düzeltir, daireleri ölçer.
const Scanner = (() => {
  const MAX_SIDE = 1400;
  let workCanvas = null;
  const MARK_MIN = 0.18; // boş sayılmayan minimum koyuluk
  const MULTI_RATIO = 0.6; // ikinci daire en iyinin bu oranını geçerse "çoklu işaret"

  function toGray(src, maxSide) {
    const sw = src.videoWidth || src.naturalWidth || src.width;
    const sh = src.videoHeight || src.naturalHeight || src.height;
    const scale = Math.min(1, maxSide / Math.max(sw, sh));
    const w = Math.round(sw * scale);
    const h = Math.round(sh * scale);
    if (!workCanvas) workCanvas = document.createElement('canvas');
    const canvas = workCanvas;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const gray = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      gray[i] = (data[p] * 299 + data[p + 1] * 587 + data[p + 2] * 114) / 1000;
    }
    return { gray, w, h };
  }

  function adaptiveThreshold(gray, w, h, k) {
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
        if (gray[y * w + x] < mean * k) dark[y * w + x] = 1;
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
      if (area / (bw * bh) < 0.55) continue; // döndürülmüş kare, sınırlayıcı kutunun daha azını doldurur
      found.push({ x: sx / area, y: sy / area, size: Math.max(bw, bh) });
    }
    return found;
  }

  function quadArea(q) {
    let area = 0;
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4];
      area += a.x * b.y - b.x * a.y;
    }
    return Math.abs(area) / 2;
  }

  // Adayların arasından kâğıdın dört köşe karesini seçer ve sol-üst, sağ-üst, sağ-alt, sol-alt sırasına dizer.
  function pickCorners(cands, w, h) {
    const pool = [...cands].sort((a, b) => b.size - a.size).slice(0, 10);
    let best = null;
    let bestArea = 0;
    for (let a = 0; a < pool.length; a++)
      for (let b = a + 1; b < pool.length; b++)
        for (let c = b + 1; c < pool.length; c++)
          for (let d = c + 1; d < pool.length; d++) {
            const q = [pool[a], pool[b], pool[c], pool[d]];
            const sizes = q.map((p) => p.size);
            if (Math.max(...sizes) / Math.min(...sizes) > 2) continue;
            const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
            const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
            q.sort((p1, p2) => Math.atan2(p1.y - cy, p1.x - cx) - Math.atan2(p2.y - cy, p2.x - cx));
            const area = quadArea(q);
            if (area < w * h * 0.06 || area <= bestArea) continue;
            const ordered = orient(q);
            if (!ordered) continue;
            bestArea = area;
            best = ordered;
          }
    return best;
  }

  // Dörtlüyü sol-üst, sağ-üst, sağ-alt, sol-alt sırasına dizer; geçersizse null döner.
  function orient(q) {
    // Büyük kare sol-üst köşedir; kâğıt döndürülmüş olsa bile yön buradan bulunur.
    const bySize = [...q].sort((p1, p2) => p2.size - p1.size);
    let start;
    if (bySize[0].size >= bySize[1].size * 1.12) {
      start = q.indexOf(bySize[0]);
    } else {
      start = q.reduce((m, p, i) => (p.x + p.y < q[m].x + q[m].y ? i : m), 0);
    }
    const ordered = [0, 1, 2, 3].map((i) => q[(start + i) % 4]);

    const dist = (p, r) => Math.hypot(p.x - r.x, p.y - r.y);
    const width = (dist(ordered[0], ordered[1]) + dist(ordered[3], ordered[2])) / 2;
    const height = (dist(ordered[0], ordered[3]) + dist(ordered[1], ordered[2])) / 2;
    const ratio = width / height; // gerçekte 180/267 = 0.67
    if (ratio < 0.4 || ratio > 1.1) return null;

    // Köşe karelerinin boyutu, kâğıt ölçeğine göre beklenen boyuta yakın olmalı (gölge, parmak vb. elenir)
    const pxPerMm = (width / 180 + height / 267) / 2;
    const sizesOk = ordered.every((p, i) => {
      const r = p.size / (LAYOUT.MARKER_SIZES[i] * pxPerMm);
      return r > 0.7 && r < 1.7;
    });
    return sizesOk ? ordered : null;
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

  // Dairenin çevresindeki kâğıt parlaklığı; gölge ve ışık farkını yok sayar
  function ringMedian(gray, w, h, project, b, r) {
    const vals = [];
    for (const rr of [r + 0.9, r + 1.4]) {
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        const [px, py] = project(b.x + Math.cos(ang) * rr, b.y + Math.sin(ang) * rr);
        const ix = Math.round(px), iy = Math.round(py);
        if (ix >= 0 && iy >= 0 && ix < w && iy < h) vals.push(gray[iy * w + ix]);
      }
    }
    if (vals.length < 8) return null;
    vals.sort((p, q) => p - q);
    return vals[Math.floor(vals.length * 0.6)];
  }

  function scan(src, opts = {}) {
    const { gray, w, h } = toGray(src, opts.maxSide || MAX_SIDE);
    let corners = null;
    let cands = [];
    for (const k of [0.7, 0.85]) {
      cands = findMarkerCandidates(adaptiveThreshold(gray, w, h, k), w, h);
      corners = pickCorners(cands, w, h);
      if (corners) break;
    }
    if (!corners) {
      return { ok: false, width: w, height: h, cands, error: 'Köşelerdeki 4 siyah kare bulunamadı. Kâğıdın tamamı, dik ve iyi ışıkta görünsün.' };
    }
    const project = solveHomography(LAYOUT.MARKERS, corners.map((c) => [c.x, c.y]));

    const globalRef = percentile(
      LAYOUT.questions.flatMap((q) => q.bubbles.map((b) => bubbleMean(gray, w, h, project, b, LAYOUT.Q_RADIUS * 0.65))),
      0.8
    );
    const darknessOf = (b, r) => {
      const ring = ringMedian(gray, w, h, project, b, r);
      const ref = ring ? Math.max(ring, globalRef * 0.6) : globalRef;
      return Math.max(0, 1 - bubbleMean(gray, w, h, project, b, r * 0.65) / ref);
    };

    const answers = LAYOUT.questions.map((q) => classify(q.bubbles.map((b) => darknessOf(b, LAYOUT.Q_RADIUS))));
    const digits = LAYOUT.digitCols.map((col) => {
      const d = col.map((b) => darknessOf(b, LAYOUT.D_RADIUS));
      const base = percentile(d, 0.5); // sütunda tek daire boyalı; ortanca boş dairenin (rakam izi dahil) koyuluğudur
      return classify(d.map((v) => Math.max(0, v - base)));
    });
    const number = digits.every((d) => d >= 0) ? digits.join('') : '';

    return { ok: true, answers, digits, number, project, corners, cands, width: w, height: h };
  }

  return { scan };
})();