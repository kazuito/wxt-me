import type { BuildMeta } from "./protocol/index.ts";

export interface WxtMeOptions {
  devNameSuffix?: string;
}

export interface WxtMeCliOptions extends BuildMeta {
  key?: string;
}

declare module "wxt" {
  interface InlineConfig {
    wxtMe?: WxtMeOptions & { __cli?: WxtMeCliOptions };
  }
}

export const META_FILE = "wxt-me.json";
