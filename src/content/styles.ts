// All UI styles live inside a shadow root so YouTube's CSS can't touch them (and vice versa).

export const AR_FONT = `"Noto Naskh Arabic", "Noto Sans Arabic", "Amiri", "Geeza Pro", "Segoe UI", "Arial", sans-serif`;
export const UI_FONT = `Inter, "SF Pro Text", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;

export const PANEL_CSS = /* css */ `
:host { all: initial; }
* { box-sizing: border-box; }
.root {
  --glass: rgba(14, 20, 19, 0.78);
  --glass-strong: rgba(10, 15, 14, 0.9);
  --line: rgba(255, 255, 255, 0.09);
  --text: #f2f7f5;
  --muted: #93a8a1;
  --accent: #10b981;
  --accent-2: #14b8a6;
  --gold: #f4c76a;
  --danger: #f87171;
  font-family: ${UI_FONT};
  color: var(--text);
  -webkit-font-smoothing: antialiased;
}

/* ---------- Edge tab ---------- */
.tab {
  position: fixed; right: 0; z-index: 2147483646;
  width: 46px; height: 136px; padding: 12px 0 14px;
  display: flex; flex-direction: column; align-items: center; gap: 10px;
  border-radius: 18px 0 0 18px;
  background: linear-gradient(165deg, rgba(16,185,129,0.95), rgba(13,148,136,0.95) 55%, rgba(15,94,89,0.97));
  box-shadow: -6px 10px 30px rgba(0,0,0,0.35), inset 1px 1px 0 rgba(255,255,255,0.25);
  cursor: pointer; user-select: none; touch-action: none;
  transition: transform .25s cubic-bezier(.2,.8,.2,1), box-shadow .25s, opacity .25s, width .25s;
}
.tab:hover { transform: translateX(-4px); width: 50px; box-shadow: -10px 14px 36px rgba(0,0,0,0.42), inset 1px 1px 0 rgba(255,255,255,0.3); }
.tab.dragging { transition: none; cursor: grabbing; }
.tab.hidden { opacity: 0; pointer-events: none; transform: translateX(30px); }
.tab .glyph {
  width: 30px; height: 30px; border-radius: 10px; display: grid; place-items: center;
  background: rgba(255,255,255,0.18); color: #fff;
  font-family: ${AR_FONT}; font-size: 20px; line-height: 1; padding-bottom: 3px;
}
.tab .word { writing-mode: vertical-rl; transform: rotate(180deg); font-size: 11px; font-weight: 700; letter-spacing: .22em; color: rgba(255,255,255,0.92); }
.tab .pulse { width: 8px; height: 8px; border-radius: 50%; background: rgba(255,255,255,0.35); margin-top: auto; }
.tab.live .pulse { background: #fff; box-shadow: 0 0 0 0 rgba(255,255,255,.7); animation: pulse 1.6s infinite; }
@keyframes pulse { 0% { box-shadow: 0 0 0 0 rgba(255,255,255,.6);} 70% { box-shadow: 0 0 0 8px rgba(255,255,255,0);} 100% { box-shadow: 0 0 0 0 rgba(255,255,255,0);} }

/* ---------- Panel ---------- */
.panel {
  position: fixed; right: 16px; top: 50%; z-index: 2147483647;
  width: 384px; height: min(660px, calc(100vh - 96px));
  display: flex; flex-direction: column;
  border-radius: 24px; overflow: hidden;
  background: var(--glass);
  backdrop-filter: blur(22px) saturate(150%); -webkit-backdrop-filter: blur(22px) saturate(150%);
  border: 1px solid var(--line);
  box-shadow: 0 30px 80px rgba(0,0,0,0.5), 0 0 0 1px rgba(0,0,0,0.2), inset 0 1px 0 rgba(255,255,255,0.06);
  transform: translate(28px, -50%) scale(.98); opacity: 0; pointer-events: none;
  transition: transform .32s cubic-bezier(.2,.9,.2,1), opacity .22s ease;
}
.panel.open { transform: translate(0, -50%) scale(1); opacity: 1; pointer-events: auto; }
.panel::before { /* soft aurora glow */
  content: ""; position: absolute; inset: -40% -30% auto auto; width: 320px; height: 320px; pointer-events: none;
  background: radial-gradient(circle, rgba(16,185,129,0.22), transparent 65%);
}

.head { display: flex; align-items: center; gap: 12px; padding: 18px 16px 14px 18px; position: relative; }
.logo {
  width: 40px; height: 40px; border-radius: 13px; display: grid; place-items: center; flex: none;
  background: linear-gradient(150deg, var(--accent), var(--accent-2) 60%, #0f5e59);
  font-family: ${AR_FONT}; font-size: 24px; color: #fff; padding-bottom: 4px;
  box-shadow: 0 8px 20px rgba(16,185,129,0.35), inset 0 1px 0 rgba(255,255,255,0.35);
}
.titles { flex: 1; min-width: 0; }
.title { font-size: 16px; font-weight: 700; letter-spacing: .01em; }
.subtitle { font-size: 12px; color: var(--muted); margin-top: 2px; }
.icon-btn {
  width: 34px; height: 34px; border-radius: 11px; border: 1px solid var(--line); background: rgba(255,255,255,0.04);
  color: var(--text); display: grid; place-items: center; cursor: pointer; transition: background .2s, transform .2s;
}
.icon-btn:hover { background: rgba(255,255,255,0.1); }
.icon-btn:active { transform: scale(.94); }
.icon-btn svg { width: 17px; height: 17px; }

.status { display: flex; align-items: center; gap: 10px; padding: 0 18px 12px; font-size: 12px; color: var(--muted); }
.chip { display: inline-flex; align-items: center; gap: 7px; padding: 5px 10px; border-radius: 999px; background: rgba(255,255,255,0.05); border: 1px solid var(--line); color: var(--text); font-weight: 600; white-space: nowrap; max-width: 220px; overflow: hidden; text-overflow: ellipsis; }
.dot { width: 7px; height: 7px; border-radius: 50%; background: #64748b; flex: none; }
.root[data-state="loading"] .dot { background: var(--gold); animation: blink 1s infinite; }
.root[data-state="live"] .dot { background: var(--accent); box-shadow: 0 0 10px var(--accent); }
.root[data-state="error"] .dot { background: var(--danger); }
@keyframes blink { 50% { opacity: .35; } }
.engine { margin-left: auto; white-space: nowrap; }
.progress { height: 3px; margin: 0 18px 10px; border-radius: 3px; background: rgba(255,255,255,0.06); overflow: hidden; display: none; }
.root[data-state="loading"] .progress { display: block; }
.progress > i { display: block; height: 100%; width: 0; background: linear-gradient(90deg, var(--accent), var(--gold)); transition: width .3s; }

.feed { flex: 1; overflow-y: auto; padding: 4px 12px 12px; scroll-behavior: smooth; }
.feed::-webkit-scrollbar { width: 8px; }
.feed::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.1); border-radius: 8px; }
.empty { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 14px; padding: 24px; color: var(--muted); }
.empty .big { font-family: ${AR_FONT}; font-size: 64px; line-height: 1; color: rgba(255,255,255,0.12); }
.empty p { margin: 0; font-size: 13px; line-height: 1.55; max-width: 260px; }

.seg {
  position: relative; padding: 12px 14px 12px 16px; margin: 8px 0; border-radius: 16px;
  background: rgba(255,255,255,0.035); border: 1px solid transparent;
  animation: rise .35s cubic-bezier(.2,.9,.2,1);
  transition: background .25s, border-color .25s;
  cursor: pointer;
}
.seg:hover { background: rgba(255,255,255,0.06); }
.seg.current { background: rgba(16,185,129,0.1); border-color: rgba(16,185,129,0.35); }
.seg.current::before { content: ""; position: absolute; left: 0; top: 14px; bottom: 14px; width: 3px; border-radius: 3px; background: var(--accent); box-shadow: 0 0 10px var(--accent); }
@keyframes rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
.meta { display: flex; align-items: center; gap: 8px; font-size: 11px; color: var(--muted); margin-bottom: 6px; }
.time { font-variant-numeric: tabular-nums; padding: 2px 7px; border-radius: 6px; background: rgba(255,255,255,0.06); color: var(--text); }
.ar { font-family: ${AR_FONT}; direction: rtl; text-align: right; font-size: 21px; line-height: 1.75; color: #fff; word-spacing: 2px; }
.en { margin-top: 6px; font-size: 14px; line-height: 1.5; color: #c9e6dc; }
/* Word by word: each Arabic word with its English underneath. */
.ar.il { display: flex; flex-wrap: wrap; gap: 4px 12px; line-height: 1.4; }
.il .w { display: inline-flex; flex-direction: column; align-items: center; }
.il .wa { font-size: 20px; }
.il .wg { direction: ltr; font-family: ${UI_FONT}; font-size: 11.5px; line-height: 1.3; color: #a7f3d0; white-space: nowrap; }
.en.pending { height: 12px; width: 70%; border-radius: 6px; background: linear-gradient(90deg, rgba(255,255,255,0.05), rgba(255,255,255,0.14), rgba(255,255,255,0.05)); background-size: 200% 100%; animation: shimmer 1.2s linear infinite; }
@keyframes shimmer { to { background-position: -200% 0; } }

.foot { padding: 12px 14px 14px; border-top: 1px solid var(--line); background: rgba(0,0,0,0.18); display: grid; gap: 10px; }
.row { display: flex; align-items: center; gap: 10px; }
.go {
  flex: 1; height: 46px; border: 0; border-radius: 15px; cursor: pointer;
  font: 700 15px ${UI_FONT}; color: #04211b; letter-spacing: .01em;
  background: linear-gradient(135deg, #34d399, #10b981 45%, #14b8a6);
  box-shadow: 0 10px 24px rgba(16,185,129,0.35), inset 0 1px 0 rgba(255,255,255,0.45);
  display: inline-flex; align-items: center; justify-content: center; gap: 9px;
  transition: transform .15s, box-shadow .2s, filter .2s;
}
.go:hover { filter: brightness(1.06); box-shadow: 0 14px 30px rgba(16,185,129,0.45), inset 0 1px 0 rgba(255,255,255,0.45); }
.go:active { transform: scale(.98); }
.go.stop { background: linear-gradient(135deg, #3a4644, #2a3331); color: var(--text); box-shadow: inset 0 1px 0 rgba(255,255,255,0.08); }
.go svg { width: 16px; height: 16px; }
select {
  height: 46px; border-radius: 15px; border: 1px solid var(--line); background: rgba(255,255,255,0.05); color: var(--text);
  font: 600 13px ${UI_FONT}; padding: 0 12px; outline: none; cursor: pointer; max-width: 150px;
}
select option { background: #0f1716; color: var(--text); }
.toggles { display: flex; justify-content: space-between; align-items: center; font-size: 12px; color: var(--muted); }
.lag { font-variant-numeric: tabular-nums; }
.switch { display: inline-flex; align-items: center; gap: 8px; cursor: pointer; user-select: none; }
.switch input { display: none; }
.switch .track { width: 32px; height: 18px; border-radius: 99px; background: rgba(255,255,255,0.14); position: relative; transition: background .2s; }
.switch .track::after { content: ""; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: #fff; transition: transform .2s; }
.switch input:checked + .track { background: var(--accent); }
.switch input:checked + .track::after { transform: translateX(14px); }

.notice { margin: 0 14px 10px; padding: 9px 12px; border-radius: 12px; font-size: 12px; line-height: 1.45; background: rgba(244,199,106,0.1); border: 1px solid rgba(244,199,106,0.25); color: #f6dca5; display: none; }
.notice.show { display: block; }
.notice.err { background: rgba(248,113,113,0.1); border-color: rgba(248,113,113,0.3); color: #fecaca; }

/* ---------- Settings sheet ---------- */
.sheet {
  position: absolute; inset: 0; z-index: 3; background: #0c1413;
  backdrop-filter: blur(20px); -webkit-backdrop-filter: blur(20px);
  transform: translateY(100%); transition: transform .32s cubic-bezier(.2,.9,.2,1);
  display: flex; flex-direction: column; padding: 18px;
}
.sheet.open { transform: none; }
.sheet h3 { margin: 0 0 4px; font-size: 15px; }
.sheet .hint { font-size: 12px; color: var(--muted); line-height: 1.5; margin: 4px 0 14px; }
.seg-ctl { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; padding: 4px; border-radius: 14px; background: rgba(255,255,255,0.05); border: 1px solid var(--line); }
.seg-ctl button { height: 34px; border: 0; border-radius: 10px; background: transparent; color: var(--muted); font: 600 12.5px ${UI_FONT}; cursor: pointer; }
.seg-ctl button.on { background: rgba(16,185,129,0.22); color: #fff; }
.field { margin: 14px 0 0; display: flex; justify-content: space-between; align-items: center; font-size: 13px; }
.ghost { margin-top: 14px; height: 38px; border-radius: 12px; border: 1px solid var(--line); background: rgba(255,255,255,0.04); color: var(--text); font: 600 12.5px ${UI_FONT}; cursor: pointer; }
.ghost:hover { background: rgba(255,255,255,0.09); }
.mini-row { display: flex; align-items: center; gap: 6px; }
.mini { height: 30px; min-width: 34px; padding: 0 9px; border-radius: 9px; border: 1px solid var(--line); background: rgba(255,255,255,0.05); color: var(--text); font: 700 12px ${UI_FONT}; cursor: pointer; }
.mini:hover { background: rgba(255,255,255,0.12); }
.mini-val { min-width: 38px; text-align: center; font-variant-numeric: tabular-nums; color: var(--muted); font-size: 12px; }
.privacy { margin-top: auto; font-size: 11.5px; color: var(--muted); line-height: 1.5; display: flex; gap: 8px; }
`;

export const OVERLAY_CSS = /* css */ `
:host { all: initial; }
.ov {
  position: fixed; z-index: 2147483645; pointer-events: none;
  display: flex; flex-direction: column; align-items: center; gap: 4px;
  transition: opacity .25s ease;
}
.ov.hide { opacity: 0; }
/* One caption at a time, centred, in a box that fits it (like YouTube's), never narrower than a short line. */
.box {
  box-sizing: border-box; max-width: 100%; min-width: min(100%, 420px); padding: 6px 18px 8px; border-radius: 8px;
  text-align: center; background: rgba(8, 8, 8, 0.78);
}
/* Arabic white; English for each word in soft green right under it; the whole phrase's English in gold below. */
.ar { font-family: ${AR_FONT}; direction: rtl; color: #fff; overflow: hidden; }
.en { font-family: ${UI_FONT}; color: #fde68a; overflow: hidden; }
.il {
  display: flex; flex-wrap: wrap; direction: rtl; justify-content: center; align-items: flex-start;
  gap: 2px 16px; overflow: hidden;
}
.w { display: inline-flex; flex-direction: column; align-items: center; }
.w[hidden] { display: none; }
.wa { font-family: ${AR_FONT}; font-size: var(--ar); line-height: 1.45; color: #fff; white-space: nowrap; }
.wg {
  font-family: ${UI_FONT}; font-size: var(--gl); line-height: 1.3; min-height: 1.3em; color: #a7f3d0; direction: ltr;
  white-space: nowrap; max-width: 11em; overflow: hidden; text-overflow: ellipsis;
}
.box[data-mode="il"] .en { margin-top: 4px; padding-top: 3px; border-top: 1px solid rgba(255,255,255,0.12); }
.en.wait::before { content: "• • •"; opacity: .35; }
.box[data-mode="il"] .ar, .box[data-mode="en"] .ar, .box[data-mode="ar"] .en { display: none; }
.box:not([data-mode="il"]) .il { display: none; }
.fresh { animation: fresh .3s ease-out; }
@keyframes fresh { from { opacity: 0; } to { opacity: 1; } }
`;
