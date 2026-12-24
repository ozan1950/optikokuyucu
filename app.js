(() => {
  const $ = (id) => document.getElementById(id);
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const DIGITS = LAYOUT.NUMBER_DIGITS;

  const newId = () => 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  let exams = load('exams', null);
  if (!exams) {
    // Eski tek anahtarlı sürümden taşı
    exams = [{ id: newId(), name: load('quizName', '') || 'Sınav 1', key: load('key', Array(LAYOUT.QUESTION_COUNT).fill(-1)) }];
    save('exams', exams);
  }
  let activeId = load('activeExam', exams[0].id);
  if (!exams.some((e) => e.id === activeId)) activeId = exams[0].id;
  const activeExam = () => exams.find((e) => e.id === activeId);
  const saveExams = () => { save('exams', exams); save('activeExam', activeId); };

  const state = {
    get key() { return activeExam().key; },
    get quizName() { return activeExam().name; },
    results: load('results', []),
    students: load('students', []),
    current: null,
  };

  const pctColor = (p) => (p >= 70 ? '#16a34a' : p >= 50 ? '#f59e0b' : '#e11d48');
  const pctClass = (p) => (p >= 70 ? '' : p >= 50 ? 'mid' : 'low');
  const keyCount = () => state.key.filter((k) => k >= 0).length;
  const studentOf = (number) => state.students.find((s) => s.number === number);
  const findDup = (number) => state.results.findIndex((r) => r.number === number && r.quiz === state.quizName);

  const SUBTITLES = {
    scan: 'Kâğıdı göster, puanı anında gör',
    key: 'Doğru cevapları işaretle',
    results: 'Sınıfın başarısını incele',
    students: 'Öğrenci listeni Excel ile yükle',
    sheet: 'Cevap kâğıdını yazdır',
  };

  // Sekmeler
  document.querySelectorAll('.tabs button').forEach((btn) =>
    btn.addEventListener('click', () => {
      stopLive();
      document.querySelectorAll('.tabs button, .tab').forEach((e) => e.classList.remove('active'));
      btn.classList.add('active');
      $('tab-' + btn.dataset.tab).classList.add('active');
      $('subtitle').textContent = SUBTITLES[btn.dataset.tab];
      if (btn.dataset.tab === 'results') renderResults();
      if (btn.dataset.tab === 'students') renderStudents();
      if (btn.dataset.tab === 'scan') updateKeyWarning();
      window.scrollTo({ top: 0 });
    })
  );

  function updateKeyWarning() {
    $('keyWarning').hidden = keyCount() > 0;
    const chip = (ok, text) => `<span class="chip${ok ? '' : ' off'}">${esc(text)}</span>`;
    $('setupChips').innerHTML =
      chip(keyCount() > 0, keyCount() ? `Anahtar: ${keyCount()} soru` : 'Anahtar girilmedi') +
      chip(state.students.length > 0, state.students.length ? `${state.students.length} öğrenci` : 'Öğrenci listesi yok') +
      chip(!!state.quizName, state.quizName || 'Quiz adı yok');
  }

  function renderExamSelects() {
    const opts = exams.map((e) => `<option value="${e.id}"${e.id === activeId ? ' selected' : ''}>${esc(e.name || 'Adsız sınav')}</option>`).join('');
    $('keyExam').innerHTML = opts;
    $('delExamBtn').disabled = exams.length < 2;
  }
  function setActive(id) {
    activeId = id;
    saveExams();
    renderExamSelects();
    renderKey();
    updateKeyWarning();
  }
  $('keyExam').addEventListener('change', (e) => setActive(e.target.value));

  function pickExam() {
    $('examChoices').innerHTML = exams.map((e) => {
      const n = e.key.filter((k) => k >= 0).length;
      const done = state.results.filter((r) => r.quiz === e.name).length;
      return `<button class="examopt${e.id === activeId ? ' sel' : ''}" data-id="${e.id}"${n ? '' : ' disabled'}><b>${esc(e.name || 'Adsız sınav')}</b><small>${n ? `${n} soruluk anahtar` : 'Anahtar girilmemiş'}${done ? ` · ${done} kâğıt okundu` : ''}</small></button>`;
    }).join('');
    $('examChoices').querySelectorAll('.examopt').forEach((b) => {
      b.onclick = () => { $('examModal').hidden = true; setActive(b.dataset.id); startLive(); };
    });
    $('examModal').hidden = false;
  }
  $('examCancel').addEventListener('click', () => { $('examModal').hidden = true; });
  $('newExamBtn').addEventListener('click', () => {
    const copy = exams.length && confirm('Mevcut sınavın cevap anahtarı kopyalansın mı?\n(Tamam: kopyala, İptal: boş başla)');
    const ex = { id: newId(), name: `Sınav ${exams.length + 1}`, key: copy ? [...activeExam().key] : Array(LAYOUT.QUESTION_COUNT).fill(-1) };
    exams.push(ex);
    setActive(ex.id);
    $('quizName').focus();
    $('quizName').select();
  });
  $('delExamBtn').addEventListener('click', () => {
    if (exams.length < 2 || !confirm(`"${state.quizName}" sınavının cevap anahtarı silinsin mi? (Kayıtlı sonuçlar silinmez)`)) return;
    exams = exams.filter((e) => e.id !== activeId);
    setActive(exams[0].id);
  });

  // Anahtar
  function renderKey() {
    $('quizName').value = activeExam().name;
    $('keyBar').style.width = (keyCount() / LAYOUT.QUESTION_COUNT) * 100 + '%';
    $('keyProgress').textContent = `${keyCount()} / ${LAYOUT.QUESTION_COUNT} soru girildi. Doğru şıkka dokun, tekrar dokunursan seçim kalkar.`;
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
          saveExams();
          renderKey();
        };
        row.appendChild(b);
      });
      $('keyGrid').appendChild(row);
    });
  }
  $('quizName').addEventListener('input', (e) => {
    activeExam().name = e.target.value;
    saveExams();
    renderExamSelects();
    updateKeyWarning();
  });

  // Puanlama ve kayıt
  function grade(answers, key = state.key) {
    let correct = 0;
    let total = 0;
    answers.forEach((a, i) => {
      if (key[i] < 0) return;
      total++;
      if (a === key[i]) correct++;
    });
    return { correct, total };
  }

  const keyForQuiz = (name) => (exams.find((e) => e.name === name) || activeExam()).key;
  const choiceText = (a) => (a === -1 ? 'boş' : a === -2 ? 'çoklu' : LAYOUT.CHOICES[a]);

  // Cevap kontrol / düzeltme penceresi. onSave(answers) kaydederken, onSkip vazgeçerken çağrılır.
  function openReview({ title, text, answers, key, saveLabel, skipLabel, onSave, onSkip }) {
    const ans = [...answers];
    const box = $('reviewBox');
    const wasLive = live.running;
    if (wasLive) live.paused = true;
    const close = () => {
      $('reviewModal').hidden = true;
      document.body.classList.remove('modal-open');
      if (wasLive) { live.paused = false; live.candSig = null; live.candCount = 0; }
    };
    const render = () => {
      const g = grade(ans, key);
      const issues = ans.map((a, i) => (a < 0 ? i + 1 : 0)).filter(Boolean);
      const rows = ans.map((a, i) => {
        const btns = LAYOUT.CHOICES.map((c, k) => `<button data-q="${i}" data-v="${k}" class="${a === k ? 'sel' : ''}${key[i] === k ? ' kk' : ''}">${c}</button>`).join('');
        const bad = a < 0 ? ' warnrow' : '';
        return `<div class="keyrow${bad}"><b>${i + 1}</b>${btns}<button data-q="${i}" data-v="-1" class="blank${a < 0 ? ' sel' : ''}">${a === -2 ? '⚠' : '∅'}</button></div>`;
      }).join('');
      box.innerHTML = `<h3>${esc(title)}</h3><p class="muted small">${esc(text)}</p>
        <div class="rv-score"><b>${g.correct}/${g.total}</b><span>${issues.length ? `Boş/çoklu: ${issues.join(', ')}` : 'Boş soru yok'}</span></div>
        <p class="muted small">Yeşil çerçeve doğru cevabı gösterir. Yanlış okunan şıkka dokunarak düzeltebilirsin.</p>
        <div class="rv-grid">${rows}</div>
        <div class="row rv-actions"><button class="primary" id="rvSave">${esc(saveLabel)}</button>${skipLabel ? `<button id="rvSkip">${esc(skipLabel)}</button>` : ''}</div>`;
      box.querySelectorAll('.rv-grid button').forEach((b) => {
        b.onclick = () => {
          const q = +b.dataset.q;
          ans[q] = +b.dataset.v;
          const top = box.scrollTop;
          render();
          box.scrollTop = top;
        };
      });
      $('rvSave').onclick = () => { close(); onSave(ans); };
      if (skipLabel) $('rvSkip').onclick = () => { close(); onSkip?.(); };
    };
    render();
    $('reviewModal').hidden = false;
    document.body.classList.add('modal-open');
    box.scrollTop = 0;
  }

  function addResult(answers, number) {
    const { correct, total } = grade(answers);
    const st = studentOf(number);
    const entry = {
      number,
      name: st ? st.name : '',
      cls: st ? st.cls : '',
      correct,
      total,
      answers,
      quiz: state.quizName,
      time: new Date().toISOString(),
    };
    const dup = findDup(number);
    if (dup >= 0) state.results.splice(dup, 1);
    state.results.unshift(entry);
    save('results', state.results);
    return entry;
  }

  function drawMarks(ctx, res) {
    ctx.lineWidth = Math.max(2, res.width / 380);
    const pxPerMm = Math.hypot(
      res.project(1, 0)[0] - res.project(0, 0)[0],
      res.project(1, 0)[1] - res.project(0, 0)[1]
    ) || 6;
    const offL = res.offsets?.left || { dx: 0, dy: 0 };
    const offR = res.offsets?.right || { dx: 0, dy: 0 };
    const offD = res.offsets?.digit || { dx: 0, dy: 0 };

    LAYOUT.questions.forEach((q, i) => {
      const a = res.answers[i];
      const k = state.key[i];
      const off = res.offsets?.rows?.[i] || (i < 10 ? offL : offR);
      q.bubbles.forEach((b, bi) => {
        let color = null;
        if (k >= 0 && bi === k && a !== k) color = '#16a34a';
        if (a === bi) color = k < 0 ? '#2563eb' : a === k ? '#16a34a' : '#dc2626';
        if (a === -2) color = '#f59e0b';
        if (!color) return;
        const [px, py] = res.project(b.x + off.dx, b.y + off.dy);
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.arc(px, py, pxPerMm * LAYOUT.Q_RADIUS * 1.15, 0, Math.PI * 2);
        ctx.stroke();
      });
    });

    if (res.digits) {
      LAYOUT.digitCols.forEach((col, ci) => {
        const d = res.digits[ci];
        if (d < 0) return;
        const b = col[d];
        const [px, py] = res.project(b.x + offD.dx, b.y + offD.dy);
        ctx.strokeStyle = '#3b82f6';
        ctx.beginPath();
        ctx.arc(px, py, pxPerMm * LAYOUT.D_RADIUS * 1.15, 0, Math.PI * 2);
        ctx.stroke();
      });
    }
  }

  function drawQuad(ctx, res, color) {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(3, res.width / 300);
    ctx.beginPath();
    res.corners.forEach((c, i) => (i ? ctx.lineTo(c.x, c.y) : ctx.moveTo(c.x, c.y)));
    ctx.closePath();
    ctx.stroke();
  }

  // Fotoğraftan okuma (yedek yöntem)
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

  function showError(msg) {
    const el = $('scanError');
    el.textContent = msg;
    el.hidden = false;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (navigator.vibrate) navigator.vibrate(80);
  }

  function showResult(res, img) {
    const { correct, total } = grade(res.answers);
    const pct = total ? Math.round((correct / total) * 100) : 0;
    $('scoreBox').innerHTML = total
      ? `<div class="ring" style="--p:${pct};--c:${pctColor(pct)}"><div><b>${correct}</b><small>/ ${total}</small></div></div><div class="score-label">%${pct} başarı</div>`
      : '<div class="muted">Anahtar girilmedi</div>';
    $('studentNumber').value = res.number;
    updateStudentLabel();
    const c = $('overlay');
    c.width = res.width;
    c.height = res.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0, res.width, res.height);
    drawQuad(ctx, res, '#16a34a');
    drawMarks(ctx, res);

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

  function updateStudentLabel() {
    const n = $('studentNumber').value.trim();
    const st = studentOf(n);
    $('studentLabel').textContent = st ? `${st.name} · ${st.cls}` : n.length === DIGITS ? 'Listede yok' : '';
  }
  $('studentNumber').addEventListener('input', updateStudentLabel);

  $('saveBtn').addEventListener('click', () => {
    const cur = state.current;
    if (!cur) return;
    const number = $('studentNumber').value.trim();
    if (!/^\d+$/.test(number) || number.length !== DIGITS) return alert(`Öğrenci numarası ${DIGITS} haneli olmalı.`);
    if (findDup(number) >= 0 && !confirm('Bu numara daha önce okundu. Üzerine yazılsın mı?')) return;
    addResult(cur.res.answers, number);
    $('scanResult').hidden = true;
    state.current = null;
    window.scrollTo(0, 0);
  });

  // Canlı kamera
  const live = { stream: null, running: false, paused: false, candSig: null, candCount: 0, doneSig: null, doneNumber: null, lost: 0, foundFrames: 0, session: 0, audio: null, wake: null, hist: [], torch: false };
  const STABLE_FRAMES = 3;

  function beep(ok) {
    try {
      live.audio = live.audio || new (window.AudioContext || window.webkitAudioContext)();
      const o = live.audio.createOscillator();
      const g = live.audio.createGain();
      o.frequency.value = ok ? 880 : 300;
      g.gain.value = 0.15;
      o.connect(g).connect(live.audio.destination);
      o.start();
      o.stop(live.audio.currentTime + (ok ? 0.12 : 0.3));
    } catch { /* ses desteklenmiyor */ }
    if (navigator.vibrate) navigator.vibrate(ok ? 60 : [120, 60, 120]);
  }

  async function startLive() {
    $('scanError').hidden = true;
    if (!keyCount()) { updateKeyWarning(); return showError('Önce Anahtar sekmesinden cevap anahtarını gir.'); }
    if (!navigator.mediaDevices?.getUserMedia) return showError('Kamera kullanılamıyor. Sayfayı https:// adresinden aç (ör. ozan1950.github.io/optikokuyucu) ve ana ekrana eklenmiş uygulama yerine tarayıcıda dene.');
    try {
      try {
        live.stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
      } catch (e) {
        if (e.name === 'NotAllowedError' || e.name === 'SecurityError') throw e;
        live.stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      const video = $('liveVideo');
      video.srcObject = live.stream;
      await video.play();
      const track = live.stream.getVideoTracks()[0];
      const caps = track?.getCapabilities?.() || {};
      const adv = {};
      if (caps.focusMode?.includes('continuous')) adv.focusMode = 'continuous';
      if (caps.exposureMode?.includes('continuous')) adv.exposureMode = 'continuous';
      if (Object.keys(adv).length) track.applyConstraints({ advanced: [adv] }).catch(() => {});
      $('torchBtn').hidden = !caps.torch;
      $('torchBtn').textContent = '🔦 Flaş';
    } catch (e) {
      live.stream?.getTracks().forEach((t) => t.stop());
      live.stream = null;
      const msg = {
        NotAllowedError: 'Kamera izni reddedildi. Tarayıcı adres çubuğundaki kilit/ayarlar simgesinden kamerayı "İzin ver" yapıp sayfayı yenile.',
        NotFoundError: 'Bu cihazda kamera bulunamadı.',
        NotReadableError: 'Kamera başka bir uygulama tarafından kullanılıyor. Diğer uygulamaları kapatıp tekrar dene.',
      }[e.name] || `Kamera açılamadı (${e.name || 'hata'}).`;
      return showError(msg);
    }
    const video = $('liveVideo');
    live.running = true;
    live.paused = false;
    Object.assign(live, { candSig: null, candCount: 0, doneSig: null, doneNumber: null, lost: 0, foundFrames: 0, scanned: 0, hist: [], torch: false });
    live.session++;
    $('livePanel').hidden = false;
    $('scanHome').hidden = true;
    $('scanResult').hidden = true;
    setStatus('Kâğıdı kameraya göster', '');
    updateLiveCount();
    beep(true);
    try { live.wake = await navigator.wakeLock?.request('screen'); } catch { /* isteğe bağlı */ }
    tick(live.session);
  }

  function stopLive() {
    if (!live.running) return;
    live.running = false;
    live.session++;
    live.stream?.getTracks().forEach((t) => t.stop());
    live.stream = null;
    live.wake?.release?.().catch(() => {});
    $('liveVideo').srcObject = null;
    $('livePanel').hidden = true;
    $('scanHome').hidden = false;
    closeAlert();
  }

  function setStatus(text, tone) {
    const el = $('liveStatus');
    el.textContent = text;
    el.className = 'live-status ' + tone;
  }

  function updateLiveCount() { $('liveCount').textContent = live.scanned || 0; }

  function tick(session) {
    if (!live.running || session !== live.session) return;
    const t0 = performance.now();
    const video = $('liveVideo');
    if (!live.paused && video.videoWidth) handleFrame(Scanner.scan(video, { maxSide: 1280 }));
    setTimeout(() => tick(session), Math.max(60, 200 - (performance.now() - t0)));
  }

  function handleFrame(res) {
    const overlay = $('liveOverlay');
    overlay.width = res.width;
    overlay.height = res.height;
    const ctx = overlay.getContext('2d');
    if (!res.ok) {
      live.candSig = null;
      live.candCount = 0;
      $('liveBox').className = 'livebox searching';
      live.lost++;
      if (live.lost >= 3) { live.hist = []; live.foundFrames = 0; }
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = Math.max(2, res.width / 300);
      (res.cands || []).forEach((c) => ctx.strokeRect(c.x - c.size / 2, c.y - c.size / 2, c.size, c.size));
      if (live.lost >= 8) {
        live.doneSig = null;
        live.doneNumber = null;
      }
      if (live.lost >= 3) {
        const n = (res.cands || []).length;
        setStatus(n ? `Köşe kareleri tam görünmüyor (${Math.min(n, 4)}/4). Kâğıdın dört köşesi çerçevede, ışık yeterli olsun.` : 'Kâğıdı kameraya göster; dört köşedeki siyah kareler görünsün.', '');
      }
      return;
    }
    live.lost = 0;
    live.foundFrames++;
    $('liveBox').className = 'livebox found';
    live.hist.push(res);
    if (live.hist.length > 6) live.hist.shift();
    const recent = live.hist.slice(-STABLE_FRAMES);
    const c = consensus(recent);
    const sig = c.answers.join(',') + '|' + c.number;
    live.candCount = recent.length >= STABLE_FRAMES && c.agree >= STABLE_FRAMES - 1 ? STABLE_FRAMES : 0;
    live.candSig = sig;

    const done = sig === live.doneSig || (c.number && c.number === live.doneNumber);
    drawQuad(ctx, res, done ? '#16a34a' : '#f59e0b');
    drawMarks(ctx, { ...res, answers: c.answers, digits: c.digits });

    if (done) return setStatus('✓ Okundu — sıradaki kâğıdı göster', 'ok');
    if (live.candCount < STABLE_FRAMES) return setStatus(live.foundFrames > 12 ? 'Net okunamıyor. Kamerayı sabit tut, ışığı artır ya da "Şimdi oku"ya bas.' : 'Okunuyor… sabit tut', '');
    accept({ ...res, answers: c.answers, digits: c.digits, number: c.number }, sig);
  }

  // Son karelerdeki ham koyuluk puanlarının ortalamasını alarak kamera gürültüsünü temizler ve kararlı sonuç çıkarır
  function consensus(frames) {
    const n = frames.length;
    const avgQ = LAYOUT.questions.map((q, qi) =>
      q.bubbles.map((_, bi) => frames.reduce((s, f) => s + f.qScores[qi][bi], 0) / n)
    );
    const avgD = LAYOUT.digitCols.map((col, ci) =>
      col.map((_, di) => frames.reduce((s, f) => s + f.dScores[ci][di], 0) / n)
    );
    const { answers, digits, number } = Scanner.classifyFromScores(avgQ, avgD);
    const agree = frames.filter((f) => f.answers.filter((a, i) => a !== answers[i]).length <= 1 && (!f.number || !number || f.number === number)).length;
    return { answers, digits, number, agree };
  }

  $('snapBtn').addEventListener('click', () => {
    if (!live.running || live.paused) return;
    if (!live.hist.length) return setStatus('Kâğıt görünmüyor; dört köşe çerçevede olsun.', '');
    const c = consensus(live.hist.slice(-5));
    accept({ ...live.hist[live.hist.length - 1], answers: c.answers, number: c.number }, c.answers.join(',') + '|' + c.number);
  });

  $('torchBtn').addEventListener('click', async () => {
    const track = live.stream?.getVideoTracks()[0];
    if (!track) return;
    live.torch = !live.torch;
    try { await track.applyConstraints({ advanced: [{ torch: live.torch }] }); } catch { live.torch = !live.torch; }
    $('torchBtn').textContent = live.torch ? '🔦 Flaşı kapat' : '🔦 Flaş';
  });

  function accept(res, sig) {
    live.doneSig = sig;
    const hasBlank = res.answers.some((a) => a < 0);
    if (hasBlank) {
      beep(false);
      const blanks = res.answers.filter((a) => a === -1).length;
      const multi = res.answers.filter((a) => a === -2).length;
      return openReview({
        title: 'Boş veya çoklu işaretli soru var',
        text: `${blanks ? blanks + ' soru boş' : ''}${blanks && multi ? ', ' : ''}${multi ? multi + ' soruda birden fazla şık işaretli' : ''}. Kontrol et, gerekirse düzelt.`,
        answers: res.answers,
        key: state.key,
        saveLabel: 'Kaydet',
        skipLabel: 'Atla',
        onSave: (answers) => { res.answers = answers; proceed(res); },
      });
    }
    proceed(res);
  }

  function proceed(res) {
    const g = grade(res.answers);
    const score = `${g.correct}/${g.total}`;
    if (!res.number) {
      beep(false);
      return openAlert({
        title: 'Öğrenci numarası okunamadı',
        text: `Puan: ${score}. Numara eksik veya bir sütunda birden fazla daire boyanmış. Numarayı yazıp kaydedebilirsin.`,
        input: true,
        actions: [
          { label: 'Kaydet', primary: true, needsNumber: true, fn: (num) => finalize(res, num, g, true) },
          { label: 'Atla', fn: () => {} },
        ],
      });
    }
    finalize(res, res.number, g, false);
  }

  function finalize(res, number, g, manual) {
    const dup = findDup(number);
    if (dup >= 0 && !(live.doneNumber === number)) {
      const prev = state.results[dup];
      beep(false);
      return openAlert({
        title: 'Bu numara zaten okundu',
        text: `No ${number}${prev.name ? ' · ' + prev.name : ''} — önceki puan ${prev.correct}/${prev.total}, yeni puan ${g.correct}/${g.total}.`,
        actions: [
          { label: 'Üzerine yaz', primary: true, fn: () => commit(res, number, g) },
          { label: 'Atla', fn: () => {} },
        ],
      });
    }
    if (state.students.length && !studentOf(number)) {
      beep(false);
      return openAlert({
        title: 'Numara listede yok',
        text: `No ${number} öğrenci listesinde bulunamadı (puan ${g.correct}/${g.total}). Numara yanlış boyanmış olabilir.`,
        actions: [
          { label: 'Yine de kaydet', primary: true, fn: () => commit(res, number, g) },
          { label: 'Atla', fn: () => {} },
        ],
      });
    }
    commit(res, number, g);
  }

  function commit(res, number, g) {
    const entry = addResult(res.answers, number);
    live.doneNumber = number;
    live.scanned = (live.scanned || 0) + 1;
    updateLiveCount();
    beep(true);
    const pct = g.total ? Math.round((g.correct / g.total) * 100) : 0;
    const toast = $('liveToast');
    toast.innerHTML = `<b>${g.correct}/${g.total}</b><span>${esc(entry.name || 'No ' + number)}</span><small>${entry.cls ? esc(entry.cls) + ' · ' : ''}%${pct}</small>`;
    toast.style.setProperty('--c', pctColor(pct));
    toast.hidden = false;
    clearTimeout(live.toastTimer);
    live.toastTimer = setTimeout(() => { toast.hidden = true; }, 2500);
    setStatus('✓ Kaydedildi — sıradaki kâğıdı göster', 'ok');
    if (pct >= 90) confetti();
  }

  function confetti() {
    const box = $('confetti');
    const colors = ['#fbbf24', '#f472b6', '#a78bfa', '#34d399', '#60a5fa'];
    box.innerHTML = Array.from({ length: 34 }, () =>
      `<i style="left:${Math.random() * 100}%;background:${colors[Math.floor(Math.random() * colors.length)]};animation-delay:${(Math.random() * 0.5).toFixed(2)}s"></i>`
    ).join('');
    setTimeout(() => { box.innerHTML = ''; }, 2600);
  }

  function openAlert({ title, text, input, actions }) {
    live.paused = true;
    const box = $('liveAlert');
    box.innerHTML = `<b>${esc(title)}</b><p>${esc(text)}</p>`;
    let field = null;
    if (input) {
      field = document.createElement('input');
      field.inputMode = 'numeric';
      field.maxLength = DIGITS;
      field.placeholder = `${DIGITS} haneli numara`;
      box.appendChild(field);
    }
    const row = document.createElement('div');
    row.className = 'row';
    actions.forEach((a) => {
      const btn = document.createElement('button');
      btn.textContent = a.label;
      if (a.primary) btn.className = 'primary';
      btn.onclick = () => {
        let num;
        if (a.needsNumber) {
          num = field.value.trim();
          if (!/^\d+$/.test(num) || num.length !== DIGITS) { field.focus(); return field.classList.add('invalid'); }
        }
        closeAlert();
        a.fn(num);
      };
      row.appendChild(btn);
    });
    box.appendChild(row);
    box.hidden = false;
    setStatus('Uyarı — bir seçim yap', 'warn');
  }

  function closeAlert() {
    $('liveAlert').hidden = true;
    live.paused = false;
    live.candSig = null;
    live.candCount = 0;
  }

  $('startLiveBtn').addEventListener('click', pickExam);
  $('stopLiveBtn').addEventListener('click', stopLive);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stopLive(); });

  // Sonuçlar
  const NOCLASS = 'Sınıfsız';
  const filt = { quiz: '', cls: '' };
  const byTr = (a, b) => String(a).localeCompare(String(b), 'tr', { numeric: true });

  function infoOf(r) {
    const st = studentOf(r.number);
    const key = keyForQuiz(r.quiz);
    let wrong = 0;
    let blank = 0;
    r.answers.forEach((a, i) => {
      if (key[i] < 0) return;
      if (a < 0) blank++;
      else if (a !== key[i]) wrong++;
    });
    return {
      name: r.name || (st && st.name) || '',
      cls: r.cls || (st && st.cls) || '',
      pct: r.total ? Math.round((r.correct / r.total) * 100) : 0,
      wrong,
      blank,
    };
  }

  const filteredResults = () =>
    state.results.filter((r) => (!filt.quiz || r.quiz === filt.quiz) && (!filt.cls || (infoOf(r).cls || NOCLASS) === filt.cls));

  function groupResults(list) {
    const m = new Map();
    list.forEach((r) => {
      const cls = infoOf(r).cls || NOCLASS;
      const quiz = r.quiz || 'Sınav';
      const k = cls + '\u0000' + quiz;
      if (!m.has(k)) m.set(k, { cls, quiz, items: [] });
      m.get(k).items.push(r);
    });
    return [...m.values()].sort((a, b) => byTr(a.cls, b.cls) || byTr(a.quiz, b.quiz));
  }

  // Soru bazında yanlış oranı (yalnızca anahtarı olan sorular), en zordan kolaya
  function questionStats(list) {
    return LAYOUT.questions
      .map((q, i) => {
        const rel = list.filter((r) => keyForQuiz(r.quiz)[i] >= 0);
        if (!rel.length) return null;
        const wrong = rel.filter((r) => r.answers[i] !== keyForQuiz(r.quiz)[i]).length;
        return { num: q.num, rate: wrong / rel.length };
      })
      .filter((x) => x && x.rate > 0)
      .sort((a, b) => b.rate - a.rate);
  }

  function renderInsights(list, pcts) {
    if (!list.length) { $('insights').innerHTML = ''; return; }
    const labels = ['0-39', '40-59', '60-79', '80-89', '90-100'];
    const bins = [0, 0, 0, 0, 0];
    pcts.forEach((p) => { bins[p < 40 ? 0 : p < 60 ? 1 : p < 80 ? 2 : p < 90 ? 3 : 4]++; });
    const maxBin = Math.max(...bins) || 1;
    const hist = bins.map((n, i) => `<div>${n}<i style="height:${(n / maxBin) * 80}%"></i>${labels[i]}</div>`).join('');
    const wrongRates = questionStats(list).slice(0, 5);
    const hard = wrongRates.length
      ? wrongRates.map((q) => `<div class="bar"><span>S${q.num}</span><div class="track"><i style="width:${q.rate * 100}%"></i></div><span>%${Math.round(q.rate * 100)}</span></div>`).join('')
      : '<p class="muted small">Henüz yanlış yapılan soru yok.</p>';

    $('insights').innerHTML =
      `<div class="card insight"><h3>Not dağılımı</h3><div class="hist">${hist}</div></div>` +
      `<div class="card insight"><h3>En çok yanlış yapılan sorular</h3>${hard}</div>`;
  }

  function renderFilters() {
    const quizzes = [...new Set(state.results.map((r) => r.quiz || 'Sınav'))].sort(byTr);
    const classes = [...new Set(state.results.map((r) => infoOf(r).cls || NOCLASS))].sort(byTr);
    if (filt.quiz && !quizzes.includes(filt.quiz)) filt.quiz = '';
    if (filt.cls && !classes.includes(filt.cls)) filt.cls = '';
    const count = (fn) => state.results.filter(fn).length;
    $('fQuiz').innerHTML = `<option value="">Tüm sınavlar</option>` + quizzes.map((q) => `<option value="${esc(q)}"${q === filt.quiz ? ' selected' : ''}>${esc(q)} (${count((r) => (r.quiz || 'Sınav') === q)})</option>`).join('');
    $('fClass').innerHTML = `<option value="">Tüm sınıflar</option>` + classes.map((c) => `<option value="${esc(c)}"${c === filt.cls ? ' selected' : ''}>${esc(c)} (${count((r) => (infoOf(r).cls || NOCLASS) === c)})</option>`).join('');
    $('resultFilters').hidden = !state.results.length;
  }
  $('fQuiz').addEventListener('change', (e) => { filt.quiz = e.target.value; renderResults(); });
  $('fClass').addEventListener('change', (e) => { filt.cls = e.target.value; renderResults(); });

  function renderResults() {
    renderFilters();
    const list = filteredResults();
    const pcts = list.map((r) => infoOf(r).pct);
    const avg = pcts.length ? pcts.reduce((a, b) => a + b, 0) / pcts.length : 0;
    $('summary').innerHTML = list.length
      ? `<div class="stat"><b>${list.length}</b><span>Okunan kâğıt</span></div><div class="stat"><b>%${Math.round(avg)}</b><span>Ortalama</span></div><div class="stat"><b>%${Math.max(...pcts)}</b><span>En yüksek</span></div>`
      : `<div class="empty">${state.results.length ? 'Bu filtreye uyan kâğıt yok.' : 'Henüz kayıtlı kâğıt yok.<br>Tara sekmesinden başla.'}</div>`;
    $('exportBar').hidden = !state.results.length;
    renderInsights(list, pcts);
    $('resultList').innerHTML = '';
    list.forEach((r) => {
      const div = document.createElement('div');
      div.className = 'result';
      const { name, cls, pct } = infoOf(r);
      div.innerHTML = `<div class="badge ${pctClass(pct)}">${pct}</div><div class="who"><b>${esc(name || 'Adsız öğrenci')}</b><small>No ${esc(r.number || '—')}${cls ? ' · ' + esc(cls) : ''} · ${esc(r.quiz || 'Quiz')}</small></div><span class="score-text">${r.correct}/${r.total}</span>`;
      div.classList.add('tappable');
      div.onclick = () => {
        const key = keyForQuiz(r.quiz);
        openReview({
          title: name || `No ${r.number}`,
          text: `${r.quiz || 'Sınav'} · cevapları kontrol et veya düzelt.`,
          answers: r.answers,
          key,
          saveLabel: 'Kaydet',
          skipLabel: 'Kapat',
          onSave: (answers) => {
            Object.assign(r, { answers }, grade(answers, key));
            save('results', state.results);
            renderResults();
          },
        });
      };
      const del = document.createElement('button');
      del.className = 'del';
      del.textContent = '✕';
      del.onclick = (ev) => { ev.stopPropagation(); state.results.splice(state.results.indexOf(r), 1); save('results', state.results); renderResults(); };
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

  function downloadWorkbook(wb, name) {
    const data = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  const safeSheetName = (name, used) => {
    let base = name.replace(/[\[\]:*?/\\]/g, '-').slice(0, 28) || 'Sayfa';
    let n = base;
    let i = 2;
    while (used.has(n.toLowerCase())) n = `${base.slice(0, 26)} ${i++}`;
    used.add(n.toLowerCase());
    return n;
  };

  const stats = (items) => {
    const pcts = items.map((r) => infoOf(r).pct);
    return {
      n: pcts.length,
      avg: pcts.length ? Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length) : 0,
      max: pcts.length ? Math.max(...pcts) : 0,
      min: pcts.length ? Math.min(...pcts) : 0,
      pass: pcts.filter((p) => p >= 50).length,
    };
  };

  const sortByScore = (items) =>
    items.map((r) => ({ r, ...infoOf(r) })).sort((a, b) => b.pct - a.pct || byTr(a.name, b.name));

  const markRow = (r) => {
    const key = keyForQuiz(r.quiz);
    return r.answers.map((a, i) => (a >= 0 && a === key[i] ? '✓' : a === -1 ? '–' : a === -2 ? '*' : LAYOUT.CHOICES[a]));
  };

  $('csvBtn').addEventListener('click', () => {
    const list = filteredResults();
    if (!list.length) return alert('İndirilecek sonuç yok.');
    const groups = groupResults(list);
    const used = new Set(['özet', 'tüm sonuçlar']);
    const head = ['Sıra', 'Numara', 'Ad Soyad', 'Sınıf', 'Sınav', 'Doğru', 'Yanlış', 'Boş', 'Puan (%)', ...LAYOUT.questions.map((q) => 'S' + q.num)];
    const qCols = LAYOUT.questions.length;
    const widths = [{ wch: 6 }, { wch: 10 }, { wch: 26 }, { wch: 9 }, { wch: 18 }, { wch: 7 }, { wch: 7 }, { wch: 6 }, { wch: 10 }, ...Array(qCols).fill({ wch: 4 })];
    const rowOf = (x, rank) => [rank, x.r.number, x.name, x.cls, x.r.quiz || 'Sınav', x.r.correct, x.wrong, x.blank, x.pct, ...markRow(x.r)];

    const wb = XLSX.utils.book_new();
    const add = (name, aoa, cols) => {
      const sh = XLSX.utils.aoa_to_sheet(aoa);
      sh['!cols'] = cols;
      sh['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: aoa.length - 1, c: aoa[0].length - 1 } }) };
      XLSX.utils.book_append_sheet(wb, sh, name);
    };

    const sum = [['Sınıf', 'Sınav', 'Öğrenci sayısı', 'Ortalama (%)', 'En yüksek (%)', 'En düşük (%)', '50 ve üzeri']];
    groups.forEach((g) => { const s = stats(g.items); sum.push([g.cls, g.quiz, s.n, s.avg, s.max, s.min, s.pass]); });
    const all = stats(list);
    sum.push(['TOPLAM', '', all.n, all.avg, all.max, all.min, all.pass]);
    add('Özet', sum, [{ wch: 12 }, { wch: 22 }, { wch: 15 }, { wch: 13 }, { wch: 14 }, { wch: 13 }, { wch: 12 }]);

    const allRows = groups.flatMap((g) => sortByScore(g.items).map((x, i) => rowOf(x, i + 1)));
    add('Tüm Sonuçlar', [head, ...allRows], widths);
    groups.forEach((g) => add(safeSheetName(`${g.cls} ${g.quiz}`, used), [head, ...sortByScore(g.items).map((x, i) => rowOf(x, i + 1))], widths));

    const tag = [filt.quiz, filt.cls].filter(Boolean).join('-').replace(/[^\p{L}\p{N}-]+/gu, '_');
    downloadWorkbook(wb, `sonuclar${tag ? '-' + tag : ''}.xlsx`);
  });

  // PDF raporu: sınıf / sınav başına bir sayfa; tarayıcının "PDF olarak kaydet" seçeneğiyle indirilir
  function reportHtml(groups) {
    const date = new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
    return groups.map((g) => {
      const rows = sortByScore(g.items);
      const s = stats(g.items);
      const exam = exams.find((e) => e.name === g.quiz);
      const absent = exam && g.cls !== NOCLASS
        ? state.students.filter((st) => st.cls === g.cls && !state.results.some((r) => r.number === st.number && r.quiz === g.quiz))
        : [];
      const hard = questionStats(g.items).slice(0, 5);
      const body = rows.map((x, i) => `<tr><td><span class="rk r${i < 3 ? i + 1 : 0}">${i + 1}</span></td><td>${esc(x.r.number)}</td><td class="nm">${esc(x.name || 'Adsız öğrenci')}</td><td>${x.r.correct}/${x.r.total}</td><td>${x.wrong}</td><td>${x.blank}</td><td class="pb"><div><i style="width:${x.pct}%;background:${pctColor(x.pct)}"></i></div></td><td><b style="color:${pctColor(x.pct)}">%${x.pct}</b></td></tr>`).join('');
      return `<section class="report">
        <div class="rp-head"><div><small>${esc(date)}</small><h1>${esc(g.cls)} · ${esc(g.quiz)}</h1></div><div class="rp-logo">Optik Okuyucu</div></div>
        <div class="rp-stats">
          <div><b>${s.n}</b><span>Öğrenci</span></div><div><b>%${s.avg}</b><span>Ortalama</span></div>
          <div><b>%${s.max}</b><span>En yüksek</span></div><div><b>%${s.min}</b><span>En düşük</span></div>
          <div><b>${s.pass}/${s.n}</b><span>50 ve üzeri</span></div>
        </div>
        <table><thead><tr><th>#</th><th>No</th><th>Ad Soyad</th><th>Doğru</th><th>Yanlış</th><th>Boş</th><th>Başarı</th><th>Puan</th></tr></thead><tbody>${body}</tbody></table>
        ${hard.length ? `<div class="rp-box"><h2>En çok yanlış yapılan sorular</h2>${hard.map((q) => `<div class="rp-bar"><span>Soru ${q.num}</span><div><i style="width:${q.rate * 100}%"></i></div><span>%${Math.round(q.rate * 100)}</span></div>`).join('')}</div>` : ''}
        ${absent.length ? `<div class="rp-box"><h2>Kâğıdı okunmayanlar (${absent.length})</h2><p>${absent.map((a) => esc(a.name)).join(', ')}</p></div>` : ''}
      </section>`;
    }).join('');
  }

  $('pdfBtn').addEventListener('click', () => {
    const list = filteredResults();
    if (!list.length) return alert('Rapor için sonuç yok.');
    $('printArea').className = '';
    $('printArea').innerHTML = reportHtml(groupResults(list));
    window.print();
  });

  // Öğrenciler
  function normalizeNumber(v) {
    const s = String(v ?? '').trim().replace(/\s/g, '');
    return /^\d{1,6}$/.test(s) ? s.padStart(DIGITS, '0') : null;
  }

  function importRows(rows) {
    const first = String(rows[0]?.[0] ?? '').toLowerCase();
    const body = /numara|no\b|öğrenci/.test(first) && !/^\d/.test(first) ? rows.slice(1) : rows;
    const errors = [];
    const seen = new Set();
    let added = 0, updated = 0;
    body.forEach((r, i) => {
      const line = i + (body === rows ? 1 : 2);
      if (!r || r.every((c) => String(c ?? '').trim() === '')) return;
      const number = normalizeNumber(r[0]);
      const name = String(r[1] ?? '').trim();
      const cls = String(r[2] ?? '').trim();
      if (!number) return errors.push(`Satır ${line}: numara ${DIGITS} haneli bir sayı olmalı (${r[0] ?? 'boş'})`);
      if (!name) return errors.push(`Satır ${line}: ad soyad boş`);
      if (seen.has(number)) return errors.push(`Satır ${line}: ${number} numarası dosyada tekrar ediyor`);
      seen.add(number);
      const idx = state.students.findIndex((s) => s.number === number);
      if (idx >= 0) { state.students[idx] = { number, name, cls }; updated++; }
      else { state.students.push({ number, name, cls }); added++; }
    });
    state.students.sort((a, b) => a.number.localeCompare(b.number));
    save('students', state.students);
    return { added, updated, errors };
  }

  $('templateBtn').addEventListener('click', () => {
    const sheet = XLSX.utils.aoa_to_sheet([
      ['Numara', 'Ad Soyad', 'Sınıf'],
      ['000001', 'Ayşe Yılmaz', '4-A'],
      ['000002', 'Mehmet Demir', '4-A'],
    ]);
    sheet['!cols'] = [{ wch: 12 }, { wch: 28 }, { wch: 10 }];
    ['A2', 'A3'].forEach((a) => { sheet[a].t = 's'; });
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, sheet, 'Öğrenciler');
    downloadWorkbook(wb, 'ogrenci-sablonu.xlsx');
  });

  $('rosterInput').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const out = $('importReport');
    try {
      const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
      const { added, updated, errors } = importRows(rows);
      out.className = 'notice' + (errors.length ? '' : ' ok');
      out.innerHTML = `<span><b>${added}</b> öğrenci eklendi, <b>${updated}</b> güncellendi.` +
        (errors.length ? `<br><b>${errors.length} satır atlandı:</b><br>${errors.slice(0, 8).map(esc).join('<br>')}${errors.length > 8 ? '<br>…' : ''}` : '') + '</span>';
    } catch {
      out.className = 'notice error';
      out.textContent = 'Dosya okunamadı. Şablondaki .xlsx biçimini kullan.';
    }
    out.hidden = false;
    renderStudents();
  });

  let stClassFilter = '';
  function renderStudents() {
    $('studentCount').textContent = state.students.length;
    const classes = [...new Set(state.students.map((s) => s.cls || NOCLASS))].sort(byTr);
    if (stClassFilter && !classes.includes(stClassFilter)) stClassFilter = '';
    $('classChips').innerHTML = classes.length > 1 || stClassFilter
      ? [''].concat(classes).map((c) => {
          const n = c ? state.students.filter((s) => (s.cls || NOCLASS) === c).length : state.students.length;
          return `<button class="chip${c === stClassFilter ? ' on' : ''}" data-c="${esc(c)}">${esc(c || 'Tümü')} <b>${n}</b></button>`;
        }).join('')
      : '';
    $('classChips').querySelectorAll('button').forEach((b) => { b.onclick = () => { stClassFilter = b.dataset.c; renderStudents(); }; });

    const visible = state.students.filter((s) => !stClassFilter || (s.cls || NOCLASS) === stClassFilter);
    const row = (s) => `<div class="result tappable" data-n="${esc(s.number)}"><div class="badge idb">${esc(s.number.slice(-3))}</div><div class="who"><b>${esc(s.name)}</b><small>No ${esc(s.number)}</small></div><button class="del" data-del="${esc(s.number)}">✕</button></div>`;
    $('studentList').innerHTML = visible.length
      ? classes
          .filter((c) => !stClassFilter || c === stClassFilter)
          .map((c) => {
            const members = visible.filter((s) => (s.cls || NOCLASS) === c).sort((a, b) => byTr(a.name, b.name));
            return `<h4 class="grp">${esc(c)} <span>${members.length} öğrenci</span></h4>${members.map(row).join('')}`;
          })
          .join('')
      : '<div class="empty">Henüz öğrenci yok.<br>Aşağıdan ekle ya da Excel yükle.</div>';
    $('studentList').querySelectorAll('.result').forEach((row) => {
      row.onclick = () => {
        const s = studentOf(row.dataset.n);
        $('stNumber').value = s.number;
        $('stName').value = s.name;
        $('stClass').value = s.cls;
        $('addStudentBtn').textContent = 'Güncelle';
        $('stName').focus();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      };
    });
    $('studentList').querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = (ev) => {
        ev.stopPropagation();
        const s = studentOf(b.dataset.del);
        if (!confirm(`${s.name} listeden silinsin mi? (Sonuçlar silinmez)`)) return;
        state.students = state.students.filter((x) => x.number !== s.number);
        save('students', state.students);
        renderStudents();
        updateKeyWarning();
      };
    });
  }

  // Elle öğrenci ekleme / güncelleme
  const resetStudentForm = () => {
    ['stNumber', 'stName', 'stClass'].forEach((id) => { $(id).value = ''; $(id).classList.remove('invalid'); });
    $('addStudentBtn').textContent = 'Öğrenci ekle';
  };
  $('addStudentBtn').addEventListener('click', () => {
    const number = normalizeNumber($('stNumber').value);
    const name = $('stName').value.trim();
    const cls = $('stClass').value.trim();
    $('stNumber').classList.toggle('invalid', !number);
    $('stName').classList.toggle('invalid', !name);
    if (!number) { $('stNumber').focus(); return showStudentMsg(`Numara ${DIGITS} haneli bir sayı olmalı.`, true); }
    if (!name) { $('stName').focus(); return showStudentMsg('Ad soyad boş olamaz.', true); }
    const idx = state.students.findIndex((s) => s.number === number);
    if (idx >= 0) state.students[idx] = { number, name, cls };
    else state.students.push({ number, name, cls });
    state.students.sort((a, b) => a.number.localeCompare(b.number));
    save('students', state.students);
    showStudentMsg(`${name} ${idx >= 0 ? 'güncellendi' : 'eklendi'}.`, false);
    resetStudentForm();
    renderStudents();
    updateKeyWarning();
  });
  function showStudentMsg(msg, error) {
    const out = $('importReport');
    out.className = 'notice' + (error ? ' error' : ' ok');
    out.textContent = msg;
    out.hidden = false;
  }

  $('clearStudentsBtn').addEventListener('click', () => {
    if (state.students.length && confirm('Tüm öğrenci listesi silinsin mi? (Sonuçlar silinmez)')) {
      state.students = [];
      save('students', state.students);
      $('importReport').hidden = true;
      renderStudents();
    }
  });

  // Kâğıt
  $('sheetPreview').innerHTML = renderQuadSheetSVG('CEVAP KAĞIDI');
  $('printBtn').addEventListener('click', () => {
    $('printArea').className = 'sheet-print';
    $('printArea').innerHTML = renderQuadSheetSVG('CEVAP KAĞIDI');
    window.print();
  });
  $('printSingleBtn').addEventListener('click', () => {
    $('printArea').className = 'sheet-print';
    $('printArea').innerHTML = renderSheetSVG('CEVAP KAĞIDI');
    window.print();
  });

  renderExamSelects();
  renderKey();
  updateKeyWarning();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
