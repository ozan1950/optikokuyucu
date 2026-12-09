// Cevap kağıdı yerleşimi (milimetre, A4 = 210x297). Hem baskı hem tarama bu bilgiyi kullanır.
const LAYOUT = (() => {
  const QUESTION_COUNT = 20;
  const CHOICES = ['A', 'B', 'C', 'D'];
  const MARKER_SIZE = 10;
  // Sıra: sol-üst, sağ-üst, sağ-alt, sol-alt (merkez noktaları)
  const MARKERS = [[15, 15], [195, 15], [195, 282], [15, 282]];
  const Q_RADIUS = 3.2;
  const D_RADIUS = 2.8;

  const digitCols = [150, 166].map((x) =>
    Array.from({ length: 10 }, (_, d) => ({ digit: d, x, y: 46 + d * 6.2 }))
  );

  const questions = Array.from({ length: QUESTION_COUNT }, (_, i) => {
    const col = i < 10 ? 0 : 1;
    const row = i % 10;
    const baseX = col === 0 ? 32 : 112;
    const y = 122 + row * 13.5;
    return {
      num: i + 1,
      labelX: baseX,
      y,
      bubbles: CHOICES.map((c, k) => ({ choice: c, x: baseX + 12 + k * 11, y })),
    };
  });

  return { QUESTION_COUNT, CHOICES, MARKERS, MARKER_SIZE, Q_RADIUS, D_RADIUS, digitCols, questions };
})();

function renderSheetSVG(title) {
  const L = LAYOUT;
  const parts = [];
  const text = (x, y, s, size = 4, anchor = 'start', weight = 'normal') =>
    parts.push(
      `<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" font-weight="${weight}" font-family="Arial, sans-serif">${s}</text>`
    );

  L.MARKERS.forEach(([x, y]) =>
    parts.push(
      `<rect x="${x - L.MARKER_SIZE / 2}" y="${y - L.MARKER_SIZE / 2}" width="${L.MARKER_SIZE}" height="${L.MARKER_SIZE}" fill="#000"/>`
    )
  );

  text(105, 27, title || 'CEVAP KAĞIDI', 6, 'middle', 'bold');
  text(25, 44, 'Ad Soyad:', 4);
  parts.push('<line x1="25" y1="48" x2="130" y2="48" stroke="#000" stroke-width="0.3"/>');
  text(25, 60, 'Sınıf:', 4);
  parts.push('<line x1="38" y1="60" x2="70" y2="60" stroke="#000" stroke-width="0.3"/>');
  text(78, 60, 'Tarih:', 4);
  parts.push('<line x1="91" y1="60" x2="130" y2="60" stroke="#000" stroke-width="0.3"/>');

  text(158, 36, 'NUMARA', 4, 'middle', 'bold');
  text(150, 41, 'Onlar', 2.6, 'middle');
  text(166, 41, 'Birler', 2.6, 'middle');
  L.digitCols[0].forEach((b) => text(141, b.y + 1, b.digit, 3, 'middle'));
  L.digitCols.forEach((col) =>
    col.forEach((b) =>
      parts.push(`<circle cx="${b.x}" cy="${b.y}" r="${L.D_RADIUS}" fill="none" stroke="#000" stroke-width="0.35"/>`)
    )
  );

  text(105, 108, 'Her soru için yalnızca bir daireyi tamamen boyayın.', 3.4, 'middle');
  [0, 1].forEach((col) => {
    const first = L.questions[col * 10];
    first.bubbles.forEach((b) => text(b.x, 117, b.choice, 4, 'middle', 'bold'));
  });
  L.questions.forEach((q) => {
    text(q.labelX, q.y + 1.4, `${q.num}.`, 4, 'end');
    q.bubbles.forEach((b) =>
      parts.push(`<circle cx="${b.x}" cy="${b.y}" r="${L.Q_RADIUS}" fill="none" stroke="#000" stroke-width="0.4"/>`)
    );
  });

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 297" width="210mm" height="297mm" style="background:#fff">${parts.join('')}</svg>`;
}
