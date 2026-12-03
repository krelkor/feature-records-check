export declare const pageGlob: (appDir: string) => string;
/** Layouts and the special files that wrap every page below them. */
export declare const layoutGlob: (appDir: string) => string;
export declare const trimAppDir: (appDir: string) => string;
/** Route of a Next.js App Router page by folder convention, as segments: groups `(x)` and slots `@x` drop out. */
export declare function pageSegments(appDir: string, pageFile: string): string[];
/** True when `route` (such as `/accounts/42`) is served by a page with these segments; dynamic segments match by convention. */
export declare function routeMatches(route: string, segments: string[]): boolean;
