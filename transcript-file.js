(function (global) {
  "use strict";

  const MAX_TEXT_LENGTH = 200000;
  const MAX_FILE_SIZE = 12 * 1024 * 1024;

  async function documentXml(buffer) {
    const bytes = new Uint8Array(buffer);
    const view = new DataView(buffer);
    let end = -1;
    for (let index = bytes.length - 22; index >= Math.max(0, bytes.length - 65557); index--) {
      if (view.getUint32(index, true) === 0x06054b50) { end = index; break; }
    }
    if (end < 0) throw new Error("不是有效的 Word .docx 文件");
    const count = view.getUint16(end + 10, true);
    let offset = view.getUint32(end + 16, true);
    for (let index = 0; index < count; index++) {
      if (offset + 46 > bytes.length || view.getUint32(offset, true) !== 0x02014b50) throw new Error("Word 文件结构不完整");
      const method = view.getUint16(offset + 10, true);
      const compressedSize = view.getUint32(offset + 20, true);
      const plainSize = view.getUint32(offset + 24, true);
      const nameLength = view.getUint16(offset + 28, true);
      const extraLength = view.getUint16(offset + 30, true);
      const commentLength = view.getUint16(offset + 32, true);
      const local = view.getUint32(offset + 42, true);
      const name = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
      offset += 46 + nameLength + extraLength + commentLength;
      if (name !== "word/document.xml") continue;
      if (plainSize > 5 * 1024 * 1024 || compressedSize > MAX_FILE_SIZE) throw new Error("Word 正文过大，请导出为 .txt 后导入");
      if (local + 30 > bytes.length || view.getUint32(local, true) !== 0x04034b50) throw new Error("Word 正文位置无效");
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      if (start + compressedSize > bytes.length) throw new Error("Word 正文数据不完整");
      const data = bytes.subarray(start, start + compressedSize);
      if (method === 0) {
        if (data.byteLength > 5 * 1024 * 1024) throw new Error("Word 正文过大，请导出为 .txt 后导入");
        return new TextDecoder().decode(data);
      }
      if (method !== 8 || typeof global.DecompressionStream !== "function") throw new Error("当前浏览器无法读取此 Word 文件，请导出 .txt 再上传");
      try {
        const reader = new Blob([data]).stream().pipeThrough(new global.DecompressionStream("deflate-raw")).getReader();
        const chunks = [];
        let total = 0;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          total += value.byteLength;
          if (total > 5 * 1024 * 1024) { await reader.cancel(); throw new Error("Word 正文过大，请导出为 .txt 后导入"); }
          chunks.push(value);
        }
        const decoded = new Uint8Array(total);
        let cursor = 0;
        for (const chunk of chunks) { decoded.set(chunk, cursor); cursor += chunk.byteLength; }
        return new TextDecoder().decode(decoded);
      } catch (error) {
        if (/正文过大/u.test(error.message)) throw error;
        throw new Error("Word 正文无法解压，请导出为 .txt 后上传");
      }
    }
    throw new Error("Word 文件缺少正文，请导出包含逐字稿的 .docx 或 .txt");
  }

  function wordText(xml) {
    const document = new DOMParser().parseFromString(xml, "application/xml");
    if (document.querySelector("parsererror")) throw new Error("Word 正文无法解析，请导出为 .txt 后上传");
    const paragraphs = [...document.getElementsByTagNameNS("http://schemas.openxmlformats.org/wordprocessingml/2006/main", "p")];
    return paragraphs.map((paragraph) => [...paragraph.getElementsByTagName("*")].map((node) => {
      if (node.localName === "t") return node.textContent;
      if (node.localName === "tab") return "\t";
      if (node.localName === "br" || node.localName === "cr") return "\n";
      return "";
    }).join("")).filter((line) => line.trim()).join("\n");
  }

  async function read(file) {
    if (!file || file.size > MAX_FILE_SIZE) throw new Error("逐字稿文件不能超过 12 MB");
    const extension = file.name.toLowerCase().match(/\.[^.]+$/u)?.[0];
    if (![".txt", ".md", ".docx"].includes(extension)) throw new Error("请上传妙记导出的 .txt、.md 或 .docx 文字逐字稿（不支持音频或 PDF）");
    const text = (extension === ".docx" ? wordText(await documentXml(await file.arrayBuffer())) : await file.text()).replace(/^\uFEFF/u, "").trim();
    if (!text) throw new Error("文件中没有找到逐字稿文字");
    if (text.length > MAX_TEXT_LENGTH) throw new Error("逐字稿超过 200000 字，请拆分后再上传");
    return text;
  }

  global.InterviewTranscriptFile = { read };
})(typeof window === "undefined" ? globalThis : window);
