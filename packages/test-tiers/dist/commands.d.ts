export declare const SHADOW_FILE = "reports/test-tiers-shadow.json";
export declare function planCommand(args: string[]): Promise<number>;
export declare function runCommand(args: string[]): Promise<number>;
export declare function runFilesCommand(args: string[]): Promise<number>;
export declare function nightlyReportCommand(args: string[]): number;
