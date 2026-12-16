import { defineCollection } from "astro:content";
import { loadGoodreadsPageCounts } from "./goodreads-pages";
import { z } from "astro/zod";
import { decodeHTML } from "entities";
import { getSecret } from "astro:env/server";
import { glob } from "astro/loaders";

const GOODREADS_WIDGET = "https://www.goodreads.com/review";

async function loadGoodreadsWidget(widget: string, query: string) {
    try {
        const response = await fetch(
            `${GOODREADS_WIDGET}/${widget}/180065380?${query}`,
            { signal: AbortSignal.timeout(10_000) },
        );
        if (response.status !== 200) {
            throw new Error(`HTTP ${response.status}`);
        }

        const source = await response.text();
        // The response wraps the markup in a JavaScript string. Never execute it.
        const markup = source.match(/\bvar widget_code = '((?:\\.|[^'\\])*)'/)?.[1];
        if (!markup) {
            throw new Error("Missing widget markup");
        }
        return markup.replace(/\\(["'/\\])/g, "$1").replace(/\\n/g, "\n");
    } catch (error) {
        console.warn(`[goodreads] Could not load ${widget} (${query})`, error);
        return "";
    }
}

async function loadGoodreadsShelf(shelf: "read" | "currently-reading") {
    const markup = await loadGoodreadsWidget(
        "grid_widget",
        `shelf=${shelf}&num_books=100&sort=date_read&order=d`,
    );
    return Array.from(
        markup.matchAll(/<div class="gr_grid_book_container"><a title="([^"]*)"[^>]*href="https:\/\/www\.goodreads\.com\/review\/show\/(\d+)[^"]*"[^>]*><img[^>]*src="([^"]+)"/g),
        ([, title, id, cover]) => ({ id, title: decodeHTML(title), cover: decodeHTML(cover) }),
    );
}

const books = defineCollection({
    schema: z.object({
        title: z.string(),
        cover: z.url(),
        href: z.url(),
        author: z.string().optional(),
        rating: z.number().optional(),
        pages: z.number().int().positive().optional(),
    }),
    loader: async () => {
        const [shelf, custom] = await Promise.all([
            loadGoodreadsShelf("read"),
            loadGoodreadsWidget(
                "custom_widget",
                "shelf=read&num_books=100&sort=date_read&order=d&show_author=1&show_cover=1&show_title=1&show_rating=1&widget_id=bookshelf",
            ),
        ]);
        const metadata = new Map(
            custom.split('<div class="gr_custom_each_container_bookshelf">').slice(1).flatMap((row) => {
                const id = row.match(/\/review\/show\/(\d+)/)?.[1];
                const author = row.match(/class="gr_custom_author_bookshelf">\s*by <a[^>]*>([^<]*)<\/a>/)?.[1];
                const stars = row.match(/gr_flat_red_star_active\.png/g);
                return id ? [[id, {
                    author: author && decodeHTML(author),
                    rating: stars?.length,
                }] as const] : [];
            }),
        );
        const books = shelf.map((book) => {
            const bookId = book.cover.match(/\/(\d+)\._S[XY]\d+_\./)?.[1];
            return {
                ...book,
                bookId,
                href: bookId
                    ? `https://www.goodreads.com/book/show/${bookId}`
                    : `https://www.goodreads.com/review/show/${book.id}`,
                ...metadata.get(book.id),
            };
        });
        const pageCounts = await loadGoodreadsPageCounts(
            books.flatMap(({ bookId }) => bookId ? [bookId] : []),
        );
        return books.map(({ bookId, ...book }, order) => ({
            ...book,
            id: `${String(order).padStart(4, "0")}:${book.id}`,
            pages: bookId ? pageCounts.get(bookId) : undefined,
        }));
    },
});

const projectsList = [
    "ScottyLabs/terrier",
    "kritdass/bitphylogeny",
    "ScottyLabs/collar",
    "cmu-cbus/website",
    "kritdass/kod",
    "ScottyLabs/doghouse",
    "kritdass/kritdass.github.io",
    "kritdass/pytch",
    "SnowballSH/kami",
];

const headers = {
    "User-Agent": "kritdass.github.io",
    Accept: "application/vnd.github+json",
    Authorization: `token ${getSecret("GITHUB_TOKEN")}`,
};

const projects = defineCollection({
    schema: z.object({
        title: z.string(),
        description: z.string().nullable(),
        href: z.url(),
        languages: z.array(z.string()).max(3),
        stars: z.number().min(0),
    }),
    loader: async () =>
        Promise.all(
            projectsList.map(async (project, order) => {
                const isScottyLabs = project.toLowerCase().startsWith("scottylabs/");
                const apiUrl = isScottyLabs
                    ? "https://git.cmu.dev/api/v1"
                    : "https://api.github.com";
                const options = isScottyLabs ? {} : { headers };
                const projectResponse = await fetch(
                    `${apiUrl}/repos/${project}`,
                    options,
                );

                if (!projectResponse.ok) {
                    throw new Error(`Failed to fetch ${project}: ${projectResponse.status}`);
                }

                const json = await projectResponse.json();

                const languagesResponse = await fetch(
                    `${apiUrl}/repos/${project}/languages`,
                    options,
                );
                if (!languagesResponse.ok) {
                    throw new Error(`Failed to fetch languages for ${project}: ${languagesResponse.status}`);
                }
                const languagesJson = await languagesResponse.json();

                return {
                    // Astro sorts collection IDs when serializing the data store.
                    id: `${String(order).padStart(4, "0")}:${project}`,
                    title: json.name,
                    description: json.description,
                    href: json.html_url,
                    languages: Object.keys(languagesJson).slice(0, 3),
                    stars: isScottyLabs ? json.stars_count : json.stargazers_count,
                };
            }),
        ),
});

const reading = defineCollection({
    schema: z.object({ title: z.string() }),
    loader: () => loadGoodreadsShelf("currently-reading"),
});

const posts = defineCollection({
    loader: glob({ pattern: "**/[^_]*.md", base: "./src/blog" }),
    schema: z.object({
        title: z.string(),
        date: z.coerce.date(),
        description: z.string(),
    }),
});

export const collections = {
    books,
    projects,
    reading,
    posts,
};
