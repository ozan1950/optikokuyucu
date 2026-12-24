// Fotoğraftan veya canlı kameradan cevap kağıdını okur:
// 1. Köşe işaretlerini (quiet-zone kontrastı + perspektif ölçeği ile) bulur ve tam çözünürlükte alt-piksel hassasiyetle iyileştirir.
// 2. Homografi + blok bazlı çember hizalama ile kâğıt eğriliği ve lens bozulmasını düzeltir.
// 3. Satır/sütun bazlı adaptif koyuluk ölçümü ile hafif kurşun kalem ve gölgeli çekimleri dahi doğru sınıflandırır.
const Scanner = (() => {
  const MAX_SIDE = 1600;
  let workCanvas = null;

  function toGray(src, maxSide) {
    if (src && src.gray && src.width && src.height) {
      return { gray: src.gray, w: src.width, h: src.height };
    }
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
      gray[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
    }
    return { gray, w, h };
  }

  function downscaleGray(gray, w, h, ds) {
    if (ds <= 1) return { gray, w, h };
    const dw = Math.floor(w / ds);
    const dh = Math.floor(h / ds);
    const out = new Uint8Array(dw * dh);
    const area = ds * ds;
    for (let y = 0; y < dh; y++) {
      const sy = y * ds;
      for (let x = 0; x < dw; x++) {
        const sx = x * ds;
        let sum = 0;
        for (let dy = 0; dy < ds; dy++) {
          const row = (sy + dy) * w + sx;
          for (let dx = 0; dx < ds; dx++) sum += gray[row + dx];
        }
        out[y * dw + x] = sum / area;
      }
    }
    return { gray: out, w: dw, h: dh };
  }

  function sampleGray(gray, w, h, x, y) {
    if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) {
      const ix = Math.max(0, Math.min(w - 1, Math.round(x)));
      const iy = Math.max(0, Math.min(h - 1, Math.round(y)));
      return gray[iy * w + ix];
    }
    const x0 = x | 0;
    const y0 = y | 0;
    const fx = x - x0;
    const fy = y - y0;
    const idx = y0 * w + x0;
    const top = gray[idx] * (1 - fx) + gray[idx + 1] * fx;
    const bot = gray[idx + w] * (1 - fx) + gray[idx + w + 1] * fx;
    return top * (1 - fy) + bot * fy;
  }

  function percentile(values, p) {
    if (!values.length) return 0;
    const s = [...values].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))))];
  }

  function buildIntegral(gray, w, h) {
    const integral = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) {
      let row = 0;
      const gRow = y * w;
      const iPrev = y * (w + 1);
      const iCurr = (y + 1) * (w + 1);
      for (let x = 0; x < w; x++) {
        row += gray[gRow + x];
        integral[iCurr + x + 1] = integral[iPrev + x + 1] + row;
      }
    }
    return integral;
  }

  function adaptiveThreshold(gray, integral, w, h, k) {
    const half = Math.max(10, Math.round(w / 24));
    const dark = new Uint8Array(w * h);
    const stride = w + 1;
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - half);
      const y1 = Math.min(h, y + half + 1);
      const r0 = y0 * stride;
      const r1 = y1 * stride;
      const gRow = y * w;
      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - half);
        const x1 = Math.min(w, x + half + 1);
        const sum = integral[r1 + x1] - integral[r0 + x1] - integral[r1 + x0] + integral[r0 + x0];
        const mean = sum / ((x1 - x0) * (y1 - y0));
        const v = gray[gRow + x];
        if (v < mean * k && v < 195) dark[gRow + x] = 1;
      }
    }
    return dark;
  }

  function findMarkerCandidates(gray, dark, w, h) {
    const seen = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    const found = [];
    const minSide = Math.max(5, w * 0.01);
    const maxSide = w * 0.16;
    const minArea = Math.max(20, minSide * minSide * 0.7);
    const maxArea = maxSide * maxSide * 1.3;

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
      if (area < minArea || area > maxArea) continue;
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (bw < minSide || bh < minSide || bw > maxSide || bh > maxSide) continue;
      const aspect = bw / bh;
      if (aspect < 0.5 || aspect > 2.0) continue;
      const solidity = area / (bw * bh);
      if (solidity < 0.45) continue;

      const cx = sx / area;
      const cy = sy / area;
      const size = Math.sqrt(area);

      // Gerçek köşe karesi içi koyu, çevresi beyaz kâğıtla çevrilidir (gölge/arka plan elenir)
      const rIn = size * 0.2;
      const innerDark = (
        sampleGray(gray, w, h, cx, cy) +
        sampleGray(gray, w, h, cx - rIn, cy) +
        sampleGray(gray, w, h, cx + rIn, cy) +
        sampleGray(gray, w, h, cx, cy - rIn) +
        sampleGray(gray, w, h, cx, cy + rIn)
      ) / 5;

      const rOut = Math.max(bw, bh) * 0.68 + 2;
      const outerVals = [];
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2;
        const ox = cx + Math.cos(ang) * rOut;
        const oy = cy + Math.sin(ang) * rOut;
        if (ox >= 0 && oy >= 0 && ox < w && oy < h) outerVals.push(sampleGray(gray, w, h, ox, oy));
      }
      if (outerVals.length < 6) continue;
      const outerBright = percentile(outerVals, 0.7);
      const contrast = outerBright - innerDark;
      if (contrast < 28 || innerDark > outerBright * 0.76) continue;

      found.push({
        x: cx,
        y: cy,
        size,
        contrast,
        solidity,
        quality: contrast * Math.min(1, solidity / 0.7),
      });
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

  function isConvex(q) {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (Math.abs(cross) < 1e-3) return false;
      const s = cross > 0 ? 1 : -1;
      if (!sign) sign = s;
      else if (s !== sign) return false;
    }
    return true;
  }

  const dist = (p, r) => Math.hypot(p.x - r.x, p.y - r.y);

  // Dörtlüyü sol-üst, sağ-üst, sağ-alt, sol-alt sırasına dizer ve geometrik kalite puanı döner.
  function scoreQuad(q, area, frameArea) {
    let bestRes = null;
    // 4 yönün tamamını dene: en-boy oranı yatay yönleri eler, perspektif düzeltmeli 16mm/12mm oranı üst-alt yönü kesinleştirir
    for (let start = 0; start < 4; start++) {
      const ordered = [0, 1, 2, 3].map((i) => q[(start + i) % 4]);
      const top = dist(ordered[0], ordered[1]);
      const right = dist(ordered[1], ordered[2]);
      const bot = dist(ordered[2], ordered[3]);
      const left = dist(ordered[3], ordered[0]);
      if (Math.min(top, right, bot, left) < 20) continue;

      const wTrap = Math.max(top, bot) / Math.min(top, bot);
      const hTrap = Math.max(left, right) / Math.min(left, right);
      if (wTrap > 1.75 || hTrap > 1.75) continue;

      const wAvg = (top + bot) / 2;
      const hAvg = (left + right) / 2;
      const ratio = wAvg / hAvg; // gerçekte 180/267 = 0.674
      if (ratio < 0.40 || ratio > 1.05) continue;

      // Perspektifte üst kenardaki yerel ölçek top/180, alt kenardaki bot/180'dir; yan eğim için left/right ile düzeltilir
      const sTop = top / 180;
      const sBot = bot / 180;
      const sLeft = left / 267;
      const sRight = right / 267;
      const sHAvg = (sLeft + sRight) / 2;
      const localScale = [
        sTop * (sLeft / sHAvg),
        sTop * (sRight / sHAvg),
        sBot * (sRight / sHAvg),
        sBot * (sLeft / sHAvg),
      ];

      let sizeErr = 0;
      let minR = 99, maxR = 0;
      let sizesOk = true;
      for (let i = 0; i < 4; i++) {
        const r = ordered[i].size / (LAYOUT.MARKER_SIZES[i] * localScale[i]);
        if (r < 0.62 || r > 1.55) { sizesOk = false; break; }
        if (r < minR) minR = r;
        if (r > maxR) maxR = r;
        sizeErr += Math.abs(r - 1);
      }
      if (!sizesOk || maxR / minR > 1.38) continue;

      // Sol-üst karenin (16mm) diğer 3 kareye (12mm) göre perspektif-düzeltilmiş büyüklük avantajı
      const normSizes = ordered.map((p, i) => p.size / localScale[i]);
      const otherAvg = (normSizes[1] + normSizes[2] + normSizes[3]) / 3;
      const bigRatio = otherAvg > 0 ? normSizes[0] / otherAvg : 1; // gerçekte 16/12 = 1.333
      if (bigRatio < 1.06) continue;

      const aspectErr = Math.abs(ratio - 0.674) / 0.674;
      const bigErr = Math.abs(bigRatio - 1.333) / 1.333;
      const avgContrast = ordered.reduce((s, p) => s + p.contrast, 0) / 4;
      const score = (Math.pow(avgContrast, 0.5) * Math.pow(area / frameArea, 0.85)) / (1 + aspectErr * 2.2 + (sizeErr / 4) * 3.0 + bigErr * 2.5);
      if (!bestRes || score > bestRes.score) bestRes = { ordered, score };
    }
    return bestRes;
  }

  function pickCorners(cands, w, h) {
    if (cands.length < 4) return null;
    // Hem en büyük hem en yüksek kontrastlı adayları havuza al (gölgede kalan köşe kareleri ve kalabalık arka planlar için)
    const bySize = [...cands].sort((a, b) => b.size - a.size).slice(0, 16);
    const byQual = [...cands].sort((a, b) => b.quality - a.quality).slice(0, 16);
    const seen = new Set();
    const pool = [];
    for (const c of [...bySize, ...byQual]) {
      if (!seen.has(c)) { seen.add(c); pool.push(c); }
    }
    const frameArea = w * h;
    const minArea = frameArea * 0.035;
    let best = null;
    let bestScore = 0;

    for (let a = 0; a < pool.length; a++) {
      const sa = pool[a].size;
      for (let b = a + 1; b < pool.length; b++) {
        const sb = pool[b].size;
        const min2 = Math.min(sa, sb), max2 = Math.max(sa, sb);
        if (max2 / min2 > 2.3) continue;
        for (let c = b + 1; c < pool.length; c++) {
          const sc = pool[c].size;
          const min3 = Math.min(min2, sc), max3 = Math.max(max2, sc);
          if (max3 / min3 > 2.3) continue;
          for (let d = c + 1; d < pool.length; d++) {
            const sd = pool[d].size;
            const min4 = Math.min(min3, sd), max4 = Math.max(max3, sd);
            if (max4 / min4 > 2.3) continue;

            const q = [pool[a], pool[b], pool[c], pool[d]];
            const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
            const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
            q.sort((p1, p2) => Math.atan2(p1.y - cy, p1.x - cx) - Math.atan2(p2.y - cy, p2.x - cx));
            if (!isConvex(q)) continue;
            const area = quadArea(q);
            if (area < minArea) continue;

            const res = scoreQuad(q, area, frameArea);
            if (res && res.score > bestScore) {
              bestScore = res.score;
              best = res.ordered;
            }
          }
        }
      }
    }
    return best;
  }

  // Küçültülmüş görüntüde bulunan köşeyi tam çözünürlükte alt-piksel hassasiyetle merkezler
  function refineCorner(gray, w, h, cx, cy, size) {
    const r = Math.max(6, Math.round(size * 0.72));
    const x0 = Math.max(0, Math.round(cx - r));
    const x1 = Math.min(w - 1, Math.round(cx + r));
    const y0 = Math.max(0, Math.round(cy - r));
    const y1 = Math.min(h - 1, Math.round(cy + r));

    const outer = [];
    const rOut = size * 0.9 + 3;
    for (let a = 0; a < 16; a++) {
      const ang = (a / 16) * Math.PI * 2;
      const ox = cx + Math.cos(ang) * rOut;
      const oy = cy + Math.sin(ang) * rOut;
      if (ox >= 0 && oy >= 0 && ox < w && oy < h) outer.push(sampleGray(gray, w, h, ox, oy));
    }
    const bright = outer.length ? percentile(outer, 0.7) : 220;
    const dark = sampleGray(gray, w, h, cx, cy);
    const thresh = dark + (bright - dark) * 0.48;

    let sw = 0, sx = 0, sy = 0;
    for (let y = y0; y <= y1; y++) {
      const row = y * w;
      for (let x = x0; x <= x1; x++) {
        const diff = thresh - gray[row + x];
        if (diff > 0) {
          sw += diff;
          sx += x * diff;
          sy += y * diff;
        }
      }
    }
    if (sw <= 0) return { x: cx, y: cy, size };
    const nx = sx / sw;
    const ny = sy / sw;
    if (Math.hypot(nx - cx, ny - cy) > size * 0.45) return { x: cx, y: cy, size };
    return { x: nx, y: ny, size };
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

  // Kâğıt eğriliği veya geniş açı lens bozulmasından doğan kaymaları basılı daire kenarlarına hizalayarak giderir.
  // Dolu şıkların hizalamayı kendine çekmemesi için her dairenin kontrast katkısı üst sınırlıdır (clamped).
  const RIM_ANGLES_Q = Array.from({ length: 8 }, (_, i) => (i / 8) * Math.PI * 2);
  const RIM_ANGLES_D = [0, 0.65, 2.49, Math.PI, 3.79, 5.63]; // üst-alt komşu rakamlara çarpmayan açılar

  function evalRimAlignment(gray, w, h, project, bubbles, radius, isDigit, dx, dy) {
    const angles = isDigit ? RIM_ANGLES_D : RIM_ANGLES_Q;
    const rOuter = radius + (isDigit ? 1.15 : 1.3);
    let total = 0;
    for (let i = 0; i < bubbles.length; i++) {
      const bx = bubbles[i].x + dx;
      const by = bubbles[i].y + dy;
      let rimSum = 0, outSum = 0;
      for (let a = 0; a < angles.length; a++) {
        const ca = Math.cos(angles[a]);
        const sa = Math.sin(angles[a]);
        const [rx, ry] = project(bx + ca * radius, by + sa * radius);
        const [ox, oy] = project(bx + ca * rOuter, by + sa * rOuter);
        rimSum += sampleGray(gray, w, h, rx, ry);
        outSum += sampleGray(gray, w, h, ox, oy);
      }
      // Her dairenin katkısını kırp ki tek bir dolu şık 3 boş dairenin kenar hizasını bozmasın
      const diff = (outSum - rimSum) / angles.length;
      total += Math.max(-20, Math.min(42, diff));
    }
    return bubbles.length ? total / bubbles.length : -1e9;
  }

  function refineBlockOffset(gray, w, h, project, bubbles, radius, isDigit) {
    const step = Math.max(1, Math.floor(bubbles.length / 24));
    const subset = [];
    for (let i = 0; i < bubbles.length; i += step) subset.push(bubbles[i]);

    let bestX = 0, bestY = 0;
    let bestScore = evalRimAlignment(gray, w, h, project, subset, radius, isDigit, 0, 0);
    // Geniş kaba tarama (±2.4 mm, 0.6 mm adım — ince çember çizgisini atlamaz)
    for (let dy = -2.4; dy <= 2.41; dy += 0.6) {
      for (let dx = -2.4; dx <= 2.41; dx += 0.6) {
        if (dx === 0 && dy === 0) continue;
        const s = evalRimAlignment(gray, w, h, project, subset, radius, isDigit, dx, dy) - Math.hypot(dx, dy) * 0.25;
        if (s > bestScore) { bestScore = s; bestX = dx; bestY = dy; }
      }
    }
    const cx = bestX, cy = bestY;
    for (let dy = -0.3; dy <= 0.31; dy += 0.3) {
      for (let dx = -0.3; dx <= 0.31; dx += 0.3) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx, ny = cy + dy;
        const s = evalRimAlignment(gray, w, h, project, subset, radius, isDigit, nx, ny) - Math.hypot(nx, ny) * 0.25;
        if (s > bestScore) { bestScore = s; bestX = nx; bestY = ny; }
      }
    }
    return { dx: bestX, dy: bestY };
  }

  // Her soru satırını (4 şık birlikte) kendi basılı dairelerine oturtur; lens/kâğıt bombesini tamamen giderir
  function refineRowOffset(gray, w, h, project, bubbles, radius, baseOff) {
    let bestX = baseOff.dx, bestY = baseOff.dy;
    let bestScore = evalRimAlignment(gray, w, h, project, bubbles, radius, false, bestX, bestY);
    for (let dy = -1.2; dy <= 1.21; dy += 0.4) {
      for (let dx = -1.2; dx <= 1.21; dx += 0.4) {
        if (dx === 0 && dy === 0) continue;
        const nx = baseOff.dx + dx, ny = baseOff.dy + dy;
        const s = evalRimAlignment(gray, w, h, project, bubbles, radius, false, nx, ny) - Math.hypot(dx, dy) * 0.6;
        if (s > bestScore) { bestScore = s; bestX = nx; bestY = ny; }
      }
    }
    const cx = bestX, cy = bestY;
    for (let dy = -0.2; dy <= 0.21; dy += 0.2) {
      for (let dx = -0.2; dx <= 0.21; dx += 0.2) {
        if (dx === 0 && dy === 0) continue;
        const nx = cx + dx, ny = cy + dy;
        const s = evalRimAlignment(gray, w, h, project, bubbles, radius, false, nx, ny) - Math.hypot(nx - baseOff.dx, ny - baseOff.dy) * 0.6;
        if (s > bestScore) { bestScore = s; bestX = nx; bestY = ny; }
      }
    }
    return { dx: bestX, dy: bestY };
  }

  const RING_ANGLES_Q = Array.from({ length: 16 }, (_, i) => (i / 16) * Math.PI * 2);
  const RING_ANGLES_D = [0, 0.52, 0.87, 2.27, 2.62, Math.PI, 3.66, 4.01, 5.41, 5.76];

  function measureBubble(gray, w, h, project, bx, by, radius, globalRef, isDigit) {
    const ringAngles = isDigit ? RING_ANGLES_D : RING_ANGLES_Q;
    const rRing = radius + (isDigit ? 1.15 : 1.3);
    const ringVals = [];
    for (let i = 0; i < ringAngles.length; i++) {
      const ang = ringAngles[i];
      const [px, py] = project(bx + Math.cos(ang) * rRing, by + Math.sin(ang) * rRing);
      if (px >= 0 && py >= 0 && px < w && py < h) ringVals.push(sampleGray(gray, w, h, px, py));
    }
    const ringRef = ringVals.length >= 4 ? percentile(ringVals, 0.75) : globalRef;
    const ref = Math.max(ringRef, globalRef * 0.55, 40);

    const innerR = radius * 0.65;
    const step = radius * 0.22;
    const darkThresh = ref * 0.78;
    let sum = 0, darkCount = 0, n = 0;
    for (let dy = -innerR; dy <= innerR + 0.01; dy += step) {
      for (let dx = -innerR; dx <= innerR + 0.01; dx += step) {
        if (dx * dx + dy * dy > innerR * innerR) continue;
        const [px, py] = project(bx + dx, by + dy);
        if (px < 0 || py < 0 || px >= w || py >= h) continue;
        const v = sampleGray(gray, w, h, px, py);
        sum += v;
        if (v < darkThresh) darkCount++;
        n++;
      }
    }
    if (!n) return 0;
    const meanDark = Math.max(0, 1 - (sum / n) / ref);
    const darkFrac = darkCount / n;
    return 0.65 * meanDark + 0.35 * darkFrac;
  }

  function classifyRow(excess, minMark) {
    let best = 0;
    let second = -1;
    for (let i = 1; i < excess.length; i++) {
      if (excess[i] > excess[best]) { second = best; best = i; }
      else if (second < 0 || excess[i] > excess[second]) { second = i; }
    }
    if (excess[best] < minMark) return -1;
    if (second >= 0 && excess[second] >= minMark && excess[second] >= excess[best] * 0.60) return -2;
    return best;
  }

  function classifyFromScores(qScores, dScores) {
    // 1) Sorular: 80 dairenin en az %70'i boştur; bu kâğıttaki boş daire gürültüsünü buradan öğreniriz.
    const flatQ = qScores.flat().sort((a, b) => a - b);
    const emptyPool = flatQ.slice(0, Math.max(10, Math.floor(flatQ.length * 0.70)));
    const emptyMed = percentile(emptyPool, 0.5);
    const emptyMad = Math.max(0.014, Math.min(0.055, percentile(emptyPool.map((v) => Math.abs(v - emptyMed)), 0.5)));

    const rowExcesses = qScores.map((scores) => {
      const sorted = [...scores].sort((a, b) => a - b);
      const rowBase = Math.min((sorted[0] + sorted[1]) / 2, emptyMed + 0.06);
      return scores.map((v) => Math.max(0, v - rowBase));
    });

    const baseMin = Math.max(0.105, emptyMad * 3.8);
    const peaks = rowExcesses.map((ex) => Math.max(...ex)).filter((v) => v >= baseMin);
    const filledMed = peaks.length >= 3 ? percentile(peaks, 0.5) : 0;
    const minMark = filledMed > 0.25 ? Math.max(baseMin, Math.min(0.175, filledMed * 0.28)) : baseMin;

    const answers = rowExcesses.map((ex) => classifyRow(ex, minMark));

    // 2) Öğrenci numarası: her sütunda 10 rakamdan 9'u boştur; sütun ortancası boş daire tabanıdır.
    const colExcesses = dScores.map((col) => {
      const colBase = percentile(col, 0.5);
      return col.map((v) => Math.max(0, v - colBase));
    });
    const flatD = colExcesses.flat().sort((a, b) => a - b);
    const dEmpty = flatD.slice(0, Math.max(10, Math.floor(flatD.length * 0.80)));
    const dNoise = Math.max(0.015, Math.min(0.055, percentile(dEmpty, 0.85)));
    const dBaseMin = Math.max(0.105, dNoise * 2.6);
    const dPeaks = colExcesses.map((ex) => Math.max(...ex)).filter((v) => v >= dBaseMin);
    const dFilledMed = dPeaks.length >= 2 ? percentile(dPeaks, 0.5) : 0;
    const dMinMark = dFilledMed > 0.25 ? Math.max(dBaseMin, Math.min(0.175, dFilledMed * 0.28)) : dBaseMin;

    const digits = colExcesses.map((ex) => classifyRow(ex, dMinMark));
    const number = digits.every((d) => d >= 0) ? digits.join('') : '';

    return { answers, digits, number };
  }

  function scan(src, opts = {}) {
    const { gray, w, h } = toGray(src, opts.maxSide || MAX_SIDE);
    const ds = Math.max(w, h) > 900 ? 2 : 1;
    const small = downscaleGray(gray, w, h, ds);
    const integral = buildIntegral(small.gray, small.w, small.h);

    let cornersSmall = null;
    let candsSmall = [];
    for (const k of [0.74, 0.84, 0.64]) {
      const dark = adaptiveThreshold(small.gray, integral, small.w, small.h, k);
      candsSmall = findMarkerCandidates(small.gray, dark, small.w, small.h);
      cornersSmall = pickCorners(candsSmall, small.w, small.h);
      if (cornersSmall) break;
    }

    const cands = candsSmall.map((c) => ({ x: c.x * ds, y: c.y * ds, size: c.size * ds }));
    if (!cornersSmall) {
      return {
        ok: false,
        width: w,
        height: h,
        cands,
        error: 'Köşelerdeki 4 siyah kare bulunamadı. Kâğıdın tamamı, dik ve iyi ışıkta görünsün.',
      };
    }

    const corners = cornersSmall.map((c) => refineCorner(gray, w, h, c.x * ds, c.y * ds, c.size * ds));
    const project = solveHomography(LAYOUT.MARKERS, corners.map((c) => [c.x, c.y]));

    // Blok bazlı ince hizalama (kâğıt eğriliği ve lens bozulmasını düzeltir)
    const leftBubbles = LAYOUT.questions.slice(0, 10).flatMap((q) => q.bubbles);
    const rightBubbles = LAYOUT.questions.slice(10).flatMap((q) => q.bubbles);
    const digitBubbles = LAYOUT.digitCols.flat();

    const offLeft = refineBlockOffset(gray, w, h, project, leftBubbles, LAYOUT.Q_RADIUS, false);
    const offRight = refineBlockOffset(gray, w, h, project, rightBubbles, LAYOUT.Q_RADIUS, false);
    const offDigit = refineBlockOffset(gray, w, h, project, digitBubbles, LAYOUT.D_RADIUS, true);

    // Satır bazlı ince hizalama (her soru satırı kendi 4 dairesine kilitlenir)
    const rowOffsets = LAYOUT.questions.map((q, qi) =>
      refineRowOffset(gray, w, h, project, q.bubbles, LAYOUT.Q_RADIUS, qi < 10 ? offLeft : offRight)
    );

    // Kâğıdın genel beyazlık referansı (boş bölgelerden)
    const paperSamples = [];
    for (let gy = 30; gy <= 270; gy += 30) {
      for (let gx = 30; gx <= 180; gx += 30) {
        const [px, py] = project(gx, gy);
        if (px >= 0 && py >= 0 && px < w && py < h) paperSamples.push(sampleGray(gray, w, h, px, py));
      }
    }
    const globalRef = Math.max(60, percentile(paperSamples, 0.85));

    const qScores = LAYOUT.questions.map((q, qi) => {
      const off = rowOffsets[qi];
      return q.bubbles.map((b) => measureBubble(gray, w, h, project, b.x + off.dx, b.y + off.dy, LAYOUT.Q_RADIUS, globalRef, false));
    });

    const dScores = LAYOUT.digitCols.map((col) =>
      col.map((b) => measureBubble(gray, w, h, project, b.x + offDigit.dx, b.y + offDigit.dy, LAYOUT.D_RADIUS, globalRef, true))
    );

    const { answers, digits, number } = classifyFromScores(qScores, dScores);
    const offsets = { left: offLeft, right: offRight, digit: offDigit, rows: rowOffsets };

    return { ok: true, answers, digits, number, qScores, dScores, offsets, project, corners, cands, width: w, height: h };
  }

  return { scan, classifyFromScores };
})();
