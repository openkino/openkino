import type { CanvasNode, MediaAsset } from '../ipc/types';
/** Keep the existing dialog's UTF-16 length limit; never truncate saved titles. */
export const FAVORITE_TITLE_MAX_LENGTH = 300;
export const isFavoriteTitleWithinLimit = (title: string) => title.length <= FAVORITE_TITLE_MAX_LENGTH;
export const favoriteFields = [
  '集',
  '场',
  '组',
  '时长',
  '景别',
  '机位／运镜',
  '焦距',
  '光圈',
  '色温',
  '动作',
  '声音',
] as const;
/** Only normalize a complete structured identifier; preserve all authored suffixes. */
export function normalizeFavoriteTitle(title: string): string {
  return title.replace(
    /(^|\s)集(\d+)_场(\d+)_(?:镜头组|组|镜|G)(\d+)(?=_|\s|$)/i,
    (_, before: string, episode: string, scene: string, group: string) =>
      `${before}集${episode.padStart(2, '0')}_场${scene.padStart(2, '0')}_组${group.padStart(2, '0')}`,
  );
}
export function favoriteSummary(title: string): string | undefined {
  const match = normalizeFavoriteTitle(title).match(/(?:^|\s)集(\d+)_场(\d+)_组(\d+)(?=_|\s|$)/);
  return match
    ? match
        .slice(1, 4)
        .map(value => value.padStart(2, '0'))
        .join('_')
    : undefined;
}
export function favoriteTitle(values: string[]) {
  return values
    .map((v, i) => {
      v = v.trim().replace(/[_\r\n]+/g, ' ');
      if (!v) return '';
      if (i < 3) return `${favoriteFields[i]}${v.replace(/^(镜头组|组|集|场|镜|G)/i, '').padStart(2, '0')}`;
      if (i === 3 && /^\d+(\.\d+)?$/.test(v)) return `${v}秒`;
      return v;
    })
    .filter(Boolean)
    .join('_');
}
export function favoriteDefaults(node: CanvasNode, asset?: MediaAsset): string[] {
  const result = Array<string>(11).fill('');
  const text = `${normalizeFavoriteTitle(node.title.replace(/\\_/g, '_'))}\n${node.prompt ?? ''}`;
  for (let i = 0; i < 3; i++) {
    const match = text.match(
      new RegExp(`${i === 2 ? '(?:镜头组|组|镜|\\bG)' : favoriteFields[i]}\\s*[：:]?\\s*(\\d+)`, 'i'),
    );
    if (match) result[i] = match[1];
  }
  const explicit = text.match(/集\d+_场\d+_组\d+_([^\n]+)/)?.[1]?.split('_');
  if (explicit && explicit.length <= 8)
    explicit.forEach((value, index) => {
      result[index + 3] = value.trim();
    });
  const unique = (pattern: RegExp) => {
    const values = [...new Set([...text.matchAll(pattern)].map(m => m[1]))];
    return values.length === 1 ? values[0] : '';
  };
  const field = (labels: string) => unique(new RegExp(`(?:^|\\n)\\s*(?:${labels})[：:]\\s*([^\\n；;。]+)`, 'g'));
  result[4] ||= field('景别|镜头景别');
  result[5] ||= field('机位|运镜|运镜手法');
  result[6] ||= unique(/\b(\d+(?:\.\d+)?mm)\b/gi);
  result[7] ||= unique(/\b(f\/??\d+(?:\.\d+)?)\b/gi);
  result[8] ||= unique(/\b(\d{3,5}K)\b/gi);
  result[9] ||= field('动作|主体动作|动作摘要|镜头摘要');
  result[10] ||= field('声音|音效');
  const duration = asset?.duration;
  if (duration && Number.isFinite(duration)) result[3] = `${Number(duration.toFixed(2))}秒`;
  return result;
}
