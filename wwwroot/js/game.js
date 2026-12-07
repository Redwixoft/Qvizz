(() => {
  const { LETTERS, esc, $, face, item, optClass, fmt, ICON, move, Countdown, renderTimer, connect, toast, colourOf } = Qvizz;
  const ID_KEY = 'qvizz.playerId';
  const conn = connect();
  const countdown = new Countdown();
  const app = $('#app');

  let state = null;        // last PlayerView from the server
  let drawing = false;     // local "draw your face" screen
  let renderedKey = null;
  let grouping = null;     // { qi, order: [...], selected }
  let picking = false;     // local "which department are you from?" screen
  let compare = null;      // after the game: { id, data } while comparing with another player
  let departments = [];    // from the quiz settings (empty when switched off)
  const ASKED_KEY = 'qvizz.departmentAsked';   // player id that has already seen the department question
  fetch('/look.json').then(r => r.json()).then(l => { departments = l.departments || []; }).catch(() => {});

  // ================= rendering =================
  conn.on('playerState', s => {
    state = s;
    if (s.phase !== 'Lobby') { drawing = false; picking = false; }
    else if (renderedKey === null || renderedKey === 'join') {
      // just joined: first the (optional) department, then draw a face
      if (departments.length && !s.me.department && localStorage.getItem(ASKED_KEY) !== s.me.id) picking = true;
      if (!s.me.avatarUrl) drawing = true;
    }
    render();
    Qvizz.fitNames(app);   // names are never cut off
    syncPause(s);
  });

  conn.on('reset', () => {
    localStorage.removeItem(ID_KEY);
    state = null; drawing = false; renderedKey = null; compare = null;
    showJoin('A new game is starting. Take a seat again!');
  });

  conn.on('kicked', () => {
    localStorage.removeItem(ID_KEY);
    state = null; drawing = false; renderedKey = null;
    showJoin('The host removed you from the game. You can join again with a different nickname.');
  });

  // ---------- keep the screen awake while the game page is open ----------
  // Uses the Screen Wake Lock API (needs HTTPS; supported by current Chrome, Edge, Safari 16.4+, Samsung Internet).
  // The browser drops the lock when the tab is hidden, so take it again whenever the page comes back.
  let wakeLock = null;
  async function keepAwake() {
    if (!('wakeLock' in navigator) || document.visibilityState !== 'visible' || wakeLock) return;
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch { /* not allowed right now (e.g. battery saver) — the game still works */ }
  }
  document.addEventListener('visibilitychange', keepAwake);
  document.addEventListener('pointerdown', keepAwake);   // some browsers only grant it after a tap
  keepAwake();

  function render() {
    const s = state;
    if (!s) return;
    // During a question the screen is built once; later pushes only refresh the "saved" status,
    // so typing / arranging is never interrupted.
    const key = picking ? 'dept' : drawing ? 'draw'
      : s.phase === 'Question' ? `Question:${s.questionIndex}`
      : `${s.phase}:${s.questionIndex}:${s.me.avatarUrl}:${s.playerCount}:${s.me.department || ''}:${s.board ? 'board:' + tableKey(s) : ''}`;
    if (key === renderedKey) {
      if (s.phase === 'Question') updateQuestion(s);
      if (s.phase === 'Finished') updateCheers(s);
      return;
    }
    renderedKey = key;
    countdown.stop();

    if (picking) return showDepartmentPick();
    if (drawing) return showDraw();
    switch (s.phase) {
      case 'Lobby': return showLobby(s);
      case 'Countdown': return showCountdown(s);
      case 'Reading': return showReading(s);
      case 'Question': return showQuestion(s);
      case 'Reveal':
      case 'Leaderboard': return showResult(s);
      case 'Awards': return showAwards(s);
      case 'Departments': return showDepartmentResults(s);
      case 'Finished': return showFinished(s);
    }
  }

  // No projector (s.board is set): the lobby lists everyone, so redraw when someone joins, draws or drops out.
  const tableKey = s => (s.board?.players || []).map(p => `${p.id}${p.avatarUrl}${p.connected}${p.departmentColor || ''}`).join('|');

  const meChip = s =>`<div class="me">${face(s.me)}<span class="n">${esc(s.me.nickname)}${s.me.streak >= 3 ? ' <span class="fire" title="On a streak">🔥</span>' : ''}</span><span class="s">${fmt(s.me.score)}</span><span class="chip">#${s.me.rank}</span></div>`;

  // ---------- join ----------
  function showJoin(message) {
    renderedKey = 'join';
    countdown.stop();
    app.innerHTML = `
      <div class="center">
        <div class="p-mark">Qvizz<i>.</i></div>
        <p class="soft">${esc(message || 'Take a seat at the table')}</p>
        <form class="panel" id="joinForm">
          <label for="nick">Your nickname</label>
          <input id="nick" maxlength="30" autocomplete="nickname" autocapitalize="words" enterkeyhint="go" required>
          <div class="error" id="joinError" role="alert"></div>
          <button class="btn plastic" type="submit">Join the game</button>
        </form>
      </div>`;
    $('#joinForm').onsubmit = async e => {
      e.preventDefault();
      const btn = e.submitter; if (btn) btn.disabled = true;
      const res = await conn.invoke('Join', $('#nick').value).catch(err => ({ error: err.message }));
      if (btn) btn.disabled = false;
      if (res.error) { $('#joinError').textContent = res.error; return; }
      localStorage.setItem(ID_KEY, res.playerId);
    };
  }

  // ---------- lobby ----------
  function showLobby(s) {
    app.innerHTML = `
      <div class="center">
        ${face(s.me, 'pawn')}
        <h2 class="on-board" style="font-size:40px">${esc(s.me.nickname)}</h2>
        <p class="soft">${s.board ? 'You\'re in. Everything happens right here on your phone; the game starts any moment.' : 'You\'re in. Keep an eye on the big screen; the game starts any moment.'}</p>
        ${departments.length ? `<p class="dept-line">${s.me.department ? `<i style="background:${esc(s.me.departmentColor)}"></i>${esc(s.me.department)}` : 'No department'}</p>` : ''}
        <button class="btn light plastic" id="redraw" type="button">${s.me.avatarUrl ? 'Redraw my face' : 'Draw my face'}</button>
        ${departments.length ? `<button class="btn light plastic" id="changeDept" type="button">${s.me.department ? 'Change department' : 'Pick my department'}</button>` : ''}
      </div>
      ${s.board ? boardTable(s) : ''}`;
    $('#redraw').onclick = () => { drawing = true; render(); };
    const cd = $('#changeDept'); if (cd) cd.onclick = () => { picking = true; render(); };
  }

  // ================= no projector: the big-screen content on the phone (s.board) =================

  // Lobby: everyone at the table.
  function boardTable(s) {
    const players = s.board.players;
    return `<section class="board-card" aria-label="Players at the table">
      <h3>At the table <span class="num">${players.length}</span></h3>
      <ul class="board-table">${players.map(p => `
        <li class="${p.connected ? '' : 'offline'} ${p.id === s.me.id ? 'me-row' : ''}">${face(p)}<span class="nm">${esc(p.nickname)}</span>${p.avatarUrl ? '' : '<small>drawing…</small>'}</li>`).join('')}</ul>
    </section>`;
  }

  // Question: how many have answered so far.
  const boardCount = s => {
    const b = s.board, t = s.question?.type;
    const verb = t === 'Grouping' || t === 'Ordering' ? 'arranging' : t === 'ClosestNumber' ? 'guesses in' : 'locked in';
    return `<b class="num">${b.answeredCount}</b> of ${b.connectedCount} ${verb}`;
  };

  // Reveal: the question again, how everyone voted / the right order / the closest guesses, and the explanation.
  function boardReveal(s) {
    const q = s.board.question, r = s.board.reveal;
    if (!q || !r) return '';
    const first = r.firstCorrect.map(p => esc(p.nickname)).join(', ');
    let meta = '', body = '';
    if (q.type === 'MultipleChoice' || q.type === 'TrueFalse') {
      meta = !r.answeredPlayers ? 'Nobody answered this one' : `<b>${r.correctPlayers}</b> of ${r.answeredPlayers} got it right${first ? ` · first in: ${first}` : ''}`;
      const total = Math.max(1, r.answeredPlayers);
      body = `<ul class="board-votes">${q.options.map((o, i) => {
        const win = i === r.correctIndex;
        const pic = q.optionImages?.[i] ? `<img class="opic" src="${esc(q.optionImages[i])}" alt="">` : '';
        return `<li class="${win ? 'win' : 'out'}" style="--v:${(r.optionCounts[i] / total) * 100}%">
          <span class="ans-tok ${optClass(q.type, i)}">${win ? ICON.check('#fff') : LETTERS[i]}</span>${pic}
          <span class="t">${esc(o || r.optionNames?.[i] || '')}</span><b class="num">${r.optionCounts[i]}</b></li>`;
      }).join('')}</ul>`;
    } else if (q.type === 'Grouping') {
      meta = !r.answeredPlayers ? 'Nobody answered this one' : `<b>${r.correctPlayers}</b> of ${r.answeredPlayers} matched every pair${first ? ` · first: ${first}` : ''}`;
      body = `<ul class="board-pairs">${r.correctPairs.map(p => `<li><span>${item(p.left)}</span><i aria-hidden="true">→</i><span>${item(p.right)}</span></li>`).join('')}</ul>`;
    } else if (q.type === 'Ordering') {
      meta = !r.answeredPlayers ? 'Nobody answered this one' : `<b>${r.correctPlayers}</b> of ${r.answeredPlayers} got the whole order right${first ? ` · first: ${first}` : ''}`;
      const ends = q.topLabel || q.bottomLabel ? `<p class="board-ends">${esc(q.topLabel || '')}${q.topLabel && q.bottomLabel ? ' → ' : ''}${esc(q.bottomLabel || '')}</p>` : '';
      body = `${ends}<ol class="board-order">${r.correctOrder.map((it, i) => `<li><b class="num">${i + 1}</b><span>${item(it)}</span>${r.answeredPlayers
        ? `<em class="num" title="players who put it here">${r.placedRight[i]}/${r.answeredPlayers}</em>` : ''}</li>`).join('')}</ol>`;
    } else {
      meta = r.closestGuesses.length ? 'Closest guesses' : 'Nobody guessed this time';
      body = `<div class="board-number"><b class="num">${fmt(r.correctNumber)}</b>${q.unit ? `<span>${esc(q.unit)}</span>` : ''}</div>
        <ol class="board-closest">${r.closestGuesses.map(g => `<li>${face({ ...g })}<span>${esc(g.nickname)}</span><b class="num">${fmt(g.guess)}</b><em class="num">+${g.points}</em></li>`).join('')}</ol>`;
    }
    const pic = r.explanationImage || q.image;
    return `<section class="board-card">
      <h3>${esc(q.text)}</h3>
      ${pic ? `<button type="button" class="qpic" aria-label="Show the picture full screen"><img src="${esc(pic)}" alt=""></button>` : ''}
      <p class="board-meta">${meta}</p>
      ${body}
      ${r.explanation ? `<p class="board-why"><span>Why</span>${esc(r.explanation)}</p>` : ''}
    </section>`;
  }

  // Standings after each question: everyone, this player highlighted.
  function boardStandings(s) {
    const list = s.board.standings;
    return `<section class="recap standings-list board-standings" aria-label="Standings">
      <h3>Standings <small>after Q ${s.questionIndex + 1} / ${s.questionCount}</small></h3>
      <ol>${list.map(p => {
        const m = move(p);
        return `<li class="${p.id === s.me.id ? 'me-row' : ''}"><b class="rk num">${p.rank}</b>${face(p)}<span class="nm">${esc(p.nickname)}${p.streak >= 3 ? ' 🔥' : ''}${m.n ? ` <span class="mv ${m.cls}">${m.icon}${m.n}</span>` : ''}</span><span class="chip ${p.gain ? '' : 'zero'}">+${p.gain}</span><b class="num sc">${fmt(p.score)}</b></li>`;
      }).join('')}</ol>
    </section>`;
  }

  // Awards: every award with its winner.
  const boardAwards = s => `<div class="my-awards board-awards">${s.board.awards.map((a, i) => `
    <div class="my-award ${a.winner.id === s.me.id ? 'mine' : ''}" style="animation-delay:${200 + i * 350}ms">${face(a.winner)}
      <div><b>${esc(a.title)}</b><span class="who">${esc(a.winner.nickname)}${a.winner.id === s.me.id ? ' (you!)' : ''}</span><span>${esc(a.blurb)} · ${esc(a.stat)}</span></div></div>`).join('')}</div>`;

  // ---------- department (optional) ----------
  function showDepartmentPick() {
    const mine = state?.me.department;
    app.innerHTML = `
      <h2 class="on-board" style="font-size:28px;text-align:center;margin-top:4px">Which department are you from?</h2>
      <p class="soft" style="text-align:center">Optional. Your face gets your department's colour, and the best departments get their own podium at the end.</p>
      <div class="dept-pick">${departments.map(d => `
        <button type="button" class="dept-opt ${mine === d.name ? 'on' : ''}" data-dept="${esc(d.name)}" style="--dc:${esc(d.color)}">
          <i aria-hidden="true"></i><span><b>${esc(d.name)}</b>${d.teams ? `<small>${esc(d.teams)}</small>` : ''}</span>
        </button>`).join('')}</div>
      <button type="button" class="btn light plastic" id="deptSkip">${mine ? 'Keep it as it is' : 'Skip'}</button>`;
    const done = () => {
      picking = false;
      if (state) localStorage.setItem(ASKED_KEY, state.me.id);
      render();
    };
    app.querySelectorAll('.dept-opt').forEach(b => b.onclick = async () => {
      app.querySelectorAll('.dept-opt').forEach(x => x.classList.toggle('on', x === b));
      await send('SetDepartment', b.dataset.dept);
      done();
    });
    $('#deptSkip').onclick = done;
  }

  // The department podium is on the big screen; the phone lists every department, the player's own highlighted.
  function showDepartmentResults(s) {
    const list = s.departmentResults || [];
    app.innerHTML = `
      <div class="center">
        <h2 class="on-board" style="font-size:34px">Top departments</h2>
        <p class="soft">Average points per player${s.me.department ? '' : '. You didn\'t pick a department this time.'}</p>
        <section class="recap standings-list dept-results"><ol>${list.map(d => `
          <li class="${d.name === s.me.department ? 'me-row' : ''}"><b class="rk num">${d.rank}</b><i class="dot" style="background:${esc(d.color)}"></i>
            <span class="nm">${esc(d.name)}<small>${d.players} player${d.players === 1 ? '' : 's'}</small></span><b class="num sc">${d.average.toFixed(2)}</b></li>`).join('')}</ol></section>
      </div>
      ${meChip(s)}`;
  }

  // ---------- face drawing ----------
  function showDraw() {
    app.innerHTML = `
      <h2 class="on-board" style="font-size:28px;text-align:center;margin-top:4px">Draw your face</h2>
      <p class="soft" style="text-align:center;align-self:center;margin-top:-6px">Eyes, nose, mouth, hair, glasses… go wild.</p>
      <div class="draw-wrap"><canvas id="canvas" width="300" height="300" aria-label="Drawing area"></canvas></div>
      <div class="pal" id="palette"></div>
      <div class="tools">
        <button class="btn light plastic sel" id="thin" type="button">Thin</button>
        <button class="btn light plastic" id="thick" type="button">Thick</button>
        <button class="btn light plastic" id="undo" type="button">Undo</button>
        <button class="btn light plastic" id="clear" type="button">Clear</button>
      </div>
      <button class="btn plastic" id="done" type="button" style="margin-top:auto">That's me!</button>`;

    const canvas = $('#canvas'), ctx = canvas.getContext('2d');
    const colours = ['#222222', '#7a4a1d', '#d93a28', '#0f78b5', '#23843a', '#f2b705', '#ff7eb6', '#ffffff'];
    let colour = colours[0], size = 5, strokes = [], current = null;

    const palette = $('#palette');
    palette.innerHTML = colours.map(c => `<button class="sw" type="button" style="background:${c}" data-c="${c}" aria-label="Colour ${c}"></button>`).join('');
    const markColour = () => palette.querySelectorAll('.sw').forEach(b => b.classList.toggle('on', b.dataset.c === colour));
    palette.onclick = e => { if (e.target.dataset.c) { colour = e.target.dataset.c; markColour(); } };
    markColour();
    const setSize = (n, id) => { size = n; ['thin', 'thick'].forEach(x => $('#' + x).classList.toggle('sel', x === id)); };

    // a white face on white: just the outline to draw into
    function faceOutline() {
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 300, 300);
      ctx.beginPath(); ctx.ellipse(150, 155, 105, 125, 0, 0, Math.PI * 2);
      ctx.lineWidth = 4; ctx.strokeStyle = '#333'; ctx.stroke();
    }
    function redraw() {
      faceOutline();
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const st of strokes) {
        ctx.strokeStyle = st.colour; ctx.lineWidth = st.size;
        ctx.beginPath();
        st.points.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
        if (st.points.length === 1) ctx.lineTo(st.points[0][0] + 0.1, st.points[0][1]);
        ctx.stroke();
      }
    }
    const pos = e => {
      const r = canvas.getBoundingClientRect();
      return [(e.clientX - r.left) * 300 / r.width, (e.clientY - r.top) * 300 / r.height];
    };
    canvas.onpointerdown = e => {
      try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
      current = { colour, size, points: [pos(e)] };
      strokes.push(current); redraw();
    };
    canvas.onpointermove = e => { if (current) { current.points.push(pos(e)); redraw(); } };
    canvas.onpointerup = canvas.onpointercancel = () => current = null;

    $('#thin').onclick = () => setSize(5, 'thin');
    $('#thick').onclick = () => setSize(12, 'thick');
    $('#undo').onclick = () => { strokes.pop(); redraw(); };
    $('#clear').onclick = () => { strokes = []; redraw(); };
    $('#done').onclick = async () => {
      $('#done').disabled = true;
      const err = await conn.invoke('SetAvatar', canvas.toDataURL('image/png')).catch(e => e.message);
      if (err) { toast(err); $('#done').disabled = false; return; }
      drawing = false;
      render();
    };
    redraw();
  }

  // ---------- countdown ----------
  function showCountdown(s) {
    app.innerHTML = `${meChip(s)}<div class="center"><h2 class="on-board" style="font-size:40px">Get ready!</h2><div id="cd" class="num on-board" style="font-size:140px;line-height:1"></div></div>`;
    countdown.start(s.remainingMs, secs => $('#cd').textContent = secs);
  }

  // ---------- reading: the question alone, answers follow on their own ----------
  function showReading(s) {
    app.innerHTML = `<div class="panel read"><small>Question ${s.questionIndex + 1} of ${s.questionCount}</small><h2>${esc(s.question.text)}</h2></div>${phonePic(s)}
      <div class="center"><p class="soft">Answers appear in</p><div id="cd" class="num on-board read-cd"></div></div>${meChip(s)}`;
    countdown.start(s.remainingMs, secs => { const t = $('#cd'); if (t) t.textContent = secs; });
  }

  // ---------- question ----------
  const topbar = s => `<div class="pq"><p>${esc(s.question.text)}</p><b class="tok" id="timer"></b></div>`;
  // The question's picture, when the quiz says the phones should show it too. Tap it to see it full screen.
  const phonePic = s => s.question?.imageOnPhones && s.question.image
    ? `<button type="button" class="qpic" aria-label="Show the picture full screen"><img src="${esc(s.question.image)}" alt=""></button>` : '';
  document.addEventListener('click', e => {
    const open = e.target.closest('.qpic');
    if (open) {
      const z = document.createElement('div');
      z.className = 'pic-zoom';
      z.innerHTML = `<img src="${open.querySelector('img').getAttribute('src')}" alt=""><span>Tap to close</span>`;
      z.onclick = () => z.remove();
      document.body.append(z);
    }
  });

  async function send(method, ...args) {
    const err = await conn.invoke(method, ...args).catch(e => e.message);
    if (err) toast(err);
  }

  // Answers can be changed until the time runs out. Matching and number answers are
  // saved on every change, so whatever is on screen at the end counts.
  function showQuestion(s) {
    const q = s.question;
    let body = '';
    if (q.type === 'MultipleChoice' || q.type === 'TrueFalse') {
      const pic = i => q.optionImages?.[i] ? `<img class="opic" src="${esc(q.optionImages[i])}" alt="">` : '';
      const picsOnly = (q.optionImages || []).some(Boolean) && q.options.every(o => !String(o || '').trim());
      body = `<div class="answers ${q.type === 'TrueFalse' ? 'tf' : ''} ${picsOnly ? 'pics-only' : ''}">${q.options.map((o, i) => `
        <button class="abtn ${optClass(q.type, i)} plastic" data-i="${i}" type="button"><b class="tok">${LETTERS[i]}</b>${pic(i)}<span class="t">${esc(o)}</span></button>`).join('')}</div>`;
    } else if (q.type === 'Grouping') {
      if (!grouping || grouping.qi !== s.questionIndex)
        grouping = { qi: s.questionIndex, order: s.myGrouping ? [...s.myGrouping] : q.groupRight.map((_, i) => i), selected: null };
      body = `<p class="pstatus">Drag an answer on the right onto another to swap them, or tap two answers.</p><div class="pairs" id="pairs"></div>`;
    } else if (q.type === 'Ordering') {
      // same "tap two to swap" as matching; grouping.order[place] = which shown item stands in that place
      if (!grouping || grouping.qi !== s.questionIndex)
        grouping = { qi: s.questionIndex, order: s.myGrouping ? [...s.myGrouping] : q.orderItems.map((_, i) => i), selected: null };
      const rail = q.topLabel || q.bottomLabel
        ? `<div class="rail"><b>${esc(q.topLabel || '')}</b><i aria-hidden="true"></i><b>${esc(q.bottomLabel || '')}</b></div>` : '';
      body = `<p class="pstatus">Drag an item onto another to swap them, or tap two items.</p><div class="order ${rail ? '' : 'no-rail'}">${rail}<div class="olist" id="olist"></div></div>`;
    } else {
      body = `<form class="panel" id="numForm">
          <label for="num">Your guess</label>
          <div class="field"><input id="num" inputmode="decimal" autocomplete="off" enterkeyhint="done" maxlength="16">${q.unit ? `<span>${esc(q.unit)}</span>` : ''}</div>
          <div class="saved" id="savedNote" hidden>Saved</div>
        </form>`;
    }
    const spacer = q.type === 'ClosestNumber' ? '<div style="flex:1"></div>' : '';
    const count = s.board ? `<div id="boardCount" class="board-count"></div>` : '';
    app.innerHTML = topbar(s) + phonePic(s) + body + `<div id="answerStatus" class="pstatus"></div>` + count + spacer + meChip(s);
    countdown.start(s.remainingMs, secs => renderTimer($('#timer'), secs));

    app.querySelectorAll('.abtn').forEach(b => b.onclick = () => {
      markChoice(+b.dataset.i);
      send('AnswerChoice', +b.dataset.i);
    });
    if (q.type === 'Grouping') renderPairs(q);
    if (q.type === 'Ordering') renderOrder(q);
    if (q.type === 'ClosestNumber') {
      const input = $('#num');
      if (s.myNumber != null) input.value = s.myNumber;
      let debounce = null;
      const save = () => {
        clearTimeout(debounce);
        const raw = input.value.trim().replace(/\s/g, '').replace(',', '.');
        const v = raw === '' ? null : parseFloat(raw);
        if (v !== null && !Number.isFinite(v)) { $('#answerStatus').textContent = 'Numbers only, please.'; return; }
        if (v !== null && Math.abs(v) > 999999999999) { $('#answerStatus').textContent = 'That number is too big. Keep it under 1 000 000 000 000.'; return; }
        send('AnswerNumber', v);
      };
      input.oninput = () => { clearTimeout(debounce); debounce = setTimeout(save, 300); };
      $('#numForm').onsubmit = e => { e.preventDefault(); save(); input.blur(); };
    }
    updateQuestion(s);
  }

  // Refreshes selection and "saved" status from the server without rebuilding the screen.
  function updateQuestion(s) {
    const q = s.question;
    if (q.type === 'MultipleChoice' || q.type === 'TrueFalse') markChoice(s.myChoice);
    const status = $('#answerStatus');
    const note = $('#savedNote'); if (note) note.hidden = !s.answered;
    const count = $('#boardCount'); if (count && s.board) count.innerHTML = boardCount(s);
    if (!status) return;
    if (!s.answered) {
      status.textContent = q.type === 'Grouping' || q.type === 'Ordering' ? 'Your answer saves automatically.'
        : q.type === 'ClosestNumber' ? 'Type your guess; it saves automatically.'
        : 'Tap your answer.';
    } else {
      status.textContent = q.type === 'Grouping' || q.type === 'Ordering' || q.type === 'ClosestNumber'
        ? 'Saved. You can change it until the time runs out.'
        : 'Answer saved. Tap another to change it.';
    }
  }

  function markChoice(choice) {
    app.querySelectorAll('.abtn').forEach(b => {
      const on = choice != null && +b.dataset.i === choice;
      b.classList.toggle('on', on);
      b.classList.toggle('dim', choice != null && !on);
      b.setAttribute('aria-pressed', on);
      const tick = b.querySelector('.tick');
      if (on && !tick) b.insertAdjacentHTML('beforeend', `<span class="tick">${ICON.check('#23843a')}</span>`);
      if (!on && tick) tick.remove();
    });
  }

  function renderPairs(q) {
    const list = $('#pairs');
    list.innerHTML = q.groupLeft.map((l, row) => `
      <div class="pair pair-${row % 6} plastic">
        <span class="cell l">${item(l)}</span>
        <button type="button" class="cell m ${grouping.selected === row ? 'sel' : ''}" data-row="${row}">${item(q.groupRight[grouping.order[row]])}</button>
      </div>`).join('');
    swappable(list, () => renderPairs(q));
  }

  function renderOrder(q) {
    const list = $('#olist');
    list.innerHTML = grouping.order.map((shown, place) => `
      <div class="orow"><span class="n">${place + 1}</span>
        <button type="button" class="cell m ${grouping.selected === place ? 'sel' : ''}" data-row="${place}">${item(q.orderItems[shown])}</button></div>`).join('');
    swappable(list, () => renderOrder(q));
  }

  // Matching and ordering answers can be swapped two ways: tap one, then another; or drag one onto another
  // (finger or mouse). Either way the two trade places, the new arrangement is saved, and they glide into place.
  function swappable(list, rerender) {
    const cells = () => [...list.querySelectorAll('.m')];
    const swap = (a, b) => {
      grouping.selected = null;
      if (a === b) { rerender(); return; }
      const before = cells().map(c => c.getBoundingClientRect());
      const o = grouping.order;
      [o[a], o[b]] = [o[b], o[a]];
      send('AnswerGrouping', [...o]);
      rerender();
      animateSwap(cells(), before, a, b);
    };
    let drag = null, quietUntil = 0;   // a drag ends with a click event: ignore that one

    for (const b of cells()) {
      const row = +b.dataset.row;
      b.onclick = () => {
        if (Date.now() < quietUntil) return;
        if (grouping.selected === null) { grouping.selected = row; rerender(); return; }
        swap(grouping.selected, row);
      };
      b.onpointerdown = ev => {
        if (ev.button > 0) return;
        drag = { from: row, el: b, x: ev.clientX, y: ev.clientY, ghost: null, over: null };
        try { b.setPointerCapture(ev.pointerId); } catch { /* keep following the pointer without capture */ }
      };
      b.onpointermove = ev => {
        if (!drag || drag.el !== b) return;
        const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
        if (!drag.ghost) {
          if (Math.hypot(dx, dy) < 8) return;   // still a tap
          const r = b.getBoundingClientRect();
          const g = b.cloneNode(true);
          g.classList.remove('sel');
          g.classList.add('drag-ghost');
          g.setAttribute('aria-hidden', 'true');
          Object.assign(g.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
          list.append(g);
          b.classList.add('dragging');
          drag.ghost = g;
        }
        drag.ghost.style.transform = `translate(${dx}px, ${dy}px) rotate(-1.5deg) scale(1.04)`;
        const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.m');
        const target = under && under !== b && list.contains(under) && !under.classList.contains('drag-ghost') ? under : null;
        if (target !== drag.over) {
          drag.over?.classList.remove('drop');
          target?.classList.add('drop');
          drag.over = target;
        }
      };
      const end = ev => {
        if (!drag || drag.el !== b) return;
        const d = drag;
        drag = null;
        if (!d.ghost) return;                     // it was a tap: the click handles it
        quietUntil = Date.now() + 400;
        d.ghost.remove();
        b.classList.remove('dragging');
        d.over?.classList.remove('drop');
        if (ev.type === 'pointerup' && d.over) swap(d.from, +d.over.dataset.row);
      };
      b.onpointerup = end;
      b.onpointercancel = end;
    }
  }

  // The two swapped answers glide past each other into their new rows and flash gold,
  // so it's obvious which two traded places.
  function animateSwap(cells, before, a, b) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (const [to, from] of [[a, b], [b, a]]) {
      const el = cells[to];
      const dx = before[from].left - before[to].left, dy = before[from].top - before[to].top;
      el.animate([
        { transform: `translate(${dx}px, ${dy}px) scale(1.06)`, boxShadow: '0 0 0 4px #ffd36b, 0 10px 18px rgba(0,0,0,.3)', zIndex: 2 },
        { transform: 'translate(0, 0) scale(1)', boxShadow: '0 0 0 4px #ffd36b, 0 4px 0 rgba(0,0,0,.2)', offset: .75 },
        { transform: 'none', boxShadow: '0 4px 0 rgba(0,0,0,.2)' }
      ], { duration: 520, easing: 'cubic-bezier(.16, 1, .3, 1)' });
    }
  }

  // ---------- results ----------
  function showResult(s) {
    const r = s.result || { correct: false, points: 0, bonus: 0, detail: '' };
    const noAnswer = !s.result || r.detail.startsWith('No answer');
    const [badge, title] = noAnswer ? ['none', "Time's up"]
      : r.correct ? ['good', 'Correct!']
      : r.points > 0 ? ['part', 'Nice one!']
      : ['bad', 'Not this time'];
    const icon = badge === 'good' || badge === 'part' ? ICON.check(badge === 'part' ? '#14213d' : '#fff') : ICON.cross('#fff');
    const base = r.points - r.bonus - (r.streakBonus || 0);
    const how = r.bonus > 0 ? `${base} for the answer, +${r.bonus} speed bonus` : '';
    const detail = r.detail && !['Correct!', 'Not this time.'].includes(r.detail) ? r.detail : '';
    const m = move(s.me);
    app.innerHTML = `
      <div class="res">
        <div class="badge ${badge}">${icon}</div>
        <h2>${title}</h2>
        <div class="chip pts ${r.points ? '' : 'zero'}">+${r.points}</div>
        ${how ? `<div class="sub">${how}</div>` : ''}
        ${r.streakBonus ? `<div class="streak-line">🔥 ${r.streak} in a row: +${r.streakBonus} streak bonus</div>` : ''}
        ${detail ? `<div class="sub">${esc(detail)}</div>` : ''}
        ${s.correctAnswer ? `<div class="sub">Answer: ${answerHtml(s.correctAnswer)}</div>` : ''}
      </div>
      <div class="rankline">You are #${s.me.rank} of ${s.playerCount}${m.n ? `<span class="mv ${m.cls}">${m.icon}${m.n}</span>` : ''}</div>
      ${s.boost ? `<div class="boost">${s.boostRival ? face(s.boostRival) : ''}<span>${esc(s.boost)}</span></div>` : ''}
      ${s.board && s.phase === 'Reveal' ? boardReveal(s) : ''}
      ${s.board && s.phase === 'Leaderboard' ? boardStandings(s) : ''}
      <div style="flex:1"></div>
      ${meChip(s)}`;
  }

  // "B: Canberra" -> the same coloured letter piece as on the big screen, then the text.
  function answerHtml(text) {
    const m = /^([A-F]): (.*)$/.exec(text);
    if (!m) return `<b>${esc(text)}</b>`;
    const i = LETTERS.indexOf(m[1]);
    const tf = (m[2] === 'True' || m[2] === 'False') && i < 2;
    return `<span class="ans-tok ${optClass(tf ? 'TrueFalse' : 'MultipleChoice', i)}">${m[1]}</span> <b>${esc(m[2])}</b>`;
  }

  const myAwards = s => s.myAwards.length ? `<div class="my-awards">${s.myAwards.map(a =>
    `<div class="my-award"><b>${esc(a.title)}</b><span>${esc(a.stat)}</span></div>`).join('')}</div>` : '';

  function showAwards(s) {
    if (s.board) {
      app.innerHTML = `
        <h2 class="on-board" style="font-size:34px;text-align:center">And the awards go to…</h2>
        ${s.myAwards.length ? `<p class="soft" style="align-self:center;text-align:center">You won ${s.myAwards.length === 1 ? 'an award' : `${s.myAwards.length} awards`}. Take a bow!</p>` : ''}
        ${boardAwards(s)}
        <div style="flex:1"></div>
        ${meChip(s)}`;
      return;
    }
    app.innerHTML = `
      <div class="center">
        <h2 class="on-board" style="font-size:36px">Award time!</h2>
        ${s.myAwards.length
          ? `<p class="soft">You won ${s.myAwards.length === 1 ? 'an award' : `${s.myAwards.length} awards`}. Take a bow!</p>${myAwards(s)}`
          : '<p class="soft">Watch the big screen to see who takes home the awards.</p>'}
      </div>
      ${meChip(s)}`;
  }

  // ---------- host pause ----------
  // The question screen isn't rebuilt on pause (it would wipe a half-typed guess),
  // so freeze or restart the clock in place and show a notice.
  let wasPaused = false;
  function syncPause(s) {
    const timed = s.phase === 'Question' || s.phase === 'Countdown' || s.phase === 'Reading';
    const paused = timed && s.paused;
    $('#pauseNote').classList.toggle('hidden', !paused);
    const t = $('#timer') || $('#cd');
    if (paused) {
      countdown.stop();
      if (t) { t.textContent = Math.ceil(s.remainingMs / 1000); t.classList.remove('danger'); }
    } else if (wasPaused && timed && t) {
      countdown.start(s.remainingMs, secs => t.id === 'timer' ? renderTimer(t, secs) : (t.textContent = secs));
    }
    wasPaused = paused;
  }

  // ---------- personal recap ----------
  function recap(s) {
    if (!s.recap?.length) return '';
    const mark = r => !r.answered ? '' : r.correct ? ICON.check('#23843a') : r.points > 0 ? ICON.check('#8a6400') : ICON.cross('#d93a28');
    return `<section class="recap" aria-label="Your answers">
      <h3>Your answers</h3>
      <ol>${s.recap.map(r => `
        <li class="${r.correct ? 'ok' : r.points ? 'part' : 'miss'}">
          <span class="rq"><b class="num">${r.number}</b>${esc(r.question)}</span>
          <span class="ra"><i>${mark(r)}</i>You: <b>${esc(r.yourAnswer)}</b></span>
          ${r.correctAnswer && !r.correct ? `<span class="ra right">Answer: <b>${esc(r.correctAnswer)}</b></span>` : ''}
          <span class="chip ${r.points ? '' : 'zero'}">+${r.points}</span>
        </li>`).join('')}</ol>
    </section>`;
  }

  // Everyone's final place, with this player highlighted.
  function finalStandings(s) {
    if (!s.finalStandings?.length) return '';
    return `<section class="recap standings-list" aria-label="Final standings">
      <h3>Final standings</h3>
      <ol>${s.finalStandings.map(p => `
        <li class="${p.id === s.me.id ? 'me-row' : ''}"><b class="rk num">${p.rank}</b>${face(p)}<span class="nm">${esc(p.nickname)}</span><b class="num sc">${fmt(p.score)}</b>${p.id === s.me.id
          ? '<span class="you-tag">You</span>'
          : `<button type="button" class="cmp-btn" data-compare="${p.id}" aria-label="Compare your answers with ${esc(p.nickname)}">Compare</button>`}</li>`).join('')}</ol>
    </section>`;
  }

  // ---------- after the game: you vs another player ----------
  async function openCompare(id, button) {
    if (button) { button.disabled = true; button.textContent = '…'; }
    const data = await conn.invoke('Compare', id).catch(() => null);
    if (!data) { toast('Could not load that comparison.'); if (button) { button.disabled = false; button.textContent = 'Compare'; } return; }
    compare = { id, data };
    renderedKey = null;
    render();
    scrollTo(0, 0);
  }

  function closeCompare() {
    const id = compare?.id;
    compare = null;
    renderedKey = null;
    render();
    // back to where they were: the row of the player they compared with
    document.querySelector(`[data-compare="${id}"]`)?.closest('li')?.scrollIntoView({ block: 'center' });
  }

  function showCompare(s, d) {
    const a = d.me, b = d.other;
    const ca = colourOf(a.player), cbRaw = colourOf(b.player);
    const cb = cbRaw === ca ? '#14213d' : cbRaw;   // two players with the same colour: the other one goes dark
    const n = a.answers.length;
    let won = 0, lost = 0, even = 0;
    a.answers.forEach((x, i) => { const y = b.answers[i]; if (x.points > y.points) won++; else if (x.points < y.points) lost++; else even++; });
    const lead = a.player.score - b.player.score;
    const verdict = lead > 0 ? `You beat ${esc(b.player.nickname)} by ${fmt(lead)} points`
      : lead < 0 ? `${esc(b.player.nickname)} beat you by ${fmt(-lead)} points`
      : 'Dead heat: exactly the same score';
    const side = (r, who) => {
      const cls = !r.answered ? 'none' : r.correct ? 'good' : r.points > 0 ? 'part' : 'bad';
      const mark = !r.answered ? '–' : r.correct ? ICON.check('#23843a') : r.points > 0 ? ICON.check('#8a6400') : ICON.cross('#d93a28');
      return `<div class="cmp-side ${cls}" aria-label="${who}"><i>${mark}</i><span>${esc(r.yourAnswer)}</span><em>+${r.points}</em></div>`;
    };
    const rows = a.answers.map((x, i) => {
      const y = b.answers[i];
      const win = x.points > y.points ? 'a' : x.points < y.points ? 'b' : '';
      const right = x.correctAnswer && !(x.correct && y.correct) ? `<div class="cq-right">Answer: <b>${esc(x.correctAnswer)}</b></div>` : '';
      return `<li class="win-${win || 'even'}"><div class="cq"><b>${x.number}</b><span>${esc(x.question)}</span></div>
        <div class="cmp-ans">${side(x, 'You')}${side(y, b.player.nickname)}</div>${right}</li>`;
    }).join('');
    app.innerHTML = `
      <div class="cmp" style="--ca:${ca};--cb:${cb}">
        <button type="button" class="cmp-back" id="cmpBack">← Final standings</button>
        <section class="cmp-head">
          <div class="cmp-p a">${face(a.player)}<b>You</b><span>#${a.player.rank} · ${fmt(a.player.score)} pts</span></div>
          <span class="vs">vs</span>
          <div class="cmp-p b">${face(b.player)}<b class="nm">${esc(b.player.nickname)}</b><span>#${b.player.rank} · ${fmt(b.player.score)} pts</span></div>
          <p class="verdict">${verdict}</p>
          <div class="tally"><span class="a"><b>${won}</b>yours</span><span><b>${even}</b>even</span><span class="b"><b>${lost}</b>theirs</span></div>
        </section>
        <section class="cmp-card">
          <h3>The climb</h3>
          <p class="hint">Your places after each question (1 to ${n}). Higher is better.</p>
          ${ladder(a, b, d.playerCount, n)}
          <div class="legend"><span class="a"><i></i>You</span><span class="b"><i></i>${esc(b.player.nickname)}</span></div>
        </section>
        <section class="cmp-card">
          <h3>Answer by answer</h3>
          <div class="cmp-cols"><span class="a">You</span><span class="b">${esc(b.player.nickname)}</span></div>
          <ol class="cmp-list">${rows}</ol>
        </section>
        <button type="button" class="btn light plastic" id="cmpBack2">Back to the final standings</button>
      </div>`;
    $('#cmpBack').onclick = closeCompare;
    $('#cmpBack2').onclick = closeCompare;
  }

  // Both players' place after every question, as two lines on a ladder (1st place at the top).
  function ladder(a, b, players, n) {
    const W = 320, H = 196, L = 34, R = 14, T = 14, B = 28;
    const w = W - L - R, h = H - T - B, maxRank = Math.max(2, players);
    const x = i => L + (n > 1 ? i * w / (n - 1) : w / 2);
    const y = r => T + (r - 1) * h / (maxRank - 1);
    const path = ranks => {
      let d = '', pen = false;
      ranks.forEach((r, i) => { if (r == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(r).toFixed(1)} `; pen = true; });
      return d;
    };
    const dots = (ranks, cls) => ranks.map((r, i) => r == null ? '' : `<circle class="${cls}" cx="${x(i).toFixed(1)}" cy="${y(r).toFixed(1)}" r="${i === n - 1 ? 5 : 3}"/>`).join('');
    const every = Math.max(1, Math.ceil(n / 8));
    const xs = Array.from({ length: n }, (_, i) => i).filter(i => i % every === 0 || i === n - 1)
      .map(i => `<text class="ax" x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="middle">${i + 1}</text>`).join('');
    const mid = Math.round((maxRank + 1) / 2);
    const ys = [...new Set([1, mid, maxRank])].map(r => `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(r)}" y2="${y(r)}"/><text class="ax" x="${L - 6}" y="${y(r) + 4}" text-anchor="end">#${r}</text>`).join('');
    const last = (ranks, cls) => { const r = ranks[n - 1]; return r == null ? '' : `<text class="end ${cls}" x="${x(n - 1) - 8}" y="${y(r) - 9}" text-anchor="end">#${r}</text>`; };
    return `<svg class="ladder-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Your place and their place after each question">
      ${ys}${xs}
      <path class="line b" d="${path(b.ranks)}"/><path class="line a" d="${path(a.ranks)}"/>
      ${dots(b.ranks, 'b')}${dots(a.ranks, 'a')}${last(b.ranks, 'b')}${last(a.ranks, 'a')}
    </svg>`;
  }

  function showFinished(s) {
    if (compare) return showCompare(s, compare.data);
    const rank = s.me.rank;
    const fills = ['#ffd36b', '#eef1f6', '#e9a56c'];
    const titles = ['Gold', 'Silver', 'Bronze'];
    const podium = rank <= 3;
    app.innerHTML = `
      <div class="center">
        ${podium ? `<div class="medal-big">${ICON.medal(fills[rank - 1], rank)}</div>` : ''}
        <h2 class="on-board" style="font-size:40px;letter-spacing:-.02em">${podium ? `${titles[rank - 1]} for ${esc(s.me.nickname)}!` : `You finished #${rank} of ${s.playerCount}`}</h2>
        <div class="chip final-pts">${fmt(s.me.score)} pts</div>
        ${face(s.me, 'pawn')}
        <p class="soft">${rank === 1 ? 'Champion of the table. Take a bow!' : podium ? 'On the podium. What a game!' : 'Thanks for playing. Rematch next time?'}</p>
        ${cheerBox(s)}
        ${s.board ? '<section class="recap cheer-wall-phone" id="cheerWall" aria-label="Cheers" hidden></section>' : ''}
        ${myAwards(s)}
        ${recap(s)}
        ${finalStandings(s)}
      </div>`;
    app.querySelectorAll('[data-compare]').forEach(b => b.onclick = () => openCompare(b.dataset.compare, b));
    wireCheerBox();
    updateCheers(s);
  }

  // ---------- cheers: a few short messages for the big screen once the game is over ----------
  function cheerBox(s) {
    const max = s.cheerLength || 100;
    return `<section class="cheer-box" aria-labelledby="cheerTitle">
      <h3 id="cheerTitle">Cheer the table</h3>
      <p>${s.board ? 'Everyone sees it on their phone.' : 'Your message goes up on the big screen next to the podium.'}</p>
      <form id="cheerForm" autocomplete="off">
        <textarea id="cheerText" rows="2" maxlength="${max}" enterkeyhint="send" aria-label="Your cheer" placeholder="Great game, everyone!"></textarea>
        <div class="cheer-row">
          <span class="cheer-count num" id="cheerCount" aria-live="polite">0/${max}</span>
          <span class="cheer-left" id="cheerLeft"></span>
          <button class="btn plastic" type="submit" id="cheerSend">Send</button>
        </div>
        <div class="error" id="cheerError" role="alert"></div>
      </form>
      <p class="cheer-done" id="cheerDone" hidden>All your cheers are on their way. Thanks!</p>
      <ol class="my-cheers" id="myCheers" aria-label="Your cheers"></ol>
    </section>`;
  }

  function wireCheerBox() {
    const form = $('#cheerForm');
    if (!form) return;
    const input = $('#cheerText'), count = $('#cheerCount'), error = $('#cheerError'), sendBtn = $('#cheerSend');
    const max = +input.maxLength;
    const sync = () => {
      count.textContent = `${input.value.length}/${max}`;
      sendBtn.disabled = !input.value.trim();
    };
    input.oninput = () => { error.textContent = ''; sync(); };
    // Enter sends: a cheer is one line
    input.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } };
    form.onsubmit = async e => {
      e.preventDefault();
      const text = input.value.trim();
      if (!text) return;
      sendBtn.disabled = true;
      const err = await conn.invoke('SendCheer', text).catch(x => x.message);
      if (err) { error.textContent = err; sync(); return; }
      input.value = '';
      sync();
      input.blur();
    };
    sync();
  }

  // Refreshes the cheer parts in place (the rest of the final screen, and anything being typed, stays as it is).
  function updateCheers(s) {
    const left = s.cheersLeft ?? 0;
    const mine = s.myCheers || [];
    const form = $('#cheerForm');
    if (form) {
      form.hidden = left === 0;
      $('#cheerDone').hidden = left > 0;
      $('#cheerLeft').textContent = `${left} left`;
      $('#myCheers').innerHTML = mine.map(c => `<li class="${c.hidden ? 'gone' : ''}"><span class="t">${esc(c.text)}</span>${c.hidden ? '<small>Taken down by the host</small>' : ''}</li>`).join('');
    }
    const wall = $('#cheerWall');
    if (wall) {
      const list = [...(s.board?.cheers || [])].reverse();   // newest first
      wall.hidden = !list.length;
      wall.innerHTML = `<h3>Cheers</h3><ol>${list.map(c => `
        <li class="${c.player.id === s.me.id ? 'me-row' : ''}">${face(c.player)}<span class="nm">${esc(c.player.nickname)}</span><p>${esc(c.text)}</p></li>`).join('')}</ol>`;
    }
  }

  // ================= connection =================
  async function identify() {
    renderedKey = null;
    const id = localStorage.getItem(ID_KEY);
    if (id && await conn.invoke('Rejoin', id)) return;
    localStorage.removeItem(ID_KEY);
    showJoin();
  }
  // A banner while the connection is down, so players wait instead of reloading.
  const banner = $('#conn');
  const showBanner = text => { banner.textContent = text; banner.classList.remove('hidden'); };
  conn.onreconnecting(() => showBanner('Reconnecting… hang on, your answers are safe.'));
  conn.onreconnected(() => { banner.classList.add('hidden'); identify(); });
  conn.onclose(() => { showBanner('Connection lost. Trying again…'); setTimeout(start, 2000); });
  async function start() {
    try { await conn.start(); banner.classList.add('hidden'); await identify(); }
    catch { showBanner('Connection lost. Trying again…'); setTimeout(start, 2000); }
  }
  start();
  // The Christmas look loads alongside the connection; redraw once it is known (never mid-question, to keep a typed guess).
  Festive.ready.then(on => { if (on && state && state.phase !== 'Question') { renderedKey = null; render(); } });
})();
