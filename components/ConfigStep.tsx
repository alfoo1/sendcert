'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { PRESET_TEMPLATES } from '@/lib/templates';
import type { CertificateContent } from '@/lib/certificateContent';
import {
  fieldKind,
  fieldKindLabel,
  freeSpotFor,
  newExtraField,
  snapToGuides,
  type ExtraField,
  type FieldKind,
  type FontFamily,
} from '@/lib/extraFields';
import CertificateRenderer, {
  CERT_WIDTH,
  CERT_HEIGHT,
} from './CertificateRenderer';
import { useLocale, useTx } from '@/components/i18n/LocaleProvider';
import { signature } from '@/components/landing/fonts';
import { trackEvent } from '@/components/Analytics';

export type TextConfig = {
  x: number; // percentage 0-100 (center of text)
  y: number;
  fontSize: number;
  color: string;
  fontFamily: FontFamily;
};

type Props = {
  templateDataUrl: string | null;
  templateId: string | null;
  textConfig: TextConfig;
  onConfigChange: (cfg: TextConfig) => void;
  // Content is only editable for built-in templates. For custom uploads we
  // pass null and hide the content-editing section.
  content: CertificateContent | null;
  onContentChange: (c: CertificateContent) => void;
  // Ref attached to the HIDDEN natural-size certificate copy. html2canvas
  // captures that copy (not the visible scaled one) so the rendered bitmap
  // is always 1200x900 regardless of the viewport.
  certificateRef: React.RefObject<HTMLDivElement>;
  // Repeatable text overlays (signature, date, custom fields…) drawn by
  // pdf-lib on top of the captured template image. Each is draggable on the
  // preview independently.
  extraFields: ExtraField[];
  onExtraFieldsChange: (fields: ExtraField[]) => void;
};

const MAX_LOGO_BYTES = 2 * 1024 * 1024;

// The element whose settings are open in the sidebar. The recipient's name
// and every added field can be selected, on the certificate or in the list.
type Target = { kind: 'name' } | { kind: 'field'; id: string };

// A drag in progress. 'new' is a palette item on its way to the certificate.
type Drag =
  | null
  | Target
  | { kind: 'logo' }
  | { kind: 'new'; fieldKind: FieldKind };
type DragOffset = { dxPct: number; dyPct: number };

const PALETTE: FieldKind[] = ['signature', 'date', 'text'];
// A press on a palette tile turns into a drag after this many pixels.
const DRAG_THRESHOLD_PX = 5;

const UI_FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';

/** How each certificate font is shown in the browser preview. */
function previewFont(family: FontFamily): { fontFamily: string; fontWeight: number } {
  // The handwriting face has a single weight; the PDF draws the rest in bold.
  if (family === 'signature') return { fontFamily: signature.style.fontFamily, fontWeight: 400 };
  if (family === 'times') return { fontFamily: 'Georgia, serif', fontWeight: 700 };
  if (family === 'courier') return { fontFamily: 'ui-monospace, Menlo, monospace', fontWeight: 700 };
  return { fontFamily: 'Helvetica, Arial, sans-serif', fontWeight: 700 };
}

const clampPct = (n: number) => Math.max(0, Math.min(100, n));

export default function ConfigStep({
  templateDataUrl,
  templateId,
  textConfig,
  onConfigChange,
  content,
  onContentChange,
  certificateRef,
  extraFields,
  onExtraFieldsChange,
}: Props) {
  const locale = useLocale();
  const t = useTx();
  const sampleName = locale === 'es' ? 'María González' : 'Maria Johnson';
  const isBuiltInTemplate = Boolean(templateId && !templateDataUrl);
  const customImageSrc = templateDataUrl;

  const containerRef = useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = useState<{ w: number; h: number } | null>(
    null,
  );
  const [selection, setSelection] = useState<Target | null>({ kind: 'name' });
  const [drag, setDrag] = useState<Drag>(null);
  const [dragOffset, setDragOffset] = useState<DragOffset>({ dxPct: 0, dyPct: 0 });
  // Alignment guides shown while an element snaps to the center or to another element.
  const [guides, setGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  // Pointer position while a palette item is being dragged (for the floating chip).
  const [newDragPoint, setNewDragPoint] = useState<{ x: number; y: number; over: boolean } | null>(null);
  // Where the press on a palette tile started, and whether it became a drag.
  const pressRef = useRef<{ x: number; y: number } | null>(null);
  const draggedRef = useRef(false);

  const [contentSectionOpen, setContentSectionOpen] = useState(isBuiltInTemplate);

  // Sidebar rows and text inputs, to bring the selected one into view and to
  // put the cursor in a field that was just added.
  const rowRefs = useRef<Record<string, HTMLLIElement | null>>({});
  const fieldInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const [focusFieldId, setFocusFieldId] = useState<string | null>(null);

  // Measure rendered container so we can scale both preview font size and the
  // hidden-to-visible transform ratio.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      if (el.clientWidth > 0) setContainerSize({ w: el.clientWidth, h: el.clientHeight });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const scale = containerSize ? containerSize.w / CERT_WIDTH : 1;

  /** Pointer position as a percentage of the certificate, or null outside it. */
  const pointInCanvas = useCallback((e: { clientX: number; clientY: number }) => {
    const container = containerRef.current;
    if (!container) return null;
    const rect = container.getBoundingClientRect();
    if (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    ) {
      return null;
    }
    return {
      x: ((e.clientX - rect.left) / rect.width) * 100,
      y: ((e.clientY - rect.top) / rect.height) * 100,
    };
  }, []);

  /** Same, but clamped to the certificate's edges instead of null. */
  const pointToPercent = useCallback((e: { clientX: number; clientY: number }) => {
    const container = containerRef.current;
    if (!container) return null;
    const rect = container.getBoundingClientRect();
    return {
      x: clampPct(((e.clientX - rect.left) / rect.width) * 100),
      y: clampPct(((e.clientY - rect.top) / rect.height) * 100),
    };
  }, []);

  const addField = useCallback(
    (kind: FieldKind, at: { x: number; y: number } | null, via: 'drag' | 'click') => {
      const taken = [
        { x: textConfig.x, y: textConfig.y },
        ...extraFields.map((f) => ({ x: f.x, y: f.y })),
      ];
      const spot = at
        ? { x: Math.max(2, Math.min(98, at.x)), y: Math.max(2, Math.min(98, at.y)) }
        : freeSpotFor(kind, taken);
      const field = newExtraField(kind, locale, spot);
      onExtraFieldsChange([...extraFields, field]);
      setSelection({ kind: 'field', id: field.id });
      setFocusFieldId(field.id);
      trackEvent('editor_field_added', { kind, via });
    },
    [extraFields, locale, onExtraFieldsChange, textConfig.x, textConfig.y],
  );

  // Global drag listeners — live on window so the drag survives the cursor
  // briefly leaving the certificate. Pointer events cover mouse and touch.
  useEffect(() => {
    if (!drag) return;

    function handleMove(e: PointerEvent) {
      if (!drag) return;

      if (drag.kind === 'new') {
        const press = pressRef.current;
        if (
          !draggedRef.current &&
          press &&
          Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_THRESHOLD_PX
        ) {
          return;
        }
        draggedRef.current = true;
        setNewDragPoint({ x: e.clientX, y: e.clientY, over: pointInCanvas(e) !== null });
        return;
      }

      const pct = pointToPercent(e);
      if (!pct) return;

      if (drag.kind === 'logo') {
        if (!content) return;
        // Logo uses top-left anchor. The mousedown offset keeps the cursor
        // glued to the same point on the logo during the drag.
        onContentChange({
          ...content,
          logoX: clampPct(pct.x - dragOffset.dxPct),
          logoY: clampPct(pct.y - dragOffset.dyPct),
        });
        return;
      }

      // Name and fields are anchored at their center. Snap to the vertical
      // center and to the other elements so signatures and dates line up.
      const raw = { x: clampPct(pct.x - dragOffset.dxPct), y: clampPct(pct.y - dragOffset.dyPct) };
      const others =
        drag.kind === 'name'
          ? extraFields.map((f) => ({ x: f.x, y: f.y }))
          : [
              { x: textConfig.x, y: textConfig.y },
              ...extraFields.filter((f) => f.id !== drag.id).map((f) => ({ x: f.x, y: f.y })),
            ];
      const snapped = snapToGuides(raw, others);
      setGuides({ x: snapped.guideX, y: snapped.guideY });
      if (drag.kind === 'name') {
        onConfigChange({ ...textConfig, x: snapped.x, y: snapped.y });
      } else {
        const id = drag.id;
        onExtraFieldsChange(
          extraFields.map((f) => (f.id === id ? { ...f, x: snapped.x, y: snapped.y } : f)),
        );
      }
    }

    function finish(e: PointerEvent | null) {
      if (!drag) return;
      if (drag.kind === 'new') {
        // Dropped on the certificate: add it there. Dropped anywhere else: cancel.
        const at = e && draggedRef.current ? pointInCanvas(e) : null;
        if (at) addField(drag.fieldKind, at, 'drag');
      } else if (drag.kind !== 'logo') {
        // Bring the moved element's settings into view once the drag is over.
        const key = drag.kind === 'name' ? 'name' : drag.id;
        rowRefs.current[key]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
      setDrag(null);
      setGuides({ x: null, y: null });
      setNewDragPoint(null);
    }
    const handleUp = (e: PointerEvent) => finish(e);
    const handleCancel = () => finish(null);

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleCancel);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleCancel);
    };
  }, [
    drag,
    dragOffset,
    textConfig,
    content,
    extraFields,
    onConfigChange,
    onContentChange,
    onExtraFieldsChange,
    pointToPercent,
    pointInCanvas,
    addField,
  ]);

  // Put the cursor in the text box of a field that was just added.
  useEffect(() => {
    if (!focusFieldId) return;
    const input = fieldInputRefs.current[focusFieldId];
    if (!input) return;
    input.focus({ preventScroll: true });
    input.select();
    rowRefs.current[focusFieldId]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    setFocusFieldId(null);
  }, [focusFieldId, extraFields, selection]);

  /** Starts moving the name or a field; the grab point stays under the cursor. */
  function startMove(e: React.PointerEvent<HTMLElement>, target: Target) {
    if (e.button !== 0) return;
    e.stopPropagation();
    const pos =
      target.kind === 'name'
        ? textConfig
        : extraFields.find((f) => f.id === target.id);
    const pct = pointToPercent(e);
    if (!pos || !pct) return;
    e.currentTarget.focus({ preventScroll: true });
    setSelection(target);
    setDragOffset({ dxPct: pct.x - pos.x, dyPct: pct.y - pos.y });
    setDrag(target);
  }

  function handleLogoMouseDown(e: React.MouseEvent) {
    if (!content) return;
    e.preventDefault();
    e.stopPropagation();
    const pct = pointToPercent(e);
    if (!pct) return;
    // Offset between cursor and logo's top-left at mousedown, in percent.
    setDragOffset({
      dxPct: pct.x - content.logoX,
      dyPct: pct.y - content.logoY,
    });
    setDrag({ kind: 'logo' });
  }

  function handleTilePointerDown(e: React.PointerEvent, kind: FieldKind) {
    if (e.button !== 0) return;
    pressRef.current = { x: e.clientX, y: e.clientY };
    draggedRef.current = false;
    setDrag({ kind: 'new', fieldKind: kind });
  }

  function handleTileClick(kind: FieldKind) {
    // The click that ends a drag is not a request to add another one.
    if (draggedRef.current) {
      draggedRef.current = false;
      return;
    }
    addField(kind, null, 'click');
  }

  // Arrow keys nudge the focused element, Delete removes a field.
  function handleElementKey(e: React.KeyboardEvent, target: Target) {
    const step = e.shiftKey ? 1 : 0.2;
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const move = delta[e.key];
    if (move) {
      e.preventDefault();
      if (target.kind === 'name') {
        onConfigChange({
          ...textConfig,
          x: clampPct(textConfig.x + move[0]),
          y: clampPct(textConfig.y + move[1]),
        });
      } else {
        onExtraFieldsChange(
          extraFields.map((f) =>
            f.id === target.id
              ? { ...f, x: clampPct(f.x + move[0]), y: clampPct(f.y + move[1]) }
              : f,
          ),
        );
      }
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && target.kind === 'field') {
      e.preventDefault();
      removeField(target.id);
      return;
    }
    if (e.key === 'Escape') {
      setSelection(null);
      (e.currentTarget as HTMLElement).blur();
    }
  }

  function updateField(id: string, patch: Partial<ExtraField>) {
    onExtraFieldsChange(extraFields.map((f) => (f.id === id ? { ...f, ...patch } : f)));
  }
  function removeField(id: string) {
    onExtraFieldsChange(extraFields.filter((f) => f.id !== id));
    setSelection((s) => (s?.kind === 'field' && s.id === id ? null : s));
  }

  function updateContent<K extends keyof CertificateContent>(
    key: K,
    value: CertificateContent[K],
  ) {
    if (!content) return;
    onContentChange({ ...content, [key]: value });
  }

  // Logo dropzone
  const onLogoDrop = useCallback(
    (files: File[]) => {
      const file = files[0];
      if (!file || !content) return;
      if (file.size > MAX_LOGO_BYTES) {
        alert(t({ en: 'Logo is too large. Max 2MB.', es: 'El logo es muy pesado. Máximo 2 MB.' }));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          onContentChange({ ...content, logoDataUrl: reader.result });
        }
      };
      reader.readAsDataURL(file);
    },
    [content, onContentChange, t],
  );
  const logoDrop = useDropzone({
    onDrop: onLogoDrop,
    accept: {
      'image/png': ['.png'],
      'image/jpeg': ['.jpg', '.jpeg'],
      'image/svg+xml': ['.svg'],
    },
    maxFiles: 1,
  });

  const isSelected = (target: Target) =>
    selection?.kind === target.kind &&
    (target.kind === 'name' || (selection.kind === 'field' && selection.id === target.id));
  const toggleSelection = (target: Target) =>
    setSelection((s) => {
      const same =
        s?.kind === target.kind && (target.kind === 'name' || (s.kind === 'field' && s.id === target.id));
      return same ? null : target;
    });

  const movingElement = drag !== null && drag.kind !== 'new';
  const elementClass = (selected: boolean, moving: boolean) =>
    `absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded px-2 py-1 outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-brand-500 ${
      moving ? 'cursor-grabbing' : 'cursor-grab'
    } ${
      selected
        ? 'ring-2 ring-brand-500 ring-offset-1'
        : 'hover:ring-2 hover:ring-brand-300 hover:ring-offset-1'
    }`;

  const fontLabel: Record<FontFamily, string> = {
    helvetica: t({ en: 'Helvetica (sans-serif)', es: 'Helvetica (sin serifa)' }),
    times: t({ en: 'Times Roman (serif)', es: 'Times Roman (con serifa)' }),
    courier: t({ en: 'Courier (monospace)', es: 'Courier (monoespaciada)' }),
    signature: t({ en: 'Signature (handwritten)', es: 'Firma (manuscrita)' }),
  };
  const kindPlaceholder: Record<FieldKind, string> = {
    signature: t({ en: "Signer's name", es: 'Nombre de quien firma' }),
    date: t({ en: 'Date', es: 'Fecha' }),
    text: t({ en: 'Text shown on the certificate', es: 'Texto que se ve en el certificado' }),
  };

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
      {/* ---------- LEFT: the certificate, which stays in view while the sidebar scrolls ---------- */}
      <div className="lg:sticky lg:top-4 lg:self-start">
        <h2 className="text-2xl font-bold text-gray-900">
          {isBuiltInTemplate
            ? t({ en: 'Customize your certificate', es: 'Personaliza tu certificado' })
            : t({ en: 'Place the name and your fields', es: 'Ubica el nombre y tus campos' })}
        </h2>
        <p className="mt-1 text-gray-600">
          {t({
            en: 'Drag the name, the signature or the date to place them. Click an element to change its text or style.',
            es: 'Arrastra el nombre, la firma o la fecha para ubicarlos. Haz clic en un elemento para cambiar su texto o su estilo.',
          })}
        </p>

        <div
          ref={containerRef}
          data-testid="certificate-canvas"
          onPointerDown={() => setSelection(null)}
          className={`relative mt-6 select-none overflow-hidden rounded-xl border bg-white shadow-sm transition-shadow ${
            newDragPoint?.over ? 'border-brand-500 ring-2 ring-brand-400' : 'border-gray-200'
          } ${movingElement ? 'cursor-grabbing' : ''}`}
          style={{
            aspectRatio: `${CERT_WIDTH} / ${CERT_HEIGHT}`,
            width: '100%',
          }}
        >
          {/* Visible scaled copy — for user interaction only. */}
          <div
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: CERT_WIDTH,
              height: CERT_HEIGHT,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
            }}
          >
            {isBuiltInTemplate && content && templateId ? (
              <CertificateRenderer
                templateId={templateId}
                content={content}
                onLogoMouseDown={handleLogoMouseDown}
              />
            ) : customImageSrc ? (
              <div
                style={{
                  width: CERT_WIDTH,
                  height: CERT_HEIGHT,
                  position: 'relative',
                  background: '#fff',
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={customImageSrc}
                  alt={t({ en: 'template', es: 'plantilla' })}
                  style={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'contain',
                    display: 'block',
                  }}
                  draggable={false}
                />
              </div>
            ) : null}
          </div>

          {(isBuiltInTemplate || customImageSrc) && (
            <>
              {/* Alignment guides, only while an element is snapped to them. */}
              {guides.x !== null && (
                <div
                  className="pointer-events-none absolute inset-y-0 w-px bg-brand-500/70"
                  style={{ left: `${guides.x}%` }}
                />
              )}
              {guides.y !== null && (
                <div
                  className="pointer-events-none absolute inset-x-0 h-px bg-brand-500/70"
                  style={{ top: `${guides.y}%` }}
                />
              )}

              {/* Recipient name — coords are container-percent, anchored at its center. */}
              <div
                tabIndex={0}
                aria-label={t({ en: 'Recipient name. Drag or use the arrow keys to move it.', es: 'Nombre del destinatario. Arrástralo o usa las flechas para moverlo.' })}
                onPointerDown={(e) => startMove(e, { kind: 'name' })}
                onFocus={() => setSelection({ kind: 'name' })}
                onKeyDown={(e) => handleElementKey(e, { kind: 'name' })}
                className={elementClass(isSelected({ kind: 'name' }), drag?.kind === 'name')}
                style={{
                  left: `${textConfig.x}%`,
                  top: `${textConfig.y}%`,
                  fontSize: `${textConfig.fontSize * scale}px`,
                  color: textConfig.color,
                  touchAction: 'none',
                  ...previewFont(textConfig.fontFamily),
                }}
              >
                {sampleName}
              </div>

              {/* One overlay per added field. Font is scaled so the preview
                  matches the eventual pdf-lib render. */}
              {extraFields.map((field) => {
                const target: Target = { kind: 'field', id: field.id };
                const selected = isSelected(target);
                const kindLabel = fieldKindLabel(fieldKind(field), locale);
                return (
                  <div
                    key={field.id}
                    tabIndex={0}
                    aria-label={`${kindLabel}${field.value ? `: ${field.value}` : ''}. ${t({ en: 'Drag or use the arrow keys to move it.', es: 'Arrástralo o usa las flechas para moverlo.' })}`}
                    onPointerDown={(e) => startMove(e, target)}
                    onFocus={() => setSelection(target)}
                    onKeyDown={(e) => handleElementKey(e, target)}
                    className={elementClass(selected, drag?.kind === 'field' && drag.id === field.id)}
                    style={{
                      left: `${field.x}%`,
                      top: `${field.y}%`,
                      fontSize: `${field.fontSize * scale}px`,
                      color: field.color,
                      touchAction: 'none',
                      ...previewFont(field.fontFamily),
                    }}
                  >
                    {field.value || (
                      // Empty fields print nothing: show a marker, not text.
                      <span
                        className="block rounded border border-dashed border-brand-400 bg-brand-50/90 px-2 py-0.5 text-brand-700"
                        style={{ fontFamily: UI_FONT, fontSize: 12, fontWeight: 500, lineHeight: 1.4 }}
                      >
                        {kindLabel}
                      </span>
                    )}
                    {selected && (
                      <button
                        type="button"
                        tabIndex={-1}
                        aria-label={t({ en: 'Remove', es: 'Quitar' })}
                        title={t({ en: 'Remove', es: 'Quitar' })}
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          removeField(field.id);
                        }}
                        className="absolute -right-2.5 -top-2.5 flex h-5 w-5 items-center justify-center rounded-full border border-gray-300 bg-white text-gray-500 shadow-sm transition hover:border-red-300 hover:bg-red-50 hover:text-red-600"
                        style={{ fontFamily: UI_FONT, fontSize: 13, fontWeight: 500, lineHeight: 1 }}
                      >
                        ×
                      </button>
                    )}
                  </div>
                );
              })}
            </>
          )}

          {!isBuiltInTemplate && !customImageSrc && (
            <div className="flex h-full items-center justify-center text-gray-400">
              {t({ en: 'No template selected', es: 'No elegiste ninguna plantilla' })}
            </div>
          )}
        </div>
      </div>

      {/* Chip that follows the pointer while a palette item is being dragged. */}
      {drag?.kind === 'new' && newDragPoint && (
        <div
          className="pointer-events-none fixed z-50 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-lg border border-brand-300 bg-white px-3 py-1.5 text-sm font-medium text-brand-700 shadow-lg"
          style={{ left: newDragPoint.x, top: newDragPoint.y }}
        >
          <Icon name={drag.fieldKind} />
          {fieldKindLabel(drag.fieldKind, locale)}
        </div>
      )}

      {/* ---------- Hidden natural-size copy (capture target) ----------
          Rendered outside the scaled wrapper and off-screen so html2canvas
          gets a clean, full-resolution snapshot with no transform quirks.
          Positioned far to the left with explicit 1200x900 dimensions. */}
      {isBuiltInTemplate && content && templateId && (
        <div
          aria-hidden
          style={{
            position: 'fixed',
            top: 0,
            left: -99999,
            width: CERT_WIDTH,
            height: CERT_HEIGHT,
            pointerEvents: 'none',
            // Avoid forcing the viewport scrollbar
            overflow: 'hidden',
            zIndex: -1,
          }}
        >
          <CertificateRenderer
            ref={certificateRef}
            templateId={templateId}
            content={content}
          />
        </div>
      )}

      {/* ---------- RIGHT sidebar ---------- */}
      <div className="space-y-4">
        {/* Palette: things that can be added to the certificate. */}
        <section className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-4">
          <h3 className="font-semibold text-gray-900">
            {t({ en: 'Add to the certificate', es: 'Agregar al certificado' })}
          </h3>
          <p className="mt-0.5 text-xs text-gray-500">
            {t({
              en: 'Drag one onto the certificate, or click to add it.',
              es: 'Arrastra uno al certificado o haz clic para agregarlo.',
            })}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {PALETTE.map((kind) => (
              <button
                key={kind}
                type="button"
                data-palette={kind}
                draggable={false}
                onPointerDown={(e) => handleTilePointerDown(e, kind)}
                onClick={() => handleTileClick(kind)}
                className="flex cursor-grab select-none items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-left text-sm font-medium text-gray-800 shadow-sm transition hover:border-brand-400 hover:bg-brand-50/50 active:cursor-grabbing"
                style={{ touchAction: 'none' }}
              >
                <span className="text-brand-600">
                  <Icon name={kind} />
                </span>
                {fieldKindLabel(kind, locale)}
              </button>
            ))}
            {isBuiltInTemplate && content && (
              <button
                type="button"
                onClick={() => {
                  setContentSectionOpen(true);
                  logoDrop.open();
                }}
                className="flex select-none items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2.5 text-left text-sm font-medium text-gray-800 shadow-sm transition hover:border-brand-400 hover:bg-brand-50/50"
              >
                <span className="text-brand-600">
                  <Icon name="logo" />
                </span>
                {content.logoDataUrl
                  ? t({ en: 'Change logo', es: 'Cambiar logo' })
                  : 'Logo'}
              </button>
            )}
          </div>
        </section>

        {/* Elements on the certificate. The selected one shows its settings. */}
        <section className="overflow-hidden rounded-xl border border-gray-200 bg-gray-50">
          <div className="px-4 pb-2 pt-4">
            <h3 className="font-semibold text-gray-900">
              {t({ en: 'On the certificate', es: 'En el certificado' })}
            </h3>
            <p className="mt-0.5 text-xs text-gray-500">
              {t({
                en: 'Click an element here or on the certificate to edit it.',
                es: 'Haz clic en un elemento aquí o en el certificado para editarlo.',
              })}
            </p>
          </div>
          <ul className="divide-y divide-gray-200 border-t border-gray-200">
            <ElementRow
              rowRef={(el) => {
                rowRefs.current.name = el;
              }}
              icon={<Icon name="name" />}
              title={t({ en: 'Recipient name', es: 'Nombre del destinatario' })}
              preview={t({
                en: 'Changes on every certificate',
                es: 'Cambia en cada certificado',
              })}
              selected={isSelected({ kind: 'name' })}
              onToggle={() => toggleSelection({ kind: 'name' })}
            >
              <p className="text-xs text-gray-500">
                {t({
                  en: `Each certificate carries its recipient's name. "${sampleName}" is only an example.`,
                  es: `Cada certificado lleva el nombre de su destinatario. "${sampleName}" es solo un ejemplo.`,
                })}
              </p>
              <StyleControls
                idPrefix="name"
                fonts={
                  textConfig.fontFamily === 'signature'
                    ? ['helvetica', 'times', 'courier', 'signature']
                    : ['helvetica', 'times', 'courier']
                }
                fontLabel={fontLabel}
                minSize={12}
                value={textConfig}
                onChange={(patch) => onConfigChange({ ...textConfig, ...patch })}
              />
            </ElementRow>

            {extraFields.map((field) => {
              const kind = fieldKind(field);
              const target: Target = { kind: 'field', id: field.id };
              return (
                <ElementRow
                  key={field.id}
                  rowRef={(el) => {
                    rowRefs.current[field.id] = el;
                  }}
                  icon={<Icon name={kind} />}
                  title={fieldKindLabel(kind, locale)}
                  preview={
                    field.value || t({ en: 'Empty: prints nothing', es: 'Vacío: no se imprime' })
                  }
                  selected={isSelected(target)}
                  onToggle={() => toggleSelection(target)}
                  onRemove={() => removeField(field.id)}
                  removeLabel={t({ en: 'Remove', es: 'Quitar' })}
                >
                  <div>
                    <label
                      htmlFor={`field-${field.id}-text`}
                      className="block text-xs font-medium text-gray-700"
                    >
                      {t({ en: 'Text', es: 'Texto' })}
                    </label>
                    <input
                      id={`field-${field.id}-text`}
                      ref={(el) => {
                        fieldInputRefs.current[field.id] = el;
                      }}
                      type="text"
                      value={field.value}
                      onChange={(e) => updateField(field.id, { value: e.target.value })}
                      placeholder={kindPlaceholder[kind]}
                      className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                    />
                    {!field.value && (
                      <p className="mt-1 text-xs text-gray-500">
                        {kind === 'signature'
                          ? t({
                              en: 'Type the name of the person who signs. It is drawn in a handwriting font.',
                              es: 'Escribe el nombre de quien firma. Se dibuja con una tipografía manuscrita.',
                            })
                          : t({
                              en: 'While it is empty, nothing is printed.',
                              es: 'Mientras esté vacío no se imprime nada.',
                            })}
                      </p>
                    )}
                  </div>
                  <StyleControls
                    idPrefix={`field-${field.id}`}
                    fonts={['helvetica', 'times', 'courier', 'signature']}
                    fontLabel={fontLabel}
                    minSize={8}
                    value={field}
                    onChange={(patch) => updateField(field.id, patch)}
                  />
                </ElementRow>
              );
            })}
          </ul>
        </section>

        {/* Section 2: certificate content */}
        {isBuiltInTemplate && content && (
          <CollapsibleSection
            title={t({ en: 'Certificate content', es: 'Contenido del certificado' })}
            open={contentSectionOpen}
            onToggle={() => setContentSectionOpen((v) => !v)}
          >
            <Field label={t({ en: 'Institution name', es: 'Nombre de la institución' })}>
              <input
                type="text"
                value={content.institutionName}
                onChange={(e) => updateContent('institutionName', e.target.value)}
                className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              />
            </Field>
            <Field label={t({ en: 'Subtitle / kicker', es: 'Subtítulo' })}>
              <input
                type="text"
                value={content.subtitleLabel}
                onChange={(e) => updateContent('subtitleLabel', e.target.value)}
                placeholder={t({ en: 'CERTIFICATE', es: 'CERTIFICADO' })}
                className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              />
            </Field>
            <Field label={t({ en: 'Certificate title', es: 'Título del certificado' })}>
              <input
                type="text"
                value={content.certificateTitle}
                onChange={(e) => updateContent('certificateTitle', e.target.value)}
                className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              />
            </Field>
            <Field label={t({ en: 'Body text', es: 'Texto principal' })}>
              <textarea
                rows={2}
                value={content.bodyText}
                onChange={(e) => updateContent('bodyText', e.target.value)}
                className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              />
            </Field>
            <Field label={t({ en: 'Footer text', es: 'Texto inferior' })}>
              <textarea
                rows={2}
                value={content.footerText}
                onChange={(e) => updateContent('footerText', e.target.value)}
                className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              />
            </Field>
            <Field label={t({ en: 'Signer name', es: 'Nombre de quien firma' })}>
              <input
                type="text"
                value={content.signerName}
                onChange={(e) => updateContent('signerName', e.target.value)}
                className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              />
            </Field>

            <Field label={t({ en: 'Second signature caption', es: 'Texto de la segunda firma' })}>
              <input
                type="text"
                value={content.dateText}
                onChange={(e) => updateContent('dateText', e.target.value)}
                placeholder={t({ en: 'Date', es: 'Fecha' })}
                className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
              />
              <p className="mt-1 text-xs text-gray-500">
                {t({ en: 'Leave empty to hide it.', es: 'Déjalo vacío para ocultarlo.' })}
              </p>
            </Field>

            <Field label={t({ en: 'Accent color', es: 'Color de acento' })}>
              <div className="mt-1 flex items-center gap-3">
                <input
                  type="color"
                  value={content.accentColor}
                  onChange={(e) => updateContent('accentColor', e.target.value)}
                  className="h-10 w-14 cursor-pointer rounded border border-gray-300"
                />
                <input
                  type="text"
                  value={content.accentColor}
                  onChange={(e) => updateContent('accentColor', e.target.value)}
                  className="flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-mono"
                />
              </div>
            </Field>

            {/* Logo upload + free positioning */}
            <Field label={t({ en: 'Logo (optional)', es: 'Logo (opcional)' })}>
              <div
                {...logoDrop.getRootProps()}
                className={`mt-1 cursor-pointer rounded-lg border-2 border-dashed p-3 text-center text-xs transition ${
                  logoDrop.isDragActive
                    ? 'border-brand-600 bg-brand-50'
                    : 'border-gray-300 bg-white hover:border-brand-400'
                }`}
              >
                <input {...logoDrop.getInputProps()} />
                {content.logoDataUrl ? (
                  <div className="flex items-center justify-center gap-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={content.logoDataUrl}
                      alt={t({ en: 'logo preview', es: 'vista previa del logo' })}
                      className="h-8 w-auto object-contain"
                    />
                    <span className="text-gray-600">
                      {t({
                        en: 'Click to replace · PNG/JPG/SVG, max 2MB',
                        es: 'Haz clic para reemplazarlo · PNG/JPG/SVG, máx. 2 MB',
                      })}
                    </span>
                  </div>
                ) : (
                  <span className="text-gray-600">
                    {t({
                      en: 'Drop a logo or click · PNG/JPG/SVG, max 2MB',
                      es: 'Suelta un logo o haz clic · PNG/JPG/SVG, máx. 2 MB',
                    })}
                  </span>
                )}
              </div>

              {content.logoDataUrl && (
                <>
                  <div className="mt-3 grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-gray-700">
                        Logo X (%)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={0.1}
                        value={content.logoX.toFixed(1)}
                        onChange={(e) => updateContent('logoX', Number(e.target.value))}
                        className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-gray-700">
                        Logo Y (%)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={0.1}
                        value={content.logoY.toFixed(1)}
                        onChange={(e) => updateContent('logoY', Number(e.target.value))}
                        className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
                      />
                    </div>
                  </div>

                  <div className="mt-3">
                    <label className="block text-xs font-medium text-gray-700">
                      {t({ en: 'Logo size', es: 'Tamaño del logo' })}: {content.logoSize.toFixed(0)}%
                    </label>
                    <input
                      type="range"
                      min={2}
                      max={30}
                      step={1}
                      value={content.logoSize}
                      onChange={(e) => updateContent('logoSize', Number(e.target.value))}
                      className="mt-1 w-full accent-brand-600"
                    />
                  </div>

                  <div className="mt-2 flex justify-between text-xs">
                    <span className="text-gray-500">
                      💡{' '}
                      {t({
                        en: 'Drag the logo on the preview to reposition',
                        es: 'Arrastra el logo en la vista previa para moverlo',
                      })}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateContent('logoDataUrl', null)}
                      className="text-red-600 underline"
                    >
                      {t({ en: 'Remove', es: 'Quitar' })}
                    </button>
                  </div>
                </>
              )}
            </Field>
          </CollapsibleSection>
        )}

        {!isBuiltInTemplate && (
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-xs text-gray-600">
            💡{' '}
            {t({
              en: 'Tip: editable text fields are available when you pick one of the built-in templates in step 1.',
              es: 'Consejo: los textos editables están disponibles si eliges una de las plantillas incluidas en el paso 1.',
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ---------- Small helpers ----------

function CollapsibleSection({
  title,
  open,
  onToggle,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between px-5 py-3 text-left"
      >
        <span className="font-semibold text-gray-900">{title}</span>
        <span className="text-gray-400">{open ? '−' : '+'}</span>
      </button>
      {open && <div className="space-y-4 border-t border-gray-200 px-5 py-4">{children}</div>}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700">{label}</label>
      {children}
    </div>
  );
}

/** One row of the "On the certificate" list; the selected row shows its settings. */
function ElementRow({
  rowRef,
  icon,
  title,
  preview,
  selected,
  onToggle,
  onRemove,
  removeLabel,
  children,
}: {
  rowRef: (el: HTMLLIElement | null) => void;
  icon: React.ReactNode;
  title: string;
  preview: string;
  selected: boolean;
  onToggle: () => void;
  onRemove?: () => void;
  removeLabel?: string;
  children: React.ReactNode;
}) {
  return (
    <li ref={rowRef} className={selected ? 'bg-white' : ''}>
      <div className="flex items-center pr-2">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={selected}
          className="flex min-w-0 flex-1 items-center gap-3 px-4 py-2.5 text-left"
        >
          <span className={selected ? 'text-brand-600' : 'text-gray-400'}>{icon}</span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-medium text-gray-900">{title}</span>
            <span className="block truncate text-xs text-gray-500">{preview}</span>
          </span>
        </button>
        {onRemove && (
          <button
            type="button"
            onClick={onRemove}
            aria-label={`${removeLabel}: ${title}`}
            title={removeLabel}
            className="rounded-md p-1.5 text-gray-400 transition hover:bg-red-50 hover:text-red-600"
          >
            <Icon name="trash" />
          </button>
        )}
      </div>
      {selected && (
        <div className="space-y-3 border-t border-gray-100 px-4 pb-4 pt-3">{children}</div>
      )}
    </li>
  );
}

type Style = { fontFamily: FontFamily; fontSize: number; color: string; x: number; y: number };

/** Font, size, color and position: shared by the name and every field. */
function StyleControls({
  idPrefix,
  fonts,
  fontLabel,
  minSize,
  value,
  onChange,
}: {
  idPrefix: string;
  fonts: FontFamily[];
  fontLabel: Record<FontFamily, string>;
  minSize: number;
  value: Style;
  onChange: (patch: Partial<Style>) => void;
}) {
  const t = useTx();
  const label = 'block text-xs font-medium text-gray-700';
  const input = 'mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm';
  return (
    <>
      <div>
        <label htmlFor={`${idPrefix}-font`} className={label}>
          {t({ en: 'Font', es: 'Fuente' })}
        </label>
        <select
          id={`${idPrefix}-font`}
          value={value.fontFamily}
          onChange={(e) => onChange({ fontFamily: e.target.value as FontFamily })}
          className={input}
        >
          {fonts.map((f) => (
            <option key={f} value={f}>
              {fontLabel[f]}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor={`${idPrefix}-size`} className={label}>
          {t({ en: 'Size', es: 'Tamaño' })}: {value.fontSize}pt
        </label>
        <input
          id={`${idPrefix}-size`}
          type="range"
          min={minSize}
          max={120}
          step={1}
          value={value.fontSize}
          onChange={(e) => onChange({ fontSize: Number(e.target.value) })}
          className="mt-1 w-full accent-brand-600"
        />
      </div>

      <div>
        <label htmlFor={`${idPrefix}-color`} className={label}>
          Color
        </label>
        <div className="mt-1 flex items-center gap-2">
          <input
            type="color"
            value={value.color}
            onChange={(e) => onChange({ color: e.target.value })}
            aria-label="Color"
            className="h-9 w-12 cursor-pointer rounded border border-gray-300"
          />
          <input
            id={`${idPrefix}-color`}
            type="text"
            value={value.color}
            onChange={(e) => onChange({ color: e.target.value })}
            className="min-w-0 flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 font-mono text-sm"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${idPrefix}-x`} className={label}>
            X (%)
          </label>
          <input
            id={`${idPrefix}-x`}
            type="number"
            min={0}
            max={100}
            step={0.1}
            value={value.x.toFixed(1)}
            onChange={(e) => onChange({ x: Number(e.target.value) })}
            className={input}
          />
        </div>
        <div>
          <label htmlFor={`${idPrefix}-y`} className={label}>
            Y (%)
          </label>
          <input
            id={`${idPrefix}-y`}
            type="number"
            min={0}
            max={100}
            step={0.1}
            value={value.y.toFixed(1)}
            onChange={(e) => onChange({ y: Number(e.target.value) })}
            className={input}
          />
        </div>
      </div>
    </>
  );
}

/** Small line icons for the palette and the element list. */
function Icon({ name }: { name: FieldKind | 'name' | 'logo' | 'trash' }) {
  const paths: Record<typeof name, React.ReactNode> = {
    signature: (
      <>
        <path d="M3 15c2.2-5.5 4-8.5 5.3-8.5 1.9 0-1 8 1 8s2.2-4 3.7-4 .8 3 2.5 3c.9 0 1.6-.4 2.5-1.2" />
        <path d="M3 18h14" />
      </>
    ),
    date: (
      <>
        <rect x="3" y="4.5" width="14" height="12.5" rx="2" />
        <path d="M3 8.5h14M7 3v3M13 3v3" />
      </>
    ),
    text: <path d="M5 5h10M10 5v11M8 16h4" />,
    name: (
      <>
        <circle cx="10" cy="7" r="3" />
        <path d="M4 17c.6-3 3-4.5 6-4.5s5.4 1.5 6 4.5" />
      </>
    ),
    logo: (
      <>
        <rect x="3" y="4" width="14" height="12" rx="2" />
        <circle cx="7.5" cy="8.5" r="1.3" />
        <path d="M3.5 14.5l4-3.5 3 2.5 2.5-2 3.5 3" />
      </>
    ),
    trash: <path d="M4.5 6h11M8 6V4.5h4V6M6 6l.6 10h6.8L14 6M8.5 9v4.5M11.5 9v4.5" />,
  };
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {paths[name]}
    </svg>
  );
}

export { PRESET_TEMPLATES };
