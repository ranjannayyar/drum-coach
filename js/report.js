// Slice 3: the timing report shown under a take.
(function () {
  'use strict';
  const AN = window.DrumAnalysis;
  const $ = s => document.querySelector(s);
  const els = {
    root: $('#report'), body: $('#report-body'), grid: $('#report-grid'), colour: $('#report-colour'),
    chart: $('#offset-chart'), chartWrap: $('#offset-chart-wrap'), tip: $('#chart-tip'),
  };
  // Instrument colours (validated categorical slots on the dark surface); others fold into grey.
  const PIECE_COLOUR = { hihat: '#338ced', snare: '#e76624', kick: '#00a888' };
  const OTHER = '#8b95a3';
  // Diverging early/late colours for the grid view; on time stays neutral.
  const EARLY = '#338ced', LATE = '#eb6263', ON = '#d0d7de';

  let current = null; // { take, latencyMs, result }
  let onColoursChanged = null;
  let points = [];

  const fmtOff = ms => {
    const r = Math.round(ms);
    if (Math.abs(r) <= 2) return 'on time';
    return `${Math.abs(r)} ms ${r < 0 ? 'early' : 'late'}`;
  };
  const pct = x => `${Math.round(x * 100)}%`;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function colourFor(hit) {
    if (!current || !current.result || !els.colour.checked) return null;
    const e = current.byHit.get(hit);
    if (!e) return null;
    return Math.abs(e.off) <= AN.ON_TIME_MS ? ON : e.off < 0 ? EARLY : LATE;
  }
  function infoFor(hit) {
    if (!current || !current.byHit) return null;
    const e = current.byHit.get(hit);
    return e ? `${e.pos} · ${fmtOff(e.off)} · velocity ${e.velocity}` : null;
  }

  function show(take, latencyMs) {
    if (!take) { els.root.hidden = true; current = null; if (window.DrumCoach) window.DrumCoach.show(null); return; }
    const result = AN.analyze(take, { grid: els.grid.value, latencyMs });
    current = { take, latencyMs, result, byHit: new Map(result ? result.hits.map(h => [h.hit, h]) : []) };
    els.root.hidden = false;
    if (window.DrumCoach) window.DrumCoach.show(take, result);
    if (!result) { els.body.innerHTML = '<p class="muted">No recognised hits in this take.</p>'; return; }
    render();
    if (onColoursChanged) onColoursChanged();
  }

  function render() {
    const r = current.result;
    const tile = (label, value, sub) => `<div class="tile"><div class="tile-label">${label}</div><div class="tile-value">${value}</div><div class="tile-sub muted">${sub}</div></div>`;
    const avg = Math.round(r.meanOff);
    const free = !!current.take.free;
    const rows = r.pieces.map(p => `<tr>
        <td><span class="swatch" style="background:${PIECE_COLOUR[p.piece] || OTHER}"></span>${esc(p.name)}</td>
        <td>${p.n}</td><td>${fmtOff(p.meanOff)}</td><td>±${Math.round(p.sdOff)} ms</td><td>${pct(p.onTime)}</td>
        <td>${Math.round(p.velMean)}</td><td>${p.velCv < 0.12 ? 'even' : p.velCv < 0.25 ? 'some variation' : 'uneven'} (±${Math.round(p.velCv * 100)}%)</td></tr>`).join('');
    const flagged = r.flagged.slice(0, 8).map(h => `<li><strong>${esc(AN_NAME(h.piece))}</strong> · ${esc(h.pos)} · ${fmtOff(h.off)}</li>`).join('');
    let accents = '';
    if (r.hatAccents) {
      const max = Math.max(...r.hatAccents.map(a => a.vel || 0), 1);
      accents = `<div class="report-block"><h4>Hi-hat volume by position</h4>
        <p class="muted small">Average velocity of hi-hat hits on each part of the beat. Useful for checking accents in syncopated patterns.</p>
        <div class="accents">${r.hatAccents.map(a => `<div class="accent"><div class="accent-bar"><div style="height:${a.vel ? (a.vel / max) * 100 : 0}%"></div></div>
          <div class="accent-val">${a.vel ? Math.round(a.vel) : '–'}</div><div class="muted small">${esc(a.label)}</div><div class="muted small">${a.n} hit${a.n === 1 ? '' : 's'}</div></div>`).join('')}</div></div>`;
    }
    els.body.innerHTML = `
      ${r.match ? `<p class="groove-line">Play-along: <strong>${esc(current.take.groove.name)}</strong>${current.take.groove.mute.length ? ` · your part: ${esc(current.take.groove.mute.join(', ').replace('hh_pedal', 'hi-hat foot').replace('hihat', 'hi-hat'))}` : ''}</p>` : ''}
      <div class="tiles${r.match ? ' five' : ''}">
        ${r.match ? tile('Pattern', pct(r.match.score), `${r.match.matched} of ${r.match.expected} notes played`) : ''}
        ${tile('On time', pct(r.onTime), `hits within ±${AN.ON_TIME_MS} ms`)}
        ${free ? '' : tile('Average', Math.abs(avg) <= 2 ? 'on the click' : `${Math.abs(avg)} ms ${avg < 0 ? 'early' : 'late'}`, avg < -2 ? 'ahead of the beat' : avg > 2 ? 'behind the beat' : '')}
        ${tile('Consistency', `±${Math.round(r.sdOff)} ms`, r.sdOff < 10 ? 'tight' : r.sdOff < 20 ? 'okay' : 'loose')}
        ${tile('Tempo', `${Math.round(r.bpmPlayed)} BPM`, free ? 'worked out from your playing' : `click was ${current.take.bpm} BPM`)}
      </div>
      ${free ? `<p class="free-line small">Recorded without the app click. Bar 1 was put where your groove seems to start. Wrong beat?
        <button class="small-btn" data-move="-1">◀ Move bar 1 a beat earlier</button> <button class="small-btn" data-move="1">Move bar 1 a beat later ▶</button></p>` : ''}
      <ul class="summary">${r.summary.map(l => `<li>${esc(l)}</li>`).join('')}</ul>
      <p class="muted small">Measured against ${esc(r.gridLabel)}${free ? ' on a steady pulse fitted to your playing, so early and late mean against your own average tempo' : current.latencyMs ? `, with ${current.latencyMs} ms latency correction` : ', with no latency correction (run "Check latency" once for fairer numbers)'}.</p>
      <div class="report-block"><h4>By drum</h4>
        <div class="log-wrap"><table><thead><tr><th>Drum</th><th>Hits</th><th>Average</th><th>Spread</th><th>On time</th><th>Avg velocity</th><th>Velocity evenness</th></tr></thead><tbody>${rows}</tbody></table></div>
      </div>
      <div class="report-block"><h4>Early or late, hit by hit</h4>
        <div class="legend-row">${Object.keys(PIECE_COLOUR).filter(k => r.pieces.some(p => p.piece === k)).map(k => `<span><span class="swatch" style="background:${PIECE_COLOUR[k]}"></span>${AN_NAME(k)}</span>`).join('')}
          ${r.pieces.some(p => !PIECE_COLOUR[p.piece]) ? `<span><span class="swatch" style="background:${OTHER}"></span>Other drums</span>` : ''}
          <span class="muted">Shaded band = on time (±${AN.ON_TIME_MS} ms)</span></div>
      </div>
      ${r.match && r.match.missed.length ? `<div class="report-block"><h4>Missed groove notes</h4><ul class="flagged">${r.match.missed.slice(0, 10).map(m => `<li><strong>${esc(AN_NAME(m.piece))}</strong> · ${esc(m.pos)}</li>`).join('')}${r.match.missed.length > 10 ? `<li class="muted">…and ${r.match.missed.length - 10} more</li>` : ''}</ul></div>` : ''}
      ${flagged ? `<div class="report-block"><h4>Hits furthest off (over ${AN.FLAG_MS} ms)</h4><ul class="flagged">${flagged}</ul></div>` : ''}
      ${accents}`;
    // Move the chart canvas in under its heading.
    const blocks = els.body.querySelectorAll('.report-block');
    blocks[1].appendChild(els.chartWrap);
    els.chartWrap.hidden = false;
    drawChart();
  }

  function AN_NAME(piece) { return { hihat: 'Hi-hat', snare: 'Snare', kick: 'Kick', tom1: 'Tom 1', tom2: 'Tom 2', tom3: 'Tom 3', tom4: 'Floor tom', crash1: 'Crash 1', crash2: 'Crash 2', ride: 'Ride' }[piece] || piece; }

  function drawChart() {
    const r = current.result, take = current.take;
    const dpr = window.devicePixelRatio || 1;
    const W = els.chartWrap.clientWidth || 800, H = 240;
    const L = 64, R = 12, T = 14, B = 28;
    const c = els.chart; c.style.width = W + 'px'; c.style.height = H + 'px';
    c.width = W * dpr; c.height = H * dpr;
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#14181d'; g.fillRect(0, 0, W, H);
    const lim = Math.max(40, Math.min(160, Math.ceil(Math.max(...r.hits.map(h => Math.abs(h.off))) / 20) * 20));
    const barMs = (60000 / take.bpm) * take.beatsPerBar;
    const x = t => L + (t / (take.bars * barMs)) * (W - L - R);
    const y = off => T + (1 - (off + lim) / (2 * lim)) * (H - T - B);
    // on-time band, zero line, gridlines
    g.fillStyle = 'rgba(208,215,222,0.07)'; g.fillRect(L, y(AN.ON_TIME_MS), W - L - R, y(-AN.ON_TIME_MS) - y(AN.ON_TIME_MS));
    g.font = '11px -apple-system, sans-serif'; g.textBaseline = 'middle'; g.fillStyle = '#8b95a3';
    const step = lim > 80 ? 50 : 20;
    for (let v = -Math.floor(lim / step) * step; v <= lim; v += step) {
      g.strokeStyle = v === 0 ? '#4a5563' : '#232a32'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(L, Math.round(y(v)) + 0.5); g.lineTo(W - R, Math.round(y(v)) + 0.5); g.stroke();
      g.textAlign = 'right'; g.fillText(v === 0 ? '0' : `${Math.abs(v)}`, L - 6, y(v));
    }
    g.save(); g.translate(14, T + (H - T - B) / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center';
    g.fillText('← early   ms   late →', 0, 0); g.restore();
    g.textAlign = 'center';
    for (let b = 0; b <= take.bars; b++) {
      g.strokeStyle = '#232a32'; g.beginPath(); g.moveTo(x(b * barMs) + 0.5, T); g.lineTo(x(b * barMs) + 0.5, H - B); g.stroke();
      if (b < take.bars) g.fillText(`bar ${b + 1}`, x((b + 0.5) * barMs), H - 12);
    }
    points = [];
    r.hits.forEach(h => {
      const px = x(Math.max(0, h.gridT)), py = y(Math.max(-lim, Math.min(lim, h.off)));
      g.beginPath(); g.arc(px, py, 4.5, 0, Math.PI * 2);
      g.fillStyle = PIECE_COLOUR[h.piece] || OTHER; g.fill();
      g.lineWidth = 2; g.strokeStyle = '#14181d'; g.stroke();
      points.push({ px, py, h });
    });
  }

  els.chart.addEventListener('mousemove', e => {
    const rect = els.chart.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    let best = null, bd = 12;
    points.forEach(p => { const d = Math.hypot(p.px - mx, p.py - my); if (d < bd) { bd = d; best = p; } });
    if (!best) { els.tip.hidden = true; return; }
    els.tip.hidden = false;
    els.tip.textContent = `${AN_NAME(best.h.piece)} · ${best.h.pos} · ${fmtOff(best.h.off)} · velocity ${best.h.velocity}`;
    els.tip.style.left = `${best.px + 12}px`; els.tip.style.top = `${best.py - 10}px`;
  });
  els.chart.addEventListener('mouseleave', () => { els.tip.hidden = true; });
  els.grid.addEventListener('change', () => current && show(current.take, current.latencyMs));
  els.body.addEventListener('click', e => {
    const b = e.target.closest('[data-move]');
    if (b && current && window.DrumRecorder) window.DrumRecorder.moveDownbeat(current.take, Number(b.dataset.move));
  });
  els.colour.addEventListener('change', () => onColoursChanged && onColoursChanged());
  window.addEventListener('resize', () => current && current.result && drawChart());

  window.DrumReport = {
    show, colourFor, infoFor,
    onColours(fn) { onColoursChanged = fn; },
    result: () => current && current.result,
    takeId: () => current && current.take && current.take.id,
    current: () => current,
  };
})();
