export interface FlutedGallery {
  setStrength(k: number): void;
  setDark(dark: boolean): void;
  destroy(): void;
}

export function mountFlutedGallery(
  pane: HTMLElement,
  options?: {
    dark?: boolean;
    reduced?: boolean;
    follow?: boolean;
    strength?: number;
  },
): FlutedGallery;
