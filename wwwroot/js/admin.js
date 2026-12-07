(() => {
  const { LETTERS, colourOf, esc, $, face, item, optClass, fmt, ICON, move, Countdown, renderTimer, connect, toast } = Qvizz;
  const conn = connect();
  const countdown = new Countdown();
  const stage = $('#stage');
  let state = null;
  let renderedKey = null;
  QvizzHistory.init(conn, () => state);
  const seen = new Set();   // players already seated in the lobby (only newcomers animate in)

  // ---------- fit the 1440×900 stage to any screen ----------
  function fit() {
    const s = Math.min(innerWidth / 1440, innerHeight / 900);
    stage.style.transform = `translate(-50%, -50%) scale(${s})`;
  }
  addEventListener('resize', fit);
  fit();

  // ---------- login ----------
  const PW_KEY = 'qvizz.adminPassword';
  async function login(password) {
    const ok = await conn.invoke('AdminLogin', password);
    if (ok) {
      sessionStorage.setItem(PW_KEY, password);
      $('#login').classList.add('hidden');
      $('#app').classList.remove('hidden');
      fit();
      if (state) fitNames();   // the screen may have been drawn while still hidden
    } else {
      sessionStorage.removeItem(PW_KEY);
      $('#loginError').textContent = 'That password is not right. Try again.';
    }
    return ok;
  }
  // The password can be typed before the connection to the server is up: wait for it (up to 10 s) instead of failing.
  async function connected() {
    for (let i = 0; i < 50 && conn.state !== signalR.HubConnectionState.Connected; i++) await new Promise(r => setTimeout(r, 200));
    return conn.state === signalR.HubConnectionState.Connected;
  }
  $('#login').addEventListener('submit', async e => {
    e.preventDefault();
    $('#loginError').textContent = '';
    if (!await connected()) {
      $('#loginError').textContent = 'Can\'t reach the game server yet. Check your connection and try again.';
      return;
    }
    login($('#password').value).catch(err => { $('#loginError').textContent = err.message; });
  });

  // ---------- host controls ----------
  const call = (method, ...args) => conn.invoke(method, ...args).catch(err => toast(err.message));
  document.addEventListener('click', e => {
    const kick = e.target.closest('[data-kick]');
    if (kick) {
      if (confirm(`Remove ${kick.dataset.name} from the game? They can join again under another name.`)) call('KickPlayer', kick.dataset.kick);
      return;
    }
    const hide = e.target.closest('[data-hide-cheer]');
    if (hide) {
      if (confirm(`Take down ${hide.dataset.name}'s cheer? It disappears from every screen.`)) call('HideCheer', hide.dataset.hideCheer);
      return;
    }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.confirm && !confirm(b.dataset.confirm)) return;
    b.disabled = true;
    call(b.dataset.act);
  });
  // No projector: the phones show everything too (applies at once on every screen)
  document.addEventListener('change', e => {
    if (e.target.matches('[data-phone-mode]')) call('SetPhoneMode', e.target.checked);
  });
  $('#resetBtn').onclick = () => {
    if (confirm('End this game and open a new lobby? Everyone has to join again. This game is kept in the archive.')) call('NewGame');
  };
  $('#endQBtn').onclick = () => {
    if (confirm('End this question now? Answers given so far are scored and the answer is shown.')) call('EndQuestion');
  };
  $('#fullBtn').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  $('#playersBtn').onclick = () => { $('#playersPanel').classList.toggle('hidden'); renderPlayersPanel(); };

  // Host-only list of everyone at the table, with a Remove button (works in any phase).
  function renderPlayersPanel() {
    const panel = $('#playersPanel');
    if (!state || panel.classList.contains('hidden')) { panel.innerHTML = ''; return; }
    const rows = [...state.players].sort((a, b) => a.seat - b.seat).map(p => `
      <li>${face(p)}<span class="nm">${esc(p.nickname)}</span><span class="num">${fmt(p.score)}</span>
        <button type="button" data-kick="${p.id}" data-name="${esc(p.nickname)}">Remove</button></li>`).join('');
    panel.innerHTML = `<h2>Players (${state.players.length})</h2>${rows ? `<ul>${rows}</ul>` : '<p>Nobody has joined yet.</p>'}`;
    Qvizz.fitNames(panel);
  }

  // ---------- rendering ----------
  conn.on('adminState', s => {
    state = s;
    $('#saveNote').classList.toggle('hidden', s.persistent);
    $('#endQBtn').classList.toggle('hidden', s.phase !== 'Question');
    renderPlayersPanel();
    render();
    QvizzHistory.onState(s);
  });

  function render() {
    const s = state;
    const key = `${s.phase}:${s.questionIndex}:${s.paused}`;
    if (key === renderedKey && s.phase !== 'Lobby') {
      const meta = $('#answered');
      if (meta && s.phase === 'Question') meta.innerHTML = lockedText(s);
      Cheers.sync(s);
      return;
    }
    renderedKey = key;
    countdown.stop();
    const asked = s.phase === 'Reading' || s.phase === 'Question' || s.phase === 'Reveal';
    stage.classList.toggle('centered', asked);
    stage.classList.toggle('with-image', asked && !!picOf(s));
    stage.classList.remove('pic-wide');
    Festive.calm(asked);
    switch (s.phase) {
      case 'Lobby': stage.innerHTML = Festive.stage('lobby') + lobby(s); break;
      case 'Countdown': countdownScreen(s); break;
      case 'Reading': readingScreen(s); break;
      case 'Question': questionScreen(s); break;
      case 'Reveal': revealScreen(s); break;
      case 'Leaderboard': stage.innerHTML = Festive.stage('standings') + standings(s); break;
      case 'Awards': stage.innerHTML = awards(s); break;
      case 'Departments': stage.innerHTML = Festive.stage('podium') + departmentPodium(s); break;
      case 'Finished': stage.innerHTML = Festive.stage('podium') + podium(s); break;
    }
    fitNames();
    Cheers.reset();   // the stage was rebuilt: the cheer slips go with it
    Cheers.sync(s);
    // Host paused the timer: freeze the clock and say so on the big screen.
    if (s.paused && (s.phase === 'Question' || s.phase === 'Countdown' || s.phase === 'Reading')) {
      countdown.stop();
      const t = $('#timer') || $('#cd');
      if (t) { t.textContent = Math.ceil(s.remainingMs / 1000); t.classList.remove('danger'); }
      stage.insertAdjacentHTML('beforeend', '<div class="paused-overlay"><b>Paused</b><span>The host will continue in a moment</span></div>');
    }
  }

  // ----- lobby: a big QR code in the middle, players scattered around it like pieces on a table -----
  // Seats are fixed spots left and right of the centre card, filled nearest-first, each with a small
  // tilt and nudge (stable per player, so nobody jumps around when others join).
  // Up to 40 players show their drawn faces; above that everyone becomes a compact name tag.
  const CARD = { left: 470, right: 970 };          // the centre column, kept clear
  const AREA = { top: 36, bottom: 864, edge: 34 };
  function seatSpots(tileW, tileH, bottom = AREA.bottom) {
    const spots = [];
    for (const [x0, x1] of [[AREA.edge, CARD.left - 16], [CARD.right + 16, 1440 - AREA.edge]]) {
      const cols = Math.floor((x1 - x0) / tileW), rows = Math.floor((bottom - AREA.top) / tileH);
      const cw = (x1 - x0) / cols, rh = (bottom - AREA.top) / rows;
      for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++)
        spots.push({ x: x0 + cw * (c + .5), y: AREA.top + rh * (r + .5) });
    }
    // nearest to the card first, so a small group gathers around the QR code
    return spots.sort((a, b) => Math.hypot(a.x - 720, (a.y - 450) * 1.6) - Math.hypot(b.x - 720, (b.y - 450) * 1.6));
  }
  const wobble = seat => { const h = Math.sin(seat * 12.9898) * 43758.5453; return h - Math.floor(h); };

  function lobby(s) {
    const n = s.players.length;
    const newest = n > 1 ? Math.max(...s.players.map(p => p.seat)) : -1;
    const bySeat = [...s.players].sort((a, b) => a.seat - b.seat);
    const cls = p => [p.avatarUrl ? '' : 'drawing', p.connected ? '' : 'offline', p.seat === newest ? 'new' : '', seen.has(p.id) ? '' : 'fresh'].join(' ');
    // a small remove button for the host, shown on hover / keyboard focus
    const kick = p => `<button type="button" class="kick" data-kick="${p.id}" data-name="${esc(p.nickname)}" aria-label="Remove ${esc(p.nickname)}">${ICON.cross('#14213d')}</button>`;

    // The biggest seat size that has a seat for everyone (never two players on one spot): faces up to 50 players,
    // name tags above that. The Christmas ticker takes the bottom 58px, so seats stop above it.
    const bottom = Festive.on ? 828 : AREA.bottom;
    const tiers = [
      { w: 150, h: 152, face: 92, name: 22, max: 18 },
      { w: 112, h: 116, face: 64, name: 17, max: 40 },
      { w: 100, h: 100, face: 54, name: 15, max: 50, nudge: .1 },
      { w: 196, h: 48, name: 20, tags: true, max: 68 },
      { w: 140, h: 40, name: 16, tags: true, max: Infinity }
    ];
    const tier = tiers.find(t => n <= t.max && seatSpots(t.w, t.h, bottom).length >= n) || tiers[tiers.length - 1];
    const spots = seatSpots(tier.w, tier.h, bottom);
    const nudge = tier.nudge ?? .18;   // tightly packed seats wobble less, so neighbours don't touch
    const pieces = bySeat.map((p, i) => {
      const spot = spots[i % spots.length], j = wobble(p.seat);
      const style = `left:${spot.x + (j - .5) * tier.w * nudge}px;top:${spot.y + (wobble(p.seat + 99) - .5) * tier.h * nudge}px;` +
        `--tilt:${(j - .5) * (tier.tags ? 6 : 10)}deg;--pc:${colourOf(p)};--face:${tier.face}px;--name:${tier.name}px;width:${tier.w - 14}px`;
      return tier.tags
        ? `<div class="piece tag ${cls(p)}" style="${style}"><i></i><span>${esc(p.nickname)}</span>${kick(p)}</div>`
        : `<div class="piece slot ${cls(p)}" style="${style};min-height:${tier.h - 14}px">${face(p)}<b>${esc(p.nickname)}</b>${p.avatarUrl ? '' : '<small>drawing…</small>'}${kick(p)}</div>`;
    }).join('');
    s.players.forEach(p => seen.add(p.id));

    const joinUrl = s.joinUrl || `${location.origin}/game`;
    const shown = joinUrl.replace(/^https?:\/\//, '');
    return `<div class="lobby">
      <div class="join-center">
        <div class="mark">Qvizz<i>.</i></div>
        <h1 class="quiz-name">${esc(s.quizTitle)}</h1>
        <div class="join">
          <h2>Scan to join</h2>
          <div class="qr">${qrSvg(joinUrl)}</div>
          <div class="url ${shown.length > 30 ? 'long' : ''}">${esc(shown).replace(/([./])/g, '$1<wbr>')}</div>
          <p class="steps">Pick a nickname, draw your face, ${s.phoneMode ? 'play along on your phone' : 'watch this screen'}.</p>
        </div>
        <div class="row-actions">
          <div class="count"><b>${n}</b>player${n === 1 ? '' : 's'} at the table</div>
          <div class="start-row">
            <button class="btn start plastic" data-act="StartQuiz" ${n ? '' : 'disabled'}>Start the game</button>
            ${Qvizz.phoneModeToggle(s.phoneMode)}
          </div>
        </div>
      </div>
      ${pieces}
    </div>`;
  }

  // Player names are always shown in full on every screen (shrunk, then wrapped if needed: Qvizz.fitNames).
  const fitNames = () => Qvizz.fitNames(stage);
  // Measurements depend on the web font: fit again once it has loaded.
  document.fonts?.ready.then(() => { if (state) fitNames(); });

  // QR code for the join address (qrcode-generator, loaded in admin.html).
  function qrSvg(url) {
    if (typeof qrcode !== 'function') return '';
    const qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    return qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true, alt: `QR code for ${url}` });
  }

  // ----- countdown -----
  function countdownScreen(s) {
    stage.innerHTML = `<div class="lobby">
      <div class="cd-title">The fun begins now!</div>
      <div class="deal"><div class="c"></div><div class="c"></div><div class="top"><b id="cd"></b></div></div>
      <div class="cd-sub">${s.questionCount} questions · ${s.players.length} players · phones ready</div>
    </div>`;
    countdown.start(s.remainingMs, secs => {
      const el = $('#cd');
      if (el && el.textContent !== String(secs)) { el.textContent = secs; el.classList.remove('flip'); void el.offsetWidth; el.classList.add('flip'); }
    });
  }

  // Question text size by length; next to a picture the column is narrower, so one step smaller.
  const qSize = (text, pic) => pic
    ? (text.length > 90 ? 34 : text.length > 55 ? 40 : 46)
    : (text.length > 110 ? 44 : text.length > 70 ? 52 : 60);

  // Questions with a picture: the picture big on the left, like a photo card laid on the board,
  // with the question and answers stacked on the right. The picture is shown whole (never cropped);
  // a blurred copy of it fills any spare space in the frame so portrait and landscape both look full.
  // Landscape pictures get the stacked arrangement: question on top, picture in the middle, answers (2×2) at the bottom.
  window.picShape = img => {
    // Number questions keep the side-by-side layout: their answer chart needs the height.
    const stage = img.closest('.stage');
    const wide = img.naturalWidth && img.naturalHeight && img.naturalWidth / img.naturalHeight > 1.2 && !stage?.querySelector('.chart');
    stage?.classList.toggle('pic-wide', !!wide);
  };

  // The picture beside the question; on the answer screen the explanation picture (if any) takes its place.
  const picOf = s => (s.phase === 'Reveal' && s.reveal?.explanationImage) || s.question?.image;

  function layout(s, content) {
    const img = picOf(s);
    if (!img) return content;
    const src = esc(img);
    return `<figure class="pic">
        <div class="frame"><div class="blur" style="background-image:url('${src}')"></div><img src="${src}" alt="" onload="picShape(this)"></div>
      </figure>
      <div class="q-side">${content}</div>`;
  }

  function lockedText(s) {
    const t = s.question?.type;
    const verb = t === 'Grouping' || t === 'Ordering' ? 'arranging' : t === 'ClosestNumber' ? 'guesses in' : 'locked in';
    return `<b>${s.answeredCount}</b> of ${s.players.filter(p => p.connected).length} ${verb}`;
  }

  function card(s, side, meta, extra = '') {
    const q = s.question;
    return `<section class="qcard" style="--qsize:${qSize(q.text, !!picOf(s))}px">
      <h1>${esc(q.text)}</h1>
      <div class="meta" id="answered">${meta}</div>${extra}
      <div class="clock">${side}</div>
    </section>`;
  }

  // ----- reading: the question and picture alone for a few seconds, the answers come after -----
  // The timer token counts down the reading time; the space where the answers will land waits for them.
  function readingScreen(s) {
    const clock = `<div class="tok" id="timer"></div><span>Q ${s.questionIndex + 1} / ${s.questionCount}</span>`;
    const secs = Math.max(0, s.remainingMs) / 1000;
    const waiting = `<div class="answers-soon"><p>Read the question. The answers are coming…</p><i class="drain" style="animation-duration:${secs}s"></i></div>`;
    stage.innerHTML = layout(s, card(s, clock, 'Answers in a moment') + waiting);
    countdown.start(s.remainingMs, n => { const t = $('#timer'); if (t) t.textContent = n; });
  }

  // ----- ordering: the items beside a rail whose two ends say what top and bottom mean -----
  // While the question runs the items are in the shuffled starting order (no place numbers: it isn't an answer);
  // on the reveal they stand in the right order, numbered, each with how many players put it in its place.
  function ladder(q, items, r) {
    const rail = q.topLabel || q.bottomLabel
      ? `<div class="rail"><b>${esc(q.topLabel || '')}</b><i aria-hidden="true"></i><b>${esc(q.bottomLabel || '')}</b></div>` : '';
    const rows = items.map((it, i) => `
      <div class="it ${r ? 'ok' : ''}">${r ? `<span class="n">${i + 1}</span>` : ''}${item(it)}${r && r.answeredPlayers
        ? `<em class="hits" title="players who put it here"><tt>${r.placedRight[i]}</tt>/${r.answeredPlayers}</em>` : ''}</div>`).join('');
    return `<div class="ladder ${rail ? '' : 'no-rail'}">${rail}<div class="rungs" style="--n:${items.length}">${rows}</div></div>`;
  }

  // A multiple-choice answer can carry a picture (e.g. a colleague's face) next to its text.
  const hasPics = q => (q.optionImages || []).some(Boolean);
  // answers that are only pictures (no text): big pictures in a 2x2 grid
  const picsOnly = q => hasPics(q) && q.options.every(o => !String(o || '').trim());
  const picClass = q => picsOnly(q) ? 'with-pics pics-only' : hasPics(q) ? 'with-pics' : '';
  const optPic = (q, i) => q.optionImages?.[i] ? `<img class="opic" src="${esc(q.optionImages[i])}" alt="">` : '';

  // ----- question -----
  function questionScreen(s) {
    const q = s.question;
    const clock = `<div class="tok" id="timer"></div><span>Q ${s.questionIndex + 1} / ${s.questionCount}</span>`;
    let body = '';
    if (q.type === 'MultipleChoice') {
      body = `<div class="book ${picClass(q)}">${q.options.map((o, i) => `
        <div class="row ${optClass(q.type, i)} plastic"><b class="tok">${LETTERS[i]}</b>${optPic(q, i)}<span class="txt">${esc(o)}</span></div>`).join('')}</div>`;
    } else if (q.type === 'TrueFalse') {
      body = `<div class="tf">${q.options.map((o, i) => `
        <div class="row ${optClass(q.type, i)} plastic"><b class="tok">${LETTERS[i]}</b>${optPic(q, i)}<span class="txt">${esc(o)}</span></div>`).join('')}</div>`;
    } else if (q.type === 'Grouping') {
      body = `<div class="cols">${q.groupLeft.map((l, i) => `
        <div class="it left"><span class="n">${i + 1}</span>${item(l)}</div><div class="it">${item(q.groupRight[i])}</div>`).join('')}</div>`;
    } else if (q.type === 'Ordering') {
      body = ladder(q, q.orderItems);
    } else {
      body = `<div class="chart"><h2>Type your guess on your phone</h2>
        <p>You can change it until the time runs out. The closest guess takes 100 points, then 90, 80…</p></div>`;
    }
    // No standings ticker while a question is running: players focus on the question.
    // Scores come back on the reveal and the standings screen.
    stage.innerHTML = layout(s, card(s, clock, lockedText(s)) + body);
    countdown.start(s.remainingMs, secs => renderTimer($('#timer'), secs));
  }

  // ----- reveal -----
  function nextButton(s) {
    const last = s.questionIndex === s.questionCount - 1;
    return `<button class="btn plastic" data-act="Next">${last ? 'Final results' : 'Standings'}</button>`;
  }

  function revealScreen(s) {
    const q = s.question, r = s.reveal;
    const firstNames = r.firstCorrect.map(p => esc(p.nickname)).join(', ');
    let body = '', meta = '';

    if (q.type === 'MultipleChoice' || q.type === 'TrueFalse') {
      meta = !r.answeredPlayers ? 'Nobody answered this one' : `<b>${r.correctPlayers}</b> of ${r.answeredPlayers} got it right${firstNames ? ` · first in: ${firstNames}` : ''}`;
      const total = Math.max(1, r.answeredPlayers);
      const rows = q.options.map((o, i) => {
        const win = i === r.correctIndex;
        const faces = win && r.firstCorrect.length
          ? `<span class="who">${r.firstCorrect.map(p => face(p)).join('')}${r.correctPlayers > r.firstCorrect.length ? `<em>+${r.correctPlayers - r.firstCorrect.length}</em>` : ''}</span>` : '';
        const tokColour = getComputedStyle(document.documentElement).getPropertyValue(q.type === 'TrueFalse' ? (i ? '--red' : '--blue') : ['--red', '--green', '--blue', '--ink'][i]);
        return `<div class="row ${optClass(q.type, i)} plastic ${win ? 'win' : 'out'}" data-v="${(r.optionCounts[i] / total) * 100}">
          <b class="tok">${win ? ICON.check(tokColour.trim()) : LETTERS[i]}</b>${optPic(q, i)}<span class="txt">${esc(o || r.optionNames?.[i] || '')}</span>
          <span class="chips">${faces}<b>${r.optionCounts[i]}</b></span><i class="vol"></i></div>`;
      }).join('');
      body = `<div class="${q.type === 'TrueFalse' ? 'tf' : 'book'} ${picClass(q)}">${rows}</div>`;
    } else if (q.type === 'Grouping') {
      meta = !r.answeredPlayers ? 'Nobody answered this one' : `<b>${r.correctPlayers}</b> of ${r.answeredPlayers} matched every pair${firstNames ? ` · first: ${firstNames}` : ''}`;
      body = `<div class="cols">${r.correctPairs.map((p, i) => `
        <div class="it left ok"><span class="n">${i + 1}</span>${item(p.left)}</div><div class="it">${item(p.right)}</div>`).join('')}</div>`;
    } else if (q.type === 'Ordering') {
      meta = !r.answeredPlayers ? 'Nobody answered this one' : `<b>${r.correctPlayers}</b> of ${r.answeredPlayers} got the whole order right${firstNames ? ` · first: ${firstNames}` : ''}`;
      body = ladder(q, r.correctOrder, r);
    } else {
      // Several players can be equally close with different guesses (2 over and 2 under): each gets their own guess.
      const best = r.closestGuesses[0];
      const winners = r.closestGuesses.filter(g => best && g.points === best.points);
      const byGuess = [...new Set(winners.map(g => g.guess))].map(v =>
        `<strong>${winners.filter(g => g.guess === v).map(g => esc(g.nickname)).join(', ')}</strong> guessed ${fmt(v)} (${offText(v, r.correctNumber)})`);
      meta = best ? `Closest: ${byGuess.join('; ')} · +${best.points}${winners.length > 1 ? ' each' : ''}` : 'Nobody guessed this time';
      body = numberReveal(q, r);
    }
    const why = r.explanation ? `<p class="explain"><span class="why">Why</span>${esc(r.explanation)}</p>` : '';
    stage.innerHTML = layout(s, card(s, nextButton(s), meta, why) + body);
    if (q.type === 'ClosestNumber') spreadPins();
    // grow the vote-volume bars once the rows are on screen
    requestAnimationFrame(() => requestAnimationFrame(() =>
      stage.querySelectorAll('.row[data-v] .vol').forEach(v => v.style.width = v.parentElement.dataset.v + '%')));
  }

  // How far a guess is from the right number: "3 over", "2.5 under" or "spot on".
  const offBy = (guess, correct) => Math.round((guess - correct) * 1e6) / 1e6;
  const offText = (guess, correct) => {
    const d = offBy(guess, correct);
    return d === 0 ? 'spot on' : `${fmt(Math.abs(d))} ${d > 0 ? 'over' : 'under'}`;
  };
  const offTag = (guess, correct) => {
    const d = offBy(guess, correct);
    return `<i class="off ${d === 0 ? 'exact' : ''}">(${d === 0 ? 'spot on' : `<tt>${fmt(Math.abs(d))}</tt> ${d > 0 ? 'over' : 'under'}`})</i>`;
  };

  function numberReveal(q, r) {
    const values = [...r.allGuesses, r.correctNumber];
    let lo = Math.min(0, ...values), hi = Math.max(...values);
    if (hi === lo) hi = lo + 1;
    const step = niceStep((hi - lo) / 4);
    lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    const at = v => ((v - lo) / (hi - lo)) * 100;
    const labels = [];
    for (let v = lo; v <= hi + step / 2; v += step) labels.push(`<span class="lbl" style="left:${at(v)}%">${fmt(v)}</span>`);
    const best = r.closestGuesses[0];
    // Everyone in the closest list gets their face on the line (the winners, tied ones included, in gold);
    // faces that would overlap stack upwards. Every other guess is a dot.
    const pinned = r.closestGuesses.map(g => ({ g, x: at(g.guess), win: g.points === best.points }));
    const rest = [...r.allGuesses];
    for (const p of pinned) { const i = rest.indexOf(p.g.guess); if (i >= 0) rest.splice(i, 1); }
    const stack = {};
    const dots = rest.map(g => {
      const k = Math.round(at(g) / 1.5); stack[k] = (stack[k] || 0) + 1;
      return `<i class="dot" style="left:${at(g)}%;bottom:${40 + stack[k] * 16}px"></i>`;
    }).join('');
    // a face sits on top of any pile of dots at its spot
    const pile = x => Math.min(7, Math.max(0, ...[-1, 0, 1].map(o => stack[Math.round(x / 1.5) + o] || 0)));
    const pins = pinned.map(p => `<div class="pin ${p.win ? 'win' : 'other'}" style="left:${p.x}%;bottom:${56 + pile(p.x) * 16}px" data-base="${56 + pile(p.x) * 16}">${face({ ...p.g })}<span>${fmt(p.g.guess)}</span></div>`).join('');
    return `<div class="chart">
      <div class="answer-big"><b>${fmt(r.correctNumber)}</b><span>${esc(q.unit || '')}</span></div>
      <ol class="closest">${r.closestGuesses.map(g => `<li>${face({ ...g })}<b>${esc(g.nickname)}</b><span>${fmt(g.guess)}</span>${offTag(g.guess, r.correctNumber)}<em>+${g.points}</em></li>`).join('')}</ol>
      <div class="axis"><div class="line"></div>${labels.join('')}
        <div class="target" style="left:${at(r.correctNumber)}%"></div>${dots}
        ${pins}
      </div></div>`;
  }
  // Faces on the number line that would cover each other move up a level (the winners come first and stay
  // lowest). One that still has no room two levels up becomes a plain dot.
  function spreadPins() {
    const first = stage.querySelector(".axis .pin");
    if (!first) return;
    // still hidden (behind the login): measure once it shows
    if (!first.getClientRects().length) { setTimeout(() => first.isConnected && spreadPins(), 250); return; }
    const placed = [];
    const hit = (a, b) => a.left < b.right - 2 && b.left < a.right - 2 && a.top < b.bottom - 2 && b.top < a.bottom - 2;
    const roof = stage.querySelector('.closest')?.getBoundingClientRect().bottom ?? -Infinity;   // never over the list
    for (const pin of stage.querySelectorAll('.axis .pin')) {
      const base = +pin.dataset.base, step = pin.offsetHeight + 8;
      let lvl = 0, rect, room = false;
      for (; lvl <= 2; lvl++) {
        pin.style.bottom = base + lvl * step + 'px';
        rect = pin.getBoundingClientRect();
        if (rect.top < roof) break;
        if (!placed.some(p => hit(p, rect))) { room = true; break; }
      }
      if (!room && pin.classList.contains('win')) { pin.style.bottom = base + 'px'; room = true; rect = pin.getBoundingClientRect(); }
      if (room) placed.push(rect);
      else pin.outerHTML = `<i class="dot" style="left:${pin.style.left};bottom:${base - 16}px"></i>`;
    }
  }

  function niceStep(raw) {
    const p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    return [1, 2, 2.5, 5, 10].map(m => m * p).find(v => v >= raw) || 10 * p;
  }

  // ----- standings -----
  // 3+ questions kept in a row: a small fire and the +5 streak bonus next to the name.
  const streak = p => p.streak >= 3
    ? `<span class="streak" title="${p.streak} in a row">🔥<small>+${p.streakBonus}</small></span>` : '';
  function standings(s) {
    const lines = s.leaderboard.map((p, i) => {
      const m = move(p);
      return `<div class="line ${i === 0 ? 'first' : ''}" style="animation-delay:${i * 80}ms">
        <span class="rank">${p.rank}</span><span class="move ${m.cls}">${m.icon}${m.n}</span>${face(p)}
        <span class="nm"><span class="nm-text">${esc(p.nickname)}</span>${streak(p)}</span><span class="chip ${p.gain - p.bonus - p.streakBonus ? '' : 'zero'}">+${p.gain - p.bonus - p.streakBonus}</span><span class="chip bonus ${p.bonus ? '' : 'zero'}">+${p.bonus}</span><span class="total">${fmt(p.score)}</span></div>`;
    }).join('');
    // trade of the round: biggest climb, then biggest gain
    const climber = [...s.players].sort((a, b) => ((b.prevRank - b.rank) - (a.prevRank - a.rank)) || (b.gain - a.gain))[0];
    const climb = climber ? climber.prevRank - climber.rank : 0;
    const played = s.questionIndex + 1, left = s.questionCount - played;
    return `<div class="standings">
      <h1>Standings<span>after Q ${played} / ${s.questionCount}</span></h1>
      <div class="sheet ${s.leaderboard.length > 5 ? 'dense' : ''}"><div class="head"><span>Rank</span><span></span><span></span><span>Player</span><span class="r">Answer</span><span class="r">Speed bonus</span><span class="r">Total</span></div>${lines}</div>
      <div class="side">
        ${climber ? `<div class="trade"><h2>Trade of the round</h2><div class="p">${face(climber)}<div><b>${esc(climber.nickname)}</b>
          <small>${climb > 0 ? `climbed ${climb} place${climb === 1 ? '' : 's'} with +${climber.gain}` : `+${climber.gain} this round`}</small></div></div></div>` : ''}
        <div class="pile"><div class="c"></div><div class="c"></div><div class="c"><div><b>${played}</b><span>card${played === 1 ? '' : 's'} played<br>${left} to go</span></div></div></div>
        <button class="btn next plastic" data-act="Next">Next question</button>
      </div>
    </div>`;
  }

  // ----- podium -----
  function podium(s) {
    const [first, second, third] = s.leaderboard;
    // Medal, colour and block height follow the rank, so tied players share gold (or silver).
    const look = {
      1: { medal: '#ffd36b', block: '#f2b705', h: 300 },
      2: { medal: '#eef1f6', block: '#c9ced8', h: 220 },
      3: { medal: '#e9a56c', block: '#d08a4e', h: 170 }
    };
    const place = (p, cls) => {
      if (!p) return '';
      const l = look[Math.min(p.rank, 3)];
      return `<div class="place ${cls}">${face(p)}<span class="nm">${esc(p.nickname)}</span>
      <div class="block" style="height:${l.h}px;background:${l.block}">${ICON.medal(l.medal)}<span class="pts">${fmt(p.score)}</span></div></div>`;
    };
    const champions = s.leaderboard.filter(p => p.rank === 1);
    const title = !first ? 'Game over'
      : champions.length === 1 ? `${esc(first.nickname)} takes the table!`
      : champions.length === 2 ? `${esc(champions[0].nickname)} and ${esc(champions[1].nickname)} share the table!`
      : `A ${champions.length}-way tie for the table!`;
    // places 4-10 under the podium; everyone else behind a small button (the full standings panel)
    const rest = s.players.slice(3, 10).map(p =>
      `<span class="pos"><span class="rk">${p.rank}</span>${face(p)}${esc(p.nickname)} <span class="num">${fmt(p.score)}</span></span>`).join('')
      + (s.players.length > 10 ? `<button type="button" class="pos more" data-hist="open:full">+${s.players.length - 10} more · all players</button>` : '');
    return `<div class="lobby finale">
      <div class="podium-title">${title}</div>
      <div class="podium">${place(second, 'p2')}${place(first, 'p1')}${place(third, 'p3')}</div>
      <div class="rest">${rest}</div>
      <div class="cheer-wall" id="cheerWall" aria-live="polite" aria-label="Cheers from the players"></div>
    </div>`;
  }

  // ----- cheers: the players' messages, pinned around the final podium like slips of paper -----
  // The podium has the screen to itself for a while (the server says how long: cheersInMs); then, once there is at
  // least one cheer, it shrinks into the middle column and the slips are laid on both sides of it.
  // At most 20 are on the table. A new cheer takes the place of the one that has been up longest, and every
  // 10 seconds the longest-shown slip makes way for one that hasn't been up (or has waited longest), so all of them get seen.
  const Cheers = (() => {
    const MAX = 20, ROTATE_MS = 10000, FADE_MS = 450;
    const AREA = { left: 40, right: 990, width: 410, top: 40, height: 820, gap: 18 };
    let slots = [];             // [{ id, el, since }]
    let list = [];              // the visible cheers from the server, oldest first
    let known = new Set();      // every cheer id seen so far
    let fresh = [];             // ids that arrived since the last sync, waiting for a slip
    let lastShown = new Map();  // id -> when it was last taken off the table
    let rotator = null, waiting = null;

    function reset() {
      slots = []; list = []; known = new Set(); fresh = []; lastShown = new Map();
      clearInterval(rotator); rotator = null;
      clearTimeout(waiting); waiting = null;
    }

    function sync(s) {
      const wall = $('#cheerWall');
      if (s.phase !== 'Finished' || !wall) { reset(); return; }
      clearTimeout(waiting);
      if (s.cheersInMs > 0) {   // the podium's moment: come back when it's over
        waiting = setTimeout(() => state && sync({ ...state, cheersInMs: 0 }), s.cheersInMs + 50);
        return;
      }
      list = s.cheers || [];
      const byId = new Map(list.map(c => [c.id, c]));
      for (const c of list) if (!known.has(c.id)) { known.add(c.id); fresh.push(c.id); }
      fresh = fresh.filter(id => byId.has(id));
      // taken down by the host: off the table at once
      const before = slots.length;
      slots = slots.filter(sl => byId.has(sl.id) || (sl.el.remove(), false));

      wall.closest('.finale').classList.toggle('with-cheers', list.length > 0);
      const target = Math.min(MAX, list.length);
      const grew = slots.length < target;
      while (slots.length < target) {
        const c = byId.get(next());
        const el = slip(c);
        wall.append(el);
        slots.push({ id: c.id, el, since: Date.now() });
      }
      // more newcomers than room: each takes the place of the slip that has been up longest
      while (fresh.length) {
        const id = fresh.shift();
        if (!slots.some(sl => sl.id === id)) swap(oldest(), byId.get(id), true);
      }
      if (grew || before !== slots.length) layout();

      if (list.length > MAX && !rotator) rotator = setInterval(rotate, ROTATE_MS);
      if (list.length <= MAX && rotator) { clearInterval(rotator); rotator = null; }
    }

    // The next cheer to put up: a newcomer first, otherwise the one off the table longest (never shown counts as longest).
    function next() {
      while (fresh.length) { const id = fresh.shift(); if (!slots.some(sl => sl.id === id)) return id; }
      const off = list.filter(c => !slots.some(sl => sl.id === c.id));
      off.sort((a, b) => (lastShown.get(a.id) ?? -1) - (lastShown.get(b.id) ?? -1));
      return off[0]?.id;
    }
    const oldest = () => slots.reduce((a, b) => (b.since < a.since ? b : a));

    function rotate() {
      const id = next();
      if (id) swap(oldest(), list.find(c => c.id === id), false);
    }

    // The slip fades out, takes the new message, is fitted, and fades back in.
    function swap(sl, c, isNew) {
      if (!sl || !c) return;
      lastShown.set(sl.id, Date.now());
      sl.id = c.id;
      sl.since = Date.now();
      sl.el.classList.add('out');
      setTimeout(() => {
        sl.el.innerHTML = slipInner(c);
        sl.el.classList.remove('out');
        sl.el.classList.toggle('new', isNew);
        if (isNew) settle(sl.el);
        Qvizz.fitNames(sl.el);
        fitText(sl.el);
      }, FADE_MS);
    }
    // a just-arrived cheer wears the gold ring for a few seconds
    const settle = el => setTimeout(() => el.classList.remove('new'), 6000);

    const slipInner = c => `
      <div class="who">${face(c.player)}<b class="nm">${esc(c.player.nickname)}</b></div>
      <p class="txt">${esc(c.text)}</p>
      <button type="button" class="kick" data-hide-cheer="${c.id}" data-name="${esc(c.player.nickname)}" aria-label="Take down ${esc(c.player.nickname)}'s cheer">${ICON.cross('#14213d')}</button>`;

    function slip(c) {
      const el = document.createElement('div');
      el.className = 'cheer new';
      el.innerHTML = slipInner(c);
      settle(el);
      return el;
    }

    // Slips stand in one or two columns on each side of the podium, alternating left and right, sized to how many there are.
    function layout() {
      const n = slots.length;
      if (!n) return;
      const perSide = Math.ceil(n / 2);
      const cols = perSide <= 3 ? 1 : 2;
      const rows = Math.ceil(perSide / cols);
      const w = (AREA.width - (cols - 1) * AREA.gap) / cols;
      const h = Math.min(250, (AREA.height - (rows - 1) * AREA.gap) / rows);
      const top = AREA.top + (AREA.height - (rows * h + (rows - 1) * AREA.gap)) / 2;
      slots.forEach((sl, i) => {
        const side = i % 2, j = Math.floor(i / 2);
        // the column next to the podium fills first
        const col = cols === 1 ? 0 : side === 0 ? 1 - (j % 2) : j % 2;
        const row = Math.floor(j / cols);
        const x = (side === 0 ? AREA.left : AREA.right) + col * (w + AREA.gap);
        Object.assign(sl.el.style, {
          left: x + 'px', top: top + row * (h + AREA.gap) + 'px', width: w + 'px', height: h + 'px'
        });
        sl.el.style.setProperty('--tilt', ((wobble(i + 7) - .5) * 5).toFixed(2) + 'deg');
        // small slips (a full table): a slimmer face-and-name line leaves the message the room it needs
        sl.el.classList.toggle('compact', h < 190);
        Qvizz.fitNames(sl.el);
        fitText(sl.el);
      });
    }

    // The message is never cut off: start big (a short cheer stays big) and step down only until it fits the slip.
    function fitText(el) {
      const p = el.querySelector('.txt');
      if (!p || !el.getClientRects().length) return;
      let size = Math.min(44, Math.round(el.clientHeight / 3.2));
      p.style.fontSize = size + 'px';
      const over = () => p.scrollHeight > p.clientHeight + 1 || p.scrollWidth > p.clientWidth + 1;
      // 11px is the floor: only a full table of 100-character cheers gets near it, and smaller beats cut off
      while (size > 11 && over()) p.style.fontSize = --size + 'px';
    }

    return { sync, reset };
  })();
  // ----- department podium: the top 3 departments by average points per player -----
  function departmentPodium(s) {
    const list = s.departmentResults || [];
    const [first, second, third] = list;
    const look = { 1: { medal: '#ffd36b', block: '#f2b705', h: 300 }, 2: { medal: '#eef1f6', block: '#c9ced8', h: 220 }, 3: { medal: '#e9a56c', block: '#d08a4e', h: 170 } };
    const place = (d, cls) => {
      if (!d) return '';
      const l = look[Math.min(d.rank, 3)];
      return `<div class="place ${cls}"><span class="dept-disc" style="--dc:${esc(d.color)}"><b>${d.players}</b><small>player${d.players === 1 ? '' : 's'}</small></span>
        <span class="nm">${esc(d.name)}</span>
        <div class="block" style="height:${l.h}px;background:${l.block}">${ICON.medal(l.medal)}<span class="pts">${d.average.toFixed(2)}</span><span class="avg">avg points</span></div></div>`;
    };
    const rest = list.slice(3).map(d =>
      `<span class="pos"><span class="rk">${d.rank}</span><i class="dot" style="background:${esc(d.color)}"></i>${esc(d.name)} <span class="num">${d.average.toFixed(2)}</span></span>`).join('');
    return `<div class="lobby dept-podium">
      <div class="podium-title">Top departments<small>Average points per player</small></div>
      <div class="podium">${place(second, 'p2')}${place(first, 'p1')}${place(third, 'p3')}</div>
      <div class="rest">${rest}</div>
      <button class="btn plastic next-podium" data-act="Next">Final podium</button>
    </div>`;
  }

  // ----- awards: one trophy card per award, revealed one after another -----
  function awards(s) {
    const cards = s.awards.map((a, i) => `
      <article class="award" style="animation-delay:${300 + i * 450}ms">
        <h2>${esc(a.title)}</h2>
        <p class="blurb">${esc(a.blurb)}</p>
        ${face(a.winner)}
        <b class="nm">${esc(a.winner.nickname)}</b>
        <span class="stat">${esc(a.stat)}</span>
      </article>`).join('');
    return `<div class="lobby awards-screen">
      <h1 class="awards-title">And the awards go to…</h1>
      <div class="award-grid ${s.awards.length <= 4 ? 'few' : ''}">${cards}</div>
      <button class="btn plastic next-podium" data-act="Next">${s.departmentPodium ? 'Department podium' : 'Final podium'}</button>
    </div>`;
  }

  // ---------- connection ----------
  conn.onreconnected(() => {
    renderedKey = null;
    const pw = sessionStorage.getItem(PW_KEY);
    if (pw) login(pw);
  });
  conn.onclose(() => setTimeout(start, 3000));
  async function start() {
    try {
      await conn.start();
      const pw = sessionStorage.getItem(PW_KEY);
      if (pw) await login(pw);
    } catch {
      setTimeout(start, 3000);
    }
  }
  start();
  // The Christmas look loads alongside the connection; redraw once it is known so hats and garland appear.
  Festive.ready.then(on => { if (on && state) { renderedKey = null; render(); } });
})();
