import { contextBridge, ipcRenderer, webUtils } from 'electron';
import './generation/video-approval-overlay';
import { createStudioApi } from '../../../packages/shared/ipc/studio-api';

contextBridge.exposeInMainWorld(
  'studio',
  createStudioApi(
    {
      invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
      on: (channel, listener) => {
        ipcRenderer.on(channel, listener);
      },
      removeListener: (channel, listener) => {
        ipcRenderer.removeListener(channel, listener);
      },
      send: (channel, ...args) => {
        ipcRenderer.send(channel, ...args);
      },
      getPathForFile: file => webUtils.getPathForFile(file),
    },
    {
      desktopId: process.argv.find(value => value.startsWith('--studio-desktop-id='))?.split('=')[1],
      platform: process.platform,
      canvasInsertion: process.argv.includes('--studio-canvas-insertion'),
      restoreCanvas: process.argv.includes('--studio-restore-canvas'),
      projectActivity: process.argv.includes('--studio-project-activity'),
    },
  ),
);
