function encodeBytes(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return { $bytes: btoa(binary) };
}

export const encodeWire = (value: unknown) =>
  JSON.stringify(value, (_key, item) =>
    item === undefined
      ? { $undefined: true }
      : item instanceof Uint8Array
        ? encodeBytes(item)
        : item?.type === "Buffer" && Array.isArray(item.data)
          ? encodeBytes(Uint8Array.from(item.data))
          : item,
  );

export const decodeWire = (text: string) =>
  JSON.parse(text, (_key, item) => {
    if (!item || typeof item !== "object" || Object.keys(item).length !== 1) return item;
    if (item.$undefined === true) return undefined;
    return typeof item.$bytes === "string" ? Uint8Array.from(atob(item.$bytes), char => char.charCodeAt(0)) : item;
  });
