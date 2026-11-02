// Full-screen overlay for choosing which monitor (or area) of the remote
// desktop to view. Shows the whole desktop with clickable monitor boxes:
// the server's own monitor list when it sends one, otherwise an even split
// the user can change, plus drag-to-draw for anything else. Areas the user
// draws can be saved as named views for the server.
import type RFB from '@novnc/novnc';
import type { Rect } from '@novnc/novnc';
import { LAYOUTS, guessLayout, rectFromDrag, splitEvenly } from './regions';

export interface PickedRegion extends Rect {
  label: string;
}

export interface SavedViewLike extends Rect {
  id: string;
  label: string;
}

interface PickerOptions {
  rfb: RFB;
  container: HTMLElement;
  /** Named areas saved for this server. */
  savedViews: SavedViewLike[];
  /** False for servers that aren't in the address book. */
  canSave: boolean;
  /** Save a drawn area under a name; resolves to the stored view. */
  onSaveView: (label: string, rect: Rect) => Promise<SavedViewLike>;
  onDeleteView: (id: string) => Promise<void>;
  /** Called with the chosen area, or null for the whole desktop. */
  onPick: (region: PickedRegion | null) => void;
  onCancel: () => void;
}

const MIN_DRAG = 8; // px on screen before a press counts as a drag
const MIN_AREA = 64; // remote px: smallest area you can draw

export function openMonitorPicker({
  rfb,
  container,
  savedViews,
  canSave,
  onSaveView,
  onDeleteView,
  onPick,
  onCancel,
}: PickerOptions): () => void {
  let views = [...savedViews];
  const previous = rfb.region;
  // Show the whole desktop while choosing (also asks for a fresh full frame).
  rfb.region = null;
  rfb.blur();

  const { width: W, height: H } = rfb.desktopSize;
  const serverScreens = rfb.screens.filter((s) => s.width > 0 && s.height > 0);
  const useServerScreens = serverScreens.length > 1;

  const overlay = document.createElement('div');
  overlay.className = 'picker';
  overlay.innerHTML = `
    <div class="picker-bar">
      <strong>Choose a monitor</strong>
      <label class="picker-layout" ${useServerScreens ? 'hidden' : ''}>
        Layout
        <select></select>
      </label>
      <span class="muted picker-hint"></span>
      <div class="spacer"></div>
      <button type="button" data-action="all">Whole desktop</button>
      <button type="button" data-action="cancel">Cancel</button>
    </div>
    <div class="picker-bar picker-views" hidden>
      <span class="muted">Saved views</span>
      <div class="picker-chips"></div>
    </div>
    <form class="picker-bar picker-confirm" hidden>
      <strong>Use this area</strong>
      <input name="label" maxlength="100" placeholder="Name it to save, e.g. Chat window" />
      <button type="submit" class="primary" data-action="save">Save view</button>
      <button type="button" data-action="once">Just view it</button>
      <button type="button" data-action="redraw">Redraw</button>
      <span class="muted picker-save-note"></span>
    </form>
    <div class="picker-frame"><div class="picker-draw" hidden></div></div>`;
  container.append(overlay);

  const frame = overlay.querySelector<HTMLDivElement>('.picker-frame')!;
  const drawBox = overlay.querySelector<HTMLDivElement>('.picker-draw')!;
  const layoutSelect = overlay.querySelector('select')!;
  const hint = overlay.querySelector('.picker-hint')!;
  const mainBar = overlay.querySelector<HTMLElement>('.picker-bar')!;
  const viewsBar = overlay.querySelector<HTMLElement>('.picker-views')!;
  const chips = overlay.querySelector<HTMLElement>('.picker-chips')!;
  const confirmBar = overlay.querySelector<HTMLFormElement>('.picker-confirm')!;
  const labelInput = confirmBar.querySelector<HTMLInputElement>('input[name=label]')!;
  const saveBtn = confirmBar.querySelector<HTMLButtonElement>('[data-action=save]')!;
  const saveNote = confirmBar.querySelector<HTMLElement>('.picker-save-note')!;

  hint.textContent = useServerScreens
    ? `The server reported ${serverScreens.length} monitors. Click one, or drag to draw an area.`
    : 'Click a monitor, or drag to draw an area.';

  const initialLayout = guessLayout(W, H) ?? LAYOUTS[0];
  for (const l of LAYOUTS) {
    const opt = new Option(l.label, l.id, false, l.id === initialLayout.id);
    layoutSelect.add(opt);
  }

  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const place = (el: HTMLElement, r: Rect) => {
    el.style.left = pct(r.x, W);
    el.style.top = pct(r.y, H);
    el.style.width = pct(r.width, W);
    el.style.height = pct(r.height, H);
  };

  let boxes: PickedRegion[] = [];
  function renderBoxes() {
    frame.querySelectorAll('.picker-box').forEach((b) => b.remove());
    if (useServerScreens) {
      boxes = serverScreens.map((s, i) => ({ ...s, label: `Monitor ${i + 1}` }));
    } else {
      const layout = LAYOUTS.find((l) => l.id === layoutSelect.value) ?? initialLayout;
      boxes = splitEvenly(W, H, layout.cols, layout.rows).map((r, i) => ({ ...r, label: `Monitor ${i + 1}` }));
    }
    boxes.forEach((r, i) => {
      const el = document.createElement('div');
      el.className = 'picker-box';
      el.dataset.index = String(i);
      if (previous && previous.x === r.x && previous.y === r.y && previous.width === r.width && previous.height === r.height) {
        el.classList.add('current');
      }
      el.innerHTML = `<span><strong></strong><small></small></span>`;
      el.querySelector('strong')!.textContent = r.label;
      el.querySelector('small')!.textContent = `${r.width} × ${r.height}`;
      place(el, r);
      frame.append(el);
    });
  }
  layoutSelect.addEventListener('change', renderBoxes);
  renderBoxes();

  function renderChips() {
    viewsBar.hidden = views.length === 0;
    chips.replaceChildren(
      ...views.map((v) => {
        const chip = document.createElement('span');
        chip.className = 'picker-chip';
        const pick = document.createElement('button');
        pick.type = 'button';
        pick.textContent = v.label;
        pick.title = `${v.width} × ${v.height} at ${v.x}, ${v.y}`;
        pick.addEventListener('click', () => finish({ ...v }));
        // Preview the area on the desktop while hovering.
        pick.addEventListener('mouseenter', () => {
          if (pending) return;
          drawBox.hidden = false;
          place(drawBox, v);
        });
        pick.addEventListener('mouseleave', () => {
          if (!pending) drawBox.hidden = true;
        });
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'picker-chip-delete';
        del.textContent = '×';
        del.title = `Delete "${v.label}"`;
        del.addEventListener('click', async () => {
          if (!confirm(`Delete the saved view "${v.label}"?`)) return;
          await onDeleteView(v.id);
          views = views.filter((x) => x.id !== v.id);
          if (!pending) drawBox.hidden = true;
          renderChips();
        });
        chip.append(pick, del);
        return chip;
      }),
    );
  }
  renderChips();

  // After drawing an area: offer to save it as a named view, or just use it.
  let pending: Rect | null = null;
  function askToSave(r: Rect) {
    pending = r;
    drawBox.hidden = false;
    place(drawBox, r);
    mainBar.hidden = true;
    viewsBar.hidden = true;
    confirmBar.hidden = false;
    labelInput.value = '';
    labelInput.disabled = !canSave;
    saveBtn.disabled = !canSave;
    saveNote.textContent = canSave ? '' : 'Save this server first to keep views.';
    if (canSave) labelInput.focus();
  }
  function backToPicking() {
    pending = null;
    drawBox.hidden = true;
    confirmBar.hidden = true;
    mainBar.hidden = false;
    renderChips();
  }
  confirmBar.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!pending || !canSave) return;
    const label = labelInput.value.trim() || `View ${views.length + 1}`;
    saveBtn.disabled = true;
    try {
      const saved = await onSaveView(label, pending);
      finish({ ...saved });
    } catch (err) {
      saveBtn.disabled = false;
      saveNote.textContent = (err as Error).message;
    }
  });
  confirmBar.querySelector('[data-action=once]')!.addEventListener('click', () => {
    if (pending) finish({ ...pending, label: 'Custom area' });
  });
  confirmBar.querySelector('[data-action=redraw]')!.addEventListener('click', backToPicking);

  // Keep the frame exactly over the remote desktop canvas.
  const canvas = container.querySelector('canvas');
  function positionFrame() {
    if (!canvas) return;
    const c = canvas.getBoundingClientRect();
    const o = overlay.getBoundingClientRect();
    frame.style.left = `${c.left - o.left}px`;
    frame.style.top = `${c.top - o.top}px`;
    frame.style.width = `${c.width}px`;
    frame.style.height = `${c.height}px`;
  }
  const ro = new ResizeObserver(() => requestAnimationFrame(positionFrame));
  ro.observe(container);
  if (canvas) ro.observe(canvas);
  requestAnimationFrame(positionFrame);

  // Click a box, or drag anywhere to draw an area.
  const toRemote = (e: PointerEvent) => {
    const f = frame.getBoundingClientRect();
    return { x: ((e.clientX - f.left) / f.width) * W, y: ((e.clientY - f.top) / f.height) * H };
  };
  let press: { sx: number; sy: number; start: { x: number; y: number }; dragging: boolean } | null = null;

  frame.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || pending) return;
    frame.setPointerCapture(e.pointerId);
    press = { sx: e.clientX, sy: e.clientY, start: toRemote(e), dragging: false };
  });
  frame.addEventListener('pointermove', (e) => {
    if (!press) return;
    if (!press.dragging && Math.hypot(e.clientX - press.sx, e.clientY - press.sy) < MIN_DRAG) return;
    press.dragging = true;
    drawBox.hidden = false;
    place(drawBox, rectFromDrag(press.start, toRemote(e), W, H));
  });
  frame.addEventListener('pointerup', (e) => {
    if (!press) return;
    const p = press;
    press = null;
    drawBox.hidden = true;
    if (p.dragging) {
      const r = rectFromDrag(p.start, toRemote(e), W, H);
      if (r.width >= MIN_AREA && r.height >= MIN_AREA) askToSave(r);
      return;
    }
    const box = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('.picker-box');
    if (box) finish(boxes[Number(box.dataset.index)]);
  });

  overlay.querySelector('[data-action=all]')!.addEventListener('click', () => finish(null));
  overlay.querySelector('[data-action=cancel]')!.addEventListener('click', cancel);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (pending) backToPicking();
      else cancel();
    }
  };
  window.addEventListener('keydown', onKey, true);

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    ro.disconnect();
    window.removeEventListener('keydown', onKey, true);
    overlay.remove();
  }
  function finish(region: PickedRegion | null) {
    close();
    onPick(region);
  }
  function cancel() {
    close();
    rfb.region = previous;
    onCancel();
  }

  // Lets the caller close it without a choice (e.g. on disconnect).
  return close;
}
