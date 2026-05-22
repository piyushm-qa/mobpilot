import { contextBridge } from 'electron';

contextBridge.exposeInMainWorld('mobpilot', {});
