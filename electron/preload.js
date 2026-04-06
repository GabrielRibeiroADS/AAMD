import { contextBridge } from "electron";

contextBridge.exposeInMainWorld("desktopApp", {
  isDesktop: true,
});
