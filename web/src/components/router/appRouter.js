// The reader only asks for the base URL to find the pdf.js worker, which is served by the plugin.
export const appRouter = {
    baseUrl: () => window.HeimstattPdfReaderBase
};
