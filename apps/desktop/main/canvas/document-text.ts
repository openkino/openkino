import { promises as fs } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { loadPdf } from "../media/local-media-inspection";
import { SCANNED_PDF_TEXT_ERROR } from "../../../../packages/shared/domain/document-errors";

const execFileAsync = promisify(execFile);

export type DocumentKind = "doc" | "docx" | "pdf";

export function detectDocumentKind(header: Buffer): DocumentKind | null {
  if (header.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return "doc";
  if (header.subarray(0, 4).equals(Buffer.from("PK\x03\x04")) && header.includes(Buffer.from("word/document.xml")))
    return "docx";
  if (header.subarray(0, 5).equals(Buffer.from("%PDF-"))) return "pdf";
  return null;
}

function extensionKind(file: string): DocumentKind {
  const extension = path.extname(file).toLowerCase();
  if (extension === ".doc") return "doc";
  if (extension === ".docx") return "docx";
  if (extension === ".pdf") return "pdf";
  throw Error(`不支持的文档扩展名: ${extension}`);
}

export async function extractDocumentText(
  file: string,
  signal?: AbortSignal,
): Promise<{ kind: DocumentKind; text: string }> {
  const kind = detectDocumentKind(await fs.readFile(file));
  if (!kind) throw Error("不支持的文档文件头");
  if (kind !== extensionKind(file)) throw Error("文档扩展名与文件头不匹配");
  if (kind === "doc" || kind === "docx") {
    if (process.platform !== "darwin") throw Error("DOC/DOCX 文本导入仅支持 macOS");
    const { stdout } = await execFileAsync(
      "/usr/bin/textutil",
      ["-convert", "txt", "-encoding", "UTF-8", "-stdout", file],
      { signal, maxBuffer: 8 * 1024 * 1024 },
    );
    return { kind, text: stdout };
  }
  const pdf = await loadPdf(file, signal ?? new AbortController().signal);
  try {
    const pages: string[] = [];
    for (let number = 1; number <= pdf.document.numPages; number++) {
      signal?.throwIfAborted();
      const page = await pdf.document.getPage(number);
      const content = await page.getTextContent();
      pages.push(content.items.map(item => ("str" in item ? item.str : "")).join(""));
      page.cleanup();
    }
    const text = pages.join("\n");
    if (!text.trim()) throw Error(SCANNED_PDF_TEXT_ERROR);
    return { kind, text };
  } finally {
    await pdf.dispose();
  }
}
