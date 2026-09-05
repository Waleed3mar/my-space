document.addEventListener('DOMContentLoaded', () => {
    const filterMode = document.getElementById('filterMode');
    const sitesList = document.getElementById('sitesList');
    const sitesContainer = document.getElementById('sitesContainer');
    const saveBtn = document.getElementById('saveBtn');
    const status = document.getElementById('status');

    // Toggle textarea visibility based on mode
    function toggleSitesContainer() {
        if (filterMode.value === 'all') {
            sitesContainer.style.display = 'none';
        } else {
            sitesContainer.style.display = 'block';
        }
    }

    filterMode.addEventListener('change', toggleSitesContainer);

    // Load saved settings
    chrome.storage.sync.get(['filterMode', 'filterSites'], (items) => {
        filterMode.value = items.filterMode || 'all';
        sitesList.value = items.filterSites || '';
        toggleSitesContainer();
    });

    // Save settings
    saveBtn.addEventListener('click', () => {
        const mode = filterMode.value;
        const sites = sitesList.value.trim().replace(/\s+/g, ' '); // Normalize spaces

        chrome.storage.sync.set({
            filterMode: mode,
            filterSites: sites
        }, () => {
            status.style.display = 'block';
            setTimeout(() => {
                status.style.display = 'none';
            }, 2500);
        });
    });
});
