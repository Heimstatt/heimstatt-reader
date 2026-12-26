// Stands in for the generated SDK client: "api" is the ApiClient of the web client here.
export const getLibraryApi = apiClient => ({
    getDownload: ({ itemId }) => ({
        url: apiClient.getUrl(`Items/${itemId}/Download`),
        headers: { Authorization: `MediaBrowser Token="${encodeURIComponent(apiClient.accessToken())}"` }
    })
});
