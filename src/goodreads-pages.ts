async function fetchPageCount(bookId: string): Promise<number | undefined> {
    try {
        const response = await fetch(`https://www.goodreads.com/book/show/${bookId}.xml`, {
            signal: AbortSignal.timeout(5_000),
        });
        if (response.status !== 200) return;

        const html = await response.text();
        const scripts = html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g);
        for (const [, json] of scripts) {
            const data = JSON.parse(json);
            if (data?.["@type"] === "Book" && Number.isInteger(data.numberOfPages) && data.numberOfPages > 0) {
                return data.numberOfPages;
            }
        }
    } catch {
        // Edition metadata is optional when Goodreads cannot serve a book page.
    }
}

export async function loadGoodreadsPageCounts(bookIds: string[]) {
    const pageCounts = new Map<string, number>();
    const uniqueIds = [...new Set(bookIds)];
    const batchSize = 5;
    for (let offset = 0; offset < uniqueIds.length; offset += batchSize) {
        const batch = uniqueIds.slice(offset, offset + batchSize);
        await Promise.all(batch.map(async (id) => {
            const pages = await fetchPageCount(id);
            if (pages !== undefined) pageCounts.set(id, pages);
        }));
    }

    return pageCounts;
}
