declare module "modern-screenshot" {
  export function domToPng(
    node: Node,
    options?: {
      scale?: number;
      quality?: number;
      width?: number;
      height?: number;
    },
  ): Promise<string>;
}
