import { ICONS, LOGO } from './icons.js';
const React = window.React;
const { useState, useRef, useEffect, Fragment } = React;
const cx = (...a) => a.filter(Boolean).join(' ');

/* ---------- primitives ---------- */

export function Icon({ name, size = 20, className, ...rest }) {
  const paths = ICONS[name] || [];
  return (
    <svg className={cx('ib-icon', 'ib-icon-' + name, className)} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>
      {paths.map((d, i) => <path key={i} d={d} />)}
    </svg>
  );
}

export function Logo({ size = 28, wordmark = true, className }) {
  return (
    <span className={cx('ib-logo', className)}>
      <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle className="ib-logo-dot" cx="19.4" cy="17.6" r="2.6" />
        <path className="ib-logo-ink" d={LOGO[0]} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {wordmark && <span className="ib-logo-word">inkboard</span>}
    </span>
  );
}

/** Hand-drawn underline that draws itself in. */
export function Scribble({ className, width = 28 }) {
  return (
    <svg className={cx('ib-scribble', className)} width={width} height="6" viewBox="0 0 28 6" fill="none" aria-hidden="true">
      <path d="M1.5 3.8c3-1.8 5.6-1.9 8.2-.4 2.5 1.4 5 1.4 7.6-.2 2.6-1.5 5.6-1.5 9.2.4" pathLength="1" />
    </svg>
  );
}

export function Kbd({ children, className }) {
  return <kbd className={cx('ib-kbd', className)}>{children}</kbd>;
}

export function Button({ variant = 'quiet', size = 'md', icon, children, className, ...rest }) {
  return (
    <button type="button" className={cx('ib-btn', 'ib-btn-' + variant, 'ib-btn-' + size, className)} {...rest}>
      {icon && <Icon name={icon} size={16} />}
      {children && <span>{children}</span>}
    </button>
  );
}

export function IconButton({ icon, label, active, className, size = 20, ...rest }) {
  return (
    <button type="button" aria-label={label} title={label} aria-pressed={active || undefined} className={cx('ib-iconbtn', active && 'is-active', className)} {...rest}>
      <Icon name={icon} size={size} />
    </button>
  );
}

export function Tooltip({ label, keyHint, children, side = 'bottom', open }) {
  return (
    <span className={cx('ib-tip-wrap', open && 'is-open')}>
      {children}
      <span role="tooltip" className={cx('ib-tip', 'ib-tip-' + side)}>
        {label}{keyHint && <Kbd>{keyHint}</Kbd>}
      </span>
    </span>
  );
}

export function Toggle({ checked, onChange, label, disabled, hint }) {
  const [on, setOn] = useState(!!checked);
  useEffect(() => setOn(!!checked), [checked]);
  return (
    <label className={cx('ib-toggle', disabled && 'is-disabled')}>
      <span className="ib-toggle-text">
        <span className="ib-toggle-label">{label}</span>
        {hint && <span className="ib-toggle-hint">{hint}</span>}
      </span>
      <button type="button" role="switch" aria-checked={on} disabled={disabled} className={cx('ib-switch', on && 'is-on')}
        onClick={() => { setOn(!on); onChange && onChange(!on); }}>
        <span className="ib-switch-knob" />
      </button>
    </label>
  );
}

export function Checkbox({ checked, label, onChange }) {
  const [on, setOn] = useState(!!checked);
  return (
    <label className={cx('ib-check', on && 'is-on')}>
      <button type="button" role="checkbox" aria-checked={on} className="ib-check-box" onClick={() => { setOn(!on); onChange && onChange(!on); }}>
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d={ICONS.check[0]} pathLength="1" /></svg>
      </button>
      <span>{label}</span>
    </label>
  );
}

/* ---------- toolbar ---------- */

export function ToolButton({ icon, label, keyHint, active, disabled, onClick, showKey = true, children }) {
  const [pop, setPop] = useState(0);
  return (
    <Tooltip label={label} keyHint={keyHint}>
      <button type="button" aria-label={keyHint ? `${label} (${keyHint})` : label} aria-pressed={active} disabled={disabled}
        className={cx('ib-tool', active && 'is-active')} data-pop={pop}
        onClick={(e) => { setPop(pop + 1); onClick && onClick(e); }}>
        <span className="ib-tool-icon" key={active ? 'a' + pop : 'i'}>{children || <Icon name={icon} size={20} />}</span>
        {showKey && keyHint && <span className="ib-tool-key">{keyHint}</span>}
        {active && <Scribble className="ib-tool-scribble" width={24} />}
      </button>
    </Tooltip>
  );
}

const SHAPES = [['circle', 'Circle'], ['rect', 'Rectangle'], ['diamond', 'Diamond'], ['triangle', 'Triangle']];

export function ShapePicker({ value = 'rect', onChange, open = true }) {
  return (
    <div className={cx('ib-pop', 'ib-shapepicker', open && 'is-open')} role="menu" aria-label="Shape">
      {SHAPES.map(([k, l]) => (
        <button key={k} type="button" role="menuitemradio" aria-checked={value === k} title={l}
          className={cx('ib-shapepick', value === k && 'is-active')} onClick={() => onChange && onChange(k)}>
          <Icon name={k} size={20} />
        </button>
      ))}
    </div>
  );
}

export const INKS = [['black', 'Black'], ['red', 'Red'], ['blue', 'Blue'], ['green', 'Green'], ['orange', 'Orange']];

export function ColorSwatches({ value = 'black', onChange, colors = INKS, showKeys = true, label = 'Ink' }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <div className="ib-swatches" role="radiogroup" aria-label={label}>
      {colors.map(([k, l], i) => (
        <Tooltip key={k} label={l} keyHint={showKeys ? String(i + 1) : null}>
          <button type="button" role="radio" aria-checked={v === k} aria-label={l}
            className={cx('ib-swatch', 'ib-swatch-' + k, v === k && 'is-active')}
            onClick={() => { setV(k); onChange && onChange(k); }}>
            <span className="ib-swatch-dot" />
            <svg className="ib-swatch-ring" viewBox="0 0 28 28" width="28" height="28" fill="none" aria-hidden="true">
              <path d="M14.6 3.2c6 .2 10.4 4.9 10.2 10.9-.2 5.8-5 10.5-10.9 10.4-6-.1-10.5-4.8-10.4-10.8.1-6 4.9-10.6 11.6-10.2" pathLength="1" />
            </svg>
          </button>
        </Tooltip>
      ))}
    </div>
  );
}

const TOOLS = [['select', 'Select', 'V'], ['pen', 'Pen', 'P'], ['eraser', 'Eraser', 'E'], ['text', 'Text', 'T'], ['shape', 'Shape', 'S'], ['arrow', 'Arrow', 'A']];

export function Toolbar({ tool: tool0 = 'select', shape: shape0 = 'rect', color = 'black', canUndo = true, canRedo = false, videoImport = true, onToolChange, pickerOpen: po = false }) {
  const [tool, setTool] = useState(tool0);
  const [shape, setShape] = useState(shape0);
  const [picker, setPicker] = useState(po);
  const pick = (k) => {
    if (k === 'shape' && tool === 'shape') {
      const i = SHAPES.findIndex(s => s[0] === shape);
      setShape(SHAPES[(i + 1) % 4][0]);
    }
    setPicker(k === 'shape');
    setTool(k); onToolChange && onToolChange(k);
  };
  return (
    <div className="ib-toolbar" role="toolbar" aria-label="Tools">
      <div className="ib-toolbar-group">
        <ToolButton icon="undo" label="Undo" keyHint="⌘Z" showKey={false} disabled={!canUndo} />
        <ToolButton icon="redo" label="Redo" keyHint="⌘⇧Z" showKey={false} disabled={!canRedo} />
      </div>
      <span className="ib-toolbar-sep" />
      <div className="ib-toolbar-group">
        {TOOLS.map(([k, l, key]) => (
          <span key={k} className="ib-tool-slot">
            <ToolButton icon={k === 'shape' ? shape : k} label={l} keyHint={key} active={tool === k} onClick={() => pick(k)} />
            {k === 'shape' && <ShapePicker value={shape} open={picker && tool === 'shape'} onChange={(s) => { setShape(s); setPicker(false); }} />}
          </span>
        ))}
      </div>
      <span className="ib-toolbar-sep" />
      <ColorSwatches value={color} />
      {videoImport && <Fragment>
        <span className="ib-toolbar-sep" />
        <ToolButton icon="video" label="Import video" showKey={false} />
      </Fragment>}
    </div>
  );
}

export function ZoomControl({ zoom: z0 = 100 }) {
  const [z, setZ] = useState(z0);
  const clamp = (v) => Math.max(25, Math.min(400, v));
  return (
    <div className="ib-zoom" role="group" aria-label="Zoom">
      <IconButton icon="minus" label="Zoom out (⌘−)" size={16} onClick={() => setZ(clamp(z - 25))} disabled={z <= 25} />
      <button type="button" className="ib-zoom-pct" title="Reset to 100% (⌘0)" onClick={() => setZ(100)}><span key={z}>{z}%</span></button>
      <IconButton icon="plus" label="Zoom in (⌘+)" size={16} onClick={() => setZ(clamp(z + 25))} disabled={z >= 400} />
    </div>
  );
}

export function ChatReopenButton({ onClick }) {
  return (
    <Tooltip label="Open chat" keyHint="⌘J" side="left">
      <button type="button" className="ib-reopen" aria-label="Open chat (⌘J)" onClick={onClick}>
        <Icon name="robot" size={22} />
      </button>
    </Tooltip>
  );
}

/* ---------- title bar & sidebar ---------- */

export function SaveIndicator({ state = 'saved' }) {
  return (
    <span className={cx('ib-save', 'is-' + state)} aria-live="polite">
      {state === 'saving'
        ? <Fragment><span className="ib-save-pencil"><Icon name="pen" size={13} /></span>Saving…</Fragment>
        : <Fragment><svg className="ib-save-check" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d={ICONS.check[0]} pathLength="1" /></svg>Saved</Fragment>}
    </span>
  );
}

export function TitleBar({ inkboard = 'Biology 201', tab = 'Lecture 1', save = 'saved' }) {
  return (
    <div className="ib-titlebar">
      <span className="ib-lights" aria-hidden="true"><i /><i /><i /></span>
      <span className="ib-titlebar-title">{inkboard} — {tab}</span>
      <SaveIndicator state={save} />
    </div>
  );
}

export function TabItem({ name, index, active, onClick, editing: e0 = false, onRename }) {
  const [editing, setEditing] = useState(e0);
  const [val, setVal] = useState(name);
  const ref = useRef(null);
  useEffect(() => { if (editing && ref.current) { ref.current.focus(); ref.current.select(); } }, [editing]);
  const done = (save) => { setEditing(false); if (save && val.trim()) onRename && onRename(val.trim()); else setVal(name); };
  return (
    <div role="tab" aria-selected={active} tabIndex={0} className={cx('ib-tab', active && 'is-active', editing && 'is-editing')}
      onClick={onClick} onDoubleClick={() => setEditing(true)}>
      <span className="ib-tab-swash" aria-hidden="true" />
      {editing
        ? <input ref={ref} className="ib-tab-input" value={val} onChange={(e) => setVal(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); }} onBlur={() => done(true)} />
        : <span className="ib-tab-name">{val}</span>}
      {index != null && index < 9 && !editing && <Kbd className="ib-tab-key">⌘{index + 1}</Kbd>}
    </div>
  );
}

export function TabList({ tabs = ['Lecture 1', 'Formulas', 'Video: Krebs cycle explained'], active: a0 = 0, editing = -1 }) {
  const [active, setActive] = useState(a0);
  const [list, setList] = useState(tabs);
  return (
    <div className="ib-tablist" role="tablist" aria-orientation="vertical">
      {list.map((t, i) => (
        <TabItem key={t + i} name={t} index={i} active={i === active} editing={i === editing} onClick={() => setActive(i)}
          onRename={(n) => setList(list.map((x, j) => j === i ? n : x))} />
      ))}
      <button type="button" className="ib-newtab" onClick={() => { setList([...list, 'Untitled']); setActive(list.length); }}>
        <Icon name="plus" size={16} /><span>New tab</span>
      </button>
    </div>
  );
}

export function InkboardSwitcher({ name = 'Biology 201', open: o0 = false, inkboards = ['Biology 201', 'Calculus II', 'Welcome', 'Side project ideas'], root = '~/Notes' }) {
  const [open, setOpen] = useState(o0);
  const [q, setQ] = useState('');
  const shown = inkboards.filter(n => n.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="ib-switcher">
      <button type="button" className={cx('ib-switcher-btn', open && 'is-open')} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="ib-switcher-name">{name}</span>
        <Icon name="chevron" size={16} className="ib-switcher-chev" />
      </button>
      <div className={cx('ib-pop', 'ib-switcher-pop', open && 'is-open')} role="dialog" aria-label="Inkboards">
        <label className="ib-search"><Icon name="search" size={15} /><input placeholder="Search inkboards" value={q} onChange={(e) => setQ(e.target.value)} /></label>
        <div className="ib-menu-list">
          {shown.map(n => (
            <button key={n} type="button" className={cx('ib-menu-item', n === name && 'is-current')}>
              <span>{n}</span>{n === name && <Icon name="check" size={15} />}
            </button>
          ))}
        </div>
        <div className="ib-menu-sep" />
        <button type="button" className="ib-menu-item ib-menu-new"><Icon name="plus" size={15} /><span>New inkboard</span></button>
        <div className="ib-switcher-root">{root}</div>
      </div>
    </div>
  );
}

export function Sidebar({ inkboard = 'Biology 201', tabs, active = 0, switcherOpen = false }) {
  return (
    <aside className="ib-sidebar">
      <InkboardSwitcher name={inkboard} open={switcherOpen} />
      <TabList tabs={tabs} active={active} />
      <div className="ib-sidebar-foot">
        <IconButton icon="sliders" label="Settings (⌘,)" size={18} />
        <Logo size={18} />
      </div>
    </aside>
  );
}

/* ---------- canvas ---------- */

export function BoardBackground({ preset = 'bg-1', pattern = 'dots', children, className, style }) {
  return <div className={cx('ib-board', 'ib-board-' + pattern, className)} style={{ background: undefined, '--ib-board': `var(--${preset})`, ...style }}>{children}</div>;
}

export function Sheet({ font = 'sans', page = 1, caption, scale = 0.5, children, selected, marginLine = true }) {
  return (
    <div className={cx('ib-sheet-frame', selected && 'is-selected')} style={{ width: 816 * scale, height: 1056 * scale }}>
      {caption && <div className="ib-sheet-caption" style={{ fontSize: 13 }}>{caption}</div>}
      <div className={cx('ib-sheet', 'ib-sheet-' + font, marginLine && 'has-margin')} style={{ transform: `scale(${scale})` }}>
        <div className="ib-sheet-body">{children}</div>
        <div className="ib-sheet-page">Letter · {page}</div>
      </div>
      {selected && <Fragment>{['nw', 'ne', 'sw', 'se'].map(h => <span key={h} className={'ib-handle ib-handle-' + h} />)}</Fragment>}
    </div>
  );
}

const FMT_HL = ['yellow', 'green', 'blue', 'pink'];

export function FormatBar({ font: f0 = 'sans', size: s0 = 13, marks = ['bold'], highlight }) {
  const [font, setFont] = useState(f0);
  const [size, setSize] = useState(s0);
  const [on, setOn] = useState(marks);
  const toggle = (m) => setOn(on.includes(m) ? on.filter(x => x !== m) : [...on, m]);
  const clamp = (v) => Math.max(6, Math.min(96, v));
  return (
    <div className="ib-formatbar" role="toolbar" aria-label="Format">
      <div className="ib-fontsel" role="radiogroup" aria-label="Font">
        {[['sans', 'Sans'], ['serif', 'Serif'], ['hand', 'Hand']].map(([k, l]) => (
          <button key={k} type="button" role="radio" aria-checked={font === k} className={cx('ib-fontopt', 'ib-fontopt-' + k, font === k && 'is-active')} onClick={() => setFont(k)}>{l}</button>
        ))}
      </div>
      <span className="ib-toolbar-sep" />
      {[['bold', 'B', 'Bold (⌘B)'], ['italic', 'I', 'Italic (⌘I)'], ['underline', 'U', 'Underline (⌘U)'], ['strike', 'S', 'Strikethrough (⌘⇧X)']].map(([k, g, t]) => (
        <button key={k} type="button" title={t} aria-label={t} aria-pressed={on.includes(k)} className={cx('ib-fmt', 'ib-fmt-' + k, on.includes(k) && 'is-active')} onClick={() => toggle(k)}>{g}</button>
      ))}
      <span className="ib-toolbar-sep" />
      <div className="ib-size" role="group" aria-label="Font size">
        <button type="button" aria-label="Smaller (⌘⇧,)" onClick={() => setSize(clamp(size - 1))}><Icon name="minus" size={13} /></button>
        <input aria-label="Size in pixels" value={size} onChange={(e) => setSize(e.target.value.replace(/\D/g, ''))} onBlur={() => setSize(clamp(+size || 13))} />
        <button type="button" aria-label="Bigger (⌘⇧.)" onClick={() => setSize(clamp(+size + 1))}><Icon name="plus" size={13} /></button>
      </div>
      <span className="ib-toolbar-sep" />
      <ColorSwatches value={highlight} colors={FMT_HL.map(h => ['hl-' + h, h[0].toUpperCase() + h.slice(1) + ' highlight'])} showKeys={false} label="Highlight" />
      <span className="ib-toolbar-sep" />
      <button type="button" className="ib-fmt" title="Bullets (⌘⇧8)" aria-label="Bullets"><Icon name="list" size={17} /></button>
      <span className="ib-toolbar-sep" />
      <ColorSwatches value="black" showKeys={false} label="Text color" />
    </div>
  );
}

export function ContextMenu({ items, x, y }) {
  const def = [['Copy', '⌘C', 'copy'], ['Cut', '⌘X'], ['Paste here', '⌘V'], '-', ['Add lined sheet here', 'L', 'sheet'], ['Duplicate', '⌘D'], ['Bring to front', ''], '-', ['Delete', '⌫', 'trash', 'danger']];
  return (
    <div className="ib-pop ib-ctxmenu is-open" role="menu" style={x != null ? { position: 'absolute', left: x, top: y } : null}>
      {(items || def).map((it, i) => it === '-'
        ? <div key={i} className="ib-menu-sep" />
        : <button key={i} type="button" role="menuitem" className={cx('ib-menu-item', it[3] === 'danger' && 'is-danger')} style={{ '--i': i }}>
            <span className="ib-menu-ico">{it[2] && <Icon name={it[2]} size={15} />}</span>
            <span className="ib-menu-label">{it[0]}</span>
            {it[1] && <span className="ib-menu-key">{it[1]}</span>}
          </button>)}
    </div>
  );
}

const fmtSize = (b) => b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.round(b / 1e3) + ' KB';

export function FileCard({ name = 'Lecture 3 slides.pdf', kind, bytes = 2400000, tooLarge, width = 240, height = 64, selected }) {
  const k = kind || (/\.pdf$/i.test(name) ? 'PDF' : /\.docx?$/i.test(name) ? 'DOCX' : 'FILE');
  const small = width < 200 || height < 56;
  return (
    <div className={cx('ib-filecard', small && 'is-small', selected && 'is-selected')} style={{ width, height }} title="Double-click to open">
      <span className={cx('ib-badge', 'ib-badge-' + k.toLowerCase())}>{k}</span>
      <span className="ib-filecard-text">
        <span className="ib-filecard-name">{name}</span>
        {!small && <span className="ib-filecard-meta">{fmtSize(bytes)} · {tooLarge ? 'too large to read' : 'text readable by chat'}</span>}
      </span>
    </div>
  );
}

/** A sketch of a page: a title bar and lines of text, standing in for a drawn PDF page. */
function DocPage({ n, width, height, style }) {
  const lines = Math.max(3, Math.floor((height - 40) / 14));
  return (
    <div className="ib-doc-page" style={{ width, height, ...style }} aria-label={'Page ' + n}>
      <div className="ib-doc-mock">
        <span className="ib-doc-mock-title" />
        {Array.from({ length: lines }, (_, i) => <span key={i} className="ib-doc-mock-line" style={{ width: (i % 4 === 3 ? 62 : 100 - (i % 3) * 6) + '%' }} />)}
      </div>
    </div>
  );
}

export function DocumentView({ name = 'Lecture 3 slides.pdf', kind, pages = 12, page = 3, mode = 'paged', width = 320, height = 449, ratio = 11 / 8.5, selected }) {
  const k = kind || (/\.docx?$/i.test(name) ? 'DOCX' : 'PDF');
  const gap = 8, bar = 40, bodyH = height - bar;
  const pageW = mode === 'scroll' ? width - 2 * gap : Math.min(width - 2 * gap, (bodyH - 2 * gap) / ratio);
  const pageH = pageW * ratio;
  const scroller = useRef(null);
  // Scroll opens on the page shown, as the app does.
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = (page - 1) * (pageH + gap); }, [mode, page, pageH]);
  return (
    <div className={cx('ib-doc', selected && 'is-selected')} style={{ width, height }} title="Double-click to open" data-mode={mode}>
      <div className="ib-doc-body" style={{ height: bodyH }}>
        {mode === 'scroll'
          ? <div className="ib-doc-scroll" ref={scroller}><div className="ib-doc-stack" style={{ height: pages * (pageH + gap) + gap }}>
              {[page - 1, page, page + 1].filter((n) => n >= 1 && n <= pages).map((n) => <DocPage key={n} n={n} width={pageW} height={pageH} style={{ position: 'absolute', left: gap, top: gap + (n - 1) * (pageH + gap) }} />)}
            </div></div>
          : <div className="ib-doc-paged"><DocPage n={page} width={pageW} height={pageH} /></div>}
      </div>
      <div className="ib-doc-bar">
        <span className="ib-doc-id">
          <span className={cx('ib-badge', 'ib-badge-' + k.toLowerCase())}>{k}</span>
          {width >= 400 && <span className="ib-doc-name">{name}</span>}
        </span>
        <div className="ib-pager">
          <IconButton icon="chevron" label="Previous page" size={16} className="ib-pager-prev" disabled={page <= 1} />
          <label className="ib-pager-field"><input aria-label="Page number" size={String(pages).length} defaultValue={page} /><span>of {pages}</span></label>
          <IconButton icon="chevron" label="Next page" size={16} className="ib-pager-next" disabled={page >= pages} />
        </div>
        {pages > 1 && width >= 240 && <div className="ib-docmode" role="group" aria-label="Page view">
          <IconButton icon="page" label="One page at a time" size={16} active={mode === 'paged'} />
          <IconButton icon="pages" label="Scroll through pages" size={16} active={mode === 'scroll'} />
        </div>}
      </div>
    </div>
  );
}

export function MissingFile({ name = 'diagram-final.png', reason = 'moved', lastLocation = '~/Desktop/diagram-final.png', width = 260, height = 140 }) {
  const compact = width < 160 || height < 64;
  return (
    <div className={cx('ib-missing', compact && 'is-compact')} style={{ width, height }}>
      <Icon name="broken" size={compact ? 18 : 24} className="ib-missing-icon" />
      <div className="ib-missing-name">{name}</div>
      {!compact && <Fragment>
        <div className="ib-missing-reason">{reason === 'drive' ? "On a drive that isn't connected" : 'Item deleted or moved'}</div>
        {reason !== 'drive' && <div className="ib-missing-loc">Last seen in {lastLocation}</div>}
        <div className="ib-missing-actions"><Button size="sm" variant="primary" icon="locate">Locate…</Button><Button size="sm">Remove</Button></div>
      </Fragment>}
    </div>
  );
}

export function DropZone({ active = true }) {
  return (
    <div className={cx('ib-dropzone', active && 'is-active')}>
      <div className="ib-dropzone-inner">
        <Icon name="image" size={30} />
        <div className="ib-dropzone-title">Drop images, PDFs or Word docs onto the board</div>
        <div className="ib-dropzone-note">they stay where they are — I just link them</div>
      </div>
    </div>
  );
}

export function Toast({ children = 'Added 3 files · linked from their current location', icon = 'check', action }) {
  return (
    <div className="ib-toast" role="status">
      <span className="ib-toast-ico"><Icon name={icon} size={16} /></span>
      <span>{children}</span>
      {action && <button type="button" className="ib-toast-action">{action}</button>}
    </div>
  );
}

/* ---------- chat ---------- */

export function AgentPicker({ value: v0 = 'claude', onChange }) {
  const [v, setV] = useState(v0);
  return (
    <div className="ib-seg" role="radiogroup" aria-label="Agent" data-v={v}>
      <span className="ib-seg-thumb" />
      {[['claude', 'Claude Code'], ['codex', 'Codex']].map(([k, l]) => (
        <button key={k} type="button" role="radio" aria-checked={v === k} className={cx(v === k && 'is-active')} onClick={() => { setV(k); onChange && onChange(k); }}>{l}</button>
      ))}
    </div>
  );
}

export function Bubble({ from = 'agent', agent = 'Claude Code', inkboard = 'Biology 201', children, activity = [] }) {
  return (
    <div className={cx('ib-msg', 'ib-msg-' + from)}>
      {from === 'agent' && <div className="ib-msg-who">{agent} · in {inkboard}</div>}
      <div className="ib-bubble">{children}</div>
      {activity.map((a, i) => <div key={i} className="ib-activity"><Icon name={a.startsWith('read') ? 'file' : 'check'} size={12} />{a}</div>)}
    </div>
  );
}

export function SystemLine({ children }) {
  return <div className="ib-sysline"><span>{children}</span></div>;
}

export function TypingIndicator({ agent = 'Claude Code' }) {
  return <div className="ib-typing" aria-live="polite"><span className="ib-typing-dots"><i /><i /><i /></span>{agent} is thinking…</div>;
}

export function Suggestions({ items = ['Make a mind map of my lecture notes', 'Quiz me on this tab'] }) {
  return <div className="ib-suggest">{items.map((s, i) => <button key={i} type="button" className="ib-chip ib-chip-suggest" style={{ '--i': i }}><Icon name="sparkle" size={13} />{s}</button>)}</div>;
}

export function ContextChips({ tab = 'Lecture 1', selection }) {
  return (
    <div className="ib-ctxchips">
      <span className="ib-chip">Tab: {tab}</span>
      {selection && <span className="ib-chip">Selection: {selection}</span>}
    </div>
  );
}

export function Composer({ streaming: s0 = false, placeholder = 'Ask about this inkboard…' }) {
  const [text, setText] = useState('');
  const [streaming, setStreaming] = useState(s0);
  return (
    <div className="ib-composer">
      <textarea rows={1} placeholder={placeholder} value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (text.trim()) { setText(''); setStreaming(true); } } }} />
      <button type="button" className={cx('ib-send', streaming && 'is-stop', !text && !streaming && 'is-empty')} aria-label={streaming ? 'Stop' : 'Send'}
        onClick={() => { if (streaming) setStreaming(false); else if (text.trim()) { setText(''); setStreaming(true); } }}>
        <Icon name={streaming ? 'stop' : 'send'} size={16} key={streaming ? 's' : 'g'} />
      </button>
    </div>
  );
}

export function ChatPanel({ agent = 'claude', inkboard = 'Biology 201', tab = 'Lecture 1', streaming = false, empty = false }) {
  const name = agent === 'codex' ? 'Codex' : 'Claude Code';
  return (
    <aside className="ib-chat">
      <header className="ib-chat-head">
        <span className="ib-chat-title">Chat</span>
        <AgentPicker value={agent} />
        <IconButton icon="close" label="Hide chat (⌘J)" size={16} />
      </header>
      <div className="ib-chat-body">
        {empty ? (
          <div className="ib-chat-empty"><Icon name="robot" size={28} /><div>ask me anything about<br />this inkboard</div></div>
        ) : (
          <Fragment>
            <SystemLine>Switched to {inkboard}. I only see this inkboard's files.</SystemLine>
            <Bubble from="user">Turn my notes on glycolysis into a diagram</Bubble>
            <Bubble agent={name} inkboard={inkboard} activity={['read Lecture 1.md', 'add_diagram · layout: mindmap · 6 shapes · 5 arrows']}>
              Done — I drew a mind map to the right of your first sheet. Glucose sits in the middle, with the ten steps grouped into the investment and payoff phases.
            </Bubble>
            {streaming && <TypingIndicator agent={name} />}
          </Fragment>
        )}
      </div>
      <footer className="ib-chat-foot">
        <Suggestions />
        <ContextChips tab={tab} selection={streaming ? null : '1 sheet'} />
        <Composer streaming={streaming} />
      </footer>
    </aside>
  );
}

/* ---------- dialogs ---------- */

export function Dialog({ title, children, footer, width = 440, open = true }) {
  return (
    <div className={cx('ib-scrim', open && 'is-open')}>
      <div className="ib-dialog" role="dialog" aria-modal="true" aria-label={title} style={{ width }}>
        {title && <div className="ib-dialog-head"><span className="ib-dialog-title">{title}</span><IconButton icon="close" label="Close" size={16} /></div>}
        <div className="ib-dialog-body">{children}</div>
        {footer && <div className="ib-dialog-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function StepList({ steps }) {
  return (
    <ol className="ib-steps">
      {steps.map((s, i) => (
        <li key={i} className={cx('ib-step', 'is-' + s.state)} style={{ '--i': i }}>
          <span className="ib-step-mark">
            {s.state === 'done' && <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d={ICONS.check[0]} pathLength="1" /></svg>}
            {s.state === 'active' && <span className="ib-spinner" />}
            {s.state === 'failed' && <Icon name="close" size={12} />}
          </span>
          <span className="ib-step-label">{s.label}{s.reason && <span className="ib-step-reason">{s.reason}</span>}</span>
          {s.state === 'failed' && <Button size="sm">Retry</Button>}
        </li>
      ))}
    </ol>
  );
}

export function ImportDialog({ url = 'https://youtube.com/watch?v=krebs-cycle', running = true, failed = false, agent = 'Claude Code', chat = true }) {
  const steps = [
    { label: 'Fetching title and chapters', state: 'done' },
    { label: 'Getting transcript', state: failed ? 'failed' : 'done', reason: failed ? 'No captions and speech-to-text is off' : null },
    { label: 'Extracting keyframes (18 min → 36 frames)', state: failed ? 'pending' : 'active' },
    { label: `${agent} is writing notes`, state: 'pending' },
  ];
  const ok = /youtu\.?be/.test(url);
  return (
    <Dialog title="Import video" width={460} footer={<Fragment><Button>Cancel</Button><Button variant="primary" disabled={running && !failed}>Import</Button></Fragment>}>
      <label className={cx('ib-field', ok ? 'is-valid' : url && 'is-invalid')}>
        <Icon name="video" size={16} />
        <input defaultValue={url} placeholder="Paste a YouTube link" />
        {ok && <Icon name="check" size={15} className="ib-field-ok" />}
      </label>
      <div className="ib-dialog-checks">
        {chat && <Checkbox checked label="Write notes onto lined sheets" />}
        <Checkbox checked label="Keep context for chat questions" />
      </div>
      {running && <StepList steps={steps} />}
    </Dialog>
  );
}

export function BoardPresetPicker({ value: v0 = 'bg-1', pattern: p0 = 'dots' }) {
  const [v, setV] = useState(v0);
  const [p, setP] = useState(p0);
  return (
    <div className="ib-boardpick">
      <div className="ib-setting-label">Background</div>
      <div className="ib-presets" role="radiogroup" aria-label="Background">
        {['bg-1', 'bg-2', 'bg-3', 'bg-4', 'bg-5'].map((b, i) => (
          <button key={b} type="button" role="radio" aria-checked={v === b} aria-label={['Paper', 'Mist', 'Sage', 'Blush', 'Butter'][i]}
            className={cx('ib-preset', v === b && 'is-active')} style={{ background: `var(--${b})` }} onClick={() => setV(b)}>
            {v === b && <Icon name="check" size={14} />}
          </button>
        ))}
      </div>
      <div className="ib-setting-label">Pattern</div>
      <div className="ib-patterns" role="radiogroup" aria-label="Pattern">
        {[['dots', 'Dots'], ['grid', 'Grid'], ['plain', 'Plain']].map(([k, l]) => (
          <button key={k} type="button" role="radio" aria-checked={p === k} className={cx('ib-pattern', p === k && 'is-active')} onClick={() => setP(k)}>
            <BoardBackground preset={v} pattern={k} className="ib-pattern-swatch" />
            <span>{l}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function KeyRecorder({ rows = [['Select', 'V'], ['Pen', 'P'], ['Eraser', 'E'], ['Text', 'T'], ['Shape', 'S'], ['Arrow', 'A'], ['Lined sheet', 'L']], recording: r0 = 1 }) {
  const [rec, setRec] = useState(r0);
  return (
    <div className="ib-keys">
      {rows.map(([n, k], i) => (
        <div key={n} className="ib-keyrow">
          <span>{n}</span>
          <button type="button" className={cx('ib-keycap', rec === i && 'is-recording')} onClick={() => setRec(rec === i ? -1 : i)}>
            {rec === i ? 'Press a key…' : k}
          </button>
        </div>
      ))}
      <Button size="sm" className="ib-keys-reset">Reset to defaults</Button>
    </div>
  );
}

export function SettingsModal({ section: s0 = 'general' }) {
  const [s, setS] = useState(s0);
  return (
    <Dialog title="Settings" width={560}>
      <div className="ib-settings">
        <nav className="ib-settings-nav" role="tablist">
          {[['general', 'General'], ['board', 'Board'], ['keyboard', 'Keyboard']].map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={s === k} className={cx('ib-settings-tab', s === k && 'is-active')} onClick={() => setS(k)}>
              <span className="ib-tab-swash" aria-hidden="true" />{l}
            </button>
          ))}
        </nav>
        <div className="ib-settings-pane" key={s}>
          {s === 'general' && <Fragment>
            <div className="ib-setting-label">Notes folder</div>
            <div className="ib-folder"><input defaultValue="~/Notes" /><Button size="sm">Choose…</Button></div>
            <Toggle checked label="Open last inkboard on launch" />
            <Toggle label="Allow agents to run shell commands" hint="Off by default" />
            <div className="ib-setting-label">Features</div>
            <Toggle checked label="Chat with agents" />
            <Toggle checked label="Agents draw on the canvas" />
            <Toggle checked label="YouTube import" />
            <Toggle label="Speech-to-text fallback" hint="Restart Inkboard to apply" />
          </Fragment>}
          {s === 'board' && <BoardPresetPicker />}
          {s === 'keyboard' && <KeyRecorder />}
        </div>
      </div>
    </Dialog>
  );
}

/* ---------- the whole window ---------- */

export function AppWindow({ chatOpen: c0 = true, sidebarOpen = true, tool = 'pen', preset = 'bg-1', pattern = 'dots' }) {
  const [chat, setChat] = useState(c0);
  return (
    <div className={cx('ib-app', !chat && 'no-chat', !sidebarOpen && 'no-sidebar')}>
      <TitleBar />
      <div className="ib-app-main">
        <Sidebar />
        <BoardBackground preset={preset} pattern={pattern} className="ib-app-canvas">
          <div className="ib-app-toolbar"><Toolbar tool={tool} color="blue" /></div>
          <div className="ib-app-sheets">
            <Sheet scale={0.46} page={1} caption="Imported from YouTube · context saved for chat">
              <h1>Cell respiration</h1>
              <p>Cells break down <mark className="hl-yellow">glucose</mark> to make <b>ATP</b> in three stages.</p>
              <h2>Glycolysis</h2>
              <ul><li>Happens in the cytoplasm → no oxygen needed</li><li>1 glucose → 2 pyruvate</li><li>Net gain: <span className="ink-red">2 ATP, 2 NADH</span></li></ul>
              <h2>Krebs cycle</h2>
              <ul className="checklist"><li className="done">Watch the chapter on acetyl-CoA</li><li>Redraw the cycle from memory</li></ul>
            </Sheet>
            <svg className="ib-app-doodle" viewBox="0 0 220 180" width="220" height="180" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path className="ink-blue-stroke" d="M40 42c22-12 58-14 80-2 16 9 14 27-4 35-24 10-62 9-80-3-15-10-12-24 4-30" strokeWidth="2.2" />
              <text x="52" y="62" className="ib-app-doodle-label">glucose</text>
              <path className="ink-blue-stroke" d="M86 82c-2 18 2 36 10 52M90 128l6 7 6-9" strokeWidth="2.2" />
              <path className="ink-orange-stroke" d="M112 150c14-6 30-8 46-4 12 3 12 15 0 19-16 5-36 4-48-2-9-5-8-11 2-13" strokeWidth="2.2" />
              <text x="120" y="165" className="ib-app-doodle-label">2 pyruvate</text>
            </svg>
          </div>
          <div className="ib-app-zoom"><ZoomControl zoom={100} /></div>
          {!chat && <div className="ib-app-reopen"><ChatReopenButton onClick={() => setChat(true)} /></div>}
        </BoardBackground>
        <div className="ib-app-chat">{chat && <ChatPanel />}</div>
      </div>
    </div>
  );
}

const C = window;
C.Inkboard = Object.assign(C.Inkboard || {}, {
  Icon, Logo, Scribble, Kbd, Button, IconButton, Tooltip, Toggle, Checkbox,
  ToolButton, ShapePicker, ColorSwatches, Toolbar, ZoomControl, ChatReopenButton,
  SaveIndicator, TitleBar, TabItem, TabList, InkboardSwitcher, Sidebar,
  BoardBackground, Sheet, FormatBar, ContextMenu, FileCard, DocumentView, MissingFile, DropZone, Toast,
  AgentPicker, Bubble, SystemLine, TypingIndicator, Suggestions, ContextChips, Composer, ChatPanel,
  Dialog, StepList, ImportDialog, BoardPresetPicker, KeyRecorder, SettingsModal, AppWindow,
  ICONS,
});
