// Draws a take on a grid: one lane per kit piece, bars/beats/16ths across.
// Hi-hat: filled = closed, ring = open, × = pedal. Diamond = snare rim / ride bell.
(function () {
  'use strict';
  const { PIECES, zoneById } = window.DrumKit;

  const LANE_ORDER = ['crash1', 'crash2', 'ride', 'hihat', 'tom1', 'tom2', 'tom3', 'tom4', 'snare', 'kick'];
  const LABEL_W = 70, LANE_H = 26, TOP = 22, BAR_W = 320;

  function create(canvas, scroller) {
    let take = null;      // { bpm, beatsPerBar, bars, hits:[{t, zone, velocity, openness}] }
    let playhead = null;  // ms from take start, or null
    let lanes = LANE_ORDER;
    let dots = [];
    const tip = document.createElement('div');
    tip.className = 'chart-tip'; tip.hidden = true;
    scroller.style.position = 'relative'; scroller.appendChild(tip);
    canvas.addEventListener('mousemove', e => {
      const r = canvas.getBoundingClientRect();
      const mx = e.clientX - r.left, my = e.clientY - r.top;
      let best = null, bd = 10;
      dots.forEach(d => { const dd = Math.hypot(d.x - mx, d.y - my); if (dd < bd) { bd = dd; best = d; } });
      const info = best && window.DrumReport && window.DrumReport.infoFor(best.h);
      if (!info) { tip.hidden = true; return; }
      tip.hidden = false; tip.textContent = `${(zoneById[best.h.zone] || {}).label || ''} · ${info}`;
      tip.style.left = `${best.x + 12}px`; tip.style.top = `${best.y - 10}px`;
    });
    canvas.addEventListener('mouseleave', () => { tip.hidden = true; });
    // Click anywhere on the take to play from that beat onwards.
    let onSeek = null;
    canvas.addEventListener('click', e => {
      if (!onSeek || !take) return;
      const x = e.clientX - canvas.getBoundingClientRect().left;
      if (x < LABEL_W) return;
      const beatMs = 60000 / take.bpm;
      const ms = Math.max(0, Math.floor(((x - LABEL_W) / BAR_W) * msPerBar() / beatMs) * beatMs);
      onSeek(ms);
    });

    function setLanes(usedPieces) {
      lanes = LANE_ORDER.filter(p => usedPieces.has(p));
      if (!lanes.length) lanes = LANE_ORDER;
    }

    function msPerBar() { return (60000 / take.bpm) * take.beatsPerBar; }
    function xFor(t) { return LABEL_W + (t / msPerBar()) * BAR_W; }

    function draw() {
      const dpr = window.devicePixelRatio || 1;
      const bars = take ? Math.max(take.bars, 1) : 4;
      const cssW = Math.max(scroller.clientWidth, LABEL_W + bars * BAR_W + 20);
      const cssH = TOP + lanes.length * LANE_H + 8;
      canvas.style.width = cssW + 'px'; canvas.style.height = cssH + 'px';
      canvas.width = Math.round(cssW * dpr); canvas.height = Math.round(cssH * dpr);
      const g = canvas.getContext('2d');
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.fillStyle = '#14181d'; g.fillRect(0, 0, cssW, cssH);

      // Lanes
      lanes.forEach((p, i) => {
        const y = TOP + i * LANE_H;
        if (i % 2 === 0) { g.fillStyle = '#181d23'; g.fillRect(LABEL_W, y, cssW - LABEL_W, LANE_H); }
        g.fillStyle = '#8b95a3'; g.font = '12px -apple-system, sans-serif'; g.textBaseline = 'middle';
        g.fillText((PIECES.find(x => x.id === p) || {}).label || p, 8, y + LANE_H / 2);
      });
      if (!take) return;

      // Grid: 16ths faint, beats medium, bars strong, bar numbers on top
      const beatsPerBar = take.beatsPerBar;
      const steps = bars * beatsPerBar * 4;
      for (let s = 0; s <= steps; s++) {
        const x = LABEL_W + (s / (beatsPerBar * 4)) * BAR_W;
        g.strokeStyle = s % (beatsPerBar * 4) === 0 ? '#4a5563' : s % 4 === 0 ? '#2c343e' : '#1f252c';
        g.beginPath(); g.moveTo(x + 0.5, TOP); g.lineTo(x + 0.5, cssH - 8); g.stroke();
        if (s % (beatsPerBar * 4) === 0 && s < steps) {
          g.fillStyle = '#8b95a3'; g.fillText(String(s / (beatsPerBar * 4) + 1), x + 4, 11);
        }
      }

      // Groove notes you were meant to play (play-along takes): faint outlined squares
      const res = window.DrumReport && window.DrumReport.result && window.DrumReport.result();
      if (res && res.match && take.groove && take.id && window.DrumReport.takeId() === take.id) {
        g.strokeStyle = '#6b7685'; g.lineWidth = 1.5;
        res.match.expectedEvents.forEach(e => {
          const lane = lanes.indexOf(e.piece);
          if (lane < 0) return;
          const x = xFor(e.t), y = TOP + lane * LANE_H + LANE_H / 2, s = e.accent ? 9 : 7;
          g.strokeRect(x - s, y - s, s * 2, s * 2);
          if (e.zone === 'hh_open') { g.beginPath(); g.arc(x, y - s - 4, 2, 0, Math.PI * 2); g.stroke(); }
        });
      }

      // Hits (coloured by timing when the report asks for it)
      const colourFn = window.DrumReport && window.DrumReport.colourFor;
      dots = [];
      take.hits.forEach(h => {
        const zone = zoneById[h.zone];
        if (!zone) return;
        const lane = lanes.indexOf(zone.piece);
        if (lane < 0 || h.t < -50) return;
        const x = xFor(h.t), y = TOP + lane * LANE_H + LANE_H / 2;
        const r = 3 + 6 * (h.velocity / 127);
        const played = playhead != null && h.t <= playhead;
        const col = played ? '#ffffff' : (colourFn && colourFn(h)) || '#ffb020';
        dots.push({ x, y, h });
        g.globalAlpha = 0.45 + 0.55 * (h.velocity / 127);
        g.fillStyle = col; g.strokeStyle = col; g.lineWidth = 2;
        if (h.zone === 'hh_open') { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke(); }
        else if (h.zone === 'hh_pedal') { g.beginPath(); g.moveTo(x - r, y - r); g.lineTo(x + r, y + r); g.moveTo(x + r, y - r); g.lineTo(x - r, y + r); g.stroke(); }
        else if (h.zone === 'snare_rim' || h.zone === 'ride_bell') { g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r, y); g.lineTo(x, y + r); g.lineTo(x - r, y); g.closePath(); g.fill(); }
        else { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); }
        g.globalAlpha = 1;
      });

      if (playhead != null) {
        const x = xFor(playhead);
        g.strokeStyle = '#3fb950'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(x, TOP - 4); g.lineTo(x, cssH - 4); g.stroke();
        // Keep the playhead in view
        if (x > scroller.scrollLeft + scroller.clientWidth - 60 || x < scroller.scrollLeft + LABEL_W) {
          scroller.scrollLeft = Math.max(0, x - LABEL_W - 40);
        }
      }
    }

    return {
      show(t, usedPieces) { take = t; if (usedPieces) setLanes(usedPieces); draw(); },
      setPlayhead(ms) { playhead = ms; draw(); },
      redraw: draw,
      onSeek(fn) { onSeek = fn; canvas.style.cursor = fn ? 'pointer' : ''; },
    };
  }

  window.DrumTimeline = { create };
})();
