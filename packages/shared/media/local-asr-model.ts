import { z } from "zod";

// Upstream model license, retained beside each downloaded model.
export const WHISPER_MODEL_LICENSE = `MIT License

Copyright (c) 2022 OpenAI

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

export const LOCAL_ASR_TURBO = {
  id: "large-v3-turbo",
  actualModel: "large-v3-turbo-q5_0",
  label: "Whisper large-v3-turbo (Q5_0)",
  file: "ggml-large-v3-turbo-q5_0.bin",
  url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo-q5_0.bin",
  sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
  bytes: 574041195,
  license: "MIT",
  licenseUrl: "https://github.com/openai/whisper/blob/main/LICENSE",
} as const;
export const LOCAL_ASR_BASE = {
  id: "base",
  actualModel: "base",
  label: "Whisper Base",
  file: "ggml-base.bin",
  url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base.bin",
  sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
  bytes: 147951465,
  license: "MIT",
  licenseUrl: "https://github.com/openai/whisper/blob/main/LICENSE",
} as const;
export const LOCAL_ASR_MODELS = { base: LOCAL_ASR_BASE, "large-v3-turbo": LOCAL_ASR_TURBO };
export type LocalAsrModelId = "base" | "large-v3-turbo";
export const localAsrModelCommandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("status") }).strict(),
  z.object({ action: z.literal("download"), model: z.enum(["base", "large-v3-turbo"]).optional() }).strict(),
  z.object({ action: z.literal("cancel") }).strict(),
  z.object({ action: z.literal("prefer"), model: z.enum(["base", "large-v3-turbo"]) }).strict(),
]);
export type LocalAsrModelCommand = z.infer<typeof localAsrModelCommandSchema>;
export interface LocalAsrModelStatus {
  preferred: LocalAsrModelId;
  selected: LocalAsrModelId | null;
  baseAvailable: boolean;
  turboAvailable: boolean;
  state: "missing" | "downloading" | "verifying" | "ready" | "cancelled" | "error";
  downloadedBytes: number;
  totalBytes: number;
  error?: string;
  model: typeof LOCAL_ASR_BASE | typeof LOCAL_ASR_TURBO;
}
