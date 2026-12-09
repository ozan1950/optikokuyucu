(() => {
  const $ = (id) => document.getElementById(id);
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

  const state = {
    key: load('key', Array(LAYOUT.QUESTION_COUNT).fill(-1)),
    quizName: load('quizName', ''),
    results: load('results', []),
    current: null,
  };

  // Sekmeler
  document.querySelectorAll('.tabs button').forEach((btn) =>
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tabs button, .tab').forEach((e) => e.classList.remove('active'));
      btn.classList.add('active');
      $('tab-' + btn.dataset.tab).classList.add('active');
      if (btn.dataset.tab === 'results') renderResults();
      if (btn.dataset.tab === 'scan') updateKeyWarning();
    })
  );

  const keyCount = () => state.key.filter((k) => k >= 0).length;
  function updateKeyWarning() { $('keyWarning').hidden = keyCount() > 0; }

  // Anahtar
  function renderKey() {
    $('quizName').value = state.quizName;
    $('keyGrid').innerHTML = '';
    LAYOUT.questions.forEach((q, i) => {
      const row = document.createElement('div');
      row.className = 'keyrow';
      row.innerHTML = `<b>${q.num}</b>`;
      LAYOUT.CHOICES.forEach((c, k) => {
        const b = document.createElement('button');
        b.textContent = c;
        if (state.key[i] === k) b.classList.add('sel');
        b.onclick = () => {
          state.key[i] = state.key[i] === k ? -1 : k;
          save('key', state.key);
          renderKey();
        };
        row.appendChild(b);
      });
      $('keyGrid').appendChild(row);
    });
  }
  $('quizName').addEventListener('input', (e) => { state.quizName = e.target.value; save('quizName', state.quizName); });

  const pctColor = (p) => (p >= 70 ? '#16a34a' : p >= 50 ? '#f59e0b' : '#e11d48');
  const pctClass = (p) => (p >= 70 ? '' : p >= 50 ? 'mid' : 'low');

  // Puanlama
  function grade(answers) {
    let correct = 0;
    answers.forEach((a, i) => { if (state.key[i] >= 0 && a === state.key[i]) correct++; });
    return { correct, total: keyCount() };
  }

  // Tarama
  $('photoInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    $('scanError').hidden = true;
    $('scanResult').hidden = true;
    const img = new Image();
    img.src = URL.createObjectURL(file);
    try { await img.decode(); } catch { return showError('Fotoğraf açılamadı.'); }
    const res = Scanner.scan(img);
    URL.revokeObjectURL(img.src);
    if (!res.ok) return showError(res.error);
    state.current = { res, img };
    showResult(res, img);
  });

  function showError(msg) { $('scanError').textContent = msg; $('scanError').hidden = false; }

  function showResult(res, img) {
    const { correct, total } = grade(res.answers);
    const pct = total ? Math.round((correct / total) * 100) : 0;
    $('scoreBox').innerHTML = total
      ? `<div class="ring" style="--p:${pct};--c:${pctColor(pct)}"><div><b>${correct}</b><small>/ ${total}</small></div></div><div class="score-label">%${pct} başarı</div>`
      : '<div class="muted">Anahtar girilmedi</div>';
    $('studentNumber').value = res.number;
    $('studentName').value = '';
    drawOverlay(res, img);

    $('detail').innerHTML = res.answers.map((a, i) => {
      const k = state.key[i];
      const given = a === -1 ? 'boş' : a === -2 ? 'çoklu' : LAYOUT.CHOICES[a];
      const cls = k < 0 ? '' : a === k ? 'ok' : 'bad';
      const want = k >= 0 && a !== k ? ` → ${LAYOUT.CHOICES[k]}` : '';
      return `<span class="${cls}">${i + 1}: ${given}${want}</span>`;
    }).join('');
    $('scanResult').hidden = false;
    $('scanResult').scrollIntoView({ behavior: 'smooth' });
  }

  function drawOverlay(res, img) {
    const c = $('overlay');
    c.width = res.width;
    c.height = res.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, res.width, res.height);
    ctx.lineWidth = Math.max(2, res.width / 400);
    const radius = (mm) => Math.abs(res.project(mm, 0)[0] - res.project(0, 0)[0]) || 6;
    LAYOUT.questions.forEach((q, i) => {
      const a = res.answers[i];
      const k = state.key[i];
      q.bubbles.forEach((b, bi) => {
        const [px, py] = res.project(b.x, b.y);
        const r = radius(1) * LAYOUT.Q_RADIUS;
        let color = null;
        if (k >= 0 && bi === k && a !== k) color = '#16a34a'; // doğru cevap
        if (a === bi) color = k < 0 ? '#2563eb' : a === k ? '#16a34a' : '#dc2626';
        if (a === -2) color = '#f59e0b';
        if (!color) return;
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.arc(px, py, r * 1.15, 0, Math.PI * 2);
        ctx.stroke();
      });
    });
  }

  $('saveBtn').addEventListener('click', () => {
    const cur = state.current;
    if (!cur) return;
    const { correct, total } = grade(cur.res.answers);
    state.results.unshift({
      number: $('studentNumber').value.trim(),
      name: $('studentName').value.trim(),
      correct,
      total,
      answers: cur.res.answers,
      quiz: state.quizName,
      time: new Date().toISOString(),
    });
    save('results', state.results);
    $('scanResult').hidden = true;
    state.current = null;
    window.scrollTo(0, 0);
  });

  // Sonuçlar
  function renderResults() {
    const list = state.results;
    const avg = list.length ? list.reduce((s, r) => s + (r.total ? r.correct / r.total : 0), 0) / list.length : 0;
    $('summary').innerHTML = list.length
      ? `<div class="stat"><b>${list.length}</b><span>Okunan kâğıt</span></div><div class="stat"><b>%${Math.round(avg * 100)}</b><span>Sınıf ortalaması</span></div>`
      : '<div class="empty">Henüz kayıtlı kâğıt yok.<br>Tara sekmesinden başla.</div>';
    $('resultList').innerHTML = '';
    list.forEach((r, i) => {
      const div = document.createElement('div');
      div.className = 'result';
      const who = [r.number && `No ${r.number}`, r.name].filter(Boolean).join(' · ') || 'Numarasız';
      const pct = r.total ? Math.round((r.correct / r.total) * 100) : 0;
      div.innerHTML = `<div class="badge ${pctClass(pct)}">${pct}</div><div class="who"><b>${who}</b><small>${r.quiz || 'Quiz'}</small></div><span class="score-text">${r.correct}/${r.total}</span>`;
      const del = document.createElement('button');
      del.className = 'del';
      del.textContent = '✕';
      del.onclick = () => { state.results.splice(i, 1); save('results', state.results); renderResults(); };
      div.appendChild(del);
      $('resultList').appendChild(div);
    });
  }

  $('clearBtn').addEventListener('click', () => {
    if (state.results.length && confirm('Tüm sonuçlar silinsin mi?')) {
      state.results = [];
      save('results', state.results);
      renderResults();
    }
  });

  $('csvBtn').addEventListener('click', () => {
    const esc = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
    const head = ['Quiz', 'Numara', 'Ad', 'Doğru', 'Toplam', ...LAYOUT.questions.map((q) => 'S' + q.num)];
    const lines = [head.map(esc).join(';')];
    state.results.forEach((r) => {
      const ans = r.answers.map((a) => (a === -1 ? '' : a === -2 ? '*' : LAYOUT.CHOICES[a]));
      lines.push([r.quiz, r.number, r.name, r.correct, r.total, ...ans].map(esc).join(';'));
    });
    const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'sonuclar.csv';
    a.click();
  });

  // Kâğıt
  const sheetSvg = () => renderSheetSVG('CEVAP KAĞIDI');
  $('sheetPreview').innerHTML = sheetSvg();
  $('printBtn').addEventListener('click', () => {
    $('printArea').innerHTML = sheetSvg();
    window.print();
  });

  renderKey();
  updateKeyWarning();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
