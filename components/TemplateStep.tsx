'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { useDropzone } from 'react-dropzone';
import { PdfTemplateError, isPdfFile, pdfFirstPageToImage } from '@/lib/pdfTemplate';
import { fitTemplateImage } from '@/lib/templateImage';
import { PRESET_TEMPLATES, presetDescription, presetName } from '@/lib/templates';
import { useLocale, useTx } from '@/components/i18n/LocaleProvider';
import { localizePath } from '@/lib/i18n';
import { TemplateThumbnail } from './CertificateRenderer';
import { trackEvent } from './Analytics';

type Props = {
  templateDataUrl: string | null;
  templateId: string | null;
  onTemplateChange: (payload: {
    templateDataUrl: string | null;
    templateId: string | null;
  }) => void;
};

// Step 1: pick a built-in design (most people) or upload your own (image or PDF).
export default function TemplateStep({ templateDataUrl, templateId, onTemplateChange }: Props) {
  const locale = useLocale();
  const t = useTx();
  const [converting, setConverting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pdfPages, setPdfPages] = useState(1);

  const describePdfProblem = useCallback(
    (err: unknown): string => {
      const kind = err instanceof PdfTemplateError ? err.problem : 'unreadable';
      if (kind === 'password') {
        return t({
          en: 'This PDF is password-protected. Remove the password, or export the design as PNG or JPG.',
          es: 'Este PDF tiene contraseña. Quítasela o exporta el diseño como PNG o JPG.',
        });
      }
      if (kind === 'too_large') {
        return t({
          en: 'This PDF is over 25 MB. Export a lighter version, or a PNG or JPG.',
          es: 'Este PDF pesa más de 25 MB. Exporta una versión más liviana, o un PNG o JPG.',
        });
      }
      return t({
        en: "We couldn't read this PDF. Export it again, or upload the design as PNG or JPG.",
        es: 'No pudimos leer este PDF. Expórtalo de nuevo o sube el diseño como PNG o JPG.',
      });
    },
    [t],
  );

  // Keep the upload client-side as a data URL; it only goes to the server
  // when a PDF is generated.
  const onDrop = useCallback(
    async (acceptedFiles: File[]) => {
      const file = acceptedFiles[0];
      if (!file) return;
      setProblem(null);
      setPdfPages(1);

      if (isPdfFile(file)) {
        setConverting(true);
        try {
          const { dataUrl, pages } = await pdfFirstPageToImage(file);
          setPdfPages(pages);
          onTemplateChange({ templateDataUrl: dataUrl, templateId: null });
          trackEvent('template_selected', { source: 'upload', format: 'pdf', pages });
        } catch (err) {
          setProblem(describePdfProblem(err));
          trackEvent('template_upload_failed', {
            format: 'pdf',
            reason: err instanceof PdfTemplateError ? err.problem : 'unreadable',
          });
        } finally {
          setConverting(false);
        }
        return;
      }

      const reader = new FileReader();
      reader.onload = async () => {
        if (typeof reader.result !== 'string') return;
        try {
          onTemplateChange({ templateDataUrl: await fitTemplateImage(reader.result), templateId: null });
          trackEvent('template_selected', { source: 'upload', format: 'image' });
        } catch {
          setProblem(
            t({
              en: "We couldn't read this image. Export it again as PNG or JPG.",
              es: 'No pudimos leer esta imagen. Expórtala de nuevo como PNG o JPG.',
            }),
          );
          trackEvent('template_upload_failed', { format: 'image', reason: 'unreadable' });
        }
      };
      reader.readAsDataURL(file);
    },
    [onTemplateChange, describePdfProblem, t],
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    // Without this a rejected file does nothing at all, which reads as broken.
    onDropRejected: (rejections) => {
      const tooMany = rejections.some((r) => r.errors.some((e) => e.code === 'too-many-files'));
      setProblem(
        tooMany
          ? t({ en: 'Upload one file at a time.', es: 'Sube un solo archivo a la vez.' })
          : t({
              en: "That file type isn't supported. Upload a JPG, PNG or PDF.",
              es: 'Ese tipo de archivo no se acepta. Sube un JPG, PNG o PDF.',
            }),
      );
      trackEvent('template_upload_failed', {
        format: rejections[0]?.file.name.split('.').pop()?.toLowerCase().slice(0, 8) ?? 'unknown',
        reason: tooMany ? 'too_many' : 'type',
      });
    },
    accept: {
      'image/jpeg': ['.jpg', '.jpeg'],
      'image/png': ['.png'],
      'application/pdf': ['.pdf'],
    },
    maxFiles: 1,
    disabled: converting,
  });

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-2xl font-bold text-gray-900">
          {t({ en: 'Choose your template', es: 'Elige tu plantilla' })}
        </h2>
        <p className="mt-1 text-gray-600">
          {t({
            en: 'Pick a design — you can change every word, the color and add your logo in the next step.',
            es: 'Elige un diseño. En el siguiente paso puedes cambiar cada texto, el color y agregar tu logo.',
          })}
        </p>
        {/* Secondary, optional action: the default flow stays "send certificates". */}
        <Link
          href={localizePath('/events/new', locale)}
          className="mt-3 inline-flex flex-col rounded-lg border border-dashed border-gray-300 px-3 py-2 text-sm hover:border-brand-400 hover:bg-brand-50/40"
        >
          <span className="font-medium text-gray-800">
            {t({ en: 'Send a pre-event invite →', es: 'Enviar una invitación previa al evento →' })}
          </span>
          <span className="text-xs text-gray-500">
            {t({
              en: 'Boost attendance and get people sharing before your event.',
              es: 'Aumenta la asistencia y logra que compartan antes de tu evento.',
            })}
          </span>
        </Link>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {PRESET_TEMPLATES.map((tpl) => {
          const isSelected = templateId === tpl.id && !templateDataUrl;
          return (
            <button
              key={tpl.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => {
                setProblem(null);
                onTemplateChange({ templateDataUrl: null, templateId: tpl.id });
                trackEvent('template_selected', { source: 'preset', templateId: tpl.id });
              }}
              className={`group overflow-hidden rounded-xl border-2 bg-white text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                isSelected
                  ? 'border-brand-600 ring-2 ring-brand-100'
                  : 'border-gray-200 hover:border-brand-500/50 hover:shadow-md'
              }`}
            >
              <div className="border-b border-gray-100 bg-gray-50 p-3">
                <div className="overflow-hidden rounded-md shadow-sm ring-1 ring-black/5">
                  <TemplateThumbnail templateId={tpl.id} />
                </div>
              </div>
              <div className="p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-gray-900">{presetName(tpl.id, locale)}</span>
                  {isSelected && (
                    <span className="rounded-full bg-brand-600 px-2 py-0.5 text-xs font-medium text-white">
                      {t({ en: 'Selected', es: 'Seleccionada' })}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-sm text-gray-500">{presetDescription(tpl.id, locale)}</p>
              </div>
            </button>
          );
        })}
      </div>

      <div className="relative">
        <div className="absolute inset-0 flex items-center">
          <div className="w-full border-t border-gray-200" />
        </div>
        <div className="relative flex justify-center">
          <span className="bg-white px-4 text-sm text-gray-500">
            {t({ en: 'or use your own design', es: 'o usa tu propio diseño' })}
          </span>
        </div>
      </div>

      <div
        {...getRootProps()}
        className={`cursor-pointer rounded-xl border-2 border-dashed p-8 text-center transition ${
          isDragActive
            ? 'border-brand-600 bg-brand-50'
            : 'border-gray-300 bg-gray-50 hover:border-brand-500/60 hover:bg-brand-50'
        }`}
      >
        <input {...getInputProps()} />
        <svg
          className="mx-auto h-8 w-8 text-gray-400"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="M12 16V4m0 0-4 4m4-4 4 4" />
          <path d="M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
        </svg>
        <p className="mt-2 font-medium text-gray-900">
          {converting
            ? t({ en: 'Reading your PDF…', es: 'Leyendo tu PDF…' })
            : isDragActive
              ? t({ en: 'Drop the file here', es: 'Suelta el archivo aquí' })
              : t({
                  en: 'Drag an image or a PDF here, or click to upload',
                  es: 'Arrastra una imagen o un PDF aquí, o haz clic para subirlo',
                })}
        </p>
        <p className="mt-1 text-sm text-gray-500">
          {t({
            en: 'JPG, PNG or PDF from Canva, PowerPoint, Figma or any design tool. Leave space for the name.',
            es: 'JPG, PNG o PDF de Canva, PowerPoint, Figma o cualquier herramienta de diseño. Deja espacio para el nombre.',
          })}
        </p>
      </div>

      {problem && (
        <p
          role="alert"
          className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          {problem}
        </p>
      )}

      {templateDataUrl && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 text-sm font-medium text-green-700">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-green-600 text-white">
              ✓
            </span>
            {t({ en: 'Your design is loaded — this is how it looks:', es: 'Tu diseño está cargado. Así se ve:' })}
          </div>
          {pdfPages > 1 && (
            <p className="text-sm text-gray-600">
              {t({
                en: `Your PDF has ${pdfPages} pages. We used the first one.`,
                es: `Tu PDF tiene ${pdfPages} páginas. Usamos la primera.`,
              })}
            </p>
          )}
          <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={templateDataUrl}
              alt={t({ en: 'Uploaded template preview', es: 'Vista previa de tu diseño' })}
              className="block w-full"
            />
          </div>
        </div>
      )}
    </div>
  );
}
