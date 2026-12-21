// Parse text only. Never render attachments, evaluate actions, or follow links.
import workerURL from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';

export async function readPdf(file: File): Promise<string> {
  if (file.size > 15 * 1024 * 1024) throw Error('PDF 超过 15 MiB。');
  GlobalWorkerOptions.workerSrc = workerURL;
  const job = getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    isEvalSupported: false,
    useWasm: false,
    disableFontFace: true,
    useSystemFonts: true,
    enableXfa: false,
    stopAtErrors: true,
  });
  const timer = setTimeout(() => {
    void job.destroy();
  }, 45000);
  try {
    const doc = await job.promise;
    if (doc.numPages > 200) throw Error('请将 PDF 拆分为 200 页以内的文件。');
    let body = '';
    for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
      const page = await doc.getPage(pageNo);
      const content = await page.getTextContent();
      for (const row of content.items) {
        if (!('str' in row)) continue;
        body += row.str + (row.hasEOL ? '\n' : ' ');
        if (body.length > 1000000) throw Error('PDF 正文过长，请拆分文件。');
      }
      body += '\n';
      page.cleanup();
    }
    if (!body.trim()) throw Error('PDF 无可提取文本。扫描件请先进行 OCR。');
    return body.trim();
  } catch (e) {
    if (e instanceof Error && /^请将 PDF|^PDF /.test(e.message)) throw e;
    throw Error('无法读取 PDF。请检查是否加密或损坏，或导入纯文本。');
  } finally {
    clearTimeout(timer);
    await job.destroy().catch(() => {});
  }
}
