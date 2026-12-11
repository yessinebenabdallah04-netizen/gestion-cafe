/**
 * Creates the PDF of a closing and opens the system share sheet (save to
 * Files / Drive, send by e-mail or messaging…). On the web, where local files
 * cannot be shared, the browser print dialog opens instead ("Enregistrer au
 * format PDF").
 */
import { File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import type { Closing } from './closing';
import { CLOSING_MESSAGES } from './messages';
import { buildClosingHtml, closingPdfFileName, PDF_PAGE } from './pdf';

export class ShareUnavailableError extends Error {
  constructor() {
    super(CLOSING_MESSAGES.shareUnavailable);
    this.name = 'ShareUnavailableError';
  }
}

export type ShareOutcome = 'shared' | 'printed';

export async function shareClosingPdf(closing: Closing, currentCafeName: string | null): Promise<ShareOutcome> {
  const html = buildClosingHtml(closing, { generatedAt: new Date(), currentCafeName });
  if (Platform.OS === 'web') {
    await printOnWeb(html);
    return 'printed';
  }
  if (!(await Sharing.isAvailableAsync())) throw new ShareUnavailableError();
  const { uri } = await Print.printToFileAsync({ html, width: PDF_PAGE.width, height: PDF_PAGE.height });
  const named = new File(Paths.cache, closingPdfFileName(closing));
  await new File(uri).move(named, { overwrite: true });
  await Sharing.shareAsync(named.uri, {
    mimeType: 'application/pdf',
    UTI: 'com.adobe.pdf',
    dialogTitle: `Clôture du ${closing.date}`,
  });
  return 'shared';
}

/** Prints the report itself (not the app page) from a hidden frame. */
function printOnWeb(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.style.position = 'fixed';
    frame.style.width = '0';
    frame.style.height = '0';
    frame.style.border = '0';
    frame.onload = () => {
      try {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
        resolve();
      } catch (e) {
        reject(e);
      } finally {
        setTimeout(() => frame.remove(), 60_000);
      }
    };
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}
