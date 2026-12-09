// Minimal typing for the Draco glTF codec used only to decode/encode at model import.
declare module "draco3dgltf" {
  export function createDecoderModule(options?: object): Promise<unknown>;
  export function createEncoderModule(options?: object): Promise<unknown>;
}
