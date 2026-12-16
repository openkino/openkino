import { desktopMessage } from '../i18n/desktop-i18n';
import type { DesktopLocale } from '../ipc/desktop-language';
import type { DesktopMessageId } from '../i18n/locales/desktop.en';

export type NodeActionGroup = 'primary' | 'overflow' | 'manage' | 'onNode' | 'context';

export interface NodeAction {
  id: string;
  label: string;
  group: NodeActionGroup;
  shortcut?: string;
  disabledReason?: string;
  danger?: boolean;
}

import type { NodeKind } from '../ipc/types';
import type { PlatformFeatures } from '../ipc/platform-features';

export function nodeActions(
  input: {
    kind: NodeKind;
    isUpload: boolean;
    hasMedia: boolean;
    hasAudio?: boolean;
    locked: boolean;
    canPaste: boolean;
    features?: Pick<PlatformFeatures, 'faceInference' | 'localPersonMatte' | 'macChrome'>;
  },
  locale: DesktopLocale = 'zh-CN',
): NodeAction[] {
  const t = (id: DesktopMessageId) => desktopMessage(locale, id);
  const { kind, isUpload, hasMedia, hasAudio, locked, canPaste, features } = input;
  const allowFaceInference = features?.faceInference ?? true;
  const allowPersonMatte = features?.localPersonMatte ?? true;
  const macChrome = features?.macChrome ?? true;
  const mod = (key: string) => (macChrome ? `⌘${key}` : `Ctrl+${key}`);
  const delKey = macChrome ? '⌫' : 'Del';
  const lockedReason = locked ? t('nodeAction.locked') : undefined;
  const mediaReason = hasMedia ? undefined : t('nodeAction.missingMedia');
  const writableReason = locked && hasMedia ? lockedReason : mediaReason;
  const actions: NodeAction[] = [];

  if (kind === 'image') {
    actions.push(
      { id: 'crop', label: t('nodeAction.crop'), group: 'primary', disabledReason: writableReason },
      { id: 'colored-pencil', label: t('nodeAction.coloredPencil'), group: 'primary', disabledReason: writableReason },
      { id: 'minimal-sketch', label: t('nodeAction.sketch'), group: 'primary', disabledReason: writableReason },
      { id: 'doodle', label: t('nodeAction.doodle'), group: 'primary', disabledReason: writableReason },
      { id: 'create-edit', label: t('nodeAction.createEdit'), group: 'primary', disabledReason: writableReason },
      { id: 'join-edit', label: t('nodeAction.joinEdit'), group: 'primary', disabledReason: writableReason },
      { id: 'resize', label: t('nodeAction.resize'), group: 'overflow', disabledReason: writableReason },
      { id: 'transform', label: t('nodeAction.transform'), group: 'overflow', disabledReason: writableReason },
      { id: 'convert', label: t('nodeAction.convert'), group: 'overflow', disabledReason: writableReason },
      ...(allowFaceInference
        ? [{ id: 'cutout', label: t('nodeAction.cutout'), group: 'overflow' as const, disabledReason: writableReason }]
        : []),
      { id: 'enhance', label: t('nodeAction.enhance'), group: 'overflow', disabledReason: writableReason },
      { id: 'split', label: t('nodeAction.split'), group: 'overflow', disabledReason: writableReason },
      { id: 'element', label: t('nodeAction.element'), group: 'overflow', disabledReason: writableReason },
    );
  } else if (kind === 'video') {
    actions.push(
      { id: 'trim', label: t('nodeAction.trim'), group: 'primary', disabledReason: writableReason },
      ...(allowFaceInference
        ? [
            {
              id: 'reframe_video',
              label: t('nodeAction.reframe'),
              group: 'primary' as const,
              disabledReason: writableReason,
            },
          ]
        : []),
      ...(allowPersonMatte
        ? [
            {
              id: 'person_cutout_video',
              label: t('nodeAction.personCutout'),
              group: 'primary' as const,
              disabledReason: writableReason,
            },
          ]
        : []),
      { id: 'denoise', label: t('nodeAction.voiceDenoise'), group: 'primary', disabledReason: writableReason },
      { id: 'loudness', label: t('nodeAction.loudness'), group: 'primary', disabledReason: writableReason },
      { id: 'frame', label: t('nodeAction.firstFrame'), group: 'primary', disabledReason: writableReason },
      { id: 'extract-audio', label: t('nodeAction.extractAudio'), group: 'primary', disabledReason: writableReason },
      ...(hasMedia && hasAudio !== false
        ? [
            {
              id: 'transcribe',
              label: t('nodeAction.transcribe'),
              group: 'primary' as const,
              disabledReason: writableReason,
            },
          ]
        : []),
      { id: 'create-edit', label: t('nodeAction.createEdit'), group: 'primary', disabledReason: writableReason },
      { id: 'join-edit', label: t('nodeAction.joinEdit'), group: 'primary', disabledReason: writableReason },
      { id: 'frame-last', label: t('nodeAction.lastFrame'), group: 'overflow', disabledReason: writableReason },
      { id: 'element', label: t('nodeAction.element'), group: 'overflow', disabledReason: writableReason },
    );
  } else if (kind === 'audio') {
    actions.push(
      { id: 'trim-audio', label: t('nodeAction.trimAudio'), group: 'primary', disabledReason: writableReason },
      { id: 'denoise', label: t('nodeAction.audioDenoise'), group: 'primary', disabledReason: writableReason },
      { id: 'loudness', label: t('nodeAction.loudness'), group: 'primary', disabledReason: writableReason },
      ...(hasMedia
        ? [
            {
              id: 'transcribe',
              label: t('nodeAction.transcribe'),
              group: 'primary' as const,
              disabledReason: writableReason,
            },
          ]
        : []),
      { id: 'create-edit', label: t('nodeAction.createEdit'), group: 'primary', disabledReason: writableReason },
      { id: 'join-edit', label: t('nodeAction.joinEdit'), group: 'primary', disabledReason: writableReason },
    );
  } else if (kind === 'text') {
    actions.push(
      {
        id: 'copy-text',
        label: t('nodeAction.copyText'),
        group: 'primary',
        shortcut: mod('C'),
        disabledReason: writableReason,
      },
      { id: 'open-text', label: t('nodeAction.openText'), group: 'primary', disabledReason: lockedReason },
    );
  } else if (kind === 'html') {
    actions.push({ id: 'open-webpage', label: t('nodeAction.openWebpage'), group: 'primary' });
  } else if (kind === 'playlist') {
    actions.push(
      { id: 'open-edit', label: t('nodeAction.openEdit'), group: 'primary', disabledReason: lockedReason },
      { id: 'export-edit', label: t('nodeAction.export'), group: 'overflow', disabledReason: lockedReason },
    );
  } else if (kind === 'group') {
    actions.push({ id: 'ungroup', label: t('nodeAction.ungroup'), group: 'onNode', disabledReason: lockedReason });
  } else {
    actions.push({ id: 'unstack', label: t('nodeAction.unstack'), group: 'onNode', disabledReason: lockedReason });
  }
  if (kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'text')
    actions.push({
      id: `favorite-${kind}`,
      label: t(`nodeAction.favorite.${kind}`),
      group: 'manage',
      disabledReason: writableReason,
    });
  if (!['text', 'html', 'playlist', 'group', 'stack'].includes(kind)) {
    actions.push(
      { id: 'library', label: t('catalog.saveToLibrary'), group: 'manage', disabledReason: mediaReason },
      {
        id: 'download',
        label: kind === 'video' ? t('nodeAction.downloadVideo') : t('nodeAction.downloadFile'),
        group: 'manage',
        disabledReason: mediaReason,
      },
      { id: 'preview', label: t('nodeAction.preview'), group: 'manage', disabledReason: mediaReason },
    );
  }
  if (kind === 'image')
    actions.push({
      id: 'replace',
      label: t('nodeAction.replace'),
      group: 'onNode',
      disabledReason:
        isUpload && hasMedia && !locked ? undefined : isUpload ? lockedReason : t('nodeAction.replaceOnlyUpload'),
    });
  if (['image', 'video', 'audio'].includes(kind))
    actions.push({ id: 'connect', label: t('nodeAction.connect'), group: 'onNode', disabledReason: lockedReason });

  if (hasMedia && !['text', 'html', 'playlist', 'group', 'stack'].includes(kind))
    actions.push({ id: 'reveal-in-finder', label: t('nodeAction.reveal'), group: 'context' });
  if (hasMedia && (kind === 'image' || kind === 'video'))
    actions.push({
      id: 'download-variant',
      label: kind === 'image' ? t('nodeAction.downloadImageVersion') : t('nodeAction.downloadVideoVersion'),
      group: 'context',
    });
  if (kind === 'image' && hasMedia)
    actions.push({ id: 'copy-image', label: t('nodeAction.copyImage'), group: 'context' });
  actions.push(
    { id: 'copy', label: t('nodeAction.copy'), group: 'context', shortcut: mod('C') },
    {
      id: 'paste',
      label: t('nodeAction.paste'),
      group: 'context',
      shortcut: mod('V'),
      disabledReason: canPaste ? undefined : t('nodeAction.clipboardEmpty'),
    },
    { id: 'duplicate', label: t('nodeAction.duplicate'), group: 'context', shortcut: mod('D') },
    { id: 'delete', label: t('nodeAction.delete'), group: 'context', shortcut: delKey, danger: true },
  );
  return actions;
}
