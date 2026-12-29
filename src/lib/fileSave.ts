import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import * as XLSX from 'xlsx';
import { toast } from 'sonner';
import { isIos } from './pwaInstall';

/**
 * Save a file the same way everywhere:
 *  • Browser: normal download.
 *  • Android app: write it to the app's cache and open the Share sheet
 *    (Save to Files / Drive, open in Excel or Calendar, send on WhatsApp...).
 */
export const saveFile = async (filename: string, data: Blob | string, mime = 'application/octet-stream') => {
  const blob = typeof data === 'string' ? new Blob([data], { type: mime }) : data;
  if (!Capacitor.isNativePlatform()) {
    // iPhone home-screen apps can't download files: open the Share sheet (Save to Files, WhatsApp...).
    const file = new File([blob], filename, { type: blob.type || mime });
    if (isIos() && navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; }
      catch (error) { if (error instanceof DOMException && error.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000); // slow phones need time to start the download
    return;
  }
  try {
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
    const safe = filename.replace(/[^\w.\-]+/g, '_');
    const { uri } = await Filesystem.writeFile({ path: safe, data: base64, directory: Directory.Cache });
    await Share.share({ title: safe, files: [uri], dialogTitle: 'Save or open the file' });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/cancel/i.test(message)) return; // user closed the share sheet
    toast.error('Could not save the file', { description: message });
  }
};

/** XLSX workbook → file (replaces XLSX.writeFile, which can't download inside the app). */
export const saveWorkbook = (wb: XLSX.WorkBook, filename: string) => {
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  return saveFile(filename, new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
};

/** Self-contained printable HTML of the page (styles inlined), for the app where window.print() is unavailable. */
const snapshotHtml = (title: string) => {
  let css = '';
  for (const sheet of Array.from(document.styleSheets)) {
    try { css += Array.from(sheet.cssRules).map(r => r.cssText).join('\n'); } catch { /* cross-origin sheet */ }
  }
  const main = document.querySelector('main')?.cloneNode(true) as HTMLElement | null;
  main?.querySelectorAll('button, .no-print, [data-no-print]').forEach(el => el.remove());
  return `<!doctype html><html class="${document.documentElement.className}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${css}
body{background:#fff} .bottom-nav,.app-topbar{display:none!important}</style></head>
<body><div style="padding:12px">${main?.innerHTML || document.body.innerHTML}</div>
<script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`;
};

/** Print button: browser prints; the app shares a print-ready page (open it in Chrome → Print / Save as PDF). */
export const printPage = async (title = 'timetable') => {
  if (!Capacitor.isNativePlatform()) { window.print(); return; }
  await saveFile(`${title.replace(/\s+/g, '-').toLowerCase()}.html`, snapshotHtml(title), 'text/html');
  toast.info('Open the file in Chrome, then use Print → Save as PDF');
};

/** Print a ready-made HTML document (e.g. a teacher's week). */
export const printHtml = async (html: string, title: string) => {
  if (!Capacitor.isNativePlatform()) {
    const w = window.open('', '_blank');
    if (!w) return false;
    w.document.write(html);
    w.document.close();
    return true;
  }
  await saveFile(`${title.replace(/\s+/g, '-').toLowerCase()}.html`, html, 'text/html');
  return true;
};
