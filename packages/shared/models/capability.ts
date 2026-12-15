export type HostedField = {
  key: string;
  label: string;
  type: "select" | "boolean" | "number" | "text" | "textarea";
  options?: readonly string[];
  min?: number;
  max?: number;
  maxLength?: number;
};
