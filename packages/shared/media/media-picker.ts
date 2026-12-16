const images = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg', 'heic', 'heif'];
const videos = ['mp4', 'mov', 'webm', 'mkv', 'nut'];

export function mediaPickerExtensions(kind?: 'image' | 'video'): string[] {
  if (kind === 'image') return images;
  if (kind === 'video') return videos;
  return [
    ...images,
    ...videos,
    'mp3',
    'wav',
    'm4a',
    'ogg',
    'flac',
    'ttf',
    'otf',
    'woff',
    'woff2',
    'cube',
    'glb',
    'gltf',
  ];
}
