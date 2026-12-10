// Cevap kağıdı yerleşimi (milimetre, A4 = 210x297). Hem baskı hem tarama bu bilgiyi kullanır.
const LAYOUT = (() => {
  const QUESTION_COUNT = 20;
  const CHOICES = ['A', 'B', 'C', 'D'];
  // Sıra: sol-üst, sağ-üst, sağ-alt, sol-alt (merkez noktaları). Sol-üst kare daha büyüktür; kâğıdın yönü böyle anlaşılır.
  const MARKERS = [[15, 15], [195, 15], [195, 282], [15, 282]];
  const MARKER_SIZES = [16, 12, 12, 12];
  const Q_RADIUS = 3.8;
  const D_RADIUS = 3.3;
  const NUMBER_DIGITS = 6;

  const digitCols = Array.from({ length: NUMBER_DIGITS }, (_, i) =>
    Array.from({ length: 10 }, (_, d) => ({ digit: d, x: 128 + i * 10.5, y: 47 + d * 8 }))
  );

  const questions = Array.from({ length: QUESTION_COUNT }, (_, i) => {
    const col = i < 10 ? 0 : 1;
    const row = i % 10;
    const baseX = col === 0 ? 28 : 112;
    const y = 139 + row * 13;
    return {
      num: i + 1,
      labelX: baseX,
      y,
      bubbles: CHOICES.map((c, k) => ({ choice: c, x: baseX + 12 + k * 12.5, y })),
    };
  });

  return { QUESTION_COUNT, CHOICES, MARKERS, MARKER_SIZES, Q_RADIUS, D_RADIUS, NUMBER_DIGITS, digitCols, questions };
})();

function renderSheetSVG(title) {
  const L = LAYOUT;
  const parts = [];
  const text = (x, y, s, size = 4, anchor = 'start', weight = 'normal') =>
    parts.push(
      `<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" font-weight="${weight}" font-family="Arial, sans-serif">${s}</text>`
    );

  L.MARKERS.forEach(([x, y], i) => {
    const s = L.MARKER_SIZES[i];
    parts.push(`<rect x="${x - s / 2}" y="${y - s / 2}" width="${s}" height="${s}" fill="#000"/>`);
  });

  text(105, 24, title || 'CEVAP KAĞIDI', 6, 'middle', 'bold');
  text(25, 44, 'Ad Soyad:', 4);
  parts.push('<line x1="25" y1="48" x2="112" y2="48" stroke="#000" stroke-width="0.3"/>');
  text(25, 60, 'Sınıf:', 4);
  parts.push('<line x1="38" y1="60" x2="64" y2="60" stroke="#000" stroke-width="0.3"/>');
  text(70, 60, 'Tarih:', 4);
  parts.push('<line x1="83" y1="60" x2="112" y2="60" stroke="#000" stroke-width="0.3"/>');

  const noMid = (L.digitCols[0][0].x + L.digitCols[L.NUMBER_DIGITS - 1][0].x) / 2;
  text(noMid, 30, 'ÖĞRENCİ NUMARASI', 4, 'middle', 'bold');
  L.digitCols.forEach((col) => parts.push(`<rect x="${col[0].x - 4}" y="32" width="8" height="9" fill="none" stroke="#000" stroke-width="0.35"/>`));
  L.digitCols.forEach((col) =>
    col.forEach((b) => {
      parts.push(`<circle cx="${b.x}" cy="${b.y}" r="${L.D_RADIUS}" fill="none" stroke="#000" stroke-width="0.35"/>`);
      parts.push(
        `<text x="${b.x}" y="${b.y + 1.2}" font-size="3.4" text-anchor="middle" fill="#777" font-family="Arial, sans-serif">${b.digit}</text>`
      );
    })
  );

  text(105, 127, 'Her soru için yalnızca bir daireyi tamamen boyayın.', 3.4, 'middle');
  L.questions.forEach((q) => {
    text(q.labelX, q.y + 1.4, `${q.num}.`, 4, 'end');
    q.bubbles.forEach((b) =>
      parts.push(`<circle cx="${b.x}" cy="${b.y}" r="${L.Q_RADIUS}" fill="none" stroke="#000" stroke-width="0.4"/><text x="${b.x}" y="${b.y + 1.25}" font-size="3.6" text-anchor="middle" fill="#777" font-family="Arial, sans-serif">${b.choice}</text>`)
    );
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 297" width="210mm" height="297mm" style="background:#fff">${parts.join('')}</svg>`;
}
