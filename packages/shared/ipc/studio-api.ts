import type { ActivitySignal, ProjectActivity } from './project-activity';
import type { NativeAPI, Project } from './types';
import { DESKTOP_LANGUAGE_CHANGED, type DesktopLanguage } from './desktop-language';
import { APP_UPDATE_EVENT } from './app-update';
import { platformFeatures } from './platform-features';

export interface StudioTransport {
  invoke(channel: string, ...args: unknown[]): Promise<any>;
  on(channel: string, listener: (event: any, ...args: any[]) => void): void;
  removeListener(channel: string, listener: (event: any, ...args: any[]) => void): void;
  send(channel: string, ...args: unknown[]): void;
  getPathForFile(file: File): string | Promise<string>;
}

export function createStudioApi(
  transport: StudioTransport,
  {
    desktopId,
    platform,
    projectActivity = false,
    canvasInsertion = false,
    restoreCanvas = false,
  }: {
    desktopId: NativeAPI['desktopId'];
    platform: string;
    projectActivity?: boolean;
    canvasInsertion?: boolean;
    restoreCanvas?: boolean;
  },
): NativeAPI {
  const invoke = (name: string, ...args: unknown[]) => transport.invoke(`studio:${name}`, ...args);
  // Keep obsolete snapshots inside the isolated preload, even if an IPC
  // reply was already in transit when the user or project access changed.
  let generation: number | undefined;
  const listeners = new Set<(signal: ActivitySignal | null) => void>();
  transport.on('studio:activity', (_event, signal: ActivitySignal | null, current: number) => {
    if (signal === null) {
      if (generation !== undefined && current <= generation) return;
      generation = current;
      const previous = [...listeners];
      listeners.clear();
      for (const listener of previous) listener(null);
    } else if (current === generation) {
      for (const listener of [...listeners]) listener(signal);
    }
  });
  return {
    desktopLanguage: input => invoke('desktopLanguage', input),
    onDesktopLanguage: callback => {
      const listener = (_event: unknown, state: DesktopLanguage) => callback(state);
      transport.on(DESKTOP_LANGUAGE_CHANGED, listener);
      return () => transport.removeListener(DESKTOP_LANGUAGE_CHANGED, listener);
    },
    desktopPower: input => invoke('desktopPower', input),
    appUpdate: {
      status: () => invoke('appUpdate:status'),
      check: () => invoke('appUpdate:check'),
      install: () => invoke('appUpdate:install'),
      onChange: callback => {
        const listener = (_event: unknown, snapshot: import('./app-update').AppUpdateSnapshot) => callback(snapshot);
        transport.on(APP_UPDATE_EVENT, listener);
        return () => transport.removeListener(APP_UPDATE_EVENT, listener);
      },
    },
    browserAccounts: {
      list: () => invoke('browserAccounts:list'),
      importSources: () => invoke('browserAccounts:importSources'),
      scanImportSources: input => invoke('browserAccounts:scanImportSources', input),
      importCookies: input => invoke('browserAccounts:importCookies', input),
      importBatch: input => invoke('browserAccounts:importBatch', input),
      add: (name, url) => invoke('browserAccounts:add', name, url),
      finishLogin: id => invoke('browserAccounts:finishLogin', id),
      cancelLogin: id => invoke('browserAccounts:cancelLogin', id),
      relogin: id => invoke('browserAccounts:relogin', id),
      activate: id => invoke('browserAccounts:activate', id),
      openUrl: url => invoke('browserAccounts:openUrl', url),
      rename: (id, name) => invoke('browserAccounts:rename', id, name),
      remove: id => invoke('browserAccounts:remove', id),
      onChange: callback => {
        const listener = () => callback();
        transport.on('studio:browser-accounts-changed', listener);
        return () => transport.removeListener('studio:browser-accounts-changed', listener);
      },
    },
    agentInvoke: request => transport.invoke('agent:invoke', request),
    onAgentShowChat: callback => {
      const listener = (_event: unknown, projectId: string, chat: import('./agent-chat-contract').AgentChatState) =>
        callback(projectId, chat);
      transport.on('agent:show-chat', listener);
      return () => transport.removeListener('agent:show-chat', listener);
    },
    onAgentEvent: (chatId, callback) => {
      const listener = (_event: unknown, eventChatId: string, event: import('./agent-ipc').SequencedAgentIpcEvent) => {
        if (eventChatId === chatId) callback(event);
      };
      transport.on('agent:event', listener);
      transport.send('agent:subscribe', chatId);
      return () => transport.removeListener('agent:event', listener);
    },
    showAgentChat: chatId => {
      transport.send('agent:shown', chatId);
      return () => transport.send('agent:hidden', chatId);
    },
    localAsrModel: input => invoke('localAsrModel', input),
    canvasTranscription: input => invoke('canvasTranscription', input),
    runtimeResource: input => invoke('runtimeResource', input),
    agentUsage: input => invoke('agentUsage', input),
    agentSignIn: input => invoke('agentSignIn', input),
    localMediaCapabilities: () => invoke('localMediaCapabilities'),
    localMediaEdit: input => invoke('localMediaEdit', input),
    cancelLocalMedia: input => invoke('cancelLocalMedia', input),
    localMediaStatus: input => invoke('localMediaStatus', input),
    fontCommand: request => invoke('fontCommand', request),
    fontPreview: family => invoke('fontPreview', family),
    onCanvasView: (callback, cancelRequest, projectId) => {
      // contextBridge does not transfer AbortSignal methods. Send only IDs;
      // cancellation controllers belong to the renderer's isolated world.
      const active = new Set<string>();
      const listener = (
        _event: unknown,
        id: string,
        projectId: string,
        request: import('../domain/canvas-view').CanvasViewRequest,
      ) => {
        active.add(id);
        void Promise.resolve()
          .then(() => {
            if (!active.has(id)) throw new Error('画布视图操作已停止');
            return callback(projectId, request, id);
          })
          .then(
            value => invoke('canvasViewReady', id, value),
            error =>
              invoke('canvasViewReady', id, undefined, error instanceof Error ? error.message : '画布视图操作失败'),
          )
          .catch(() => {})
          .finally(() => active.delete(id));
      };
      const cancel = (_event: unknown, id: string) => {
        if (active.delete(id)) cancelRequest(id);
      };
      transport.on('studio:canvas-view', listener);
      transport.on('studio:canvas-view-cancel', cancel);
      if (projectId) void invoke('canvasViewMounted', projectId, true).catch(() => {});
      return () => {
        if (projectId) void invoke('canvasViewMounted', projectId, false).catch(() => {});
        transport.removeListener('studio:canvas-view', listener);
        transport.removeListener('studio:canvas-view-cancel', cancel);
        for (const id of active) cancelRequest(id);
        active.clear();
      };
    },
    onCanvasPrepareEdit: callback => {
      const listener = (_event: unknown, requestId: string, projectId: string, annotationOperationId?: string) => {
        void Promise.resolve()
          .then(() => callback(projectId, annotationOperationId))
          .then(
            result => invoke('canvasEditReady', requestId, result),
            () => invoke('canvasEditReady', requestId, false),
          )
          .catch(() => {});
      };
      transport.on('studio:canvas-prepare-edit', listener);
      return () => transport.removeListener('studio:canvas-prepare-edit', listener);
    },
    openAgentLink: url => invoke('openAgentLink', url),
    getHomeBanner: () => invoke('getHomeBanner'),
    trackEvent: (event, properties) => invoke('trackEvent', event, properties).catch(() => undefined),
    agentFiles: (projectId, paths) => invoke('agentFiles', projectId, paths),
    revealAgentFile: (projectId, file) => invoke('revealAgentFile', projectId, file),
    takeSkillDraft: () => invoke('takeSkillDraft'),
    takeRemovedLoginNotice: (acknowledged?: boolean) => invoke('takeRemovedLoginNotice', acknowledged === true),
    onSkillDraft: callback => {
      const listener = () => callback();
      transport.on('studio:skill-draft', listener);
      return () => transport.removeListener('studio:skill-draft', listener);
    },
    platformAuth: input => invoke('platformAuth', input),
    onPlatformAccountChanged: callback => {
      const listener = () => callback();
      transport.on('studio:platform-account-changed', listener);
      return () => transport.removeListener('studio:platform-account-changed', listener);
    },
    onOpenPlatformAccount: callback => {
      const listener = () => callback();
      transport.on('studio:open-platform-account', listener);
      return () => transport.removeListener('studio:open-platform-account', listener);
    },
    platformCommand: input => invoke('platformCommand', input),
    platformOpenWebsite: url => invoke('platformOpenWebsite', url),
    onToggleAgentPanel: callback => {
      const listener = () => callback();
      transport.on('studio:toggle-agent-panel', listener);
      return () => transport.removeListener('studio:toggle-agent-panel', listener);
    },
    homeTrafficLights: home => transport.send('studio:home-traffic-lights', home),
    onOpenExternalAgent: callback => {
      const listener = () => callback();
      transport.on('studio:open-external-agent', listener);
      return () => transport.removeListener('studio:open-external-agent', listener);
    },
    onFocusAgentComposer: callback => {
      const listener = () => callback();
      transport.on('studio:focus-agent-composer', listener);
      return () => transport.removeListener('studio:focus-agent-composer', listener);
    },
    onAgentEscape: callback => {
      const listener = () => callback();
      transport.on('studio:agent-escape', listener);
      return () => transport.removeListener('studio:agent-escape', listener);
    },
    imageAnnotationDraft: request => invoke('imageAnnotationDraft', request),
    desktopId,
    platformFeatures: platformFeatures(platform),
    desktopSnapshot: () => invoke('desktopSnapshot'),
    onDesktops: callback => {
      const listener = (_event: unknown, snapshot: import('./desktops').DesktopSnapshot) => callback(snapshot);
      transport.on('studio:desktops', listener);
      return () => transport.removeListener('studio:desktops', listener);
    },
    canvasStepRuns: request => invoke('canvasStepRuns', request),
    runImageBatch: request => invoke('runImageBatch', request),
    onCanvasStepRuns: callback => {
      const listener = (_event: unknown, projectId: string) => {
        if (typeof projectId === 'string') callback(projectId);
      };
      transport.on('studio:canvas-step-runs', listener);
      return () => transport.removeListener('studio:canvas-step-runs', listener);
    },
    onAgentTouched: callback => {
      const listener = (_event: unknown, projectId: string, nodeIds: string[], surface: 'canvas' | 'editor') => {
        if (typeof projectId === 'string' && Array.isArray(nodeIds))
          callback(
            projectId,
            nodeIds.filter(id => typeof id === 'string'),
            surface,
          );
      };
      transport.on('studio:agent-touched', listener);
      return () => transport.removeListener('studio:agent-touched', listener);
    },
    // Only local Claude Code status/model metadata crosses the bridge; no provider credentials.
    annotationAnalysisConfig: () => invoke('annotationAnalysisConfig'),
    nativeIndex: request => invoke('nativeIndex', request),
    findSimilarImages: request => invoke('findSimilarImages', request),
    onNativeIndexChanged: callback => {
      const listener = (_event: unknown, projectId: string) => {
        if (typeof projectId === 'string') callback(projectId);
      };
      transport.on('studio:native-index', listener);
      return () => transport.removeListener('studio:native-index', listener);
    },
    startAnnotationAnalysis: request => invoke('startAnnotationAnalysis', request),
    annotationAnalysisStatus: projectId => invoke('annotationAnalysisStatus', projectId),
    cancelAnnotationAnalysis: request => invoke('cancelAnnotationAnalysis', request),
    importAnnotations: request => invoke('importAnnotations', request),
    annotationImportReceipt: request => invoke('annotationImportReceipt', request),
    queryCanvas: request => invoke('queryCanvas', request),
    getRuntimeInfo: () => invoke('getRuntimeInfo'),
    getStorageSummary: () => invoke('getStorageSummary'),
    openDataDirectory: () => invoke('openDataDirectory'),
    clearTempCache: () => invoke('clearTempCache'),
    runDiagnostics: () => invoke('runDiagnostics'),
    getLoginItem: () => invoke('getLoginItem'),
    setLoginItem: (openAtLogin: boolean) => invoke('setLoginItem', openAtLogin),
    projectActivity,
    canvasInsertion,
    restoreCanvas,
    getBackgroundWrites: () => invoke('activity:policy'),
    setBackgroundWrites: input => invoke('activity:setPolicy', input),
    listProjectActivity: async () => {
      const { generation: current, projects }: { generation: number; projects: ProjectActivity[] } =
        await invoke('activity:list');
      if (generation !== undefined && current < generation) throw Error('Activity access changed');
      generation = current;
      return projects;
    },
    actOnProjectActivity: input => invoke('activity:act', input),
    onProjectActivity: callback => {
      listeners.add(callback);
      return () => {
        listeners.delete(callback);
      };
    },
    getTurnWebhook: () => invoke('turnWebhook:get'),
    getExternalApprovals: () => invoke('externalApprovals:get'),
    saveExternalApprovals: input => invoke('externalApprovals:save', input),
    saveTurnWebhook: input => invoke('turnWebhook:save', input),
    videoEditor: request => invoke('videoEditor', request),
    appBrowser: request => invoke('appBrowser', request),
    onAppBrowser: callback => {
      const listener = (_event: unknown, state: import('./app-browser').AppBrowserState) => callback(state);
      transport.on('studio:app-browser', listener);
      return () => {
        transport.removeListener('studio:app-browser', listener);
      };
    },
    onAppBrowserFocusAddress: callback => {
      const listener = () => callback();
      transport.on('studio:app-browser-focus-address', listener);
      return () => {
        transport.removeListener('studio:app-browser-focus-address', listener);
      };
    },
    onAppBrowserShow: callback => {
      const listener = (_event: unknown, tabId?: string) => callback(tabId);
      transport.on('studio:app-browser-show', listener);
      return () => {
        transport.removeListener('studio:app-browser-show', listener);
      };
    },
    onAppBrowserOpenTab: callback => {
      const listener = (_event: unknown, tabId: string) => callback(tabId);
      transport.on('studio:app-browser-open-tab', listener);
      return () => {
        transport.removeListener('studio:app-browser-open-tab', listener);
      };
    },
    onAppBrowserOpenSettings: callback => {
      const listener = () => callback();
      transport.on('studio:app-browser-open-settings', listener);
      return () => {
        transport.removeListener('studio:app-browser-open-settings', listener);
      };
    },
    mirroredEdit: () => invoke('mirroredEdit'),
    onEditNodeEvent: callback => {
      const listener = (_event: unknown, value: import('./video-editor').EditNodeEvent) => callback(value);
      transport.on('studio:edit-node', listener);
      return () => {
        transport.removeListener('studio:edit-node', listener);
      };
    },
    onVideoEditorBack: callback => {
      const listener = () => callback();
      transport.on('studio:video-editor-back', listener);
      return () => {
        transport.removeListener('studio:video-editor-back', listener);
      };
    },
    onVideoEditorStatus: callback => {
      const listener = (_event: unknown, status: import('./video-editor').VideoEditorStatus) => callback(status);
      transport.on('studio:video-editor-status', listener);
      return () => {
        transport.removeListener('studio:video-editor-status', listener);
      };
    },
    revealAgentWorkspace: projectId => invoke('revealAgentWorkspace', projectId),
    revealNodeInFinder: request => invoke('revealNodeInFinder', request),
    revealAssetInFinder: request => invoke('revealAssetInFinder', request),
    recoverRenderer: () => invoke('recoverRenderer'),
    onBeforeClose: callback => {
      const listener = (_event: unknown, requestId: string) => {
        if (typeof requestId !== 'string' || requestId.length > 100) return;
        void Promise.resolve()
          .then(callback)
          .then(
            saved => invoke('finishClose', requestId, saved === true),
            () => invoke('finishClose', requestId, false),
          )
          .catch(() => {});
      };
      transport.on('studio:prepare-close', listener);
      return () => transport.removeListener('studio:prepare-close', listener);
    },
    onCloseCancelled: callback => {
      const listener = () => callback();
      transport.on('studio:close-cancelled', listener);
      return () => transport.removeListener('studio:close-cancelled', listener);
    },
    onWindowInactive: callback => {
      const listener = () => callback();
      transport.on('studio:window-inactive', listener);
      return () => transport.removeListener('studio:window-inactive', listener);
    },
    loadProject: () => invoke('loadProject'),
    textDraft: request => invoke('textDraft', request),
    editHistory: projectId => invoke('editHistory', projectId),
    copyText: text => invoke('copyText', text),
    copyCanvasNodes: input => invoke('copyCanvasNodes', input),
    canvasClipboardInfo: () => invoke('canvasClipboardInfo'),
    pasteCanvasNodes: input => invoke('pasteCanvasNodes', input),
    dragWindow: (action, x, y) => invoke('dragWindow', action, x, y),
    dispatch: (command: Parameters<NativeAPI['dispatch']>[0], expected?: Parameters<NativeAPI['dispatch']>[1]) =>
      invoke('dispatch', command, expected),
    onProject: callback => {
      const listener = (_event: unknown, p: Project, navigation?: { focusNodeId: string } | { showCanvas: true }) =>
        callback(p, navigation);
      transport.on('studio:project', listener);
      return () => transport.removeListener('studio:project', listener);
    },
    newProject: name => invoke('newProject', name),
    openProject: () => invoke('openProject'),
    exportProject: () => invoke('exportProject'),
    cloudStatus: () => invoke('cloudStatus'),
    cloudSetAutoSync: (enabled: boolean) => invoke('cloudSetAutoSync', enabled),
    cloudSync: () => invoke('cloudSync'),
    cloudCancel: () => invoke('cloudCancel'),
    cloudListProjects: () => invoke('cloudListProjects'),
    cloudListSnapshots: (id: string) => invoke('cloudListSnapshots', id),
    cloudRestore: (id: string) => invoke('cloudRestore', id),
    cloudDeleteSnapshot: (id: string) => invoke('cloudDeleteSnapshot', id),
    shareStatus: () => invoke('shareStatus'),
    sharePublish: options => invoke('sharePublish', options),
    shareSetAnonymous: (allow: boolean, shareId?: string) => invoke('shareSetAnonymous', allow, shareId),
    shareRevoke: (shareId?: string) => invoke('shareRevoke', shareId),
    shareComments: (shareId?: string) => invoke('shareComments', shareId),
    shareDeleteComment: (id: string, shareId?: string) => invoke('shareDeleteComment', id, shareId),
    cloudOperation: () => invoke('cloudOperation'),
    onCloudOperation: (callback: (operation: any) => void) => {
      const listener = (_e: unknown, operation: any) => callback(operation);
      transport.on('studio:cloud-operation', listener);
      return () => transport.removeListener('studio:cloud-operation', listener);
    },
    listProjects: () => invoke('listProjects'),
    deleteProject: (id, source) => (source ? invoke('deleteProject', id, source) : invoke('deleteProject', id)),
    listDeletedProjects: () => invoke('listDeletedProjects'),
    restoreProject: id => invoke('restoreProject', id),
    confirmProjectClose: id => invoke('confirmProjectClose', id),
    selectProject: id => invoke('selectProject', id),
    importMedia: kind => invoke('importMedia', kind),
    measureCanvasHtmlCard: request => invoke('measureCanvasHtmlCard', request),
    prepareCanvasHtmlCard: request => invoke('prepareCanvasHtmlCard', request),
    captureCanvasHtmlCard: request => invoke('captureCanvasHtmlCard', request),
    snapshotCanvasHtmlCard: request => invoke('snapshotCanvasHtmlCard', request),
    releaseCanvasHtmlCard: id => invoke('releaseCanvasHtmlCard', id),
    onCanvasHtmlPreviewEscape: callback => {
      const listener = (_event: unknown, id: string) => callback(id);
      transport.on('studio:canvas-html-preview-escape', listener);
      return () => transport.removeListener('studio:canvas-html-preview-escape', listener);
    },
    renderCanvasHtmlVideo: request => invoke('renderCanvasHtmlVideo', request),
    importPaths: paths => invoke('importPaths', paths),
    importCanvasFiles: request => invoke('importCanvasFiles', request),
    pickImportFiles: () => invoke('pickImportFiles'),
    pickFeedbackScreenshots: () => invoke('pickFeedbackScreenshots'),
    createFeedbackBundle: (description, screenshots) => invoke('createFeedbackBundle', description, screenshots),
    submitFeedback: input => invoke('submitFeedback', input),
    importFiles: request => invoke('importFiles', request),
    pasteClipboardResource: request => invoke('pasteClipboardResource', request),
    prepareClipboardAttachments: () => invoke('prepareClipboardAttachments'),
    previewHomeFiles: paths => invoke('previewHomeFiles', paths),
    canPasteClipboardResource: () => invoke('canPasteClipboardResource'),
    getPathForFile: file => transport.getPathForFile(file),
    quoteGeneration: (projectId, nodeId) => invoke('quoteGeneration', projectId, nodeId),
    generate: (id, allowPaid, projectId, expectedFingerprint) =>
      invoke('generate', id, allowPaid, projectId, expectedFingerprint),
    generateVariant: (id, allowPaid, projectId, expectedFingerprint) =>
      invoke('generateVariant', id, allowPaid, projectId, expectedFingerprint),
    resumeTask: (id, projectId) => invoke('resumeTask', id, projectId),
    cancelTask: (id, projectId) => invoke('cancelTask', id, projectId),
    getSettings: () => invoke('getSettings'),
    localCliMediaStatus: (cli: string, target?: 'text') => invoke('localCliMediaStatus', cli, target),
    externalAgentStatus: () => invoke('externalAgentStatus'),
    respondExternalEditApproval: (requestId, allow) => invoke('respondExternalEditApproval', requestId, allow),
    claimEmptyCanvasSuggestion: () => invoke('claimEmptyCanvasSuggestion'),
    getRemoteEditAllowed: projectId => invoke('getRemoteEditAllowed', projectId),
    setRemoteEditAllowed: (projectId, allowed) => invoke('setRemoteEditAllowed', projectId, allowed),
    connectors: {
      list: () => invoke('connectors:list'),
      connect: id => invoke('connectors:connect', id),
      cancel: id => invoke('connectors:cancel', id),
      disconnect: (id, accountId) => invoke('connectors:disconnect', id, accountId),
      pickFiles: (id, accountId) => invoke('connectors:pickFiles', id, accountId),
      onChange: callback => {
        const listener = (_event: unknown, list: import('./connectors').ConnectorStatus[]) => callback(list);
        transport.on('studio:connectors', listener);
        return () => transport.removeListener('studio:connectors', listener);
      },
    },
    getGenerationApprovals: () => invoke('getGenerationApprovals'),
    setGenerationApproval: (kind, on) => invoke('setGenerationApproval', kind, on),
    onExternalAgentConnections: callback => {
      const listener = (_event: unknown, status: import('./external-agent').ExternalAgentConnections) =>
        callback(status);
      transport.on('studio:external-agent-connections', listener);
      return () => transport.removeListener('studio:external-agent-connections', listener);
    },
    onExternalAgentActivity: callback => {
      const listener = (_event: unknown, event: import('./types').ExternalAgentActivityEvent) => callback(event);
      transport.on('external-agent-activity', listener);
      return () => transport.removeListener('external-agent-activity', listener);
    },
    diagnoseExternalAgent: () => invoke('diagnoseExternalAgent'),
    connectLocalAgents: client => invoke('connectLocalAgents', client),
    checkLocalAgents: () => invoke('checkLocalAgents'),
    pruneLocalAgents: (apply: boolean) => invoke('pruneLocalAgents', apply),
    revokeExternalAgent: bindingId => invoke('revokeExternalAgent', bindingId),
    setExternalAgentAccess: (bindingId, access) => invoke('setExternalAgentAccess', bindingId, access),
    copyImage: (id, projectId) => invoke('copyImage', id, projectId),
    retryTask: selection => invoke('retryTask', selection),
    saveSettings: settings => invoke('saveSettings', settings),
    onSettingsChanged: callback => {
      const listener = (_event: unknown, next: import('./types').ProviderSettings) => callback(next);
      transport.on('studio:settings-changed', listener);
      return () => transport.removeListener('studio:settings-changed', listener);
    },
    exportAssets: (ids, projectId) => invoke('exportAssets', ids, projectId),
    queryHistory: query => invoke('queryHistory', query),
    restoreHistory: input => invoke('restoreHistory', input),
    downloadHistory: selections => invoke('downloadHistory', selections),
    resumeHistoryTask: selection => invoke('resumeHistoryTask', selection),
    editImage: input => invoke('editImage', input),
    prepareImageAnnotation: input => invoke('prepareImageAnnotation', input),
    commitImageAnnotation: input => invoke('commitImageAnnotation', input),
    imageAnnotationSaveStatus: input => invoke('imageAnnotationSaveStatus', input),
    cancelImageAnnotationSave: input => invoke('cancelImageAnnotationSave', input),
    acknowledgeImageAnnotationSave: input => invoke('acknowledgeImageAnnotationSave', input),
    alignDoodleDraft: input => invoke('alignDoodleDraft', input),
    previewCutout: input => invoke('previewCutout', input),
    inspectCutout: input => invoke('inspectCutout', input),
    commitCutout: input => invoke('commitCutout', input),
    closeCutout: () => invoke('closeCutout'),
    prepareImageEnhance: input => invoke('prepareImageEnhance', input),
    commitImageEnhance: input => invoke('commitImageEnhance', input),
    cancelImageEnhance: input => invoke('cancelImageEnhance', input),
    imageEnhanceStatus: input => invoke('imageEnhanceStatus', input),
    cutoutStatus: input => invoke('cutoutStatus', input),
    revokeExportDirectory: input => invoke('revokeExportDirectory', input),
    captureFrame: (id, time, projectId) => invoke('captureFrame', id, time, projectId),
    captureVisibleFrame: input => invoke('captureVisibleFrame', input),
    trimVideo: input => invoke('trimVideo', input),
    trimAudio: input => invoke('trimAudio', input),
    extractAudio: input => invoke('extractAudio', input),
    analyzeVideoShots: input => invoke('analyzeVideoShots', input),
    renderVideoShots: input => invoke('renderVideoShots', input),
    librarySnapshot: () => invoke('librarySnapshot'),
    editLibrary: input => invoke('editLibrary', input),
    importLibraryAssets: (ids, projectId) => invoke('importLibraryAssets', ids, projectId),
    useLibraryElement: (source, id, projectId, point) => invoke('useLibraryElement', source, id, projectId, point),
    attachLibraryElements: input => invoke('attachLibraryElements', input),
    useLibraryTemplate: (source, id, projectId, point) => invoke('useLibraryTemplate', source, id, projectId, point),
  };
}
