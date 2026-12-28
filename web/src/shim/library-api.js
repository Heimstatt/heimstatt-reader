const headers = apiClient => ({ Authorization: `MediaBrowser Token="${encodeURIComponent(apiClient.accessToken())}"` });

// Stands in for the generated SDK client: "api" is the ApiClient of the web client here.
export const getLibraryApi = apiClient => ({
    getDownload: ({ itemId }) => ({ url: apiClient.getUrl(`Items/${itemId}/Download`), headers: headers(apiClient) })
});

/** Address of the notes for a book, see server/Notes. */
export const getNotesAddress = (apiClient, itemId) => ({ url: apiClient.getUrl(`HeimstattReaderNotes/${itemId}`), headers: headers(apiClient) });
