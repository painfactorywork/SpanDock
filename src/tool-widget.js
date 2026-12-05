"use strict";
const toolsApi=window.__TAURI__;
const toolsWindow=toolsApi.window.getCurrentWindow();
const toolById=id=>document.getElementById(id);
const closeTool=()=>toolsWindow.hide().catch(()=>{});
toolById("close").onclick=closeTool;
document.addEventListener("keydown",event=>{if(event.key==="Escape")closeTool();});
const toolTheme=settings=>window.DDWidgetTheme.popup(settings);
const toolThemeReady=Promise.all([
  toolsApi.core.invoke("get_settings").then(toolTheme),
  toolsApi.event.listen("settings",event=>toolTheme(event.payload)),
]);
