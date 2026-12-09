import type { Buffer } from "node:buffer";
export const PRODUCTION_RADAR_ORIGIN: string;
export type ExtensionPackageFile = { name: string; data: Buffer };
export function loadExtensionPackage(options?: { root?: string; origin?: string; marketModel?: string }): Promise<{
  files: ExtensionPackageFile[];
  version: string;
}>;
export function zipExtensionFiles(files: ExtensionPackageFile[]): Buffer;
