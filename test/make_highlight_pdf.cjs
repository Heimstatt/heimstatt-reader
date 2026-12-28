// Writes the document for pdfHighlights.cjs, printed by the browser: two columns, words divided at the end of a line, 10 pages.
// Usage: node make_highlight_pdf.cjs <file>
const { chromium } = require(process.env.PLAYWRIGHT || 'playwright');
const words = 'Der Fluss zog träge durch die Ebene und niemand wusste, woher das Wasser kam. Am Ufer standen Häuser mit grünen Türen, dahinter lagen Gärten voller Äpfel. Die Rechtsschutzversicherungsgesellschaft hatte ihren Sitz im höchsten Gebäude der Stadt. ';
const html = `<html lang="de"><style>@page { size: A5; margin: 15mm; } body { font: 11pt/1.5 serif; } section { height: 170mm; columns: 2; column-gap: 8mm; column-fill: auto; hyphens: auto; text-align: justify; break-after: page; overflow: hidden; } h1 { font-size: 15pt; }</style>${
  Array.from({ length: 10 }, (_, i) => `<section><h1>Kapitel ${i + 1}</h1>${`<p>${`Absatz auf Seite ${i + 1}. `}${words.repeat(3)}</p>`.repeat(3)}</section>`).join('')}</html>`;
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage(); await page.setContent(html);
  await page.pdf({ path: process.argv[2], preferCSSPageSize: true });
  await browser.close();
})();
