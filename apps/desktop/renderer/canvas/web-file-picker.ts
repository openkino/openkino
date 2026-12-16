export async function pickWebFilePaths(
  upload: (file: File) => string | Promise<string>,
  options: { multiple: boolean; accept?: string },
) {
  const input = document.createElement('input');
  input.type = 'file';
  input.hidden = true;
  input.multiple = options.multiple;
  if (options.accept) input.accept = options.accept;
  document.body.append(input);
  try {
    const files = await new Promise<File[]>(resolve => {
      input.addEventListener('change', () => resolve(Array.from(input.files!)), { once: true });
      input.addEventListener('cancel', () => resolve([]), { once: true });
      input.showPicker();
    });
    return await Promise.all(files.map(file => Promise.resolve(upload(file))));
  } finally {
    input.remove();
  }
}
