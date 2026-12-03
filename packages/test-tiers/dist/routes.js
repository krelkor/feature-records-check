// The `next-app` route convention, one copy for the schema check and the selector:
// which files are pages and layouts under `app_dir`, and which route a page serves.
const EXT = '{tsx,ts,jsx,js,mdx}';
export const pageGlob = (appDir) => `${appDir}/**/page.${EXT}`;
/** Layouts and the special files that wrap every page below them. */
export const layoutGlob = (appDir) => `${appDir}/**/{layout,template,loading,error,not-found,global-error,default}.${EXT}`;
export const trimAppDir = (appDir) => appDir.replace(/\/+$/, '');
/** Route of a Next.js App Router page by folder convention, as segments: groups `(x)` and slots `@x` drop out. */
export function pageSegments(appDir, pageFile) {
    return pageFile
        .slice(appDir.length + 1)
        .split('/')
        .slice(0, -1)
        .filter((s) => !/^\(.*\)$/.test(s) && !s.startsWith('@'));
}
/** True when `route` (such as `/accounts/42`) is served by a page with these segments; dynamic segments match by convention. */
export function routeMatches(route, segments) {
    const want = route.split('/').filter(Boolean);
    const walk = (i, j) => {
        if (j === segments.length)
            return i === want.length;
        const seg = segments[j];
        if (/^\[\[\.\.\..+\]\]$/.test(seg))
            return true;
        if (/^\[\.\.\..+\]$/.test(seg))
            return i < want.length;
        if (i === want.length)
            return false;
        if (/^\[.+\]$/.test(seg) || seg === want[i])
            return walk(i + 1, j + 1);
        return false;
    };
    return walk(0, 0);
}
