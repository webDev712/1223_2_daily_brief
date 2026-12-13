const legacyOrigin = 'https://n4mbcrosj0yqsqe6.private.blob.vercel-storage.com';

export const imagePattern = /https:\/\/n4mbcrosj0yqsqe6\.private\.blob\.vercel-storage\.com\/photos\/\S+|\/api\/blob_image\?pathname=photos%2F\S+/;

export function getStoredPath(link: string): string {
    if (link.startsWith('/api/blob_image?')) {
        return new URLSearchParams(link.slice(link.indexOf('?') + 1)).get('pathname') ?? '';
    }
    return link.startsWith(`${legacyOrigin}/`) ? link.slice(legacyOrigin.length + 1) : link;
}

export function getImageUrl(link: string): string {
    return `/api/blob_image?pathname=${encodeURIComponent(getStoredPath(link))}`;
}

export default function isBlobLink(link: string): boolean {
    return link.startsWith(`${legacyOrigin}/photos/`) || link.startsWith('/api/blob_image?pathname=photos%2F');
}
