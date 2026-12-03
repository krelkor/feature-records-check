export declare class GraphError extends Error {
}
export interface Session {
    /** Test files the config resolves, repo-relative, sorted. */
    testFiles: string[];
    /** Repo-relative `setupFiles` and `globalSetup` of every project. */
    setupFiles: string[];
    /** Repo-relative files `file` imports, transitively (node_modules excluded), not counting `file`. */
    deps(file: string): Promise<Set<string>>;
    close(): Promise<void>;
}
export declare function openSession(root: string): Promise<Session>;
